import { Request, Response } from "express";
import { pool } from "../config/db";
import { randomUUID } from "crypto";
import { awardPoints, pointsForOrder } from "../services/loyalty";
import { applyRepayment } from "../services/advances";
import { recordPayout, processPayout } from "../services/payouts";
import { isLivePaymentMode, collect, getTransactionStatus } from "../services/campay";

// Retail (B2C) ordering + DEMO Mobile Money escrow (FR-8/9/14/15/16/17).
// No real MoMo/OM call yet: on checkout we simulate a successful charge and
// hold the funds in escrow (payments.status = 'held_escrow'), releasing them
// when the order is marked delivered. The same state machine accepts a real
// provider integration later without changing callers.

const PROVIDERS = ["MTN MoMo", "Orange Money"];

interface TierEntry {
  minQuantity: number;
  price: number;
}

/**
 * Effective unit price for a quantity: the lowest of the base price, any active
 * promotion price (FR-20), and any qualifying bulk tier (FR-5).
 */
function effectiveUnitPrice(
  basePrice: number,
  promoPrice: number | null,
  tiers: TierEntry[],
  quantity: number
): number {
  let best = promoPrice != null ? Math.min(basePrice, promoPrice) : basePrice;
  for (const t of tiers ?? []) {
    if (quantity >= t.minQuantity && t.price < best) best = t.price;
  }
  return best;
}

function estimatedWindow(mode: string): string {
  return mode === "pickup" ? "Prêt dans 30 minutes" : "45–90 minutes";
}

function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

