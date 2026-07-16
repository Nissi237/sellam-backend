// Loyalty points helper (FR-32). Works with a pool or a transaction client
// (both expose .query), so callers can award inside their own transaction.

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<unknown>;
}

/** 1 loyalty point per 100 FCFA of order value. */
export function pointsForOrder(amount: number): number {
  return Math.floor(amount / 100);
}

export async function awardPoints(
  db: Queryable,
  userId: string,
  points: number
): Promise<void> {
  if (!points || points <= 0) return;
  await db.query(
    `INSERT INTO loyalty_accounts (user_id, points_earned)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE
     SET points_earned = loyalty_accounts.points_earned + $2`,
    [userId, points]
  );
}
