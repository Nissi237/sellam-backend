import { Router } from "express";
import { adminLogin, adminMe } from "./adminAuthController";
import { requireAuth, requireRole } from "../../middleware/auth";

// Admin authentication — separate from the client app. Mounted at /admin/auth.
const router = Router();

router.post("/login", adminLogin);
router.get("/me", requireAuth, requireRole("admin"), adminMe);

export default router;
