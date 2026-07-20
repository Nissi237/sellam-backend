import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  createOrder,
  listOrders,
  getOrder,
  updateOrderStatus,
  verifyPayment,
  assignAgent,
} from "../controllers/orderController";

const router = Router();

router.use(requireAuth);

router.post("/", createOrder);
router.get("/", listOrders);
router.get("/:id", getOrder);
router.patch("/:id/status", updateOrderStatus);
router.post("/:id/assign-agent", assignAgent); // seller assigns their own agent
router.post("/:id/verify-payment", verifyPayment); // CamPay status poll

export default router;
