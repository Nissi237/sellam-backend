import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  listFlaggedReviews,
  resolveReview,
  listOriginDocs,
  verifyOriginDoc,
  listDuplicateImages,
  resolveDuplicateImage,
  listPendingSellers,
  verifySeller,
  getAccountActivity,
  suspendAccount,
  reinstateAccount,
  deleteAccount,
} from "./adminController";
import { marketInsights, adminAccounts, adminProgression } from "../controllers/analyticsController";
import { adminPayoutSummary, retrySellerPayout } from "../controllers/payoutController";

const router = Router();
router.use(requireAuth, requireRole("admin"));

// Seller verification (FR-2/23)
router.get("/sellers", listPendingSellers);
router.post("/sellers/:userId/verify", verifySeller);

// Aggregated market insights (FR-31)
router.get("/insights", marketInsights);

// Dashboard: all accounts + platform progression
router.get("/accounts", adminAccounts);
router.get("/progression", adminProgression);

// Account control: activity review + suspend / reinstate / delete
router.get("/accounts/:id/activity", getAccountActivity);
router.post("/accounts/:id/suspend", suspendAccount);
router.post("/accounts/:id/reinstate", reinstateAccount);
router.delete("/accounts/:id", deleteAccount);

// Review moderation (FR-39/40)
router.get("/reviews", listFlaggedReviews);
router.post("/reviews/:id/resolve", resolveReview);

// Origin/authenticity documents (FR-42)
router.get("/origin-documents", listOriginDocs);
router.post("/origin-documents/:id/verify", verifyOriginDoc);

// Duplicate imagery (FR-43)
router.get("/duplicate-images", listDuplicateImages);
router.post("/products/:id/image-resolve", resolveDuplicateImage);

// Seller payouts overview (FR-15 settlement) — retry reuses the shared handler
// (admins are authorised inside it).
router.get("/payouts", adminPayoutSummary);
router.post("/payouts/:orderId/retry", retrySellerPayout);

export default router;
