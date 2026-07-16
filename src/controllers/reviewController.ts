import { Request, Response } from "express";
import { pool } from "../config/db";

// Reviews & seller trust (FR-18/19) + content integrity (FR-37/38/39/40).
// Only published reviews count toward trust and public listings.

const LOW_RATING = 2; // ratings <= this need evidence (FR-38)
const BURST_WINDOW = "24 hours";
const BURST_THRESHOLD = 3; // >=3 low reviews on a seller in the window -> hold (FR-39)

/** Recompute a seller's trust score from PUBLISHED reviews only (FR-19/39). */
async function recomputeTrustScore(sellerId: string): Promise<void> {
  await pool.query(
    `UPDATE seller_profiles
     SET trust_score = COALESCE(
       (SELECT ROUND(AVG(rating)::numeric, 1) FROM reviews
        WHERE seller_id = $1 AND status = 'published'), 0)
     WHERE user_id = $1`,
    [sellerId]
  );
}

function mapReview(r: any, evidence: string[] = []) {
  return {
    id: r.id,
    orderId: r.order_id,
    productId: r.product_id,
    sellerId: r.seller_id,
    buyerId: r.buyer_id,
    buyerName: r.buyer_name,
    rating: r.rating,
    comment: r.comment,
    status: r.status,
    sellerResponse: r.seller_response,
    evidence,
    createdAt: r.created_at,
  };
}

/**
 * POST /reviews { orderId, productId?, rating, comment?, evidencePhotos?, authenticityConcern? }
 * FR-37 verified purchase, FR-38 evidence for low/authenticity reviews,
 * FR-39 anomaly-burst hold.
 */
export async function createReview(req: Request, res: Response): Promise<void> {
  const { orderId, productId, rating, comment, evidencePhotos, authenticityConcern } = req.body ?? {};
  const buyerId = req.user!.userId;

  if (!orderId) {
    res.status(400).json({ message: "orderId is required" });
    return;
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    res.status(400).json({ message: "rating must be an integer 1–5" });
    return;
  }

  const photos: string[] = Array.isArray(evidencePhotos)
    ? evidencePhotos.filter((p) => typeof p === "string" && p.trim())
    : [];

  // FR-38: low-star or authenticity-alleging reviews must include a photo.
  if ((rating <= LOW_RATING || authenticityConcern) && photos.length === 0) {
    res.status(400).json({
      message: "une photo justificative est requise pour un avis négatif ou contestant l'authenticité",
    });
    return;
  }

  const orderRes = await pool.query(
    `SELECT id, buyer_id, seller_id, status FROM orders WHERE id = $1`,
    [orderId]
  );
  if (orderRes.rowCount === 0) {
    res.status(404).json({ message: "order not found" });
    return;
  }
  const order = orderRes.rows[0];
  if (order.buyer_id !== buyerId) {
    res.status(403).json({ message: "you can only review your own orders" });
    return;
  }
  if (order.status !== "delivered") {
    res.status(400).json({ message: "you can only review a delivered order (verified purchase)" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // FR-39: detect a burst of recent low reviews on this seller.
    let held = false;
    if (rating <= LOW_RATING) {
      const burst = await client.query(
        `SELECT COUNT(*)::int AS n FROM reviews
         WHERE seller_id = $1 AND rating <= $2 AND created_at > now() - INTERVAL '${BURST_WINDOW}'`,
        [order.seller_id, LOW_RATING]
      );
      if (burst.rows[0].n + 1 >= BURST_THRESHOLD) held = true;
    }

    const ins = await client.query(
      `INSERT INTO reviews (order_id, product_id, seller_id, buyer_id, rating, comment, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [orderId, productId ?? null, order.seller_id, buyerId, rating, comment ?? null,
       held ? "held" : "published"]
    );
    const review = ins.rows[0];

    for (const url of photos) {
      await client.query(
        `INSERT INTO review_evidence (review_id, photo_url) VALUES ($1, $2)`,
        [review.id, url.trim()]
      );
    }

    if (held) {
      await client.query(
        `INSERT INTO review_moderation_flags (review_id, flag_reason) VALUES ($1, 'negative_burst')`,
        [review.id]
      );
    }

    await client.query("COMMIT");
    await recomputeTrustScore(order.seller_id);
    res.status(201).json({ review: mapReview(review, photos), held });
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err?.code === "23505") {
      res.status(409).json({ message: "you already reviewed this order" });
      return;
    }
    console.error("createReview error:", err);
    res.status(500).json({ message: "could not submit review" });
  } finally {
    client.release();
  }
}

/** GET /reviews?productId=&sellerId= — PUBLISHED reviews only. */
export async function listReviews(req: Request, res: Response): Promise<void> {
  const { productId, sellerId } = req.query;
  const conds: string[] = ["r.status = 'published'"];
  const params: any[] = [];
  if (productId) {
    params.push(productId);
    conds.push(`r.product_id = $${params.length}`);
  }
  if (sellerId) {
    params.push(sellerId);
    conds.push(`r.seller_id = $${params.length}`);
  }
  if (params.length === 0) {
    res.status(400).json({ message: "productId or sellerId is required" });
    return;
  }

  const result = await pool.query(
    `SELECT r.*, b.full_name AS buyer_name,
            COALESCE(ARRAY_AGG(e.photo_url) FILTER (WHERE e.photo_url IS NOT NULL), '{}') AS evidence
     FROM reviews r
     JOIN users b ON b.id = r.buyer_id
     LEFT JOIN review_evidence e ON e.review_id = r.id
     WHERE ${conds.join(" AND ")}
     GROUP BY r.id, b.full_name
     ORDER BY r.created_at DESC`,
    params
  );
  res.json({ reviews: result.rows.map((r) => mapReview(r, r.evidence ?? [])) });
}

/** POST /reviews/:id/response { response } — seller's public reply (FR-40). */
export async function respondReview(req: Request, res: Response): Promise<void> {
  const { response } = req.body ?? {};
  if (!response || !String(response).trim()) {
    res.status(400).json({ message: "response is required" });
    return;
  }
  const r = await pool.query(
    `UPDATE reviews SET seller_response = $1, seller_response_at = now()
     WHERE id = $2 AND seller_id = $3 RETURNING id`,
    [String(response).trim(), req.params.id, req.user!.userId]
  );
  if (r.rowCount === 0) {
    res.status(404).json({ message: "review not found" });
    return;
  }
  res.json({ message: "response published" });
}

/** POST /reviews/:id/dispute { reason } — seller flags a review for Admin (FR-40). */
export async function disputeReview(req: Request, res: Response): Promise<void> {
  const owned = await pool.query(
    `SELECT id FROM reviews WHERE id = $1 AND seller_id = $2`,
    [req.params.id, req.user!.userId]
  );
  if (owned.rowCount === 0) {
    res.status(404).json({ message: "review not found" });
    return;
  }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 50);
  await pool.query(
    `INSERT INTO review_moderation_flags (review_id, flag_reason)
     VALUES ($1, $2)`,
    [req.params.id, `seller_dispute${reason ? ": " + reason : ""}`.slice(0, 60)]
  );
  res.json({ message: "dispute submitted to Admin" });
}
