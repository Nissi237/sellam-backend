import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import { sellerAnalytics, sellerDashboard, corporateAnalytics } from "../controllers/analyticsController";

const router = Router();
router.use(requireAuth);

router.get("/seller", requireRole("seller"), sellerAnalytics); // FR-24
router.get("/seller/dashboard", requireRole("seller"), sellerDashboard); // dashboard time series
router.get("/corporate", requireRole("corporate_buyer"), corporateAnalytics); // FR-25

export default router;
