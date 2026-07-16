// Seller payouts (FR-15 settlement). When an order is delivered we release the
// buyer's escrow and disburse the net proceeds to the seller's Mobile Money
// wallet, recording every disbursement in the seller_payouts ledger.
//
// Two phases:
//   recordPayout(client, order)  — runs INSIDE the delivered-order transaction;
//                                   writes the payout intent (idempotent).
//   processPayout(orderId)       — runs AFTER commit; performs the real Monetbil
//                                   disbursement (or simulates it in demo mode).
// Splitting them keeps the external network call out of the DB transaction, so a
// payout hiccup can never roll back a completed delivery.

import { randomUUID } from "crypto";
import { pool } from "../config/db";
import { isMonetbilMode, disburse, parsePayoutNotification } from "./monetbil";

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<any>;
}

/** Platform commission retained from each sale (0..1). Default 0 (seller gets all). */
function commissionRate(): number {
  const r = Number(process.env.PLATFORM_COMMISSION_RATE ?? "0");
  return Number.isFinite(r) && r >= 0 && r < 1 ? r : 0;
}

interface OrderLike {
  id: string;
  seller_id: string;
  total_amount: number | string;
}

/**
 * Record the intent to pay the seller for a delivered order. Idempotent: the
 * UNIQUE(order_id) constraint + ON CONFLICT DO NOTHING means a re-delivered or
 * retried order never creates a second payout. The seller is paid to their
 * default linked Mobile Money account; if they have none the payout is 'skipped'.
 */
export async function recordPayout(db: Queryable, order: OrderLike): Promise<void> {
  const gross = Number(order.total_amount);
  const commission = Math.round(gross * commissionRate());
  const amount = gross - commission;

  const acct = await db.query(
    `SELECT provider, momo_number FROM mobile_money_accounts
     WHERE user_id = $1 ORDER BY is_default DESC, created_at ASC LIMIT 1`,
    [order.seller_id]
  );

  if (acct.rowCount === 0) {
    await db.query(
      `INSERT INTO seller_payouts
         (order_id, seller_id, gross_amount, commission, amount, status, failure_reason)
       VALUES ($1,$2,$3,$4,$5,'skipped','seller has no linked Mobile Money account')
       ON CONFLICT (order_id) DO NOTHING`,
      [order.id, order.seller_id, gross, commission, amount]
    );
    return;
  }

  const a = acct.rows[0];
  await db.query(
    `INSERT INTO seller_payouts
       (order_id, seller_id, provider, momo_number, gross_amount, commission, amount, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')
     ON CONFLICT (order_id) DO NOTHING`,
    [order.id, order.seller_id, a.provider, a.momo_number, gross, commission, amount]
  );
}

/**
 * Perform the disbursement for a recorded payout. Safe to call repeatedly — only
 * a 'pending' payout with a destination wallet is acted on. Never throws.
 */
export async function processPayout(orderId: string): Promise<void> {
  const r = await pool.query(`SELECT * FROM seller_payouts WHERE order_id = $1`, [orderId]);
  if (r.rowCount === 0) return;
  const p = r.rows[0];
  if (p.status !== "pending" || !p.momo_number) return;

  // Demo mode: simulate a successful payout, no real money moves.
  if (!isMonetbilMode()) {
    await pool.query(
      `UPDATE seller_payouts SET status='paid', transaction_ref=$2, failure_reason=NULL, updated_at=now()
       WHERE id=$1 AND status='pending'`,
      [p.id, "DEMO-PO-" + randomUUID().slice(0, 10).toUpperCase()]
    );
    return;
  }

  try {
    const notifyBase = process.env.MONETBIL_NOTIFY_BASE;
    const out = await disburse({
      amount: Number(p.amount),
      phone: p.momo_number,
      provider: p.provider,
      ref: orderId,
      user: p.seller_id,
      notifyUrl: notifyBase ? `${notifyBase}/payments/monetbil/payout-notify` : undefined,
    });
    if (out.ok) {
      await pool.query(
        `UPDATE seller_payouts SET status='paid', transaction_ref=$2, failure_reason=NULL, updated_at=now()
         WHERE id=$1 AND status='pending'`,
        [p.id, out.transactionId ?? out.operatorTransactionId ?? null]
      );
    } else {
      await pool.query(
        `UPDATE seller_payouts SET status='failed', failure_reason=$2, updated_at=now()
         WHERE id=$1 AND status='pending'`,
        [p.id, (out.message || "disbursement rejected by provider").slice(0, 300)]
      );
    }
  } catch (e: any) {
    await pool.query(
      `UPDATE seller_payouts SET status='failed', failure_reason=$2, updated_at=now()
       WHERE id=$1 AND status='pending'`,
      [p.id, String(e?.message ?? e).slice(0, 300)]
    );
  }
}

/**
 * Retry a failed/skipped payout — refreshes the destination wallet (in case the
 * seller linked one since) and re-runs the disbursement. Returns the new status.
 */
export async function retryPayout(orderId: string): Promise<string> {
  const r = await pool.query(`SELECT * FROM seller_payouts WHERE order_id = $1`, [orderId]);
  if (r.rowCount === 0) return "not_found";
  const p = r.rows[0];
  if (p.status === "paid") return "paid";

  if (!p.momo_number || p.status === "skipped") {
    const acct = await pool.query(
      `SELECT provider, momo_number FROM mobile_money_accounts
       WHERE user_id = $1 ORDER BY is_default DESC, created_at ASC LIMIT 1`,
      [p.seller_id]
    );
    if (acct.rowCount === 0) return "no_account";
    await pool.query(
      `UPDATE seller_payouts SET provider=$2, momo_number=$3, status='pending', failure_reason=NULL, updated_at=now()
       WHERE id=$1`,
      [p.id, acct.rows[0].provider, acct.rows[0].momo_number]
    );
  } else {
    await pool.query(
      `UPDATE seller_payouts SET status='pending', failure_reason=NULL, updated_at=now() WHERE id=$1`,
      [p.id]
    );
  }

  await processPayout(orderId);
  const fresh = await pool.query(`SELECT status FROM seller_payouts WHERE order_id = $1`, [orderId]);
  return fresh.rows[0].status;
}

/**
 * Reconcile a Monetbil payout notification (async confirmation). Only finalises
 * payouts still 'pending'; a synchronously-confirmed 'paid' is left untouched.
 */
export async function reconcilePayoutNotification(body: unknown): Promise<void> {
  const n = parsePayoutNotification(body);
  if (!n.orderId || n.outcome === "unknown") return;
  if (n.outcome === "paid") {
    await pool.query(
      `UPDATE seller_payouts SET status='paid', transaction_ref=COALESCE($2, transaction_ref),
         failure_reason=NULL, updated_at=now()
       WHERE order_id=$1 AND status='pending'`,
      [n.orderId, n.transactionId ?? null]
    );
  } else {
    await pool.query(
      `UPDATE seller_payouts SET status='failed', failure_reason=$2, updated_at=now()
       WHERE order_id=$1 AND status='pending'`,
      [n.orderId, (n.message || "payout failed").slice(0, 300)]
    );
  }
}
