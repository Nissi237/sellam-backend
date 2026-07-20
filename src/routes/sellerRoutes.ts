import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  submitVerification,
  getVerification,
  listDeliveryAgents,
  createDeliveryAgent,
  deleteDeliveryAgent,
} from "../controllers/sellerController";

const router = Router();
router.use(requireAuth, requireRole("seller"));

router.get("/me/verification", getVerification); // FR-2
router.post("/me/verification", submitVerification);

// Seller-managed delivery agents.
router.get("/me/delivery-agents", listDeliveryAgents);
router.post("/me/delivery-agents", createDeliveryAgent);
router.delete("/me/delivery-agents/:id", deleteDeliveryAgent);

export default router;
