import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  getEligibility,
  requestAdvance,
  listMyAdvances,
  getAdvanceLedger,
} from "../controllers/advanceController";

const router = Router();
router.use(requireAuth, requireRole("seller")); // FR-26: sellers only

router.get("/eligibility", getEligibility);
router.get("/mine", listMyAdvances);
router.get("/:id/ledger", getAdvanceLedger);
router.post("/", requestAdvance);

export default router;
