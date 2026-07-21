import { Request, Response } from "express";
import { pool } from "../config/db";

// Admin moderation console (FR-39/40/42/43). Per NFR-16 the automated signals
// (review-burst flags, duplicate-image flags) are advisory: a human Admin makes
// the final publish/remove/verify decision here.

/** GET /admin/reviews — flagged reviews pending moderation. */
export async function listFlaggedReviews(_req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT r.id, r.rating, r.comment, r.status, r.created_at,
            b.full_name AS buyer_name, s.full_name AS seller_name,
            ARRAY_AGG(DISTINCT f.flag_reason) AS reasons,
            COALESCE(ARRAY_AGG(DISTINCT e.photo_url) FILTER (WHERE e.photo_url IS NOT NULL), '{}') AS evidence
     FROM review_moderation_flags f
     JOIN reviews r ON r.id = f.review_id
     JOIN users b ON b.id = r.buyer_id
     JOIN users s ON s.id = r.seller_id
     LEFT JOIN review_evidence e ON e.review_id = r.id
     WHERE f.status = 'pending'
     GROUP BY r.id, b.full_name, s.full_name
     ORDER BY r.created_at DESC`
  );
  res.json({
    reviews: r.rows.map((x) => ({
      id: x.id,
      rating: x.rating,
      comment: x.comment,
      status: x.status,
      buyerName: x.buyer_name,
      sellerName: x.seller_name,
      reasons: x.reasons,
      evidence: x.evidence ?? [],
      createdAt: x.created_at,
    })),
  });
}

/** POST /admin/reviews/:id/resolve { decision: publish|remove } */
export async function resolveReview(req: Request, res: Response): Promise<void> {
  const decision = req.body?.decision;
  if (!["publish", "remove"].includes(decision)) {
    res.status(400).json({ message: "decision must be publish or remove" });
    return;
  }
  const newStatus = decision === "publish" ? "published" : "removed";
  const flagStatus = decision === "publish" ? "cleared" : "removed";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const upd = await client.query(
      `UPDATE reviews SET status = $1 WHERE id = $2 RETURNING seller_id`,
      [newStatus, req.params.id]
    );
    if (upd.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "review not found" });
      return;
    }
    await client.query(
      `UPDATE review_moderation_flags
       SET status = $1, resolved_by_admin_id = $2, resolved_at = now()
       WHERE review_id = $3 AND status = 'pending'`,
      [flagStatus, req.user!.userId, req.params.id]
    );
    // Trust score reflects published reviews only.
    await client.query(
      `UPDATE seller_profiles SET trust_score = COALESCE(
         (SELECT ROUND(AVG(rating)::numeric,1) FROM reviews WHERE seller_id = $1 AND status = 'published'), 0)
       WHERE user_id = $1`,
      [upd.rows[0].seller_id]
    );
    await client.query("COMMIT");
    res.json({ message: `review ${newStatus}` });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("resolveReview error:", err);
    res.status(500).json({ message: "could not resolve review" });
  } finally {
    client.release();
  }
}

/** GET /admin/origin-documents — pending origin/authenticity docs (FR-42). */
export async function listOriginDocs(_req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT d.id, d.claim, d.document_type, d.file_url, d.verification_status, d.created_at,
            p.id AS product_id, p.name AS product_name, s.full_name AS seller_name
     FROM origin_documents d
     JOIN products p ON p.id = d.product_id
     JOIN users s ON s.id = d.seller_id
     WHERE d.verification_status = 'pending'
     ORDER BY d.created_at ASC`
  );
  res.json({
    documents: r.rows.map((x) => ({
      id: x.id,
      claim: x.claim,
      documentType: x.document_type,
      fileUrl: x.file_url,
      productId: x.product_id,
      productName: x.product_name,
      sellerName: x.seller_name,
      createdAt: x.created_at,
    })),
  });
}

