import { Request, Response, NextFunction } from "express";
import { verifyToken, TokenPayload } from "../utils/jwt";
import { pool } from "../config/db";

// Augment Express's Request so `req.user` is typed everywhere once requireAuth
// has run. This file is a module (it has imports), so `declare global` here
// merges into the global Express namespace rather than redefining it.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: TokenPayload;
    }
  }
}

/**
 * Verifies the Bearer JWT from the Authorization header and attaches the
 * decoded payload ({ userId, role }) to req.user. Responds 401 if the header
 * is missing/malformed or the token is invalid/expired.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res
      .status(401)
      .json({ message: "missing or malformed Authorization header" });
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  let payload: TokenPayload;
  try {
    payload = verifyToken(token);
  } catch {
    res.status(401).json({ message: "invalid or expired token" });
    return;
  }

  // Enforce account moderation: a deleted account can no longer act, and a
  // suspended one is locked out until an admin reinstates it.
  try {
    const r = await pool.query(`SELECT status FROM users WHERE id = $1`, [payload.userId]);
    if (r.rowCount === 0) {
      res.status(401).json({ message: "account no longer exists" });
      return;
    }
    if (r.rows[0].status === "suspended") {
      res.status(403).json({ message: "account suspended" });
      return;
    }
  } catch (err: any) {
    // If the moderation column hasn't been migrated yet (42703 undefined_column),
    // don't lock every authenticated user out — proceed as active. Suspension
    // enforcement starts working once `npm run db:migrate` adds users.status.
    if (err?.code === "42703") {
      console.warn(
        "requireAuth: users.status column missing — run db:migrate to enable suspension checks"
      );
    } else {
      console.error("requireAuth status check error:", err);
      res.status(500).json({ message: "authentication check failed" });
      return;
    }
  }

  req.user = payload;
  next();
}

/**
 * Guards a route to one or more roles. Must be used AFTER requireAuth so that
 * req.user is populated. Responds 401 if unauthenticated, 403 if the user's
 * role isn't in the allowed list.
 *
 *   router.get("/admin/x", requireAuth, requireRole("admin"), handler)
 */
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: "authentication required" });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ message: "forbidden: insufficient role" });
      return;
    }
    next();
  };
}
