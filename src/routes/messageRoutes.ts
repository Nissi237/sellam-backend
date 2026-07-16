import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  sendMessage,
  listMessages,
  listConversations,
} from "../controllers/messageController";

const router = Router();
router.use(requireAuth);

router.get("/conversations", listConversations);
router.get("/", listMessages);
router.post("/", sendMessage);

export default router;
