import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { app } from '../../src/index';
import { pool } from '../../src/db/pool';
import { redisClient } from '../../src/config/redis';

let testOrgId: string;
let testUserId: string;

beforeAll(async () => {
  // Create test org and user
  const orgResult = await pool.query<{ id: string }>(
    `INSERT INTO organizations (name, slug) VALUES ('Test Org', 'test-org-${Date.now()}') RETURNING id`,
  );
  testOrgId = orgResult.rows[0].id;

  const hash = await bcrypt.hash('testpassword123', 10);
  const userResult = await pool.query<{ id: string }>(
    `INSERT INTO users (organization_id, email, password_hash, role, full_name)
     VALUES ($1, $2, $3, 'admin', 'Test Admin') RETURNING id`,
    [testOrgId, `test-${Date.now()}@example.com`, hash],
  );
  testUserId = userResult.rows[0].id;
});

afterAll(async () => {
  await pool.query('DELETE FROM organizations WHERE id = $1', [testOrgId]);
  await pool.end();
  await redisClient.quit();
});

describe('POST /v1/auth/login', () => {
  it('returns tokens on valid credentials', async () => {
    const userRow = await pool.query<{ email: string }>(
      'SELECT email FROM users WHERE id = $1',
      [testUserId],
    );
    const email = userRow.rows[0].email;

    const res = await request(app)
      .post('/v1/auth/login')
      .send({ email, password: 'testpassword123' });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.refreshToken).toBeTruthy();
    expect(res.body.data.user.email).toBe(email);
  });

  it('returns 401 on wrong password', async () => {
    const userRow = await pool.query<{ email: string }>(
      'SELECT email FROM users WHERE id = $1',
      [testUserId],
    );

    const res = await request(app)
      .post('/v1/auth/login')
      .send({ email: userRow.rows[0].email, password: 'wrongpassword' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns 400 on invalid request body', async () => {
    const res = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'not-an-email', password: '' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
