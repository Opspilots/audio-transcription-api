import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/index';
import { pool } from '../../src/db/pool';
import { redisClient } from '../../src/config/redis';

describe('GET /health', () => {
  it('returns 200 with ok status when dependencies are healthy', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.checks.postgres).toBe('ok');
    expect(res.body.checks.redis).toBe('ok');
    expect(res.body).toHaveProperty('uptime');
    expect(res.body).toHaveProperty('timestamp');
  });
});

describe('GET /metrics', () => {
  it('returns Prometheus-format metrics', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('process_uptime_seconds');
    expect(res.text).toContain('process_memory_bytes');
  });
});

afterAll(async () => {
  await pool.end();
  await redisClient.quit();
});
