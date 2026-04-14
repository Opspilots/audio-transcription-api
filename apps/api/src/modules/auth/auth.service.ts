import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { pool } from '../../db/pool';
import { env } from '../../config/env';
import { AppError } from '../../middleware/errorHandler';
import type { LoginInput, RefreshInput } from './auth.schema';
import type { JwtPayload } from '../../middleware/auth';

interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

interface UserRow {
  id: string;
  organization_id: string;
  email: string;
  password_hash: string;
  role: 'admin' | 'engineer' | 'client';
  full_name: string | null;
  is_active: boolean;
}

function signAccessToken(user: UserRow): string {
  const payload: JwtPayload = {
    sub: user.id,
    orgId: user.organization_id,
    role: user.role,
    email: user.email,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_ACCESS_EXPIRES_IN as any });
}

async function createRefreshToken(userId: string): Promise<string> {
  const raw = crypto.randomBytes(48).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 30);

  await pool.query(
    'INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, hash, expiresAt],
  );

  return raw;
}

export async function login(input: LoginInput): Promise<AuthTokens & { user: Partial<UserRow> }> {
  const { rows } = await pool.query<UserRow>(
    'SELECT * FROM users WHERE email = $1 AND is_active = TRUE',
    [input.email],
  );
  const user = rows[0];

  if (!user) throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

  const valid = await bcrypt.compare(input.password, user.password_hash);
  if (!valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(user),
    createRefreshToken(user.id),
  ]);

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name },
  };
}

export async function refresh(input: RefreshInput): Promise<{ accessToken: string }> {
  const hash = crypto.createHash('sha256').update(input.refreshToken).digest('hex');

  const { rows } = await pool.query<{ user_id: string; expires_at: Date; revoked_at: Date | null }>(
    'SELECT user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1',
    [hash],
  );
  const token = rows[0];

  if (!token || token.revoked_at || token.expires_at < new Date()) {
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
  }

  const { rows: userRows } = await pool.query<UserRow>(
    'SELECT * FROM users WHERE id = $1 AND is_active = TRUE',
    [token.user_id],
  );
  const user = userRows[0];
  if (!user) throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'User not found');

  // Rotate: revoke current token and issue a new one
  await pool.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1', [hash]);

  const accessToken = signAccessToken(user);
  return { accessToken };
}

export async function logout(refreshToken: string): Promise<void> {
  const hash = crypto.createHash('sha256').update(refreshToken).digest('hex');
  await pool.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1', [hash]);
}
