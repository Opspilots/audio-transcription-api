import { pool } from '../../db/pool';
import { AppError } from '../../middleware/errorHandler';
import type { JwtPayload } from '../../middleware/auth';
import type { CreateProjectInput, UpdateProjectInput } from './projects.schema';

interface Project {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  service_type: string;
  status: string;
  priority: string;
  repo_url: string | null;
  due_date: string | null;
  created_by: string | null;
  assigned_to: string | null;
  created_at: Date;
  updated_at: Date;
}

function orgFilter(user: JwtPayload) {
  return user.role === 'admin' || user.role === 'engineer'
    ? { condition: 'organization_id = $1', value: user.orgId }
    : { condition: 'organization_id = $1 AND created_by = $2', value: user.orgId };
}

export async function listProjects(
  user: JwtPayload,
  { status, serviceType, page, limit }: { status?: string; serviceType?: string; page: number; limit: number },
) {
  const params: unknown[] = [user.orgId];
  const conditions = ['organization_id = $1'];

  if (user.role === 'client') {
    params.push(user.sub);
    conditions.push(`created_by = $${params.length}`);
  }
  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }
  if (serviceType) {
    params.push(serviceType);
    conditions.push(`service_type = $${params.length}`);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const offset = (page - 1) * limit;

  const [{ rows }, countResult] = await Promise.all([
    pool.query<Project>(
      `SELECT * FROM projects ${where} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    ),
    pool.query<{ count: string }>(`SELECT COUNT(*) FROM projects ${where}`, params),
  ]);

  return { projects: rows, total: parseInt(countResult.rows[0].count, 10), page, limit };
}

export async function getProject(id: string, user: JwtPayload): Promise<Project> {
  const { rows } = await pool.query<Project>(
    'SELECT * FROM projects WHERE id = $1 AND organization_id = $2',
    [id, user.orgId],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Project not found');
  if (user.role === 'client' && rows[0].created_by !== user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'Access denied');
  }
  return rows[0];
}

export async function createProject(input: CreateProjectInput, user: JwtPayload): Promise<Project> {
  const { rows } = await pool.query<Project>(
    `INSERT INTO projects (organization_id, name, description, service_type, priority, repo_url, due_date, assigned_to, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [user.orgId, input.name, input.description ?? null, input.serviceType, input.priority,
     input.repoUrl ?? null, input.dueDate ?? null, input.assignedTo ?? null, user.sub],
  );
  return rows[0];
}

export async function updateProject(id: string, input: UpdateProjectInput, user: JwtPayload): Promise<Project> {
  const existing = await getProject(id, user);

  const updates: string[] = [];
  const params: unknown[] = [];

  const fieldMap: Record<string, unknown> = {
    name: input.name,
    description: input.description,
    service_type: input.serviceType,
    status: input.status,
    priority: input.priority,
    repo_url: input.repoUrl,
    due_date: input.dueDate,
    assigned_to: input.assignedTo,
  };

  for (const [col, val] of Object.entries(fieldMap)) {
    if (val !== undefined) {
      params.push(val);
      updates.push(`${col} = $${params.length}`);
    }
  }

  if (updates.length === 0) return existing;

  params.push(id);
  updates.push('updated_at = NOW()');

  const { rows } = await pool.query<Project>(
    `UPDATE projects SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params,
  );
  return rows[0];
}

export async function archiveProject(id: string, user: JwtPayload): Promise<void> {
  await getProject(id, user);
  await pool.query(
    "UPDATE projects SET status = 'archived', updated_at = NOW() WHERE id = $1",
    [id],
  );
}
