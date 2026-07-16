import { createHash } from "crypto";
import { pool } from "../config/db";

// Duplicate-image detection (FR-43). Content hash (SHA-256 of the fetched image
// bytes) with a normalized-URL fallback; a perceptual hash (sharp/pHash) is a
// future upgrade (native binary unavailable here).
//
// POLICY: reusing the same product image is legitimate on a marketplace — many
// sellers offer the identical item. So a duplicate is NOT treated as fraud and
// the listing is never blocked. Instead, if the seller has not attached proof of
// ownership, the listing is marked 'proof_required' (a soft prompt); once proof
// is provided it is 'cleared'. Admins can still act via the duplicate view.

interface HashResult {
  hash: string;
  type: "content" | "url";
}

async function computeImageHash(url: string): Promise<HashResult> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 0) {
        return { hash: createHash("sha256").update(buf).digest("hex").slice(0, 64), type: "content" };
      }
    }
  } catch {
    /* fall through to URL hash */
  }
  const norm = url.split("?")[0].trim().toLowerCase();
  return { hash: createHash("sha256").update(norm).digest("hex").slice(0, 64), type: "url" };
}

/**
 * Index a product's image hash. If the same image already exists under a
 * different seller, the listing is allowed but marked 'proof_required' unless the
 * seller attached proof of ownership (then 'cleared'). Never blocks the listing.
 */
export async function indexProductImage(
  productId: string,
  sellerId: string,
  url: string | null | undefined,
  hasOwnershipProof = false
): Promise<{ duplicate: boolean; matchedProductId?: string; proofRequired: boolean }> {
  if (!url) return { duplicate: false, proofRequired: false };

  const { hash, type } = await computeImageHash(url);

  const dup = await pool.query(
    `SELECT product_id FROM image_hash_index
     WHERE image_hash = $1 AND hash_type = $2 AND seller_id <> $3
     ORDER BY first_seen_at ASC LIMIT 1`,
    [hash, type, sellerId]
  );

  await pool.query(
    `INSERT INTO image_hash_index (product_id, seller_id, image_hash, hash_type)
     VALUES ($1, $2, $3, $4)`,
    [productId, sellerId, hash, type]
  );

  if (dup.rowCount! > 0) {
    const matched = dup.rows[0].product_id;
    const status = hasOwnershipProof ? "cleared" : "proof_required";
    await pool.query(
      `UPDATE products SET image_flag_status = $1, image_dup_of = $2 WHERE id = $3`,
      [status, matched, productId]
    );
    return { duplicate: true, matchedProductId: matched, proofRequired: !hasOwnershipProof };
  }
  return { duplicate: false, proofRequired: false };
}
