import { Request, Response } from "express";
import { pool } from "../config/db";
import { randomUUID } from "crypto";

// Embedded finance (FR-26): eligible sellers request a short-term working-
// capital advance, disbursed via a partner MFI (demo), repaid automatically
// from future sales. All money movements are logged to the append-only
// advance_ledger (NFR-11).

const MIN_TRUST = 3.5; // trust score threshold
const MIN_SALES = 20000; // FCFA of completed sales required
const ADVANCE_CAP_RATE = 0.5; // max advance = 50% of completed sales

interface Eligibility {
  eligible: boolean;
  reason: string;
  trustScore: number;
  salesTotal: number;
  maxAmount: number;
  minTrust: number;
}

async function computeEligibility(sellerId: string): Promise<Eligibility> {
  const trust = await pool.query(
    `SELECT COALESCE(trust_score, 0) AS ts FROM seller_profiles WHERE user_id = $1`,
    [sellerId]
  );
  const trustScore = Number(trust.rows[0]?.ts ?? 0);

  const sales = await pool.query(
    `SELECT COALESCE(SUM(total_amount), 0) AS s FROM orders WHERE seller_id = $1 AND status = 'delivered'`,
    [sellerId]
  );
  const salesTotal = Number(sales.rows[0].s);

  const active = await pool.query(
    `SELECT id FROM micro_advances WHERE seller_id = $1 AND status IN ('active', 'requested')`,
    [sellerId]
  );
  const hasActive = active.rowCount! > 0;
  const maxAmount = Math.floor(salesTotal * ADVANCE_CAP_RATE);

  let reason = "";
  if (hasActive) reason = "Vous avez déjà une avance en cours.";
  else if (trustScore < MIN_TRUST) reason = `Score de confiance insuffisant (minimum ${MIN_TRUST}/5).`;
  else if (salesTotal < MIN_SALES) reason = "Historique de ventes insuffisant.";

  const eligible = !hasActive && trustScore >= MIN_TRUST && salesTotal >= MIN_SALES && maxAmount > 0;
  return { eligible, reason, trustScore, salesTotal, maxAmount, minTrust: MIN_TRUST };
}

/** GET /advances/eligibility */
export async function getEligibility(req: Request, res: Response): Promise<void> {
  res.json(await computeEligibility(req.user!.userId));
}

function mapAdvance(a: any) {
  return {
    id: a.id,
    amount: Number(a.amount),
    repaymentRate: Number(a.repayment_rate),
    outstandingBalance: Number(a.outstanding_balance),
    status: a.status,
    partnerMfiRef: a.partner_mfi_ref,
    disbursedDate: a.disbursed_date,
    createdAt: a.created_at,
  };
}

/** POST /advances { amount, repaymentRate } — request + demo disbursement. */
export async function requestAdvance(req: Request, res: Response): Promise<void> {
  const sellerId = req.user!.userId;
  const amount = Number(req.body?.amount);
  const repaymentRate = Number(req.body?.repaymentRate);

  if (!amount || amount <= 0) {
    res.status(400).json({ message: "amount must be positive" });
    return;
  }
  if (!repaymentRate || repaymentRate < 1 || repaymentRate > 50) {
    res.status(400).json({ message: "repaymentRate must be between 1 and 50 (%)" });
    return;
  }

  const elig = await computeEligibility(sellerId);
  if (!elig.eligible) {
    res.status(403).json({ message: elig.reason || "not eligible for an advance" });
    return;
  }
  if (amount > elig.maxAmount) {
    res.status(400).json({ message: `amount exceeds your limit of ${elig.maxAmount} FCFA` });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Demo: the partner MFI/Mobile Money provider approves + disburses instantly.
    const mfiRef = "MFI-DEMO-" + randomUUID().slice(0, 8).toUpperCase();
    const adv = await client.query(
      `INSERT INTO micro_advances
         (seller_id, amount, repayment_rate, outstanding_balance, status, partner_mfi_ref, disbursed_date)
       VALUES ($1, $2, $3, $2, 'active', $4, now())
       RETURNING *`,
      [sellerId, amount, repaymentRate, mfiRef]
    );
    const advance = adv.rows[0];
    await client.query(
      `INSERT INTO advance_ledger (advance_id, seller_id, entry_type, amount, balance_after)
       VALUES ($1, $2, 'disbursement', $3, $3)`,
      [advance.id, sellerId, amount]
    );
    await client.query("COMMIT");
    res.status(201).json({ advance: mapAdvance(advance) });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("requestAdvance error:", err);
    res.status(500).json({ message: "could not process advance" });
  } finally {
    client.release();
  }
}

/** GET /advances/mine — the seller's advances. */
export async function listMyAdvances(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT * FROM micro_advances WHERE seller_id = $1 ORDER BY created_at DESC`,
    [req.user!.userId]
  );
  res.json({ advances: r.rows.map(mapAdvance) });
}

/** GET /advances/:id/ledger — the immutable ledger for an advance. */
export async function getAdvanceLedger(req: Request, res: Response): Promise<void> {
  const owned = await pool.query(
    `SELECT id FROM micro_advances WHERE id = $1 AND seller_id = $2`,
    [req.params.id, req.user!.userId]
  );
  if (owned.rowCount === 0) {
    res.status(404).json({ message: "advance not found" });
    return;
  }
  const r = await pool.query(
    `SELECT id, entry_type, amount, order_id, balance_after, created_at
     FROM advance_ledger WHERE advance_id = $1 ORDER BY created_at ASC`,
    [req.params.id]
  );
  res.json({
    ledger: r.rows.map((e) => ({
      id: e.id,
      entryType: e.entry_type,
      amount: Number(e.amount),
      orderId: e.order_id,
      balanceAfter: Number(e.balance_after),
      createdAt: e.created_at,
    })),
  });
}
