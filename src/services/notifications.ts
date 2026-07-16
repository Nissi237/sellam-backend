import { pool } from "../config/db";
import { emitToUser } from "../realtime/io";

// Targeted notifications (FR-22). Pushed in real time over Socket.io and stored
// for later retrieval.

export function mapNotification(r: any) {
  return {
    id: r.id,
    type: r.type,
    message: r.message,
    link: r.link,
    readAt: r.read_at,
    createdAt: r.created_at,
  };
}

async function createNotification(
  userId: string,
  type: string,
  message: string,
  link: string | null
): Promise<void> {
  const ins = await pool.query(
    `INSERT INTO notifications (user_id, type, message, link) VALUES ($1,$2,$3,$4) RETURNING *`,
    [userId, type, message, link]
  );
  emitToUser(userId, "notification:new", mapNotification(ins.rows[0]));
}

/**
 * FR-22: when a seller lists a new product, notify buyers who have previously
 * ordered from that seller ("new arrivals from your favorite seller").
 */
export async function notifyNewProduct(
  sellerId: string,
  sellerName: string,
  product: { id: string; name: string }
): Promise<void> {
  const buyers = await pool.query(
    `SELECT DISTINCT buyer_id FROM orders WHERE seller_id = $1`,
    [sellerId]
  );
  for (const row of buyers.rows) {
    await createNotification(
      row.buyer_id,
      "new_product",
      `Nouveau produit de ${sellerName} : ${product.name}`,
      `/product/${product.id}`
    );
  }
}
