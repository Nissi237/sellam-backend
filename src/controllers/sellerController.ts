import { Request, Response } from "express";
import { pool } from "../config/db";

// Seller identity verification submission (FR-2): a seller uploads a national ID
// + market-stall photo; an Admin verifies before the storefront is trusted.

/** POST /sellers/me/verification { nationalIdUrl, stallPhotoUrl } */
export async function submitVerification(req: Request, res: Response): Promise<void> {
  const { nationalIdUrl, stallPhotoUrl } = req.body ?? {};
  if (!nationalIdUrl || !stallPhotoUrl) {
    res.status(400).json({ message: "nationalIdUrl and stallPhotoUrl are required" });
    return;
  }
  await pool.query(
    `UPDATE seller_profiles
     SET national_id_url = $1, stall_photo_url = $2, verification_status = 'pending'
     WHERE user_id = $3`,
    [nationalIdUrl, stallPhotoUrl, req.user!.userId]
  );
  res.json({ message: "verification submitted for Admin review", status: "pending" });
}

/** GET /sellers/me/verification — the seller's current verification state. */
export async function getVerification(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT verification_status, national_id_url, stall_photo_url
     FROM seller_profiles WHERE user_id = $1`,
    [req.user!.userId]
  );
  const row = r.rows[0] ?? {};
  res.json({
    status: row.verification_status ?? "pending",
    nationalIdUrl: row.national_id_url ?? null,
    stallPhotoUrl: row.stall_photo_url ?? null,
  });
}
