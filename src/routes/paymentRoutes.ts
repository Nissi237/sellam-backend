import { Router } from "express";
import { monetbilNotify } from "../controllers/orderController";
import { requireAuth } from "../middleware/auth";
import { listMyPayouts, retrySellerPayout, monetbilPayoutNotify } from "../controllers/payoutController";

const router = Router();

// Public payment webhooks (no auth — the sender is the payment provider). The
// handler re-verifies authoritatively via checkPayment, so an unauthenticated
// call cannot forge a successful payment.
router.post("/monetbil/notify", monetbilNotify);
router.post("/monetbil/payout-notify", monetbilPayoutNotify);

// Seller payout ledger (auth required).
router.get("/payouts/mine", requireAuth, listMyPayouts);
router.post("/payouts/:orderId/retry", requireAuth, retrySellerPayout);

export default router;
