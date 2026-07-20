import { Request, Response } from "express";
import { pool } from "../config/db";

// Analytics dashboards: seller (FR-24), corporate buyer (FR-25), and Admin
// aggregated market insights (FR-31, anonymized).

const n = (v: unknown) => Number(v ?? 0);

/** GET /analytics/seller — sales trends, top products, repeat-buyer rate. */
export async function sellerAnalytics(req: Request, res: Response): Promise<void> {
  const sellerId = req.user!.userId;

  const totals = await pool.query(
    `SELECT
       COALESCE(SUM(total_amount) FILTER (WHERE status = 'delivered'), 0) AS sales_total,
       COALESCE(SUM(total_amount) FILTER (WHERE status = 'delivered' AND created_at > now() - INTERVAL '7 days'), 0) AS sales_week,
       COUNT(*) FILTER (WHERE status = 'delivered') AS delivered_count
     FROM orders WHERE seller_id = $1`,
    [sellerId]
  );

  const top = await pool.query(
    `SELECT oi.product_name AS name,
            SUM(oi.quantity) AS qty,
            SUM(oi.quantity * oi.unit_price) AS revenue
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.seller_id = $1 AND o.status = 'delivered'
     GROUP BY oi.product_name ORDER BY revenue DESC LIMIT 5`,
    [sellerId]
  );

  const repeat = await pool.query(
    `WITH b AS (
       SELECT buyer_id, COUNT(*) AS c FROM orders
       WHERE seller_id = $1 AND status = 'delivered' GROUP BY buyer_id
     )
     SELECT COUNT(*) AS buyers, COUNT(*) FILTER (WHERE c >= 2) AS repeat_buyers FROM b`,
    [sellerId]
  );
  const buyers = n(repeat.rows[0].buyers);
  const repeatRate = buyers > 0 ? Math.round((n(repeat.rows[0].repeat_buyers) / buyers) * 100) : 0;

  res.json({
    salesTotal: n(totals.rows[0].sales_total),
    salesThisWeek: n(totals.rows[0].sales_week),
    orderCount: n(totals.rows[0].delivered_count),
    repeatBuyerRate: repeatRate,
    topProducts: top.rows.map((r) => ({ name: r.name, qty: n(r.qty), revenue: n(r.revenue) })),
  });
}

/** GET /analytics/corporate — spend history + supplier reliability. */
export async function corporateAnalytics(req: Request, res: Response): Promise<void> {
  const buyerId = req.user!.userId;

  const totals = await pool.query(
    `SELECT
       COALESCE(SUM(total_amount) FILTER (WHERE status <> 'cancelled'), 0) AS spend_total,
       COALESCE(SUM(total_amount) FILTER (WHERE status <> 'cancelled' AND created_at > date_trunc('month', now())), 0) AS spend_month,
       COUNT(*) FILTER (WHERE status <> 'cancelled') AS order_count
     FROM orders WHERE buyer_id = $1`,
    [buyerId]
  );

  const suppliers = await pool.query(
    `SELECT s.full_name AS seller_name,
            COUNT(*) AS orders,
            ROUND(100.0 * COUNT(*) FILTER (WHERE o.status = 'delivered') / NULLIF(COUNT(*), 0)) AS reliability,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0) AS spend
     FROM orders o JOIN users s ON s.id = o.seller_id
     WHERE o.buyer_id = $1
     GROUP BY s.full_name ORDER BY spend DESC LIMIT 10`,
    [buyerId]
  );

  res.json({
    spendTotal: n(totals.rows[0].spend_total),
    spendThisMonth: n(totals.rows[0].spend_month),
    orderCount: n(totals.rows[0].order_count),
    suppliers: suppliers.rows.map((r) => ({
      sellerName: r.seller_name,
      orders: n(r.orders),
      reliability: n(r.reliability),
      spend: n(r.spend),
    })),
  });
}

/** GET /admin/insights — anonymized platform-wide market trends (FR-31). */
export async function marketInsights(_req: Request, res: Response): Promise<void> {
  const gmv = await pool.query(
    `SELECT COALESCE(SUM(total_amount), 0) AS gmv, COUNT(*) AS orders
     FROM orders WHERE status = 'delivered'`
  );
  const sellers = await pool.query(`SELECT COUNT(DISTINCT seller_id) AS c FROM products`);
  const buyersC = await pool.query(`SELECT COUNT(DISTINCT buyer_id) AS c FROM orders`);

  const categories = await pool.query(
    `SELECT p.category,
            COUNT(*) AS orders,
            SUM(oi.quantity * oi.unit_price) AS revenue,
            ROUND(AVG(p.price)) AS avg_price
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id AND o.status = 'delivered'
     JOIN products p ON p.id = oi.product_id
     GROUP BY p.category ORDER BY revenue DESC`
  );

  res.json({
    totalGMV: n(gmv.rows[0].gmv),
    orderCount: n(gmv.rows[0].orders),
    activeSellers: n(sellers.rows[0].c),
    activeBuyers: n(buyersC.rows[0].c),
    categories: categories.rows.map((r) => ({
      category: r.category,
      orders: n(r.orders),
      revenue: n(r.revenue),
      avgPrice: n(r.avg_price),
    })),
  });
}

/**
 * GET /analytics/seller/dashboard — time series (daily 14d, weekly 8w) of sales
 * and transactions, plus per-product units-sold, revenue and remaining stock.
 * Feeds the seller dashboard's graphs, calendar and stock Kanban.
 */