/** Load a full order (items + payment + party names), authorizing the viewer. */
async function loadOrder(orderId: string) {
  const orderRes = await pool.query(
    `SELECT o.*, s.full_name AS seller_name, b.full_name AS buyer_name,
            a.full_name AS agent_name
     FROM orders o
     JOIN users s ON s.id = o.seller_id
     JOIN users b ON b.id = o.buyer_id
     LEFT JOIN users a ON a.id = o.delivery_agent_id
     WHERE o.id = $1`,
    [orderId]
  );
  if (orderRes.rowCount === 0) return null;
  const o = orderRes.rows[0];

  const items = await pool.query(
    `SELECT id, product_id, product_name, unit, quantity, unit_price
     FROM order_items WHERE order_id = $1`,
    [orderId]
  );
  const payment = await pool.query(
    `SELECT provider, payer_momo_number, amount, status, transaction_ref
     FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [orderId]
  );

  const p = payment.rows[0];
  return {
    id: o.id,
    buyerId: o.buyer_id,
    sellerId: o.seller_id,
    sellerName: o.seller_name,
    buyerName: o.buyer_name,
    type: o.type,
    status: o.status,
    totalAmount: num(o.total_amount),
    deliveryMode: o.delivery_mode,
    deliveryAddress: o.delivery_address,
    estimatedWindow: o.estimated_window,
    deliveryAgentId: o.delivery_agent_id,
    agentName: o.agent_name ?? null,
    createdAt: o.created_at,
    paymentProvider: p ? p.provider : null,
    paymentStatus: p ? p.status : null,
    payerMomoNumber: p ? p.payer_momo_number : null,
    items: items.rows.map((it) => ({
      id: it.id,
      productId: it.product_id,
      productName: it.product_name,
      unit: it.unit,
      quantity: num(it.quantity),
      unitPrice: num(it.unit_price),
    })),
  };
}

/**
 * POST /orders
 * Body: { items:[{productId, quantity}], deliveryMode, deliveryAddress?,
 *         paymentProvider, payerMomoNumber? }
 * Splits the cart into one order per seller (SRS: an order has a single
 * seller), charges each via demo escrow, and returns the created orders.
 */
export async function createOrder(req: Request, res: Response): Promise<void> {
  const {
    items,
    deliveryMode,
    deliveryAddress,
    paymentProvider,
    payerMomoNumber,
  } = req.body ?? {};

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ message: "items are required" });
    return;
  }
  if (!["delivery", "pickup"].includes(deliveryMode)) {
    res.status(400).json({ message: "deliveryMode must be 'delivery' or 'pickup'" });
    return;
  }
  if (deliveryMode === "delivery" && !deliveryAddress) {
    res.status(400).json({ message: "deliveryAddress is required for delivery" });
    return;
  }
  if (!PROVIDERS.includes(paymentProvider)) {
    res.status(400).json({ message: "paymentProvider must be 'MTN MoMo' or 'Orange Money'" });
    return;
  }
  if (isLivePaymentMode() && !payerMomoNumber) {
    res.status(400).json({ message: "payerMomoNumber is required for Mobile Money payment" });
    return;
  }

  const buyerId = req.user!.userId;
  const orderType = req.user!.role === "corporate_buyer" ? "bulk" : "retail";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock and load each product; validate availability.
    const productIds = items.map((i: any) => i.productId);
    const prodRes = await client.query(
      `SELECT p.id, p.seller_id, p.name, p.unit, p.price, p.bulk_price_tiers,
              p.quantity_available, p.is_active,
              (SELECT MIN(CASE WHEN pr.discount_type = 'percent'
                               THEN p.price * (1 - pr.value / 100.0)
                               ELSE GREATEST(0, p.price - pr.value) END)
               FROM promotions pr
               WHERE pr.product_id = p.id
                 AND pr.start_date <= CURRENT_DATE AND pr.end_date >= CURRENT_DATE) AS promo_price
       FROM products p WHERE p.id = ANY($1::uuid[]) FOR UPDATE`,
      [productIds]
    );
    const byId = new Map(prodRes.rows.map((p) => [p.id, p]));

    // Group requested items by seller.
    const bySeller = new Map<string, { product: any; quantity: number }[]>();
    for (const item of items) {
      const product = byId.get(item.productId);
      const qty = Number(item.quantity);
      if (!product || !product.is_active) {
        await client.query("ROLLBACK");
        res.status(400).json({ message: `product ${item.productId} unavailable` });
        return;
      }
      if (!qty || qty <= 0) {
        await client.query("ROLLBACK");
        res.status(400).json({ message: `invalid quantity for ${product.name}` });
        return;
      }
      if (Number(product.quantity_available) < qty) {
        await client.query("ROLLBACK");
        res.status(409).json({
          message: `insufficient stock for ${product.name} (have ${product.quantity_available})`,
        });
        return;
      }
      const list = bySeller.get(product.seller_id) ?? [];
      list.push({ product, quantity: qty });
      bySeller.set(product.seller_id, list);
    }

    const createdIds: string[] = [];
    const ussdByOrder = new Map<string, string>();

    for (const [sellerId, group] of bySeller) {
      let total = 0;
      const lineItems = group.map(({ product, quantity }) => {
        const unitPrice = effectiveUnitPrice(
          Number(product.price),
          product.promo_price != null ? Number(product.promo_price) : null,
          product.bulk_price_tiers ?? [],
          quantity
        );
        total += unitPrice * quantity;
        return { product, quantity, unitPrice };
      });

      // For delivery orders, seed origin (near the market) + destination coords
      // around Douala so the live map (FR-33/36) has real points. A production
      // build would geocode the delivery address via Nominatim.
      const isDelivery = deliveryMode === "delivery";
      const originLat = isDelivery ? 4.05 + Math.random() * 0.01 : null;
      const originLng = isDelivery ? 9.70 + Math.random() * 0.01 : null;
      const destLat = isDelivery ? 4.05 + 0.02 + Math.random() * 0.02 : null;
      const destLng = isDelivery ? 9.70 + 0.02 + Math.random() * 0.02 : null;

      // Demo → order is confirmed immediately. CamPay → order stays 'placed'
      // until the Mobile Money charge is confirmed via getTransactionStatus.
      const orderStatus = isLivePaymentMode() ? "placed" : "confirmed";
      const orderRes = await client.query(
        `INSERT INTO orders
           (buyer_id, seller_id, type, status, total_amount, delivery_mode, delivery_address, estimated_window,
            origin_lat, origin_lng, dest_lat, dest_lng)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         RETURNING id`,
        [
          buyerId,
          sellerId,
          orderType,
          orderStatus,
          total,
          deliveryMode,
          deliveryMode === "delivery" ? deliveryAddress : null,
          estimatedWindow(deliveryMode),
          originLat,
          originLng,
          destLat,
          destLng,
        ]
      );
      const orderId = orderRes.rows[0].id;
      createdIds.push(orderId);

      for (const { product, quantity, unitPrice } of lineItems) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name, unit, quantity, unit_price)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [orderId, product.id, product.name, product.unit, quantity, unitPrice]
        );
        await client.query(
          `UPDATE products SET quantity_available = quantity_available - $1 WHERE id = $2`,
          [quantity, product.id]
        );
      }

      if (isLivePaymentMode()) {
        // Real Mobile Money: ask CamPay to prompt the payer's phone. The order
        // stays 'placed' with a 'pending' payment until the transaction status
        // is confirmed. CamPay's webhook URL is configured in its dashboard.
        const charge = await collect({
          amount: total,
          phone: payerMomoNumber,
          externalRef: orderId,
          description: `SELLAM order ${orderId}`,
        });
        if (!charge.ok) {
          await client.query("ROLLBACK");
          res.status(502).json({ message: charge.message || "payment could not be initiated" });
          return;
        }
        await client.query(
          `INSERT INTO payments (order_id, provider, payer_momo_number, amount, status, transaction_ref)
           VALUES ($1,$2,$3,$4,'pending',$5)`,
          [orderId, paymentProvider, payerMomoNumber ?? null, total, charge.reference ?? null]
        );
        if (charge.ussd) ussdByOrder.set(orderId, charge.ussd);
      } else {
        // DEMO payment: instantly "succeeds" and is held in escrow.
        await client.query(
          `INSERT INTO payments (order_id, provider, payer_momo_number, amount, status, transaction_ref)
           VALUES ($1,$2,$3,$4,'held_escrow',$5)`,
          [
            orderId,
            paymentProvider,
            payerMomoNumber ?? null,
            total,
            "DEMO-" + randomUUID().slice(0, 12).toUpperCase(),
          ]
        );
      }
    }

    await client.query("COMMIT");

    const orders = [];
    for (const id of createdIds) {
      const o = await loadOrder(id);
      if (o && ussdByOrder.has(id)) (o as any).channelUssd = ussdByOrder.get(id);
      orders.push(o);
    }
    res.status(201).json({ orders });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("createOrder error:", err);
    res.status(500).json({ message: "could not place order" });
  } finally {
    client.release();
  }
}

/**
 * Authoritatively settle a live (CamPay) order by re-checking the transaction
 * status. On success the escrow is held and the order confirmed; on
 * failure/cancel it is cancelled and stock restored. Safe to call repeatedly
 * (idempotent on 'pending').
 */
async function settleLiveOrder(orderId: string): Promise<string> {
  const pay = await pool.query(
    `SELECT transaction_ref, status FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [orderId]
  );
  if (pay.rowCount === 0) return "pending";
  if (pay.rows[0].status !== "pending") return pay.rows[0].status;
  const ref = pay.rows[0].transaction_ref;
  if (!ref) return "pending";

  const { outcome } = await getTransactionStatus(ref);
  if (outcome === "success") {
    await pool.query(
      `UPDATE payments SET status = 'held_escrow', updated_at = now() WHERE order_id = $1`,
      [orderId]
    );
    await pool.query(`UPDATE orders SET status = 'confirmed' WHERE id = $1 AND status = 'placed'`, [orderId]);
    return "held_escrow";
  }
  if (outcome === "failed" || outcome === "cancelled") {
    await pool.query(
      `UPDATE payments SET status = 'failed', updated_at = now() WHERE order_id = $1`,
      [orderId]
    );
    const restock = await pool.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1 AND status = 'placed' RETURNING id`, [orderId]);
    if (restock.rowCount! > 0) {
      const its = await pool.query(`SELECT product_id, quantity FROM order_items WHERE order_id = $1`, [orderId]);
      for (const it of its.rows) {
        if (it.product_id) {
          await pool.query(`UPDATE products SET quantity_available = quantity_available + $1 WHERE id = $2`, [it.quantity, it.product_id]);
        }
      }
    }
    return "failed";
  }
  return "pending";
}

/** POST /orders/:id/verify-payment — poll the Mobile Money charge status. */
export async function verifyPayment(req: Request, res: Response): Promise<void> {
  const order = await loadOrder(String(req.params.id));
  if (!order) {
    res.status(404).json({ message: "order not found" });
    return;
  }
  const uid = req.user!.userId;
  if (order.buyerId !== uid && order.sellerId !== uid) {
    res.status(403).json({ message: "not your order" });
    return;
  }
  if (!isLivePaymentMode()) {
    res.json({ status: order.status, paymentStatus: order.paymentStatus });
    return;
  }
  await settleLiveOrder(order.id);
  const fresh = await loadOrder(order.id);
  res.json({ status: fresh!.status, paymentStatus: fresh!.paymentStatus });
}

/**
 * POST /payments/campay/notify — CamPay webhook. We do NOT trust its body; we
 * re-verify via getTransactionStatus using our stored transaction ref. CamPay
 * sends our order id back as external_reference.
 */
export async function campayNotify(req: Request, res: Response): Promise<void> {
  const orderId = req.body?.external_reference;
  if (orderId) {
    try {
      await settleLiveOrder(String(orderId));
    } catch (e) {
      console.error("campayNotify error:", e);
    }
  }
  res.status(200).send("ok"); // always ack so CamPay doesn't retry endlessly
}

/** GET /orders?as=buyer|seller — list the caller's orders. */
export async function listOrders(req: Request, res: Response): Promise<void> {
  const as = req.query.as === "seller" ? "seller" : "buyer";
  const col = as === "seller" ? "seller_id" : "buyer_id";
  const idsRes = await pool.query(
    `SELECT id FROM orders WHERE ${col} = $1 ORDER BY created_at DESC`,
    [req.user!.userId]
  );
  const orders = [];
  for (const row of idsRes.rows) orders.push(await loadOrder(row.id));
  res.json({ orders });
}

/** GET /orders/:id — order detail, visible to its buyer or seller. */
export async function getOrder(req: Request, res: Response): Promise<void> {
  const order = await loadOrder(String(req.params.id));
  if (!order) {
    res.status(404).json({ message: "order not found" });
    return;
  }
  const uid = req.user!.userId;
  if (order.buyerId !== uid && order.sellerId !== uid) {
    res.status(403).json({ message: "not your order" });
    return;
  }
  res.json({ order });
}

/**
 * PATCH /orders/:id/status  { status }  (FR-17)
 * Seller advances confirmed -> out_for_delivery -> delivered (releasing escrow,
 * FR-15). Buyer may cancel a not-yet-shipped order (refunding escrow, restock).
 */
export async function updateOrderStatus(
  req: Request,
  res: Response
): Promise<void> {
  const { status } = req.body ?? {};
  const uid = req.user!.userId;

  let justDelivered = false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const ordRes = await client.query(
      `SELECT * FROM orders WHERE id = $1 FOR UPDATE`,
      [req.params.id]
    );
    if (ordRes.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "order not found" });
      return;
    }
    const order = ordRes.rows[0];
    const isSeller = order.seller_id === uid;
    const isBuyer = order.buyer_id === uid;
    if (!isSeller && !isBuyer) {
      await client.query("ROLLBACK");
      res.status(403).json({ message: "not your order" });
      return;
    }

    const sellerFlow: Record<string, string> = {
      confirmed: "out_for_delivery",
      out_for_delivery: "delivered",
    };

    if (isSeller && sellerFlow[order.status] === status) {
      await client.query(`UPDATE orders SET status = $1 WHERE id = $2`, [
        status,
        order.id,
      ]);
      if (status === "delivered") {
        // Release escrow to the seller (FR-15).
        await client.query(
          `UPDATE payments SET status = 'released', updated_at = now() WHERE order_id = $1`,
          [order.id]
        );
        // Award buyer loyalty points (FR-32).
        await awardPoints(client, order.buyer_id, pointsForOrder(Number(order.total_amount)));
        // Auto-repay any working-capital advance from this sale (FR-26).
        await applyRepayment(client, order.seller_id, order.id, Number(order.total_amount));
        // Record the seller payout intent (disbursed after commit, FR-15).
        await recordPayout(client, order);
        justDelivered = true;
      }
    } else if (
      isBuyer &&
      status === "cancelled" &&
      ["placed", "confirmed"].includes(order.status)
    ) {
      await client.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [
        order.id,
      ]);
      // Refund escrow and restock.
      await client.query(
        `UPDATE payments SET status = 'refunded', updated_at = now() WHERE order_id = $1`,
        [order.id]
      );
      const its = await client.query(
        `SELECT product_id, quantity FROM order_items WHERE order_id = $1`,
        [order.id]
      );
      for (const it of its.rows) {
        if (it.product_id) {
          await client.query(
            `UPDATE products SET quantity_available = quantity_available + $1 WHERE id = $2`,
            [it.quantity, it.product_id]
          );
        }
      }
    } else {
      await client.query("ROLLBACK");
      res.status(400).json({
        message: `illegal transition from '${order.status}' to '${status}' for this role`,
      });
      return;
    }

    await client.query("COMMIT");

    // Disburse to the seller outside the transaction — a payout failure must not
    // roll back a completed delivery (it is recorded and retryable instead).
    if (justDelivered) {
      try {
        await processPayout(order.id);
      } catch (e) {
        console.error("processPayout error:", e);
      }
    }

    res.json({ order: await loadOrder(order.id) });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("updateOrderStatus error:", err);
    res.status(500).json({ message: "could not update order status" });
  } finally {
    client.release();
  }
}

/**
 * POST /orders/:id/assign-agent  { agentId }
 * Seller assigns one of their own delivery agents to their own order. Both the
 * order and the agent must belong to the calling seller.
 */
export async function assignAgent(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const { agentId } = req.body ?? {};
  if (!agentId) {
    res.status(400).json({ message: "agentId is required" });
    return;
  }

  const ord = await pool.query(`SELECT seller_id FROM orders WHERE id = $1`, [req.params.id]);
  if (ord.rowCount === 0) {
    res.status(404).json({ message: "order not found" });
    return;
  }
  if (ord.rows[0].seller_id !== me) {
    res.status(403).json({ message: "not your order" });
    return;
  }

  const agent = await pool.query(
    `SELECT 1 FROM delivery_agent_profiles WHERE user_id = $1 AND owner_seller_id = $2`,
    [agentId, me]
  );
  if (agent.rowCount === 0) {
    res.status(404).json({ message: "agent not found" });
    return;
  }

  const orderId = String(req.params.id);
  await pool.query(`UPDATE orders SET delivery_agent_id = $1 WHERE id = $2`, [agentId, orderId]);
  res.json({ order: await loadOrder(orderId) });
}
