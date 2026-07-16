import multer from "multer";
import { randomUUID } from "crypto";
import path from "path";
import fs from "fs";

// Local disk storage for uploaded media (images + videos). For production this
// would move to object storage (S3 / Cloudinary); the /media endpoint contract
// stays the same. Files are served read-only from /uploads.
//
// On serverless (Vercel) the project directory is READ-ONLY and only /tmp is
// writable, so we target /tmp there. Note that /tmp is per-instance and
// ephemeral: uploads survive the request but not a cold start. Object storage
// is the fix when uploads need to persist.
export const UPLOAD_DIR = process.env.VERCEL
  ? "/tmp/uploads"
  : path.join(process.cwd(), "uploads");

try {
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
} catch (err) {
  // Never crash the process at import time over a read-only FS.
  console.warn(`upload: could not create ${UPLOAD_DIR}:`, (err as Error).message);
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().slice(0, 12);
    cb(null, `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 60 * 1024 * 1024 }, // 60 MB (accommodates short videos)
  fileFilter: (_req, file, cb) => {
    if (/^(image|video)\//.test(file.mimetype)) cb(null, true);
    else cb(new Error("only image and video files are allowed"));
  },
});