/** POST /admin/origin-documents/:id/verify { decision: verified|rejected } (FR-42). */
export async function verifyOriginDoc(req: Request, res: Response): Promise<void> {
  const decision = req.body?.decision;
  if (!["verified", "rejected"].includes(decision)) {
    res.status(400).json({ message: "decision must be verified or rejected" });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const doc = await client.query(
      `UPDATE origin_documents
       SET verification_status = $1, verified_by_admin_id = $2, verified_at = now()
       WHERE id = $3 RETURNING product_id`,
      [decision, req.user!.userId, req.params.id]
    );
    if (doc.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "document not found" });
      return;
    }
    // "Documentation Verified" vs "Unverified Claim" — never authentic/fake (FR-42/44).
    await client.query(
      `UPDATE products SET origin_status = $1 WHERE id = $2`,
      [decision === "verified" ? "verified" : "unverified", doc.rows[0].product_id]
    );
    await client.query("COMMIT");
    res.json({ message: `document ${decision}` });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("verifyOriginDoc error:", err);
    res.status(500).json({ message: "could not verify document" });
  } finally {
    client.release();
  }
}

/** GET /admin/duplicate-images — listings flagged for reused imagery (FR-43). */
export async function listDuplicateImages(_req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT p.id, p.name, p.photo_url, ps.full_name AS seller_name,
            m.id AS matched_id, m.name AS matched_name, ms.full_name AS matched_seller
     FROM products p
     JOIN users ps ON ps.id = p.seller_id
     LEFT JOIN products m ON m.id = p.image_dup_of
     LEFT JOIN users ms ON ms.id = m.seller_id
     WHERE p.image_flag_status IN ('pending', 'proof_required')
     ORDER BY p.created_at DESC`
  );
  res.json({
    flags: r.rows.map((x) => ({
      productId: x.id,
      productName: x.name,
      photoUrl: x.photo_url,
      sellerName: x.seller_name,
      matchedProductId: x.matched_id,
      matchedProductName: x.matched_name,
      matchedSeller: x.matched_seller,
    })),
  });
}

/** POST /admin/products/:id/image-resolve { decision: clear|remove } (FR-43). */
export async function resolveDuplicateImage(req: Request, res: Response): Promise<void> {
  const decision = req.body?.decision;
  if (!["clear", "remove"].includes(decision)) {
    res.status(400).json({ message: "decision must be clear or remove" });
    return;
  }
  if (decision === "remove") {
    await pool.query(
      `UPDATE products SET image_flag_status = 'removed', is_active = false WHERE id = $1`,
      [req.params.id]
    );
  } else {
    await pool.query(
      `UPDATE products SET image_flag_status = 'cleared' WHERE id = $1`,
      [req.params.id]
    );
  }
  res.json({ message: `image flag ${decision === "remove" ? "removed (listing taken down)" : "cleared"}` });
}

/** GET /admin/sellers — pending seller verification applications (FR-2/23). */
export async function listPendingSellers(_req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT sp.user_id, u.full_name, sp.market_name, sp.stall_location,
            sp.national_id_url, sp.stall_photo_url
     FROM seller_profiles sp JOIN users u ON u.id = sp.user_id
     WHERE sp.verification_status = 'pending'
     ORDER BY u.created_at ASC`
  );
  res.json({
    sellers: r.rows.map((s) => ({
      userId: s.user_id,
      fullName: s.full_name,
      marketName: s.market_name,
      stallLocation: s.stall_location,
      nationalIdUrl: s.national_id_url,
      stallPhotoUrl: s.stall_photo_url,
    })),
  });
}

/** POST /admin/sellers/:userId/verify { decision: verified|rejected } (FR-23). */
export async function verifySeller(req: Request, res: Response): Promise<void> {
  const decision = req.body?.decision;
  if (!["verified", "rejected"].includes(decision)) {
    res.status(400).json({ message: "decision must be verified or rejected" });
    return;
  }
  const r = await pool.query(
    `UPDATE seller_profiles SET verification_status = $1 WHERE user_id = $2 RETURNING user_id`,
    [decision, req.params.userId]
  );
  if (r.rowCount === 0) {
    res.status(404).json({ message: "seller not found" });
    return;
  }
  res.json({ message: `seller ${decision}` });
}

