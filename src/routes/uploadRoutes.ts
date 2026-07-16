import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { upload } from "../middleware/upload";
import { handleUpload } from "../controllers/uploadController";

const router = Router();

// POST /media  (multipart, field "file") — any authenticated user can upload
// product photos/videos and proof-of-ownership media.
router.post(
  "/",
  requireAuth,
  (req, res, next) => {
    upload.single("file")(req, res, (err) => {
      if (err) {
        res.status(400).json({ message: (err as Error).message || "upload failed" });
        return;
      }
      next();
    });
  },
  handleUpload
);

export default router;
