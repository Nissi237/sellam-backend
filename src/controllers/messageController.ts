import { Request, Response } from "express";
import { pool } from "../config/db";
import { emitToUser } from "../realtime/io";

// In-app chat (FR-13). Messages are between two users, optionally scoped to a
// product / order / RFQ. New messages are pushed in real time over Socket.io.

function mapMessage(r: any) {
  return {
    id: r.id,
    senderId: r.sender_id,
    receiverId: r.receiver_id,
    senderName: r.sender_name,
    productId: r.product_id,
    orderId: r.order_id,
    rfqId: r.rfq_id,
    content: r.content,
    readAt: r.read_at,
    createdAt: r.created_at,
  };
}

/** POST /messages { receiverId, content, productId?, orderId?, rfqId? } */
export async function sendMessage(req: Request, res: Response): Promise<void> {
  const { receiverId, content, productId, orderId, rfqId } = req.body ?? {};
  const senderId = req.user!.userId;

  if (!receiverId || !content || !String(content).trim()) {
    res.status(400).json({ message: "receiverId and content are required" });
    return;
  }
  if (receiverId === senderId) {
    res.status(400).json({ message: "cannot message yourself" });
    return;
  }

  const ins = await pool.query(
    `INSERT INTO messages (sender_id, receiver_id, product_id, order_id, rfq_id, content)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [senderId, receiverId, productId ?? null, orderId ?? null, rfqId ?? null, String(content).trim()]
  );
  const full = await pool.query(
    `SELECT m.*, u.full_name AS sender_name FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = $1`,
    [ins.rows[0].id]
  );
  const message = mapMessage(full.rows[0]);

  // Real-time push to both participants.
  emitToUser(receiverId, "message:new", message);
  emitToUser(senderId, "message:new", message);

  res.status(201).json({ message });
}

/**
 * GET /messages?withUserId=&orderId=&productId=&rfqId=
 * Conversation history between the caller and withUserId (optionally scoped).
 * Marks the other party's messages as read.
 */
export async function listMessages(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const { withUserId, orderId, productId, rfqId } = req.query;
  if (!withUserId) {
    res.status(400).json({ message: "withUserId is required" });
    return;
  }

  const params: any[] = [me, withUserId];
  let scope = "";
  if (orderId) {
    params.push(orderId);
    scope += ` AND m.order_id = $${params.length}`;
  }
  if (productId) {
    params.push(productId);
    scope += ` AND m.product_id = $${params.length}`;
  }
  if (rfqId) {
    params.push(rfqId);
    scope += ` AND m.rfq_id = $${params.length}`;
  }

  const result = await pool.query(
    `SELECT m.*, u.full_name AS sender_name
     FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE ((m.sender_id = $1 AND m.receiver_id = $2) OR (m.sender_id = $2 AND m.receiver_id = $1))
     ${scope}
     ORDER BY m.created_at ASC`,
    params
  );

  await pool.query(
    `UPDATE messages SET read_at = now()
     WHERE receiver_id = $1 AND sender_id = $2 AND read_at IS NULL`,
    [me, withUserId]
  );

  res.json({ messages: result.rows.map(mapMessage) });
}

/** GET /messages/conversations — one row per counterpart, with last message. */
export async function listConversations(req: Request, res: Response): Promise<void> {
  const me = req.user!.userId;
  const result = await pool.query(
    `WITH convo AS (
       SELECT
         CASE WHEN sender_id = $1 THEN receiver_id ELSE sender_id END AS other_id,
         content, created_at, sender_id, receiver_id, read_at
       FROM messages
       WHERE sender_id = $1 OR receiver_id = $1
     )
     SELECT c.other_id, u.full_name AS other_name,
            (ARRAY_AGG(c.content ORDER BY c.created_at DESC))[1] AS last_message,
            MAX(c.created_at) AS last_at,
            COUNT(*) FILTER (WHERE c.receiver_id = $1 AND c.read_at IS NULL) AS unread
     FROM convo c JOIN users u ON u.id = c.other_id
     GROUP BY c.other_id, u.full_name
     ORDER BY last_at DESC`,
    [me]
  );
  res.json({
    conversations: result.rows.map((r) => ({
      otherId: r.other_id,
      otherName: r.other_name,
      lastMessage: r.last_message,
      lastAt: r.last_at,
      unread: Number(r.unread),
    })),
  });
}