// -----------------------------------------------------------------------------
// Account control (privacy / anti-fraud enforcement). An admin can review any
// account's sales + transaction history, suspend or reinstate it, or delete it.
// Personal payment details (Mobile Money numbers) are never exposed here.
// -----------------------------------------------------------------------------

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/**
 * GET /admin/accounts/:id/activity
 * Sales + transaction history for one account (as buyer and as seller). Amounts,
 * dates, statuses and the payment gateway status/reference are included; the
 * payer's Mobile Money number and wallet numbers are deliberately omitted.
 */
export async function getAccountActivity(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const acct = await pool.query(`SELECT id, full_name, role, status FROM users WHERE id = $1`, [id]);
  if (acct.rowCount === 0) {
    res.status(404).json({ message: "account not found" });
    return;
  }

  const orders = await pool.query(
    `SELECT o.id, o.type, o.status, o.total_amount, o.created_at,
            CASE WHEN o.buyer_id = $1 THEN 'buyer' ELSE 'seller' END AS side,
            bs.full_name AS buyer_name, ss.full_name AS seller_name,
            p.provider AS payment_provider, p.status AS payment_status, p.transaction_ref
     FROM orders o
     JOIN users bs ON bs.id = o.buyer_id
     JOIN users ss ON ss.id = o.seller_id
     LEFT JOIN LATERAL (
       SELECT provider, status, transaction_ref FROM payments
       WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1
     ) p ON true
     WHERE o.buyer_id = $1 OR o.seller_id = $1
     ORDER BY o.created_at DESC`,
    [id]
  );

  const rows = orders.rows;
  const asSeller = rows.filter((r) => r.side === "seller");
  const asBuyer = rows.filter((r) => r.side === "buyer");
  const sum = (list: any[], pred: (r: any) => boolean) =>
    list.filter(pred).reduce((s, r) => s + num(r.total_amount), 0);

  res.json({
    account: {
      id: acct.rows[0].id,
      fullName: acct.rows[0].full_name,
      role: acct.rows[0].role,
      status: acct.rows[0].status ?? "active",
    },
    summary: {
      salesTotal: sum(asSeller, (r) => r.status === "delivered"),
      salesOrders: asSeller.length,
      purchaseTotal: sum(asBuyer, (r) => r.status !== "cancelled"),
      purchaseOrders: asBuyer.length,
    },
    transactions: rows.map((r) => ({
      orderId: r.id,
      side: r.side,
      type: r.type,
      status: r.status,
      amount: num(r.total_amount),
      counterparty: r.side === "seller" ? r.buyer_name : r.seller_name,
      paymentProvider: r.payment_provider ?? null, // provider only, no number
      paymentStatus: r.payment_status ?? null,
      transactionRef: r.transaction_ref ?? null,
      createdAt: r.created_at,
    })),
  });
}

/** POST /admin/accounts/:id/suspend { reason } — lock an account out. */
export async function suspendAccount(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { reason } = req.body ?? {};
  if (id === req.user!.userId) {
    res.status(400).json({ message: "you cannot suspend your own account" });
    return;
  }
  const r = await pool.query(
    `UPDATE users SET status = 'suspended', suspended_reason = $2, suspended_at = now()
     WHERE id = $1 AND role <> 'admin'
     RETURNING id`,
    [id, reason ?? null]
  );
  if (r.rowCount === 0) {
    res.status(404).json({ message: "account not found (or is an admin)" });
    return;
  }
  res.json({ message: "account suspended" });
}

/** POST /admin/accounts/:id/reinstate — lift a suspension. */
export async function reinstateAccount(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `UPDATE users SET status = 'active', suspended_reason = NULL, suspended_at = NULL
     WHERE id = $1 RETURNING id`,
    [req.params.id]
  );
  if (r.rowCount === 0) {
    res.status(404).json({ message: "account not found" });
    return;
  }
  res.json({ message: "account reinstated" });
}

/** DELETE /admin/accounts/:id — remove an account (cascades its data). */
export async function deleteAccount(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  if (id === req.user!.userId) {
    res.status(400).json({ message: "you cannot delete your own account" });
    return;
  }
  const r = await pool.query(`DELETE FROM users WHERE id = $1 AND role <> 'admin' RETURNING id`, [id]);
  if (r.rowCount === 0) {
    res.status(404).json({ message: "account not found (or is an admin)" });
    return;
  }
  res.json({ message: "account deleted" });
}
