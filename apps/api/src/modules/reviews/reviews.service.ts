import { pool } from '../../db/pool';
import { AppError } from '../../middleware/errorHandler';
import type { JwtPayload } from '../../middleware/auth';
import type { SubmitReviewInput, UpdateReviewInput } from './reviews.schema';

interface CodeReview {
  id: string;
  project_id: string;
  repo_url: string;
  branch: string;
  commit_sha: string | null;
  status: string;
  report_url: string | null;
  findings: unknown;
  submitted_by: string | null;
  reviewed_by: string | null;
  created_at: Date;
  updated_at: Date;
}

export async function listReviews(projectId: string, user: JwtPayload): Promise<CodeReview[]> {
  const { rows } = await pool.query<CodeReview>(
    `SELECT cr.* FROM code_reviews cr
     JOIN projects p ON p.id = cr.project_id
     WHERE cr.project_id = $1 AND p.organization_id = $2
     ORDER BY cr.created_at DESC`,
    [projectId, user.orgId],
  );
  return rows;
}

export async function getReview(id: string, user: JwtPayload): Promise<CodeReview> {
  const { rows } = await pool.query<CodeReview>(
    `SELECT cr.* FROM code_reviews cr
     JOIN projects p ON p.id = cr.project_id
     WHERE cr.id = $1 AND p.organization_id = $2`,
    [id, user.orgId],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Code review not found');
  return rows[0];
}

export async function submitReview(projectId: string, input: SubmitReviewInput, user: JwtPayload): Promise<CodeReview> {
  // Verify project access
  const { rows: projectRows } = await pool.query(
    'SELECT id FROM projects WHERE id = $1 AND organization_id = $2',
    [projectId, user.orgId],
  );
  if (!projectRows[0]) throw new AppError(404, 'NOT_FOUND', 'Project not found');

  const { rows } = await pool.query<CodeReview>(
    `INSERT INTO code_reviews (project_id, repo_url, branch, commit_sha, submitted_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [projectId, input.repoUrl, input.branch, input.commitSha ?? null, user.sub],
  );

  // TODO: enqueue async processing job via BullMQ
  return rows[0];
}

export async function updateReview(id: string, input: UpdateReviewInput, user: JwtPayload): Promise<CodeReview> {
  await getReview(id, user);

  const updates: string[] = [];
  const params: unknown[] = [];

  if (input.status !== undefined) { params.push(input.status); updates.push(`status = $${params.length}`); }
  if (input.findings !== undefined) { params.push(JSON.stringify(input.findings)); updates.push(`findings = $${params.length}`); }
  if (input.reportUrl !== undefined) { params.push(input.reportUrl); updates.push(`report_url = $${params.length}`); }
  if (input.reviewedBy !== undefined) { params.push(input.reviewedBy); updates.push(`reviewed_by = $${params.length}`); }

  if (updates.length === 0) return getReview(id, user);

  updates.push('updated_at = NOW()');
  params.push(id);

  const { rows } = await pool.query<CodeReview>(
    `UPDATE code_reviews SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params,
  );
  return rows[0];
}
