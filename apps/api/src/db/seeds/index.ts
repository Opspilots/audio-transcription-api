import bcrypt from 'bcrypt';
import { pool } from '../pool';
import { logger } from '../../config/logger';

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Create demo organization
    const orgResult = await client.query<{ id: string }>(
      `INSERT INTO organizations (name, slug, plan)
       VALUES ('Demo Agency', 'demo-agency', 'pro')
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
    );
    const orgId = orgResult.rows[0].id;
    logger.info(`Org: ${orgId}`);

    // Create admin user
    const adminHash = await bcrypt.hash('admin123!', 12);
    const adminResult = await client.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, password_hash, role, full_name)
       VALUES ($1, 'admin@demo.io', $2, 'admin', 'Demo Admin')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
       RETURNING id`,
      [orgId, adminHash],
    );
    logger.info(`Admin user: ${adminResult.rows[0].id}`);

    // Create engineer user
    const engHash = await bcrypt.hash('engineer123!', 12);
    await client.query(
      `INSERT INTO users (organization_id, email, password_hash, role, full_name)
       VALUES ($1, 'engineer@demo.io', $2, 'engineer', 'Demo Engineer')
       ON CONFLICT (email) DO NOTHING`,
      [orgId, engHash],
    );

    // Create a sample project
    await client.query(
      `INSERT INTO projects (organization_id, name, service_type, status, created_by)
       VALUES ($1, 'Client Alpha — Website Redesign', 'development', 'active', $2)
       ON CONFLICT DO NOTHING`,
      [orgId, adminResult.rows[0].id],
    );

    await client.query('COMMIT');
    logger.info('Seed complete');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  logger.error('Seed failed', { err });
  process.exit(1);
});
