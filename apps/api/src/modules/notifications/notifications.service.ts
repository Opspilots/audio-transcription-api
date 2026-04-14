import { pool } from '../../db/pool';
import type { JwtPayload } from '../../middleware/auth';

interface Notification {
  id: string;
  user_id: string;
  type: string;
  payload: unknown;
  read_at: Date | null;
  created_at: Date;
}

export async function listNotifications(
  user: JwtPayload,
  { page, limit }: { page: number; limit: number },
) {
  const offset = (page - 1) * limit;
  const [{ rows }, countResult] = await Promise.all([
    pool.query<Notification>(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
      [user.sub, limit, offset],
    ),
    pool.query<{ count: string }>(
      'SELECT COUNT(*) FROM notifications WHERE user_id = $1',
      [user.sub],
    ),
  ]);
  return { notifications: rows, total: parseInt(countResult.rows[0].count, 10), page, limit };
}

export async function markRead(id: string, userId: string): Promise<void> {
  await pool.query(
    'UPDATE notifications SET read_at = NOW() WHERE id = $1 AND user_id = $2',
    [id, userId],
  );
}

export async function markAllRead(userId: string): Promise<void> {
  await pool.query(
    'UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL',
    [userId],
  );
}

export async function createNotification(
  userId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await pool.query(
    'INSERT INTO notifications (user_id, type, payload) VALUES ($1, $2, $3)',
    [userId, type, JSON.stringify(payload)],
  );
}
