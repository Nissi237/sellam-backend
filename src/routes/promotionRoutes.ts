import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  createPromotion,
  listMyPromotions,
  deletePromotion,
} from "../controllers/promotionController";

const router = Router();
router.use(requireAuth, requireRole("seller"));

router.post("/", createPromotion); // FR-20
router.get("/mine", listMyPromotions);
router.delete("/:id", deletePromotion);

export default router;
