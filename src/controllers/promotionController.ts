import { Request, Response } from "express";
import { pool } from "../config/db";

// Promotions (FR-20) + sponsored listings (FR-30). Sellers act only on their
// own products.

async function ownsProduct(productId: string, sellerId: string): Promise<boolean> {
  const r = await pool.query(`SELECT 1 FROM products WHERE id = $1 AND seller_id = $2`, [
    productId,
    sellerId,
  ]);
  return r.rowCount! > 0;
}

/** POST /promotions { productId, discountType, value, endDate, startDate? } */
export async function createPromotion(req: Request, res: Response): Promise<void> {
  const { productId, discountType, value, startDate, endDate } = req.body ?? {};
  if (!productId || !["percent", "fixed"].includes(discountType) || value == null || !endDate) {
    res.status(400).json({ message: "productId, discountType (percent|fixed), value and endDate are required" });
    return;
  }
  if (!(await ownsProduct(productId, req.user!.userId))) {
    res.status(403).json({ message: "not your product" });
    return;
  }
  const r = await pool.query(
    `INSERT INTO promotions (seller_id, product_id, discount_type, value, start_date, end_date)
     VALUES ($1,$2,$3,$4, COALESCE($5, CURRENT_DATE), $6) RETURNING *`,
    [req.user!.userId, productId, discountType, Number(value), startDate ?? null, endDate]
  );
  res.status(201).json({ promotion: r.rows[0] });
}

/** GET /promotions/mine — the seller's promotions. */
export async function listMyPromotions(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT pr.*, p.name AS product_name
     FROM promotions pr JOIN products p ON p.id = pr.product_id
     WHERE pr.seller_id = $1 ORDER BY pr.created_at DESC`,
    [req.user!.userId]
  );
  res.json({ promotions: r.rows });
}

/** DELETE /promotions/:id — remove a promotion. */
export async function deletePromotion(req: Request, res: Response): Promise<void> {
  const r = await pool.query(`DELETE FROM promotions WHERE id = $1 AND seller_id = $2`, [
    req.params.id,
    req.user!.userId,
  ]);
  if (r.rowCount === 0) {
    res.status(404).json({ message: "promotion not found" });
    return;
  }
  res.json({ message: "promotion removed" });
}

/**
 * POST /products/:id/sponsor { days } — feature a listing for N days (FR-30).
 * (Mounted here for cohesion; the product must belong to the seller.)
 */
export async function sponsorProduct(req: Request, res: Response): Promise<void> {
  const days = Number(req.body?.days ?? 7);
  if (!(await ownsProduct(String(req.params.id), req.user!.userId))) {
    res.status(403).json({ message: "not your product" });
    return;
  }
  await pool.query(
    `UPDATE products SET is_sponsored = true, sponsored_until = now() + ($1 || ' days')::interval
     WHERE id = $2`,
    [days, req.params.id]
  );
  res.json({ message: `listing sponsored for ${days} days` });
}
