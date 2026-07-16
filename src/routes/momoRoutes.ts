import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import {
  listMomoAccounts,
  addMomoAccount,
  setDefaultMomoAccount,
  deleteMomoAccount,
} from "../controllers/momoController";

const router = Router();

// All Mobile Money account routes require authentication (any role).
router.use(requireAuth);

router.get("/momo-accounts", listMomoAccounts);
router.post("/momo-accounts", addMomoAccount);
router.patch("/momo-accounts/:id/default", setDefaultMomoAccount);
router.delete("/momo-accounts/:id", deleteMomoAccount);

export default router;
