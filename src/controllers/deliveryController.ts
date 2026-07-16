import { Request, Response } from "express";
import { pool } from "../config/db";
import { emitToOrder } from "../realtime/io";
import { awardPoints, pointsForOrder } from "../services/loyalty";
import { applyRepayment } from "../services/advances";
import { recordPayout, processPayout } from "../services/payouts";

// Delivery-partner interface + live tracking (FR-27/33/34/35). Riders claim an
// out-for-delivery order and stream GPS pings; the buyer's map subscribes to
// the order room over Socket.io and gets live position + ETA.

function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

/** Haversine distance in km. */
function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/** ETA in minutes assuming ~18 km/h urban moto-taxi speed. */
function etaMinutes(distKm: number): number {
  return Math.max(1, Math.ceil((distKm / 18) * 60));
}

/** GET /delivery/available — orders ready for pickup or already mine (agent). */
export async function listAvailable(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const result = await pool.query(
    `SELECT o.id, o.total_amount, o.delivery_address, o.dest_lat, o.dest_lng,
            o.origin_lat, o.origin_lng, o.delivery_agent_id, o.status,
            s.full_name AS seller_name, b.full_name AS buyer_name
     FROM orders o
     JOIN users s ON s.id = o.seller_id
     JOIN users b ON b.id = o.buyer_id
     WHERE o.delivery_mode = 'delivery' AND o.status = 'out_for_delivery'
       AND (o.delivery_agent_id IS NULL OR o.delivery_agent_id = $1)
     ORDER BY o.created_at DESC`,
    [me]
  );
  res.json({
    deliveries: result.rows.map((o) => ({
      id: o.id,
      totalAmount: num(o.total_amount),
      deliveryAddress: o.delivery_address,
      sellerName: o.seller_name,
      buyerName: o.buyer_name,
      destination: { lat: num(o.dest_lat), lng: num(o.dest_lng) },
      origin: { lat: num(o.origin_lat), lng: num(o.origin_lng) },
      mine: o.delivery_agent_id === me,
    })),
  });
}

/** POST /delivery/:orderId/claim — agent claims an unassigned delivery. */
export async function claimDelivery(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const result = await pool.query(
    `UPDATE orders SET delivery_agent_id = $1
     WHERE id = $2 AND status = 'out_for_delivery' AND delivery_agent_id IS NULL
     RETURNING id`,
    [me, req.params.orderId]
  );
  if (result.rowCount === 0) {
    res.status(409).json({ message: "delivery not available to claim" });
    return;
  }
  res.json({ message: "delivery claimed" });
}

/**
 * POST /delivery/:orderId/location  { lat, lng }  (FR-34)
 * Logs a GPS ping, updates the rider's position, computes ETA to destination,
 * and broadcasts to the order room (FR-33/35).
 */
export async function postLocation(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const { lat, lng } = req.body ?? {};
  if (typeof lat !== "number" || typeof lng !== "number") {
    res.status(400).json({ message: "numeric lat and lng required" });
    return;
  }

  const ord = await pool.query(
    `SELECT dest_lat, dest_lng, status, delivery_agent_id FROM orders WHERE id = $1`,
    [req.params.orderId]
  );
  if (ord.rowCount === 0) {
    res.status(404).json({ message: "order not found" });
    return;
  }
  const o = ord.rows[0];
  if (o.delivery_agent_id !== me) {
    res.status(403).json({ message: "not your delivery" });
    return;
  }
  if (o.status !== "out_for_delivery") {
    res.status(409).json({ message: "order is not out for delivery" });
    return;
  }

  await pool.query(
    `INSERT INTO delivery_tracking (order_id, delivery_agent_id, latitude, longitude)
     VALUES ($1,$2,$3,$4)`,
    [req.params.orderId, me, lat, lng]
  );
  await pool.query(
    `UPDATE delivery_agent_profiles
     SET current_latitude = $1, current_longitude = $2, location_last_updated = now()
     WHERE user_id = $3`,
    [lat, lng, me]
  );

  const eta =
    o.dest_lat != null ? etaMinutes(distanceKm(lat, lng, Number(o.dest_lat), Number(o.dest_lng))) : null;

  const orderId = String(req.params.orderId);
  const payload = { orderId, lat, lng, etaMinutes: eta, status: "out_for_delivery" };
  emitToOrder(orderId, "tracking:update", payload);

  res.json({ etaMinutes: eta });
}

/** POST /delivery/:orderId/delivered — agent completes the delivery (FR-15/17). */
export async function markDelivered(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const ord = await client.query(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [
      req.params.orderId,
    ]);
    if (ord.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "order not found" });
      return;
    }
    if (ord.rows[0].delivery_agent_id !== me) {
      await client.query("ROLLBACK");
      res.status(403).json({ message: "not your delivery" });
      return;
    }
    await client.query(`UPDATE orders SET status = 'delivered' WHERE id = $1`, [req.params.orderId]);
    await client.query(
      `UPDATE payments SET status = 'released', updated_at = now() WHERE order_id = $1`,
      [req.params.orderId]
    );
    // Award buyer loyalty points (FR-32).
    await awardPoints(client, ord.rows[0].buyer_id, pointsForOrder(Number(ord.rows[0].total_amount)));
    // Auto-repay any working-capital advance from this sale (FR-26).
    await applyRepayment(client, ord.rows[0].seller_id, ord.rows[0].id, Number(ord.rows[0].total_amount));
    // Record the seller payout intent (disbursed after commit, FR-15).
    await recordPayout(client, ord.rows[0]);
    await client.query("COMMIT");

    // Disburse to the seller outside the transaction (failure is recorded + retryable).
    try {
      await processPayout(String(req.params.orderId));
    } catch (e) {
      console.error("processPayout error:", e);
    }

    emitToOrder(String(req.params.orderId), "tracking:update", {
      orderId: String(req.params.orderId),
      status: "delivered",
    });
    res.json({ message: "delivered" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("markDelivered error:", err);
    res.status(500).json({ message: "could not complete delivery" });
  } finally {
    client.release();
  }
}

/** GET /delivery/:orderId/tracking — map state for the buyer/seller/agent. */
export async function getTracking(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const ord = await pool.query(
    `SELECT o.*, a.full_name AS agent_name
     FROM orders o LEFT JOIN users a ON a.id = o.delivery_agent_id
     WHERE o.id = $1`,
    [req.params.orderId]
  );
  if (ord.rowCount === 0) {
    res.status(404).json({ message: "order not found" });
    return;
  }
  const o = ord.rows[0];
  if (![o.buyer_id, o.seller_id, o.delivery_agent_id].includes(me)) {
    res.status(403).json({ message: "not authorized" });
    return;
  }

  const last = await pool.query(
    `SELECT latitude, longitude FROM delivery_tracking
     WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [req.params.orderId]
  );
  const lastPing = last.rows[0]
    ? { lat: Number(last.rows[0].latitude), lng: Number(last.rows[0].longitude) }
    : null;

  const origin = o.origin_lat != null ? { lat: Number(o.origin_lat), lng: Number(o.origin_lng) } : null;
  const destination = o.dest_lat != null ? { lat: Number(o.dest_lat), lng: Number(o.dest_lng) } : null;
  const riderPos = lastPing ?? origin;
  const eta =
    riderPos && destination
      ? etaMinutes(distanceKm(riderPos.lat, riderPos.lng, destination.lat, destination.lng))
      : null;

  res.json({
    status: o.status,
    agentName: o.agent_name,
    origin,
    destination,
    riderPosition: riderPos,
    etaMinutes: eta,
  });
}
