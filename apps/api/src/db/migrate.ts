import fs from 'fs';
import path from 'path';
import { pool } from './pool';
import { logger } from '../config/logger';

async function migrate() {
  const client = await pool.connect();

  try {
    // Create migrations tracking table
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        run_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Get already-run migrations
    const { rows } = await client.query<{ name: string }>(
      'SELECT name FROM _migrations ORDER BY id',
    );
    const ran = new Set(rows.map((r) => r.name));

    // Read migration files sorted alphabetically
    const migrationsDir = path.join(__dirname, 'migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql') && !f.includes('down'))
      .sort();

    for (const file of files) {
      if (ran.has(file)) {
        logger.debug(`Migration already run: ${file}`);
        continue;
      }

      logger.info(`Running migration: ${file}`);
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');

      // Strip everything after "-- down:" marker to only run "up" portion
      const upSql = sql.split('-- down:')[0];

      await client.query('BEGIN');
      try {
        await client.query(upSql);
        await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        logger.info(`Migration complete: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    logger.info('All migrations complete');
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((err) => {
  logger.error('Migration failed', { err });
  process.exit(1);
});
