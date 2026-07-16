import { Request, Response } from "express";
import { pool } from "../config/db";

// Invoices + recurring supply contracts (FR-12).

function num(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

function mapInvoice(r: any) {
  return {
    id: r.id,
    contractId: r.contract_id,
    orderId: r.order_id,
    corporateBuyerId: r.corporate_buyer_id,
    sellerId: r.seller_id,
    buyerName: r.buyer_name,
    sellerName: r.seller_name,
    amount: num(r.amount),
    periodLabel: r.period_label,
    status: r.status,
    issuedAt: r.issued_at,
    dueDate: r.due_date,
  };
}

function mapContract(r: any) {
  return {
    id: r.id,
    corporateBuyerId: r.corporate_buyer_id,
    sellerId: r.seller_id,
    buyerName: r.buyer_name,
    sellerName: r.seller_name,
    productCategory: r.product_category,
    unit: r.unit,
    quantity: num(r.quantity),
    unitPrice: num(r.unit_price),
    frequency: r.frequency,
    nextInvoiceDate: r.next_invoice_date,
    status: r.status,
    createdAt: r.created_at,
  };
}

/** GET /invoices?as=seller|buyer — the caller's invoices. */
export async function listInvoices(req: Request, res: Response): Promise<void> {
  const col = req.query.as === "seller" ? "seller_id" : "corporate_buyer_id";
  const result = await pool.query(
    `SELECT i.*, b.full_name AS buyer_name, s.full_name AS seller_name
     FROM invoices i
     JOIN users b ON b.id = i.corporate_buyer_id
     JOIN users s ON s.id = i.seller_id
     WHERE i.${col} = $1
     ORDER BY i.issued_at DESC`,
    [req.user!.userId]
  );
  res.json({ invoices: result.rows.map(mapInvoice) });
}

/** POST /invoices/:id/pay — corporate buyer marks an invoice paid. */
export async function payInvoice(req: Request, res: Response): Promise<void> {
  const inv = await pool.query(
    `SELECT corporate_buyer_id, status FROM invoices WHERE id = $1`,
    [req.params.id]
  );
  if (inv.rowCount === 0) {
    res.status(404).json({ message: "invoice not found" });
    return;
  }
  if (inv.rows[0].corporate_buyer_id !== req.user!.userId) {
    res.status(403).json({ message: "not your invoice" });
    return;
  }
  if (inv.rows[0].status === "paid") {
    res.status(409).json({ message: "invoice already paid" });
    return;
  }
  await pool.query(`UPDATE invoices SET status = 'paid' WHERE id = $1`, [req.params.id]);
  res.json({ message: "invoice marked paid" });
}

/** GET /contracts?as=seller|buyer — the caller's recurring supply contracts. */
export async function listContracts(req: Request, res: Response): Promise<void> {
  const col = req.query.as === "seller" ? "seller_id" : "corporate_buyer_id";
  const result = await pool.query(
    `SELECT c.*, b.full_name AS buyer_name, s.full_name AS seller_name
     FROM recurring_contracts c
     JOIN users b ON b.id = c.corporate_buyer_id
     JOIN users s ON s.id = c.seller_id
     WHERE c.${col} = $1
     ORDER BY c.created_at DESC`,
    [req.user!.userId]
  );
  res.json({ contracts: result.rows.map(mapContract) });
}

/**
 * POST /contracts/:id/run — generate the next cycle's order + invoice for a
 * recurring contract (FR-12 auto-generation; triggered on demand here).
 */
export async function runContractCycle(req: Request, res: Response): Promise<void> {
  const uid = req.user!.userId;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cRes = await client.query(`SELECT * FROM recurring_contracts WHERE id = $1 FOR UPDATE`, [
      req.params.id,
    ]);
    if (cRes.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ message: "contract not found" });
      return;
    }
    const c = cRes.rows[0];
    if (c.corporate_buyer_id !== uid && c.seller_id !== uid) {
      await client.query("ROLLBACK");
      res.status(403).json({ message: "not your contract" });
      return;
    }
    if (c.status !== "active") {
      await client.query("ROLLBACK");
      res.status(409).json({ message: "contract is not active" });
      return;
    }

    const amount = Number(c.quantity) * Number(c.unit_price);

    const orderRes = await client.query(
      `INSERT INTO orders (buyer_id, seller_id, type, status, total_amount, delivery_mode, delivery_address, estimated_window)
       VALUES ($1,$2,'bulk','confirmed',$3,'delivery',NULL,'Cycle récurrent') RETURNING id`,
      [c.corporate_buyer_id, c.seller_id, amount]
    );
    const orderId = orderRes.rows[0].id;
    await client.query(
      `INSERT INTO order_items (order_id, product_id, product_name, unit, quantity, unit_price)
       VALUES ($1,NULL,$2,$3,$4,$5)`,
      [orderId, `${c.product_category} (contrat)`, c.unit, c.quantity, c.unit_price]
    );

    // Count existing cycles for the period label.
    const cycleNo = await client.query(
      `SELECT COUNT(*)::int + 1 AS n FROM invoices WHERE contract_id = $1`,
      [c.id]
    );
    const invRes = await client.query(
      `INSERT INTO invoices (contract_id, order_id, corporate_buyer_id, seller_id, amount, period_label, due_date)
       VALUES ($1,$2,$3,$4,$5,$6, CURRENT_DATE + INTERVAL '30 days') RETURNING id`,
      [c.id, orderId, c.corporate_buyer_id, c.seller_id, amount, `Cycle ${cycleNo.rows[0].n}`]
    );

    const interval =
      c.frequency === "daily" ? "1 day" : c.frequency === "weekly" ? "7 days" : "1 month";
    await client.query(
      `UPDATE recurring_contracts SET next_invoice_date = next_invoice_date + $1::interval WHERE id = $2`,
      [interval, c.id]
    );

    await client.query("COMMIT");
    res.status(201).json({ orderId, invoiceId: invRes.rows[0].id });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("runContractCycle error:", err);
    res.status(500).json({ message: "could not generate cycle" });
  } finally {
    client.release();
  }
}
