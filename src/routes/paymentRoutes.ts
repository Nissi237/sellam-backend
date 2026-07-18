import { Router } from "express";
import { campayNotify } from "../controllers/orderController";
import { requireAuth } from "../middleware/auth";
import { listMyPayouts, retrySellerPayout, campayPayoutNotify } from "../controllers/payoutController";

const router = Router();

// Public payment webhooks (no auth — the sender is the payment provider). The
// handler re-verifies authoritatively via getTransactionStatus, so an
// unauthenticated call cannot forge a successful payment.
router.post("/campay/notify", campayNotify);
router.post("/campay/payout-notify", campayPayoutNotify);

// Seller payout ledger (auth required).
router.get("/payouts/mine", requireAuth, listMyPayouts);
router.post("/payouts/:orderId/retry", requireAuth, retrySellerPayout);

export default router;