export async function sellerDashboard(req: Request, res: Response): Promise<void> {
  const sellerId = req.user!.userId;

  const daily = await pool.query(
    `SELECT to_char(g.day, 'YYYY-MM-DD') AS date,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0) AS sales,
            COUNT(o.id) AS transactions
     FROM generate_series(CURRENT_DATE - INTERVAL '13 days', CURRENT_DATE, INTERVAL '1 day') g(day)
     LEFT JOIN orders o ON o.seller_id = $1 AND o.created_at::date = g.day::date
     GROUP BY g.day ORDER BY g.day`,
    [sellerId]
  );

  const weekly = await pool.query(
    `SELECT to_char(g.wk, 'YYYY-MM-DD') AS week,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0) AS sales,
            COUNT(o.id) AS transactions
     FROM generate_series(date_trunc('week', CURRENT_DATE) - INTERVAL '7 weeks',
                          date_trunc('week', CURRENT_DATE), INTERVAL '1 week') g(wk)
     LEFT JOIN orders o ON o.seller_id = $1 AND date_trunc('week', o.created_at) = g.wk
     GROUP BY g.wk ORDER BY g.wk`,
    [sellerId]
  );

  const products = await pool.query(
    `SELECT p.id, p.name, p.unit, p.quantity_available AS stock,
            COALESCE(SUM(oi.quantity), 0) AS units_sold,
            COALESCE(SUM(oi.quantity * oi.unit_price) FILTER (WHERE o.status = 'delivered'), 0) AS revenue
     FROM products p
     LEFT JOIN order_items oi ON oi.product_id = p.id
     LEFT JOIN orders o ON o.id = oi.order_id AND o.seller_id = $1
     WHERE p.seller_id = $1
     GROUP BY p.id, p.name, p.unit, p.quantity_available
     ORDER BY revenue DESC, p.name`,
    [sellerId]
  );

  res.json({
    daily: daily.rows.map((r) => ({ date: r.date, sales: n(r.sales), transactions: n(r.transactions) })),
    weekly: weekly.rows.map((r) => ({ week: r.week, sales: n(r.sales), transactions: n(r.transactions) })),
    products: products.rows.map((r) => ({
      id: r.id,
      name: r.name,
      unit: r.unit,
      stock: n(r.stock),
      unitsSold: n(r.units_sold),
      revenue: n(r.revenue),
    })),
  });
}

/** GET /admin/accounts — every account with creation date and contact info. */
export async function adminAccounts(_req: Request, res: Response): Promise<void> {
  const rows = await pool.query(
    `SELECT u.id, u.full_name, u.role, u.email, u.phone, u.status,
            to_char(u.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
            COALESCE(ob.c, 0) AS orders_as_buyer,
            COALESCE(os.c, 0) AS orders_as_seller,
            COALESCE(pc.c, 0) AS product_count
     FROM users u
     LEFT JOIN (SELECT buyer_id, COUNT(*) c FROM orders GROUP BY buyer_id) ob ON ob.buyer_id = u.id
     LEFT JOIN (SELECT seller_id, COUNT(*) c FROM orders GROUP BY seller_id) os ON os.seller_id = u.id
     LEFT JOIN (SELECT seller_id, COUNT(*) c FROM products GROUP BY seller_id) pc ON pc.seller_id = u.id
     ORDER BY u.created_at DESC`
  );

  const counts: Record<string, number> = {};
  for (const r of rows.rows) counts[r.role] = (counts[r.role] ?? 0) + 1;

  res.json({
    total: rows.rowCount,
    roleCounts: counts,
    accounts: rows.rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      role: r.role,
      email: r.email,
      phone: r.phone,
      status: r.status ?? "active",
      createdAt: r.created_at,
      ordersAsBuyer: n(r.orders_as_buyer),
      ordersAsSeller: n(r.orders_as_seller),
      productCount: n(r.product_count),
    })),
  });
}

/** GET /admin/progression — platform growth: signups, orders and GMV over 30 days. */
export async function adminProgression(_req: Request, res: Response): Promise<void> {
  const signups = await pool.query(
    `SELECT to_char(g.day, 'YYYY-MM-DD') AS date,
            COUNT(u.id) FILTER (WHERE u.role IN ('individual_buyer', 'corporate_buyer')) AS buyers,
            COUNT(u.id) FILTER (WHERE u.role = 'seller') AS sellers
     FROM generate_series(CURRENT_DATE - INTERVAL '29 days', CURRENT_DATE, INTERVAL '1 day') g(day)
     LEFT JOIN users u ON u.created_at::date = g.day::date
     GROUP BY g.day ORDER BY g.day`
  );

  const orders = await pool.query(
    `SELECT to_char(g.day, 'YYYY-MM-DD') AS date,
            COUNT(o.id) AS orders,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0) AS gmv
     FROM generate_series(CURRENT_DATE - INTERVAL '29 days', CURRENT_DATE, INTERVAL '1 day') g(day)
     LEFT JOIN orders o ON o.created_at::date = g.day::date
     GROUP BY g.day ORDER BY g.day`
  );

  const totals = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM products) AS products,
       (SELECT COUNT(*) FROM orders) AS orders,
       (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE status = 'delivered') AS gmv`
  );

  res.json({
    totals: {
      users: n(totals.rows[0].users),
      products: n(totals.rows[0].products),
      orders: n(totals.rows[0].orders),
      gmv: n(totals.rows[0].gmv),
    },
    signups: signups.rows.map((r) => ({ date: r.date, buyers: n(r.buyers), sellers: n(r.sellers) })),
    orders: orders.rows.map((r) => ({ date: r.date, orders: n(r.orders), gmv: n(r.gmv) })),
  });
}
