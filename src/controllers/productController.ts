import { Request, Response } from "express";
import { pool } from "../config/db";
import { notifyNewProduct } from "../services/notifications";
import { indexProductImage } from "../services/imageHash";

// Catalog / product management (FR-4 create-edit-deactivate, FR-5 bulk price
// tiers, FR-6 search & filter, FR-7 price comparison).

// The SELECT that also computes seller info + review aggregates, shared by all
// read endpoints. Returns snake_case columns mapped to camelCase by mapProduct.
const PRODUCT_SELECT = `
  SELECT p.id, p.seller_id, p.name, p.category, p.unit, p.price,
         p.bulk_price_tiers, p.quantity_available, p.harvest_date,
         p.quality_grade, p.photo_url, p.video_url, p.ownership_proof_url,
         p.description, p.market,
         p.is_active, p.created_at,
         p.origin_claim, p.origin_status, p.image_flag_status,
         (p.is_sponsored AND p.sponsored_until > now()) AS sponsored_active,
         promo.promo_price,
         u.full_name AS seller_name,
         (sp.verification_status = 'verified') AS seller_verified,
         sp.trust_score AS seller_trust_score,
         COALESCE(r.avg_rating, 0) AS average_rating,
         COALESCE(r.review_count, 0) AS review_count
  FROM products p
  JOIN users u ON u.id = p.seller_id
  LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
  LEFT JOIN LATERAL (
    SELECT MIN(CASE WHEN pr.discount_type = 'percent'
                    THEN p.price * (1 - pr.value / 100.0)
                    ELSE GREATEST(0, p.price - pr.value) END) AS promo_price
    FROM promotions pr
    WHERE pr.product_id = p.id
      AND pr.start_date <= CURRENT_DATE AND pr.end_date >= CURRENT_DATE
  ) promo ON true
  LEFT JOIN (
    SELECT product_id,
           ROUND(AVG(rating)::numeric, 2) AS avg_rating,
           COUNT(*) AS review_count
    FROM reviews
    WHERE status = 'published'
    GROUP BY product_id
  ) r ON r.product_id = p.id
`;

function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

function mapProduct(r: any) {
  const price = num(r.price);
  const promoPrice =
    r.promo_price != null ? Math.round(Number(r.promo_price)) : null;
  return {
    id: r.id,
    sellerId: r.seller_id,
    name: r.name,
    category: r.category,
    unit: r.unit,
    price,
    promoPrice, // FR-20 active-promotion price, if any
    effectivePrice: promoPrice ?? price,
    sponsored: r.sponsored_active ?? false, // FR-30
    bulkPriceTiers: r.bulk_price_tiers ?? [],
    quantityAvailable: num(r.quantity_available),
    harvestDate: r.harvest_date,
    qualityGrade: r.quality_grade,
    photoUrl: r.photo_url,
    videoUrl: r.video_url,
    ownershipProofUrl: r.ownership_proof_url,
    description: r.description,
    market: r.market,
    isActive: r.is_active,
    createdAt: r.created_at,
    // Origin claim shown only once Admin-verified (FR-41/42/44).
    originStatus: r.origin_status,
    originClaim: r.origin_status === "verified" ? r.origin_claim : null,
    imageFlagged: r.image_flag_status === "pending" || r.image_flag_status === "removed",
    // Duplicate image is allowed; seller is just asked to attach proof of ownership.
    needsOwnershipProof: r.image_flag_status === "proof_required",
    sellerName: r.seller_name,
    sellerVerified: r.seller_verified ?? false,
    sellerTrustScore: num(r.seller_trust_score),
    averageRating: num(r.average_rating),
    reviewCount: Number(r.review_count ?? 0),
  };
}

/**
 * GET /products — public catalog with filters (FR-6).
 * Query: q, category, market, minPrice, maxPrice, minRating, sellerId, sort
 *   sort = price_asc | price_desc | rating | recent (default)
 */
