import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { listContracts, runContractCycle } from "../controllers/invoiceController";

const router = Router();
router.use(requireAuth);

router.get("/", listContracts);
router.post("/:id/run", runContractCycle); // FR-12 generate next cycle

export default router;
