import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  createOrder,
  listOrders,
  getOrder,
  updateOrderStatus,
  verifyPayment,
} from "../controllers/orderController";

const router = Router();

router.use(requireAuth);

router.post("/", createOrder);
router.get("/", listOrders);
router.get("/:id", getOrder);
router.patch("/:id/status", updateOrderStatus);
router.post("/:id/verify-payment", verifyPayment); // Monetbil status poll

export default router;