export async function listProducts(req: Request, res: Response): Promise<void> {
  const { q, category, market, minPrice, maxPrice, minRating, sellerId, sort } =
    req.query;

  const conds: string[] = ["p.is_active = true"];
  const params: any[] = [];

  if (q) {
    params.push(`%${q}%`);
    conds.push(`p.name ILIKE $${params.length}`);
  }
  if (category) {
    params.push(category);
    conds.push(`p.category = $${params.length}`);
  }
  if (market) {
    params.push(market);
    conds.push(`p.market = $${params.length}`);
  }
  if (minPrice) {
    params.push(Number(minPrice));
    conds.push(`p.price >= $${params.length}`);
  }
  if (maxPrice) {
    params.push(Number(maxPrice));
    conds.push(`p.price <= $${params.length}`);
  }
  if (sellerId) {
    params.push(sellerId);
    conds.push(`p.seller_id = $${params.length}`);
  }

  let having = "";
  if (minRating) {
    params.push(Number(minRating));
    having = `WHERE average_rating >= $${params.length}`;
  }

  const orderBy =
    sort === "price_asc"
      ? "price ASC"
      : sort === "price_desc"
      ? "price DESC"
      : sort === "rating"
      ? "average_rating DESC"
      : "created_at DESC";

  // Wrap so we can filter on the computed average_rating alias.
  // Sponsored listings surface first (FR-30), then the requested sort.
  const sql = `
    SELECT * FROM (
      ${PRODUCT_SELECT}
      WHERE ${conds.join(" AND ")}
    ) sub
    ${having}
    ORDER BY sponsored_active DESC, ${orderBy}
    LIMIT 200
  `;

  const result = await pool.query(sql, params);
  res.json({ products: result.rows.map(mapProduct) });
}

/**
 * GET /products/mine — the authenticated seller's own listings, including
 * inactive ones (FR-4 management view).
 */
export async function listMyProducts(
  req: Request,
  res: Response
): Promise<void> {
  const sql = `${PRODUCT_SELECT} WHERE p.seller_id = $1 ORDER BY p.created_at DESC`;
  const result = await pool.query(sql, [req.user!.userId]);
  res.json({ products: result.rows.map(mapProduct) });
}

/** GET /products/:id — public single product. */
export async function getProduct(req: Request, res: Response): Promise<void> {
  const sql = `${PRODUCT_SELECT} WHERE p.id = $1`;
  const result = await pool.query(sql, [req.params.id]);
  if (result.rowCount === 0) {
    res.status(404).json({ message: "product not found" });
    return;
  }
  res.json({ product: mapProduct(result.rows[0]) });
}

/**
 * GET /products/:id/compare — price comparison across sellers (FR-7).
 * Returns other active listings in the same category, cheapest first, so a
 * buyer can compare the same kind of good across multiple sellers/markets.
 */
export async function compareProduct(
  req: Request,
  res: Response
): Promise<void> {
  const base = await pool.query(
    `SELECT category FROM products WHERE id = $1`,
    [req.params.id]
  );
  if (base.rowCount === 0) {
    res.status(404).json({ message: "product not found" });
    return;
  }
  const sql = `
    SELECT * FROM (
      ${PRODUCT_SELECT}
      WHERE p.is_active = true AND p.category = $1
    ) sub
    ORDER BY price ASC
    LIMIT 50
  `;
  const result = await pool.query(sql, [base.rows[0].category]);
  res.json({ products: result.rows.map(mapProduct) });
}

