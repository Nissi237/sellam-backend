// Working-capital advance repayment (FR-26 / NFR-11). Called inside the
// delivered-order transaction: a configurable % of each completed sale is
// deducted from the seller's outstanding advance and written to the immutable
// ledger. Works with a transaction client (exposes .query).

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<any>;
}

export async function applyRepayment(
  db: Queryable,
  sellerId: string,
  orderId: string,
  orderAmount: number
): Promise<void> {
  const adv = await db.query(
    `SELECT id, outstanding_balance, repayment_rate
     FROM micro_advances
     WHERE seller_id = $1 AND status = 'active'
     ORDER BY created_at ASC LIMIT 1
     FOR UPDATE`,
    [sellerId]
  );
  if (adv.rowCount === 0) return;

  const a = adv.rows[0];
  const outstanding = Number(a.outstanding_balance);
  const repay = Math.min(outstanding, Math.round((orderAmount * Number(a.repayment_rate)) / 100));
  if (repay <= 0) return;

  const newOutstanding = outstanding - repay;
  const status = newOutstanding <= 0 ? "repaid" : "active";

  await db.query(
    `UPDATE micro_advances SET outstanding_balance = $1, status = $2 WHERE id = $3`,
    [newOutstanding, status, a.id]
  );
  await db.query(
    `INSERT INTO advance_ledger (advance_id, seller_id, entry_type, amount, order_id, balance_after)
     VALUES ($1, $2, 'repayment', $3, $4, $5)`,
    [a.id, sellerId, repay, orderId, newOutstanding]
  );
}
