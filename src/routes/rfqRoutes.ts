import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  createRfq,
  listRfqs,
  getRfq,
  submitQuote,
  acceptQuote,
  rejectQuote,
} from "../controllers/rfqController";

const router = Router();
router.use(requireAuth);

router.post("/", requireRole("corporate_buyer"), createRfq); // FR-10
router.get("/", listRfqs);
router.get("/:id", getRfq);

router.post("/:id/quotes", requireRole("seller"), submitQuote); // FR-11
router.post("/:rfqId/quotes/:quoteId/accept", requireRole("corporate_buyer"), acceptQuote);
router.post("/:rfqId/quotes/:quoteId/reject", requireRole("corporate_buyer"), rejectQuote);

export default router;
