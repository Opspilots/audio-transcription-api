import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AppError } from '../../src/middleware/errorHandler';

// Mock the db pool so unit tests don't need a real database
vi.mock('../../src/db/pool', () => ({
  pool: {
    query: vi.fn(),
  },
}));

vi.mock('../../src/config/env', () => ({
  env: {
    JWT_SECRET: 'test-secret-that-is-long-enough-32c',
    JWT_REFRESH_SECRET: 'test-refresh-secret-that-is-long-32',
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_IN: '30d',
    NODE_ENV: 'test',
  },
}));

import { pool } from '../../src/db/pool';
import * as authService from '../../src/modules/auth/auth.service';
import bcrypt from 'bcrypt';

const mockPool = pool as { query: ReturnType<typeof vi.fn> };

describe('authService.login', () => {
  beforeEach(() => vi.clearAllMocks());

  it('throws INVALID_CREDENTIALS when user not found', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });

    await expect(authService.login({ email: 'x@x.com', password: 'pw' }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', statusCode: 401 });
  });

  it('throws INVALID_CREDENTIALS when password does not match', async () => {
    const hash = await bcrypt.hash('correct-password', 10);
    mockPool.query.mockResolvedValueOnce({
      rows: [{
        id: 'user-1',
        organization_id: 'org-1',
        email: 'a@b.com',
        password_hash: hash,
        role: 'admin',
        full_name: 'Test User',
        is_active: true,
      }],
    });

    await expect(authService.login({ email: 'a@b.com', password: 'wrong' }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('returns tokens and user on successful login', async () => {
    const hash = await bcrypt.hash('secret', 10);
    mockPool.query
      .mockResolvedValueOnce({
        rows: [{
          id: 'user-1',
          organization_id: 'org-1',
          email: 'a@b.com',
          password_hash: hash,
          role: 'admin',
          full_name: 'Admin User',
          is_active: true,
        }],
      })
      .mockResolvedValueOnce({ rows: [] }); // refresh token insert

    const result = await authService.login({ email: 'a@b.com', password: 'secret' });

    expect(result.accessToken).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
    expect(result.user.email).toBe('a@b.com');
    expect(result.user).not.toHaveProperty('password_hash');
  });
});

describe('authService.refresh', () => {
  beforeEach(() => vi.clearAllMocks());

  it('throws when token not found', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });

    await expect(authService.refresh({ refreshToken: 'bad-token' }))
      .rejects.toMatchObject({ code: 'INVALID_REFRESH_TOKEN' });
  });

  it('throws when token is revoked', async () => {
    mockPool.query.mockResolvedValueOnce({
      rows: [{ user_id: 'user-1', expires_at: new Date(Date.now() + 1000000), revoked_at: new Date() }],
    });

    await expect(authService.refresh({ refreshToken: 'revoked-token' }))
      .rejects.toMatchObject({ code: 'INVALID_REFRESH_TOKEN' });
  });
});
