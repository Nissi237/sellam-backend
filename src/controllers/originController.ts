import { Request, Response } from "express";
import { pool } from "../config/db";

// Product origin/authenticity claims (FR-41). A claim is only shown publicly
// once Admin has reviewed the supporting document (FR-42). The system never
// asserts "authentic"/"fake" — only the documentation-review status (FR-44).

/** POST /products/:id/origin-claim { claim, documentType, fileUrl } (seller). */
export async function submitOriginClaim(req: Request, res: Response): Promise<void> {
  const { claim, documentType, fileUrl } = req.body ?? {};
  if (!claim || !String(claim).trim()) {
    res.status(400).json({ message: "claim is required" });
    return;
  }
  if (!fileUrl) {
    res.status(400).json({ message: "a supporting document (fileUrl) is required before the claim can be shown" });
    return;
  }

  const owned = await pool.query(
    `SELECT id FROM products WHERE id = $1 AND seller_id = $2`,
    [req.params.id, req.user!.userId]
  );
  if (owned.rowCount === 0) {
    res.status(403).json({ message: "not your product" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE products SET origin_claim = $1, origin_status = 'pending' WHERE id = $2`,
      [String(claim).trim(), req.params.id]
    );
    await client.query(
      `INSERT INTO origin_documents (product_id, seller_id, claim, document_type, file_url)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.params.id, req.user!.userId, String(claim).trim(), documentType ?? null, fileUrl]
    );
    await client.query("COMMIT");
    res.status(201).json({ message: "claim submitted for Admin review", originStatus: "pending" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("submitOriginClaim error:", err);
    res.status(500).json({ message: "could not submit claim" });
  } finally {
    client.release();
  }
}
