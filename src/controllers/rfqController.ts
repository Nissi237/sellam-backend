import { Request, Response } from "express";
import { pool } from "../config/db";

// B2B RFQ + quote flow (FR-10/11/12). Accepting a quote materializes a bulk
// order + invoice, and — for recurring RFQs — a supply contract.

function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

function mapRfq(r: any) {
  return {
    id: r.id,
    corporateBuyerId: r.corporate_buyer_id,
    buyerName: r.buyer_name,
    businessName: r.business_name ?? null,
    productCategory: r.product_category,
    quantity: num(r.quantity),
    unit: r.unit,
    frequency: r.frequency,
    deliveryLocation: r.delivery_location,
    notes: r.notes,
    status: r.status,
    createdAt: r.created_at,
    quoteCount: r.quote_count !== undefined ? Number(r.quote_count) : undefined,
  };
}

function mapQuote(r: any) {
  return {
    id: r.id,
    rfqId: r.rfq_id,
    sellerId: r.seller_id,
    sellerName: r.seller_name,
    unitPrice: num(r.unit_price),
    deliveryTerms: r.delivery_terms,
    notes: r.notes,
    status: r.status,
    createdAt: r.created_at,
  };
}

/** POST /rfqs — corporate buyer creates an RFQ (FR-10). */
export async function createRfq(req: Request, res: Response): Promise<void> {
  const { productCategory, quantity, unit, frequency, deliveryLocation, notes } =
    req.body ?? {};

  if (!productCategory || !quantity || Number(quantity) <= 0) {
    res.status(400).json({ message: "productCategory and a positive quantity are required" });
    return;
  }
  const freq = frequency ?? "one_time";
  if (!["one_time", "daily", "weekly", "monthly"].includes(freq)) {
    res.status(400).json({ message: "invalid frequency" });
    return;
  }

  const result = await pool.query(
    `INSERT INTO rfqs (corporate_buyer_id, product_category, quantity, unit, frequency, delivery_location, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [req.user!.userId, productCategory, Number(quantity), unit ?? null, freq, deliveryLocation ?? null, notes ?? null]
  );
  const full = await pool.query(
    `SELECT r.*, u.full_name AS buyer_name FROM rfqs r JOIN users u ON u.id = r.corporate_buyer_id WHERE r.id = $1`,
    [result.rows[0].id]
  );
  res.status(201).json({ rfq: mapRfq(full.rows[0]) });
}

/**
 * GET /rfqs?as=seller — seller-facing feed of open RFQs to quote on.
 * Default — the corporate buyer's own RFQs.
 */
export async function listRfqs(req: Request, res: Response): Promise<void> {
  const asSeller = req.query.as === "seller";
  const params: any[] = [];
  let where: string;

  if (asSeller) {
    where = `r.status IN ('open', 'quoted')`;
    if (req.query.category) {
      params.push(req.query.category);
      where += ` AND r.product_category = $${params.length}`;
    }
  } else {
    params.push(req.user!.userId);
    where = `r.corporate_buyer_id = $${params.length}`;
  }

  const result = await pool.query(
    `SELECT r.*, u.full_name AS buyer_name, cp.business_name,
            (SELECT COUNT(*) FROM quotes q WHERE q.rfq_id = r.id) AS quote_count
     FROM rfqs r
     JOIN users u ON u.id = r.corporate_buyer_id
     LEFT JOIN corporate_profiles cp ON cp.user_id = r.corporate_buyer_id
     WHERE ${where}
     ORDER BY r.created_at DESC`,
    params
  );
  res.json({ rfqs: result.rows.map(mapRfq) });
}

/** GET /rfqs/:id — RFQ detail with its quotes. */
export async function getRfq(req: Request, res: Response): Promise<void> {
  const rfqRes = await pool.query(
    `SELECT r.*, u.full_name AS buyer_name, cp.business_name
     FROM rfqs r
     JOIN users u ON u.id = r.corporate_buyer_id
     LEFT JOIN corporate_profiles cp ON cp.user_id = r.corporate_buyer_id
     WHERE r.id = $1`,
    [req.params.id]
  );
  if (rfqRes.rowCount === 0) {
    res.status(404).json({ message: "RFQ not found" });
    return;
  }
  const quotesRes = await pool.query(
    `SELECT q.*, u.full_name AS seller_name
     FROM quotes q JOIN users u ON u.id = q.seller_id
     WHERE q.rfq_id = $1 ORDER BY q.unit_price ASC`,
    [req.params.id]
  );
  res.json({
    rfq: mapRfq(rfqRes.rows[0]),
    quotes: quotesRes.rows.map(mapQuote),
  });
}

/** POST /rfqs/:id/quotes — seller submits a quote (FR-11). */
export async function submitQuote(req: Request, res: Response): Promise<void> {
  const { unitPrice, deliveryTerms, notes } = req.body ?? {};
  if (unitPrice === undefined || Number(unitPrice) < 0) {
    res.status(400).json({ message: "unitPrice is required" });
    return;
  }

  const rfqRes = await pool.query(`SELECT id, status FROM rfqs WHERE id = $1`, [req.params.id]);
  if (rfqRes.rowCount === 0) {
    res.status(404).json({ message: "RFQ not found" });
    return;
  }
  if (!["open", "quoted"].includes(rfqRes.rows[0].status)) {
    res.status(409).json({ message: "this RFQ is no longer accepting quotes" });
    return;
  }

  try {
    const ins = await pool.query(
      `INSERT INTO quotes (rfq_id, seller_id, unit_price, delivery_terms, notes)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.params.id, req.user!.userId, Number(unitPrice), deliveryTerms ?? null, notes ?? null]
    );
    // First quote flips the RFQ to "quoted".
    await pool.query(`UPDATE rfqs SET status = 'quoted' WHERE id = $1 AND status = 'open'`, [
      req.params.id,
    ]);
    const full = await pool.query(
      `SELECT q.*, u.full_name AS seller_name FROM quotes q JOIN users u ON u.id = q.seller_id WHERE q.id = $1`,
      [ins.rows[0].id]
    );
    res.status(201).json({ quote: mapQuote(full.rows[0]) });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ message: "you already quoted this RFQ" });
      return;
    }
    console.error("submitQuote error:", err);
    res.status(500).json({ message: "could not submit quote" });
  }
}

