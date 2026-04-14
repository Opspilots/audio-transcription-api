import { Router, Request, Response } from 'express';
import { pool } from '../db/pool';
import { redisClient } from '../config/redis';
import { logger } from '../config/logger';

const router = Router();

interface HealthStatus {
  status: 'ok' | 'degraded' | 'error';
  timestamp: string;
  version: string;
  uptime: number;
  checks: Record<string, 'ok' | 'error'>;
}

router.get('/health', async (_req: Request, res: Response) => {
  const checks: Record<string, 'ok' | 'error'> = {};

  // Check PostgreSQL
  try {
    await pool.query('SELECT 1');
    checks.postgres = 'ok';
  } catch (err) {
    logger.error('Health check: postgres failed', { err });
    checks.postgres = 'error';
  }

  // Check Redis
  try {
    await redisClient.ping();
    checks.redis = 'ok';
  } catch (err) {
    logger.error('Health check: redis failed', { err });
    checks.redis = 'error';
  }

  const hasErrors = Object.values(checks).some((v) => v === 'error');
  const status: HealthStatus = {
    status: hasErrors ? 'degraded' : 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version ?? 'unknown',
    uptime: process.uptime(),
    checks,
  };

  res.status(hasErrors ? 503 : 200).json(status);
});

// Prometheus-compatible metrics (basic)
router.get('/metrics', (_req: Request, res: Response) => {
  const metrics = [
    `# HELP process_uptime_seconds Process uptime in seconds`,
    `# TYPE process_uptime_seconds gauge`,
    `process_uptime_seconds ${process.uptime().toFixed(2)}`,
    `# HELP process_memory_bytes Process memory usage`,
    `# TYPE process_memory_bytes gauge`,
    `process_memory_bytes{type="heapUsed"} ${process.memoryUsage().heapUsed}`,
    `process_memory_bytes{type="heapTotal"} ${process.memoryUsage().heapTotal}`,
    `process_memory_bytes{type="rss"} ${process.memoryUsage().rss}`,
  ].join('\n');

  res.set('Content-Type', 'text/plain; version=0.0.4').send(metrics + '\n');
});

export { router as healthRouter };
