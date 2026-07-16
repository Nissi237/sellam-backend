import { Request, Response, NextFunction } from "express";
import { verifyToken, TokenPayload } from "../utils/jwt";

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
export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res
      .status(401)
      .json({ message: "missing or malformed Authorization header" });
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    res.status(401).json({ message: "invalid or expired token" });
  }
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
