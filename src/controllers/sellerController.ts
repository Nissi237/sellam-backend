import { Request, Response } from "express";
import { randomUUID } from "crypto";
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

// -----------------------------------------------------------------------------
// Seller-managed delivery agents. The app has no delivery workforce of its own,
// so a seller creates their own agents (a login account, name + phone) and
// assigns them to their own orders. Agents log in via phone+OTP like any client.
// -----------------------------------------------------------------------------

/** GET /sellers/me/delivery-agents — the seller's agents + their active jobs. */
export async function listDeliveryAgents(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const r = await pool.query(
    `SELECT u.id, u.full_name, u.phone,
            COUNT(o.id) FILTER (WHERE o.status = 'out_for_delivery') AS active_jobs
     FROM delivery_agent_profiles p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN orders o ON o.delivery_agent_id = u.id
     WHERE p.owner_seller_id = $1
     GROUP BY u.id, u.full_name, u.phone
     ORDER BY u.full_name`,
    [me]
  );
  res.json({
    agents: r.rows.map((a) => ({
      id: a.id,
      fullName: a.full_name,
      phone: a.phone,
      activeJobs: Number(a.active_jobs),
    })),
  });
}

/** POST /sellers/me/delivery-agents { fullName, phone } — create an owned agent. */
export async function createDeliveryAgent(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const { fullName, phone } = req.body ?? {};
  if (!fullName || !phone) {
    res.status(400).json({ message: "fullName and phone are required" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const referralCode = randomUUID().slice(0, 8).toUpperCase();
    const userRes = await client.query(
      `INSERT INTO users (role, full_name, phone, referral_code)
       VALUES ('delivery_agent', $1, $2, $3)
       RETURNING id, full_name, phone`,
      [fullName, phone, referralCode]
    );
    const agent = userRes.rows[0];
    await client.query(
      `INSERT INTO delivery_agent_profiles (user_id, owner_seller_id) VALUES ($1, $2)`,
      [agent.id, me]
    );
    await client.query("COMMIT");
    res.status(201).json({
      agent: { id: agent.id, fullName: agent.full_name, phone: agent.phone, activeJobs: 0 },
    });
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err?.code === "23505") {
      res.status(409).json({ message: "an account with this phone already exists" });
      return;
    }
    console.error("createDeliveryAgent error:", err);
    res.status(500).json({ message: "could not create delivery agent" });
  } finally {
    client.release();
  }
}

/** DELETE /sellers/me/delivery-agents/:id — remove one of the seller's agents. */
export async function deleteDeliveryAgent(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  // Only delete an agent this seller owns; deleting the user cascades the profile.
  const owned = await pool.query(
    `SELECT 1 FROM delivery_agent_profiles WHERE user_id = $1 AND owner_seller_id = $2`,
    [req.params.id, me]
  );
  if (owned.rowCount === 0) {
    res.status(404).json({ message: "agent not found" });
    return;
  }
  await pool.query(`DELETE FROM users WHERE id = $1`, [req.params.id]);
  res.json({ message: "agent removed" });
}
