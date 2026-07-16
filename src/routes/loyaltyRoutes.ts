import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { getLoyalty, redeemLoyalty, getReferral } from "../controllers/loyaltyController";

const router = Router();
router.use(requireAuth);

router.get("/", getLoyalty); // FR-32
router.post("/redeem", redeemLoyalty);
router.get("/referral", getReferral); // FR-21

export default router;
