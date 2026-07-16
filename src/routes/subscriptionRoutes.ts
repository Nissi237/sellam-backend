import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import { getSubscription, setSubscription } from "../controllers/subscriptionController";

const router = Router();
router.use(requireAuth, requireRole("corporate_buyer"));

router.get("/", getSubscription); // FR-29
router.post("/", setSubscription);

export default router;
