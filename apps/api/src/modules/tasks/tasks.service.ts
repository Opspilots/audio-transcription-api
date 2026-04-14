import { pool } from '../../db/pool';
import { AppError } from '../../middleware/errorHandler';
import type { JwtPayload } from '../../middleware/auth';
import type { CreateTaskInput, UpdateTaskInput } from './tasks.schema';

interface Task {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assignee_id: string | null;
  created_by: string | null;
  due_date: string | null;
  created_at: Date;
  updated_at: Date;
}

async function assertProjectAccess(projectId: string, user: JwtPayload): Promise<void> {
  const { rows } = await pool.query(
    'SELECT id FROM projects WHERE id = $1 AND organization_id = $2',
    [projectId, user.orgId],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Project not found');
}

export async function listTasks(projectId: string, user: JwtPayload): Promise<Task[]> {
  await assertProjectAccess(projectId, user);
  const { rows } = await pool.query<Task>(
    'SELECT * FROM tasks WHERE project_id = $1 ORDER BY created_at DESC',
    [projectId],
  );
  return rows;
}

export async function getTask(id: string, user: JwtPayload): Promise<Task> {
  const { rows } = await pool.query<Task>(
    `SELECT t.* FROM tasks t
     JOIN projects p ON p.id = t.project_id
     WHERE t.id = $1 AND p.organization_id = $2`,
    [id, user.orgId],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Task not found');
  return rows[0];
}

export async function createTask(projectId: string, input: CreateTaskInput, user: JwtPayload): Promise<Task> {
  await assertProjectAccess(projectId, user);
  const { rows } = await pool.query<Task>(
    `INSERT INTO tasks (project_id, title, description, priority, assignee_id, due_date, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [projectId, input.title, input.description ?? null, input.priority,
     input.assigneeId ?? null, input.dueDate ?? null, user.sub],
  );
  return rows[0];
}

export async function updateTask(id: string, input: UpdateTaskInput, user: JwtPayload): Promise<Task> {
  const existing = await getTask(id, user);

  const updates: string[] = [];
  const params: unknown[] = [];

  const fieldMap: Record<string, unknown> = {
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    assignee_id: input.assigneeId,
    due_date: input.dueDate,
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

  const { rows } = await pool.query<Task>(
    `UPDATE tasks SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params,
  );
  return rows[0];
}

export async function cancelTask(id: string, user: JwtPayload): Promise<void> {
  await getTask(id, user);
  await pool.query(
    "UPDATE tasks SET status = 'cancelled', updated_at = NOW() WHERE id = $1",
    [id],
  );
}
