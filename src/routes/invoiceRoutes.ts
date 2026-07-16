import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { listInvoices, payInvoice } from "../controllers/invoiceController";

const router = Router();
router.use(requireAuth);

router.get("/", listInvoices);
router.post("/:id/pay", payInvoice);

export default router;
