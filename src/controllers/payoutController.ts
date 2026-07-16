import { Request, Response } from "express";
import { pool } from "../config/db";
import { retryPayout, reconcilePayoutNotification } from "../services/payouts";

function view(r: any) {
  return {
    orderId: r.order_id,
    provider: r.provider,
    momoNumber: r.momo_number,
    grossAmount: Number(r.gross_amount),
    commission: Number(r.commission),
    amount: Number(r.amount),
    status: r.status,
    transactionRef: r.transaction_ref,
    failureReason: r.failure_reason,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** GET /payments/payouts/mine — the seller's own payout ledger. */
export async function listMyPayouts(req: Request, res: Response): Promise<void> {
  const rows = await pool.query(
    `SELECT * FROM seller_payouts WHERE seller_id = $1 ORDER BY created_at DESC`,
    [req.user!.userId]
  );
  res.json({ payouts: rows.rows.map(view) });
}

/** POST /payments/payouts/:orderId/retry — retry a failed/skipped payout. */
export async function retrySellerPayout(req: Request, res: Response): Promise<void> {
  const orderId = String(req.params.orderId);
  const found = await pool.query(`SELECT seller_id FROM seller_payouts WHERE order_id = $1`, [orderId]);
  if (found.rowCount === 0) {
    res.status(404).json({ message: "no payout for this order" });
    return;
  }
  const isOwner = found.rows[0].seller_id === req.user!.userId;
  const isAdmin = req.user!.role === "admin";
  if (!isOwner && !isAdmin) {
    res.status(403).json({ message: "not your payout" });
    return;
  }

  const status = await retryPayout(orderId);
  if (status === "no_account") {
    res.status(400).json({ message: "link a Mobile Money account before requesting a payout" });
    return;
  }
  const row = await pool.query(`SELECT * FROM seller_payouts WHERE order_id = $1`, [orderId]);
  res.json({ payout: view(row.rows[0]) });
}

/** GET /admin/payouts?status= — platform-wide payout overview (admin). */
export async function adminPayoutSummary(req: Request, res: Response): Promise<void> {
  const status = String(req.query.status ?? "");
  const totals = await pool.query(
    `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount
     FROM seller_payouts GROUP BY status`
  );
  const summary: Record<string, { count: number; amount: number }> = {
    paid: { count: 0, amount: 0 },
    pending: { count: 0, amount: 0 },
    failed: { count: 0, amount: 0 },
    skipped: { count: 0, amount: 0 },
  };
  for (const r of totals.rows) {
    if (summary[r.status]) summary[r.status] = { count: r.count, amount: Number(r.amount) };
  }

  const params: unknown[] = [];
  let where = "";
  if (["paid", "pending", "failed", "skipped"].includes(status)) {
    params.push(status);
    where = `WHERE p.status = $1`;
  }
  const rows = await pool.query(
    `SELECT p.*, u.full_name AS seller_name
     FROM seller_payouts p JOIN users u ON u.id = p.seller_id
     ${where} ORDER BY p.created_at DESC LIMIT 100`,
    params
  );
  res.json({
    summary,
    payouts: rows.rows.map((r) => ({ ...view(r), sellerName: r.seller_name })),
  });
}

/** POST /payments/monetbil/payout-notify — Monetbil payout webhook (public). */
export async function monetbilPayoutNotify(req: Request, res: Response): Promise<void> {
  try {
    await reconcilePayoutNotification(req.body);
  } catch (e) {
    console.error("payout notify error:", e);
  }
  res.status(200).send("ok"); // always ack
}