/** POST /products — seller creates a listing (FR-4). */
export async function createProduct(
  req: Request,
  res: Response
): Promise<void> {
  const {
    name,
    category,
    unit,
    price,
    bulkPriceTiers,
    quantityAvailable,
    harvestDate,
    qualityGrade,
    photoUrl,
    videoUrl,
    ownershipProofUrl,
    description,
    market,
  } = req.body ?? {};

  if (!name || !category || !unit || price === undefined || price === null) {
    res
      .status(400)
      .json({ message: "name, category, unit and price are required" });
    return;
  }

  const result = await pool.query(
    `INSERT INTO products
       (seller_id, name, category, unit, price, bulk_price_tiers,
        quantity_available, harvest_date, quality_grade, photo_url, video_url,
        ownership_proof_url, description, market)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING id`,
    [
      req.user!.userId,
      name,
      category,
      unit,
      Number(price),
      JSON.stringify(bulkPriceTiers ?? []),
      quantityAvailable !== undefined ? Number(quantityAvailable) : 0,
      harvestDate || null,
      qualityGrade || null,
      photoUrl || null,
      videoUrl || null,
      ownershipProofUrl || null,
      description || null,
      market || null,
    ]
  );

  // FR-43: index the image. Duplicates are allowed; without proof of ownership
  // the listing is marked 'proof_required'. Awaited so the response reflects it.
  try {
    await indexProductImage(
      result.rows[0].id,
      req.user!.userId,
      photoUrl || null,
      Boolean(ownershipProofUrl)
    );
  } catch (e) {
    console.error("indexProductImage error:", e);
  }

  const full = await pool.query(`${PRODUCT_SELECT} WHERE p.id = $1`, [
    result.rows[0].id,
  ]);
  const product = mapProduct(full.rows[0]);

  // FR-22: alert past buyers of this seller about the new listing.
  notifyNewProduct(req.user!.userId, product.sellerName, product).catch((e) =>
    console.error("notifyNewProduct error:", e)
  );

  res.status(201).json({ product });
}

/** PATCH /products/:id — seller edits/deactivates own listing (FR-4). */
export async function updateProduct(
  req: Request,
  res: Response
): Promise<void> {
  const owned = await pool.query(
    `SELECT id FROM products WHERE id = $1 AND seller_id = $2`,
    [req.params.id, req.user!.userId]
  );
  if (owned.rowCount === 0) {
    res.status(404).json({ message: "product not found" });
    return;
  }

  // Map incoming camelCase fields to columns; only update those provided.
  const fieldMap: Record<string, string> = {
    name: "name",
    category: "category",
    unit: "unit",
    price: "price",
    bulkPriceTiers: "bulk_price_tiers",
    quantityAvailable: "quantity_available",
    harvestDate: "harvest_date",
    qualityGrade: "quality_grade",
    photoUrl: "photo_url",
    videoUrl: "video_url",
    ownershipProofUrl: "ownership_proof_url",
    description: "description",
    market: "market",
    isActive: "is_active",
  };

  const sets: string[] = [];
  const params: any[] = [];
  for (const [key, col] of Object.entries(fieldMap)) {
    if (req.body[key] !== undefined) {
      params.push(
        key === "bulkPriceTiers" ? JSON.stringify(req.body[key]) : req.body[key]
      );
      sets.push(`${col} = $${params.length}`);
    }
  }

  if (sets.length === 0) {
    res.status(400).json({ message: "no fields to update" });
    return;
  }

  params.push(req.params.id);
  await pool.query(
    `UPDATE products SET ${sets.join(", ")} WHERE id = $${params.length}`,
    params
  );

  // Attaching proof of ownership clears a 'proof_required' duplicate prompt.
  if (req.body.ownershipProofUrl) {
    await pool.query(
      `UPDATE products SET image_flag_status = 'cleared'
       WHERE id = $1 AND image_flag_status = 'proof_required'`,
      [req.params.id]
    );
  }

  const full = await pool.query(`${PRODUCT_SELECT} WHERE p.id = $1`, [
    req.params.id,
  ]);
  res.json({ product: mapProduct(full.rows[0]) });
}

/** DELETE /products/:id — seller removes own listing (FR-4). */
export async function deleteProduct(
  req: Request,
  res: Response
): Promise<void> {
  const result = await pool.query(
    `DELETE FROM products WHERE id = $1 AND seller_id = $2`,
    [req.params.id, req.user!.userId]
  );
  if (result.rowCount === 0) {
    res.status(404).json({ message: "product not found" });
    return;
  }
  res.json({ message: "product deleted" });
}
