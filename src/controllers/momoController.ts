import { Request, Response } from "express";
import { pool } from "../config/db";

// Mobile Money account linking. Available to EVERY authenticated user
// (individual buyer, seller, corporate buyer) so they can pay from — and, for
// sellers, receive payouts to — their MTN MoMo / Orange Money wallets.

const PROVIDERS = ["MTN MoMo", "Orange Money"];

interface MomoRow {
  id: string;
  provider: string;
  momo_number: string;
  account_name: string | null;
  is_default: boolean;
  created_at: string;
}

function mapMomo(r: MomoRow) {
  return {
    id: r.id,
    provider: r.provider,
    momoNumber: r.momo_number,
    accountName: r.account_name,
    isDefault: r.is_default,
    createdAt: r.created_at,
  };
}

/** GET /me/momo-accounts */
export async function listMomoAccounts(
  req: Request,
  res: Response
): Promise<void> {
  const result = await pool.query(
    `SELECT id, provider, momo_number, account_name, is_default, created_at
     FROM mobile_money_accounts
     WHERE user_id = $1
     ORDER BY is_default DESC, created_at ASC`,
    [req.user!.userId]
  );
  res.json({ accounts: result.rows.map(mapMomo) });
}

/** POST /me/momo-accounts  { provider, momoNumber, accountName?, isDefault? } */
export async function addMomoAccount(
  req: Request,
  res: Response
): Promise<void> {
  const { provider, momoNumber, accountName, isDefault } = req.body ?? {};

  if (!provider || !PROVIDERS.includes(provider)) {
    res
      .status(400)
      .json({ message: "provider must be 'MTN MoMo' or 'Orange Money'" });
    return;
  }
  if (!momoNumber || !String(momoNumber).trim()) {
    res.status(400).json({ message: "momoNumber is required" });
    return;
  }

  const userId = req.user!.userId;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // First linked account becomes the default automatically.
    const countRes = await client.query(
      `SELECT COUNT(*)::int AS n FROM mobile_money_accounts WHERE user_id = $1`,
      [userId]
    );
    const makeDefault = isDefault === true || countRes.rows[0].n === 0;

    if (makeDefault) {
      await client.query(
        `UPDATE mobile_money_accounts SET is_default = false WHERE user_id = $1`,
        [userId]
      );
    }

    const insert = await client.query(
      `INSERT INTO mobile_money_accounts (user_id, provider, momo_number, account_name, is_default)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, provider, momo_number, account_name, is_default, created_at`,
      [userId, provider, String(momoNumber).trim(), accountName ?? null, makeDefault]
    );

    await client.query("COMMIT");
    res.status(201).json({ account: mapMomo(insert.rows[0]) });
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err?.code === "23505") {
      res
        .status(409)
        .json({ message: "this Mobile Money number is already linked" });
      return;
    }
    console.error("addMomoAccount error:", err);
    res.status(500).json({ message: "could not link Mobile Money account" });
  } finally {
    client.release();
  }
}

/** PATCH /me/momo-accounts/:id/default */
export async function setDefaultMomoAccount(
  req: Request,
  res: Response
): Promise<void> {
  const userId = req.user!.userId;
  const { id } = req.params;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const owned = await client.query(
      `SELECT id FROM mobile_money_accounts WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    if (owned.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "account not found" });
      return;
    }
    await client.query(
      `UPDATE mobile_money_accounts SET is_default = (id = $1) WHERE user_id = $2`,
      [id, userId]
    );
    await client.query("COMMIT");
    res.json({ message: "default account updated" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("setDefaultMomoAccount error:", err);
    res.status(500).json({ message: "could not update default account" });
  } finally {
    client.release();
  }
}

/** DELETE /me/momo-accounts/:id */
export async function deleteMomoAccount(
  req: Request,
  res: Response
): Promise<void> {
  const result = await pool.query(
    `DELETE FROM mobile_money_accounts WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.user!.userId]
  );
  if (result.rowCount === 0) {
    res.status(404).json({ message: "account not found" });
    return;
  }
  res.json({ message: "account removed" });
}
