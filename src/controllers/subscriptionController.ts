import { Request, Response } from "express";
import { pool } from "../config/db";

// Corporate subscription tiers (FR-29): Basic (free) / Pro / Enterprise.

const TIERS = ["Basic", "Pro", "Enterprise"];

function mapPlan(r: any) {
  return {
    tier: r.tier,
    status: r.status,
    startDate: r.start_date,
    renewalDate: r.renewal_date,
  };
}

/** GET /subscription — the corporate buyer's current plan (defaults to Basic). */
export async function getSubscription(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT * FROM subscription_plans WHERE corporate_buyer_id = $1`,
    [req.user!.userId]
  );
  if (r.rowCount === 0) {
    res.json({ plan: { tier: "Basic", status: "active", startDate: null, renewalDate: null } });
    return;
  }
  res.json({ plan: mapPlan(r.rows[0]) });
}

/** POST /subscription { tier } — subscribe or change tier. */
export async function setSubscription(req: Request, res: Response): Promise<void> {
  const { tier } = req.body ?? {};
  if (!TIERS.includes(tier)) {
    res.status(400).json({ message: "tier must be Basic, Pro or Enterprise" });
    return;
  }
  const r = await pool.query(
    `INSERT INTO subscription_plans (corporate_buyer_id, tier, status, start_date, renewal_date)
     VALUES ($1, $2, 'active', CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days')
     ON CONFLICT (corporate_buyer_id) DO UPDATE
     SET tier = EXCLUDED.tier, status = 'active', start_date = CURRENT_DATE,
         renewal_date = CURRENT_DATE + INTERVAL '30 days'
     RETURNING *`,
    [req.user!.userId, tier]
  );
  res.json({ plan: mapPlan(r.rows[0]) });
}
