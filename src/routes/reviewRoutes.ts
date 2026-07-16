import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  createReview,
  listReviews,
  respondReview,
  disputeReview,
} from "../controllers/reviewController";

const router = Router();

router.get("/", listReviews); // public (published only)
router.post("/", requireAuth, createReview); // FR-37/38/39
router.post("/:id/response", requireAuth, requireRole("seller"), respondReview); // FR-40
router.post("/:id/dispute", requireAuth, requireRole("seller"), disputeReview); // FR-40

export default router;
