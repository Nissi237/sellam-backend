import { Request, Response } from "express";
import bcrypt from "bcrypt";
import { pool } from "../../config/db";
import { signToken } from "../../utils/jwt";
import { mapUser } from "../shared";

// Admin authentication — a separate door from the client app. Admins sign in
// with email + password only (no phone/OTP self-service) and every account here
// must have role = 'admin'.

/** POST /admin/auth/login  { email, password } */
export async function adminLogin(req: Request, res: Response): Promise<void> {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ message: "email and password are required" });
    return;
  }

  try {
    const lookup = await pool.query(
      `SELECT id, role, full_name, phone, email, language_pref, created_at, password_hash
       FROM users WHERE email = $1`,
      [email]
    );

    // Same 401 whether the account is missing, not an admin, or the password is
    // wrong — don't reveal which admin emails exist.
    const user = lookup.rows[0];
    const validAdmin =
      user && user.role === "admin" && user.password_hash
        ? await bcrypt.compare(password, user.password_hash)
        : false;
    if (!validAdmin) {
      res.status(401).json({ message: "invalid admin credentials" });
      return;
    }

    const token = signToken({ userId: user.id, role: user.role });
    res.json({ token, user: mapUser(user) });
  } catch (err) {
    console.error("adminLogin error:", err);
    res.status(500).json({ message: "login failed" });
  }
}

/** GET /admin/auth/me — current admin's record (requireAuth + admin role upstream). */
export async function adminMe(req: Request, res: Response): Promise<void> {
  const result = await pool.query(
    `SELECT id, role, full_name, phone, email, language_pref, created_at
     FROM users WHERE id = $1`,
    [req.user!.userId]
  );
  if (result.rowCount === 0) {
    res.status(404).json({ message: "admin not found" });
    return;
  }
  res.json({ user: mapUser(result.rows[0]) });
}
