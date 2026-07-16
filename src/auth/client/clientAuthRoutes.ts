import { Router } from "express";
import { requestOtp, register, login, me } from "./clientAuthController";
import { requireAuth } from "../../middleware/auth";

// Client authentication (buyers, sellers, corporate buyers, delivery agents).
// Mounted at /auth.
const router = Router();

router.post("/otp/request", requestOtp);
router.post("/register", register);
router.post("/login", login);
router.get("/me", requireAuth, me);

export default router;
