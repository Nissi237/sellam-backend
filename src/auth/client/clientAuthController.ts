import { Request, Response } from "express";
import bcrypt from "bcrypt";
import { randomUUID } from "crypto";
import { pool } from "../../config/db";
import { signToken } from "../../utils/jwt";
import { awardPoints } from "../../services/loyalty";
import { mapUser } from "../shared";

// Client-facing auth (buyers, sellers, corporate buyers, delivery agents).
// Admins do NOT authenticate here — they use the separate admin auth module.

const REFERRAL_REWARD = 50; // points to referrer and referee (FR-21)

// -----------------------------------------------------------------------------
// DEMO ONLY — in-memory OTP store (fixed code "000000"). Replace before prod
// with random time-limited codes, a real SMS gateway, and shared storage.
// -----------------------------------------------------------------------------
const otpStore = new Map<string, string>();

// Delivery agents are NOT self-registered — a seller creates them (see
// sellerController.createDeliveryAgent). Only these roles may sign up here.
const ALLOWED_ROLES = ["individual_buyer", "seller", "corporate_buyer"];

/** POST /auth/otp/request  { phone } */
export async function requestOtp(req: Request, res: Response): Promise<void> {
  const { phone } = req.body ?? {};
  if (!phone) {
    res.status(400).json({ message: "phone is required" });
    return;
  }
  otpStore.set(phone, "000000"); // DEMO
  res.json({ message: "OTP sent (demo mode: use 000000)" });
}

/** POST /auth/register — role-based client registration. */
export async function register(req: Request, res: Response): Promise<void> {
  const {
    role,
    fullName,
    phone,
    email,
    password,
    otpCode,
    marketName,
    businessName,
    businessRegNumber,
    referralCode,
  } = req.body ?? {};

  if (!role || !ALLOWED_ROLES.includes(role)) {
    res.status(400).json({
      message: "valid role is required (individual_buyer, seller, corporate_buyer)",
    });
    return;
  }
  if (!fullName) {
    res.status(400).json({ message: "fullName is required" });
    return;
  }
  if (!phone && !email) {
    res.status(400).json({ message: "phone or email is required" });
    return;
  }
  if (role === "corporate_buyer" && !businessName) {
    res.status(400).json({ message: "businessName is required for corporate_buyer" });
    return;
  }

  if (phone) {
    const stored = otpStore.get(phone);
    if (!stored || stored !== otpCode) {
      res.status(401).json({ message: "invalid or missing OTP" });
      return;
    }
  }

  let passwordHash: string | null = null;
  if (password) {
    passwordHash = await bcrypt.hash(password, 10);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const newReferralCode = randomUUID().slice(0, 8).toUpperCase();
    const userResult = await client.query(
      `INSERT INTO users (role, full_name, phone, email, password_hash, referral_code)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, role, full_name, phone, email, language_pref, created_at`,
      [role, fullName, phone ?? null, email ?? null, passwordHash, newReferralCode]
    );
    const user = userResult.rows[0];

    if (referralCode) {
      const ref = await client.query(`SELECT id FROM users WHERE referral_code = $1`, [
        String(referralCode).toUpperCase(),
      ]);
      if (ref.rowCount! > 0 && ref.rows[0].id !== user.id) {
        await client.query(
          `INSERT INTO referrals (referrer_id, referee_id, code) VALUES ($1, $2, $3)`,
          [ref.rows[0].id, user.id, String(referralCode).toUpperCase()]
        );
        await awardPoints(client, ref.rows[0].id, REFERRAL_REWARD);
        await awardPoints(client, user.id, REFERRAL_REWARD);
      }
    }

    if (role === "seller") {
      await client.query(`INSERT INTO seller_profiles (user_id, market_name) VALUES ($1, $2)`, [
        user.id,
        marketName ?? null,
      ]);
    } else if (role === "corporate_buyer") {
      await client.query(
        `INSERT INTO corporate_profiles (user_id, business_name, business_reg_number)
         VALUES ($1, $2, $3)`,
        [user.id, businessName, businessRegNumber ?? null]
      );
    }

    await client.query("COMMIT");
    if (phone) otpStore.delete(phone);

    const token = signToken({ userId: user.id, role: user.role });
    res.status(201).json({ token, user: mapUser(user) });
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err?.code === "23505") {
      res.status(409).json({ message: "account already exists" });
      return;
    }
    console.error("register error:", err);
    res.status(500).json({ message: "registration failed" });
  } finally {
    client.release();
  }
}

/** GET /auth/me — the current client's record. */
export async function me(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    res.status(401).json({ message: "authentication required" });
    return;
  }
  const result = await pool.query(
    `SELECT id, role, full_name, phone, email, language_pref, created_at
     FROM users WHERE id = $1`,
    [req.user.userId]
  );
  if (result.rowCount === 0) {
    res.status(404).json({ message: "user not found" });
    return;
  }
  res.json({ user: mapUser(result.rows[0]) });
}

/**
 * POST /auth/login
 * Body: { phone, otpCode } (primary) OR { email, password } (fallback).
 * Admins are rejected here and must use the separate admin portal.
 */
export async function login(req: Request, res: Response): Promise<void> {
  const { phone, email, password, otpCode } = req.body ?? {};

  if (!phone && !email) {
    res.status(400).json({ message: "phone or email is required" });
    return;
  }

  try {
    const lookup = phone
      ? await pool.query(
          `SELECT id, role, full_name, phone, email, password_hash FROM users WHERE phone = $1`,
          [phone]
        )
      : await pool.query(
          `SELECT id, role, full_name, phone, email, password_hash FROM users WHERE email = $1`,
          [email]
        );

    if (lookup.rowCount === 0) {
      res.status(404).json({ message: "user not found" });
      return;
    }
    const user = lookup.rows[0];

    // Admins sign in through the admin portal, not the client door.
    if (user.role === "admin") {
      res.status(403).json({ message: "please sign in through the admin portal" });
      return;
    }

    // A suspended account cannot sign in until an admin reinstates it. Best-effort:
    // if users.status hasn't been migrated yet (42703), skip the check rather than
    // block every login.
    try {
      const s = await pool.query(`SELECT status FROM users WHERE id = $1`, [user.id]);
      if (s.rows[0]?.status === "suspended") {
        res.status(403).json({ message: "this account has been suspended" });
        return;
      }
    } catch (e: any) {
      if (e?.code !== "42703") throw e;
    }

    if (phone) {
      const stored = otpStore.get(phone);
      if (!stored || stored !== otpCode) {
        res.status(401).json({ message: "invalid or missing OTP" });
        return;
      }
      otpStore.delete(phone);
    } else {
      if (!password || !user.password_hash) {
        res.status(401).json({ message: "invalid credentials" });
        return;
      }
      const ok = await bcrypt.compare(password, user.password_hash);
      if (!ok) {
        res.status(401).json({ message: "invalid credentials" });
        return;
      }
    }

    const token = signToken({ userId: user.id, role: user.role });
    res.json({ token, user: mapUser(user) });
  } catch (err) {
    console.error("login error:", err);
    res.status(500).json({ message: "login failed" });
  }
}
