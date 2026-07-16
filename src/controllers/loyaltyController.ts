import { Request, Response } from "express";
import { pool } from "../config/db";
import { randomUUID } from "crypto";

// Loyalty balance + redemption (FR-32) and referral code info (FR-21).

/** GET /loyalty — the caller's points balance. */
export async function getLoyalty(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT points_earned, points_redeemed FROM loyalty_accounts WHERE user_id = $1`,
    [req.user!.userId]
  );
  const earned = r.rows[0]?.points_earned ?? 0;
  const redeemed = r.rows[0]?.points_redeemed ?? 0;
  res.json({ pointsEarned: earned, pointsRedeemed: redeemed, balance: earned - redeemed });
}

/** POST /loyalty/redeem { points } — spend points. */
export async function redeemLoyalty(req: Request, res: Response): Promise<void> {
  const points = Number(req.body?.points);
  if (!Number.isInteger(points) || points <= 0) {
    res.status(400).json({ message: "points must be a positive integer" });
    return;
  }
  const r = await pool.query(
    `SELECT points_earned, points_redeemed FROM loyalty_accounts WHERE user_id = $1`,
    [req.user!.userId]
  );
  const earned = r.rows[0]?.points_earned ?? 0;
  const redeemed = r.rows[0]?.points_redeemed ?? 0;
  if (earned - redeemed < points) {
    res.status(400).json({ message: "insufficient points" });
    return;
  }
  await pool.query(
    `UPDATE loyalty_accounts SET points_redeemed = points_redeemed + $1 WHERE user_id = $2`,
    [points, req.user!.userId]
  );
  res.json({ balance: earned - redeemed - points });
}

/** GET /me/referral — the caller's referral code + how many they've referred. */
export async function getReferral(req: Request, res: Response): Promise<void> {
  const uid = req.user!.userId;
  let codeRes = await pool.query(`SELECT referral_code FROM users WHERE id = $1`, [uid]);
  let code = codeRes.rows[0]?.referral_code as string | null;

  // Lazily assign a code to users created before referrals existed.
  if (!code) {
    code = randomUUID().slice(0, 8).toUpperCase();
    await pool.query(
      `UPDATE users SET referral_code = $1 WHERE id = $2 AND referral_code IS NULL`,
      [code, uid]
    );
    codeRes = await pool.query(`SELECT referral_code FROM users WHERE id = $1`, [uid]);
    code = codeRes.rows[0]?.referral_code;
  }

  const count = await pool.query(
    `SELECT COUNT(*)::int AS n FROM referrals WHERE referrer_id = $1`,
    [uid]
  );
  res.json({ code, referrals: count.rows[0].n });
}