/** POST /rfqs/:rfqId/quotes/:quoteId/reject — buyer rejects a quote (FR-11). */
export async function rejectQuote(req: Request, res: Response): Promise<void> {
  const { rfqId, quoteId } = req.params;
  const rfqRes = await pool.query(`SELECT corporate_buyer_id FROM rfqs WHERE id = $1`, [rfqId]);
  if (rfqRes.rowCount === 0) {
    res.status(404).json({ message: "RFQ not found" });
    return;
  }
  if (rfqRes.rows[0].corporate_buyer_id !== req.user!.userId) {
    res.status(403).json({ message: "not your RFQ" });
    return;
  }
  await pool.query(
    `UPDATE quotes SET status = 'rejected' WHERE id = $1 AND rfq_id = $2 AND status = 'pending'`,
    [quoteId, rfqId]
  );
  res.json({ message: "quote rejected" });
}

/**
 * POST /rfqs/:rfqId/quotes/:quoteId/accept — buyer accepts a quote (FR-11/12).
 * Materializes a bulk order + invoice; recurring RFQs also spawn a contract.
 */
export async function acceptQuote(req: Request, res: Response): Promise<void> {
  const { rfqId, quoteId } = req.params;
  const buyerId = req.user!.userId;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const rfqRes = await client.query(`SELECT * FROM rfqs WHERE id = $1 FOR UPDATE`, [rfqId]);
    if (rfqRes.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "RFQ not found" });
      return;
    }
    const rfq = rfqRes.rows[0];
    if (rfq.corporate_buyer_id !== buyerId) {
      await client.query("ROLLBACK");
      res.status(403).json({ message: "not your RFQ" });
      return;
    }
    if (!["open", "quoted"].includes(rfq.status)) {
      await client.query("ROLLBACK");
      res.status(409).json({ message: "RFQ already resolved" });
      return;
    }

    const quoteRes = await client.query(
      `SELECT * FROM quotes WHERE id = $1 AND rfq_id = $2`,
      [quoteId, rfqId]
    );
    if (quoteRes.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "quote not found" });
      return;
    }
    const quote = quoteRes.rows[0];

    // Accept this quote, reject the rest, close the RFQ.
    await client.query(`UPDATE quotes SET status = 'accepted' WHERE id = $1`, [quoteId]);
    await client.query(
      `UPDATE quotes SET status = 'rejected' WHERE rfq_id = $1 AND id <> $2 AND status = 'pending'`,
      [rfqId, quoteId]
    );
    await client.query(`UPDATE rfqs SET status = 'accepted' WHERE id = $1`, [rfqId]);

    const amount = Number(rfq.quantity) * Number(quote.unit_price);

    // Create the (first) bulk order for fulfillment/tracking.
    const orderRes = await client.query(
      `INSERT INTO orders (buyer_id, seller_id, type, status, total_amount, delivery_mode, delivery_address, estimated_window)
       VALUES ($1,$2,'bulk','confirmed',$3,'delivery',$4,$5) RETURNING id`,
      [buyerId, quote.seller_id, amount, rfq.delivery_location ?? null, "Sur contrat B2B"]
    );
    const orderId = orderRes.rows[0].id;
    await client.query(
      `INSERT INTO order_items (order_id, product_id, product_name, unit, quantity, unit_price)
       VALUES ($1,NULL,$2,$3,$4,$5)`,
      [orderId, `${rfq.product_category} (RFQ)`, rfq.unit ?? null, rfq.quantity, quote.unit_price]
    );

    // Recurring RFQ -> supply contract.
    let contractId: string | null = null;
    if (rfq.frequency !== "one_time") {
      const interval =
        rfq.frequency === "daily" ? "1 day" : rfq.frequency === "weekly" ? "7 days" : "1 month";
      const contractRes = await client.query(
        `INSERT INTO recurring_contracts
           (rfq_id, quote_id, corporate_buyer_id, seller_id, product_category, unit, quantity, unit_price, frequency, next_invoice_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CURRENT_DATE + $10::interval)
         RETURNING id`,
        [rfqId, quoteId, buyerId, quote.seller_id, rfq.product_category, rfq.unit ?? null,
         rfq.quantity, quote.unit_price, rfq.frequency, interval]
      );
      contractId = contractRes.rows[0].id;
    }

    // Issue the first invoice.
    const invRes = await client.query(
      `INSERT INTO invoices (contract_id, order_id, corporate_buyer_id, seller_id, amount, period_label, due_date)
       VALUES ($1,$2,$3,$4,$5,$6, CURRENT_DATE + INTERVAL '30 days') RETURNING id`,
      [contractId, orderId, buyerId, quote.seller_id, amount,
       rfq.frequency === "one_time" ? "Commande unique" : "Cycle 1"]
    );

    await client.query("COMMIT");
    res.status(201).json({
      message: "quote accepted",
      orderId,
      invoiceId: invRes.rows[0].id,
      contractId,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("acceptQuote error:", err);
    res.status(500).json({ message: "could not accept quote" });
  } finally {
    client.release();
  }
}
