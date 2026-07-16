import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  listProducts,
  listMyProducts,
  getProduct,
  compareProduct,
  createProduct,
  updateProduct,
  deleteProduct,
} from "../controllers/productController";
import { sponsorProduct } from "../controllers/promotionController";
import { submitOriginClaim } from "../controllers/originController";

const router = Router();

// Public catalog (FR-6/7). Note: static/specific paths are declared before the
// ":id" param route so "/mine" isn't captured as an id.
router.get("/", listProducts);
router.get("/mine", requireAuth, requireRole("seller"), listMyProducts);
router.get("/:id", getProduct);
router.get("/:id/compare", compareProduct);

// Seller-only catalog management (FR-4).
router.post("/", requireAuth, requireRole("seller"), createProduct);
router.patch("/:id", requireAuth, requireRole("seller"), updateProduct);
router.delete("/:id", requireAuth, requireRole("seller"), deleteProduct);
router.post("/:id/sponsor", requireAuth, requireRole("seller"), sponsorProduct); // FR-30
router.post("/:id/origin-claim", requireAuth, requireRole("seller"), submitOriginClaim); // FR-41

export default router;
