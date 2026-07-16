import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  listAvailable,
  claimDelivery,
  postLocation,
  markDelivered,
  getTracking,
} from "../controllers/deliveryController";

const router = Router();
router.use(requireAuth);

// Rider-only actions (FR-27/34).
router.get("/available", requireRole("delivery_agent"), listAvailable);
router.post("/:orderId/claim", requireRole("delivery_agent"), claimDelivery);
router.post("/:orderId/location", requireRole("delivery_agent"), postLocation);
router.post("/:orderId/delivered", requireRole("delivery_agent"), markDelivered);

// Buyer/seller/agent map state (FR-33/35).
router.get("/:orderId/tracking", getTracking);

export default router;
