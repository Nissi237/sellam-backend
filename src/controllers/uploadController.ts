import { Request, Response } from "express";

/** POST /media — returns the public URL + kind of the uploaded file. */
export function handleUpload(req: Request, res: Response): void {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) {
    res.status(400).json({ message: "no file uploaded (field name must be 'file')" });
    return;
  }
  const kind = file.mimetype.startsWith("video") ? "video" : "image";
  const url = `${req.protocol}://${req.get("host")}/uploads/${file.filename}`;
  res.status(201).json({ url, type: kind });
}
