import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
} from "../controllers/notificationController";

const router = Router();
router.use(requireAuth);

router.get("/", listNotifications); // FR-22
router.get("/unread-count", unreadCount);
router.post("/read-all", markAllRead);
router.post("/:id/read", markRead);

export default router;
