import path from 'path';
import fs from 'fs';
import { pool } from '../../db/pool';
import { AppError } from '../../middleware/errorHandler';
import { logger } from '../../config/logger';
import type { JwtPayload } from '../../middleware/auth';
import type { ListAudioQuery, UpdateAudioInput } from './audio.schema';
import { ALLOWED_AUDIO_MIME_TYPES, AUDIO_MAX_SIZE_BYTES } from './audio.schema';
import { addTranscriptionJob } from '../../workers/transcriptionQueue';

interface AudioRecording {
  id: string;
  project_id: string;
  uploaded_by: string | null;
  original_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  duration_sec: number | null;
  status: string;
  transcription: string | null;
  error_message: string | null;
  created_at: Date;
  updated_at: Date;
}

export function validateAudioFile(file: Express.Multer.File): void {
  if (!ALLOWED_AUDIO_MIME_TYPES.includes(file.mimetype as typeof ALLOWED_AUDIO_MIME_TYPES[number])) {
    throw new AppError(
      400,
      'INVALID_MIME_TYPE',
      `Unsupported audio format: ${file.mimetype}. Allowed: ${ALLOWED_AUDIO_MIME_TYPES.join(', ')}`,
    );
  }
  if (file.size > AUDIO_MAX_SIZE_BYTES) {
    throw new AppError(
      413,
      'FILE_TOO_LARGE',
      `File size ${file.size} bytes exceeds the 25 MB limit`,
    );
  }
}

export async function uploadAudio(
  projectId: string,
  file: Express.Multer.File,
  user: JwtPayload,
): Promise<AudioRecording> {
  // Verify project access
  const { rows: projectRows } = await pool.query(
    'SELECT id FROM projects WHERE id = $1 AND organization_id = $2',
    [projectId, user.orgId],
  );
  if (!projectRows[0]) {
    // Clean up the uploaded file before throwing
    fs.unlink(file.path, (err) => {
      if (err) logger.warn('Failed to clean up orphaned upload', { path: file.path, err });
    });
    throw new AppError(404, 'NOT_FOUND', 'Project not found');
  }

  const { rows } = await pool.query<AudioRecording>(
    `INSERT INTO audio_recordings
       (project_id, uploaded_by, original_name, storage_path, mime_type, size_bytes, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'queued')
     RETURNING *`,
    [
      projectId,
      user.sub,
      file.originalname,
      file.path,
      file.mimetype,
      file.size,
    ],
  );

  logger.info('Audio file uploaded', {
    audioId: rows[0].id,
    projectId,
    userId: user.sub,
    originalName: file.originalname,
    mimeType: file.mimetype,
    sizeBytes: file.size,
  });

  await addTranscriptionJob(rows[0].id, file.path);

  return rows[0];
}

export async function listAudios(
  projectId: string,
  query: ListAudioQuery,
  user: JwtPayload,
): Promise<{ data: AudioRecording[]; total: number }> {
  const offset = (query.page - 1) * query.limit;

  const { rows: projectRows } = await pool.query(
    'SELECT id FROM projects WHERE id = $1 AND organization_id = $2',
    [projectId, user.orgId],
  );
  if (!projectRows[0]) throw new AppError(404, 'NOT_FOUND', 'Project not found');

  const [{ rows }, { rows: countRows }] = await Promise.all([
    pool.query<AudioRecording>(
      `SELECT ar.* FROM audio_recordings ar
       WHERE ar.project_id = $1
       ORDER BY ar.created_at DESC
       LIMIT $2 OFFSET $3`,
      [projectId, query.limit, offset],
    ),
    pool.query<{ count: string }>(
      'SELECT COUNT(*)::int as count FROM audio_recordings WHERE project_id = $1',
      [projectId],
    ),
  ]);

  return { data: rows, total: Number(countRows[0].count) };
}

export async function getAudio(id: string, user: JwtPayload): Promise<AudioRecording> {
  const { rows } = await pool.query<AudioRecording>(
    `SELECT ar.* FROM audio_recordings ar
     JOIN projects p ON p.id = ar.project_id
     WHERE ar.id = $1 AND p.organization_id = $2`,
    [id, user.orgId],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Audio recording not found');
  return rows[0];
}

export async function updateAudio(
  id: string,
  input: UpdateAudioInput,
  user: JwtPayload,
): Promise<AudioRecording> {
  await getAudio(id, user);

  const updates: string[] = [];
  const params: unknown[] = [];

  if (input.status !== undefined) {
    params.push(input.status);
    updates.push(`status = $${params.length}`);
  }
  if (input.transcription !== undefined) {
    params.push(input.transcription);
    updates.push(`transcription = $${params.length}`);
  }
  if (input.error_message !== undefined) {
    params.push(input.error_message);
    updates.push(`error_message = $${params.length}`);
  }
  if (input.duration_sec !== undefined) {
    params.push(input.duration_sec);
    updates.push(`duration_sec = $${params.length}`);
  }

  if (updates.length === 0) return getAudio(id, user);

  updates.push('updated_at = NOW()');
  params.push(id);

  const { rows } = await pool.query<AudioRecording>(
    `UPDATE audio_recordings SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params,
  );
  return rows[0];
}

export async function deleteAudio(id: string, user: JwtPayload): Promise<void> {
  const recording = await getAudio(id, user);

  // Remove file from disk
  fs.unlink(recording.storage_path, (err) => {
    if (err) logger.warn('Failed to delete audio file from storage', { path: recording.storage_path, err });
  });

  await pool.query('DELETE FROM audio_recordings WHERE id = $1', [id]);
  logger.info('Audio recording deleted', { audioId: id, userId: user.sub });
}

export function buildUploadDir(): string {
  const uploadDir = process.env.UPLOAD_DIR ?? path.join(process.cwd(), 'uploads', 'audio');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  return uploadDir;
}
