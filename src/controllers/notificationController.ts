import { Request, Response } from "express";
import { pool } from "../config/db";
import { mapNotification } from "../services/notifications";

/** GET /notifications — the caller's notifications, newest first. */
export async function listNotifications(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.user!.userId]
  );
  res.json({ notifications: r.rows.map(mapNotification) });
}

/** GET /notifications/unread-count */
export async function unreadCount(req: Request, res: Response): Promise<void> {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
    [req.user!.userId]
  );
  res.json({ unread: r.rows[0].n });
}

/** POST /notifications/:id/read */
export async function markRead(req: Request, res: Response): Promise<void> {
  await pool.query(
    `UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.user!.userId]
  );
  res.json({ message: "marked read" });
}

/** POST /notifications/read-all */
export async function markAllRead(req: Request, res: Response): Promise<void> {
  await pool.query(
    `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
    [req.user!.userId]
  );
  res.json({ message: "all marked read" });
}
