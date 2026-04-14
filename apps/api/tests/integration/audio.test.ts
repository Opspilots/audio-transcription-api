/**
 * Integration tests for the audio upload and transcription API.
 *
 * Covers:
 *  - POST /v1/projects/:projectId/audios  (upload)
 *  - GET  /v1/projects/:projectId/audios  (list)
 *  - GET  /v1/audios/:id                  (get single)
 *  - PATCH /v1/audios/:id                 (update status/transcription)
 *  - DELETE /v1/audios/:id                (delete)
 *  - Cross-organisation data isolation
 *  - Role-based access control (admin, engineer, client)
 *
 * The BullMQ transcription queue is mocked so these tests only require
 * PostgreSQL (not Redis or OpenAI).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import path from 'path';
import fs from 'fs';

// ── Mock heavy dependencies before any app import ───────────────────────────

// Prevent BullMQ worker from connecting to Redis during tests
vi.mock('../../src/workers/transcriptionWorker', () => ({
  transcriptionWorker: { close: vi.fn().mockResolvedValue(undefined) },
}));

// Capture addTranscriptionJob calls without touching Redis
const mockAddTranscriptionJob = vi.fn().mockResolvedValue(undefined);
vi.mock('../../src/workers/transcriptionQueue', () => ({
  addTranscriptionJob: mockAddTranscriptionJob,
  transcriptionQueue: { close: vi.fn().mockResolvedValue(undefined) },
}));

// ── App imports (after mocks are hoisted) ────────────────────────────────────

import { app } from '../../src/index';
import { pool } from '../../src/db/pool';
import { env } from '../../src/config/env';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeToken(payload: { sub: string; orgId: string; role: string; email: string }): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '15m' });
}

/** Minimal valid WAV buffer — passes MIME type check (audio/wav). */
function minimalWavBuffer(): Buffer {
  // RIFF header (44 bytes) with zero-length audio data chunk
  const buf = Buffer.alloc(44);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36, 4);          // chunk size
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);         // subchunk1 size
  buf.writeUInt16LE(1, 20);          // PCM format
  buf.writeUInt16LE(1, 22);          // 1 channel
  buf.writeUInt32LE(44100, 24);      // sample rate
  buf.writeUInt32LE(88200, 28);      // byte rate
  buf.writeUInt16LE(2, 32);          // block align
  buf.writeUInt16LE(16, 34);         // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(0, 40);          // data chunk size = 0
  return buf;
}

// ── Test state ────────────────────────────────────────────────────────────────

let orgId: string;
let projectId: string;
let adminToken: string;
let engineerToken: string;
let clientToken: string;

// A second organisation — used to verify data isolation
let otherOrgId: string;
let otherProjectId: string;
let otherToken: string;

const createdAudioIds: string[] = [];

// ── Setup / Teardown ─────────────────────────────────────────────────────────

beforeAll(async () => {
  const ts = Date.now();
  const hash = await bcrypt.hash('password', 10);

  // Primary organisation
  const orgRow = await pool.query<{ id: string }>(
    `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
    ['Audio Test Org', `audio-test-${ts}`],
  );
  orgId = orgRow.rows[0].id;

  const [adminRow, engRow, clientRow] = await Promise.all([
    pool.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, password_hash, role, full_name)
       VALUES ($1, $2, $3, 'admin', 'Admin User') RETURNING id`,
      [orgId, `admin-${ts}@test.com`, hash],
    ),
    pool.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, password_hash, role, full_name)
       VALUES ($1, $2, $3, 'engineer', 'Engineer User') RETURNING id`,
      [orgId, `eng-${ts}@test.com`, hash],
    ),
    pool.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, password_hash, role, full_name)
       VALUES ($1, $2, $3, 'client', 'Client User') RETURNING id`,
      [orgId, `client-${ts}@test.com`, hash],
    ),
  ]);

  const adminId = adminRow.rows[0].id;
  const engId = engRow.rows[0].id;
  const clientId = clientRow.rows[0].id;

  const projRow = await pool.query<{ id: string }>(
    `INSERT INTO projects (organization_id, name, service_type)
     VALUES ($1, 'Test Project', 'development') RETURNING id`,
    [orgId],
  );
  projectId = projRow.rows[0].id;

  adminToken = makeToken({ sub: adminId, orgId, role: 'admin', email: `admin-${ts}@test.com` });
  engineerToken = makeToken({ sub: engId, orgId, role: 'engineer', email: `eng-${ts}@test.com` });
  clientToken = makeToken({ sub: clientId, orgId, role: 'client', email: `client-${ts}@test.com` });

  // Second organisation — no shared data with primary
  const otherOrgRow = await pool.query<{ id: string }>(
    `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
    ['Other Org', `other-org-${ts}`],
  );
  otherOrgId = otherOrgRow.rows[0].id;

  const otherUserRow = await pool.query<{ id: string }>(
    `INSERT INTO users (organization_id, email, password_hash, role, full_name)
     VALUES ($1, $2, $3, 'admin', 'Other Admin') RETURNING id`,
    [otherOrgId, `other-${ts}@test.com`, hash],
  );

  const otherProjRow = await pool.query<{ id: string }>(
    `INSERT INTO projects (organization_id, name, service_type)
     VALUES ($1, 'Other Project', 'development') RETURNING id`,
    [otherOrgId],
  );
  otherProjectId = otherProjRow.rows[0].id;
  otherToken = makeToken({ sub: otherUserRow.rows[0].id, orgId: otherOrgId, role: 'admin', email: `other-${ts}@test.com` });
});

afterAll(async () => {
  // Clean up uploaded files
  for (const audioId of createdAudioIds) {
    const { rows } = await pool.query<{ storage_path: string }>(
      'SELECT storage_path FROM audio_recordings WHERE id = $1',
      [audioId],
    );
    if (rows[0]) {
      try { fs.unlinkSync(rows[0].storage_path); } catch { /* already deleted */ }
    }
  }

  // Cascade delete removes all dependent rows
  await pool.query('DELETE FROM organizations WHERE id = ANY($1)', [[orgId, otherOrgId]]);
  await pool.end();
});

// ── Test suites ───────────────────────────────────────────────────────────────

describe('POST /v1/projects/:projectId/audios — upload audio', () => {
  it('returns 201 and queues a transcription job for a valid WAV upload', async () => {
    mockAddTranscriptionJob.mockClear();

    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'recording.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(201);
    expect(res.body.data.id).toBeTruthy();
    expect(res.body.data.status).toBe('queued');
    expect(res.body.data.mime_type).toBe('audio/wav');
    expect(res.body.data.original_name).toBe('recording.wav');
    expect(res.body.data.project_id).toBe(projectId);

    // Transcription job must be enqueued
    expect(mockAddTranscriptionJob).toHaveBeenCalledOnce();
    expect(mockAddTranscriptionJob).toHaveBeenCalledWith(
      res.body.data.id,
      expect.any(String),
    );

    createdAudioIds.push(res.body.data.id);
  });

  it('returns 201 for an MP3 upload by an engineer', async () => {
    // A minimal MP3 frame header — enough for multer MIME check
    const mp3Buffer = Buffer.from([0xFF, 0xFB, 0x90, 0x00, ...Buffer.alloc(128)]);

    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .attach('file', mp3Buffer, { filename: 'audio.mp3', contentType: 'audio/mpeg' });

    expect(res.status).toBe(201);
    expect(res.body.data.mime_type).toBe('audio/mpeg');
    createdAudioIds.push(res.body.data.id);
  });

  it('returns 201 for a client uploading audio', async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${clientToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'client.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(201);
    createdAudioIds.push(res.body.data.id);
  });

  it('returns 401 when no token is provided', async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .attach('file', minimalWavBuffer(), { filename: 'x.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 for an invalid token', async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', 'Bearer not-a-real-token')
      .attach('file', minimalWavBuffer(), { filename: 'x.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('returns 400 when no file is attached', async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'multipart/form-data');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MISSING_FILE');
  });

  it('returns 400 for an unsupported MIME type (text/plain)', async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from('hello'), { filename: 'bad.txt', contentType: 'text/plain' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_MIME_TYPE');
  });

  it('returns 413 for a file that exceeds the 25 MB limit', async () => {
    // Create a buffer just over 25 MB
    const overLimitBuffer = Buffer.alloc(25 * 1024 * 1024 + 1);

    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', overLimitBuffer, { filename: 'huge.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('returns 404 when the project does not belong to the user\'s organisation', async () => {
    // adminToken is for orgId — otherProjectId belongs to otherOrgId
    const res = await request(app)
      .post(`/v1/projects/${otherProjectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'x.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 404 for a non-existent projectId', async () => {
    const res = await request(app)
      .post('/v1/projects/00000000-0000-0000-0000-000000000000/audios')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'x.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(404);
  });
});

describe('GET /v1/projects/:projectId/audios — list audio recordings', () => {
  it('returns 200 with a paginated list of audio recordings', async () => {
    const res = await request(app)
      .get(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.meta).toMatchObject({
      page: 1,
      limit: 20,
    });
    expect(typeof res.body.meta.total).toBe('number');
    // We uploaded at least 3 recordings in the previous describe block
    expect(res.body.meta.total).toBeGreaterThanOrEqual(3);
  });

  it('respects page and limit query parameters', async () => {
    const res = await request(app)
      .get(`/v1/projects/${projectId}/audios?page=1&limit=1`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.meta.limit).toBe(1);
  });

  it('returns an empty list for page beyond the last page', async () => {
    const res = await request(app)
      .get(`/v1/projects/${projectId}/audios?page=9999&limit=20`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(0);
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).get(`/v1/projects/${projectId}/audios`);
    expect(res.status).toBe(401);
  });

  it('returns 404 when the project belongs to a different organisation', async () => {
    const res = await request(app)
      .get(`/v1/projects/${otherProjectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(404);
  });

  it('returns 400 for an invalid limit value', async () => {
    const res = await request(app)
      .get(`/v1/projects/${projectId}/audios?limit=9999`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
  });
});

describe('GET /v1/audios/:id — get a single audio recording', () => {
  let audioId: string;

  beforeAll(async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'get-test.wav', contentType: 'audio/wav' });
    audioId = res.body.data.id;
    createdAudioIds.push(audioId);
  });

  it('returns 200 with the full recording object', async () => {
    const res = await request(app)
      .get(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(audioId);
    expect(res.body.data.status).toBe('queued');
    expect(res.body.data).toHaveProperty('transcription');
    expect(res.body.data).toHaveProperty('created_at');
  });

  it('is accessible by an engineer in the same organisation', async () => {
    const res = await request(app)
      .get(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${engineerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(audioId);
  });

  it('is accessible by a client in the same organisation', async () => {
    const res = await request(app)
      .get(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${clientToken}`);

    expect(res.status).toBe(200);
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).get(`/v1/audios/${audioId}`);
    expect(res.status).toBe(401);
  });

  it('returns 404 for a recording from a different organisation', async () => {
    // otherToken belongs to otherOrgId — audioId belongs to orgId
    const res = await request(app)
      .get(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(res.status).toBe(404);
  });

  it('returns 404 for a non-existent id', async () => {
    const res = await request(app)
      .get('/v1/audios/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(404);
  });
});

describe('PATCH /v1/audios/:id — update audio recording', () => {
  let audioId: string;

  beforeAll(async () => {
    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'patch-test.wav', contentType: 'audio/wav' });
    audioId = res.body.data.id;
    createdAudioIds.push(audioId);
  });

  it('allows an admin to update status and transcription', async () => {
    const res = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'transcribed', transcription: 'Hello world.' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('transcribed');
    expect(res.body.data.transcription).toBe('Hello world.');
  });

  it('allows an engineer to update the recording', async () => {
    const res = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ duration_sec: 30.5 });

    expect(res.status).toBe(200);
    expect(res.body.data.duration_sec).toBe(30.5);
  });

  it('returns 403 when a client tries to update', async () => {
    const res = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ status: 'failed' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 401 without a token', async () => {
    const res = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .send({ status: 'failed' });

    expect(res.status).toBe(401);
  });

  it('returns 400 for an invalid status value', async () => {
    const res = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'invalid-status' });

    expect(res.status).toBe(400);
  });

  it('returns 404 for a recording from a different organisation', async () => {
    const res = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ status: 'failed' });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /v1/audios/:id — delete audio recording', () => {
  it('returns 204 and removes the recording when called by an admin', async () => {
    // Upload a dedicated recording for deletion
    const upload = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'to-delete-admin.wav', contentType: 'audio/wav' });
    const audioId = upload.body.data.id;

    const del = await request(app)
      .delete(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(del.status).toBe(204);

    // Verify it is gone from the database
    const get = await request(app)
      .get(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(get.status).toBe(404);
  });

  it('returns 204 when deleted by an engineer', async () => {
    const upload = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'to-delete-eng.wav', contentType: 'audio/wav' });
    const audioId = upload.body.data.id;

    const del = await request(app)
      .delete(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${engineerToken}`);

    expect(del.status).toBe(204);
  });

  it('returns 403 when a client attempts to delete', async () => {
    const upload = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'client-cant-delete.wav', contentType: 'audio/wav' });
    const audioId = upload.body.data.id;
    createdAudioIds.push(audioId);

    const del = await request(app)
      .delete(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${clientToken}`);

    expect(del.status).toBe(403);
    expect(del.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 401 without a token', async () => {
    const res = await request(app)
      .delete('/v1/audios/00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(401);
  });

  it('returns 404 for a recording from a different organisation', async () => {
    const upload = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'cross-org.wav', contentType: 'audio/wav' });
    const audioId = upload.body.data.id;
    createdAudioIds.push(audioId);

    const del = await request(app)
      .delete(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(del.status).toBe(404);
  });

  it('returns 404 for a non-existent id', async () => {
    const res = await request(app)
      .delete('/v1/audios/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(404);
  });
});

describe('Full upload → transcription status flow (simulated)', () => {
  it('status progresses from queued → transcribing → transcribed via PATCH', async () => {
    // Step 1: upload — status should be 'queued'
    const upload = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'flow-test.wav', contentType: 'audio/wav' });

    expect(upload.status).toBe(201);
    const audioId = upload.body.data.id;
    expect(upload.body.data.status).toBe('queued');
    createdAudioIds.push(audioId);

    // Step 2: simulate worker setting status to transcribing
    const transcribing = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'transcribing' });

    expect(transcribing.status).toBe(200);
    expect(transcribing.body.data.status).toBe('transcribing');

    // Step 3: simulate Whisper completing successfully
    const transcribed = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'transcribed', transcription: 'This is the transcribed text.' });

    expect(transcribed.status).toBe(200);
    expect(transcribed.body.data.status).toBe('transcribed');
    expect(transcribed.body.data.transcription).toBe('This is the transcribed text.');
    expect(transcribed.body.data.error_message).toBeNull();

    // Step 4: verify the final state is persisted
    const get = await request(app)
      .get(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(get.body.data.status).toBe('transcribed');
    expect(get.body.data.transcription).toBe('This is the transcribed text.');
  });

  it('status moves to failed with an error_message on worker failure', async () => {
    const upload = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'fail-test.wav', contentType: 'audio/wav' });

    const audioId = upload.body.data.id;
    createdAudioIds.push(audioId);

    // Simulate worker marking the job as failed after retries are exhausted
    const failed = await request(app)
      .patch(`/v1/audios/${audioId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'failed', error_message: 'OpenAI API error: rate limit exceeded' });

    expect(failed.status).toBe(200);
    expect(failed.body.data.status).toBe('failed');
    expect(failed.body.data.error_message).toBe('OpenAI API error: rate limit exceeded');
  });
});

describe('Transcription job enqueueing', () => {
  it('calls addTranscriptionJob with the audio id and storage path on every upload', async () => {
    mockAddTranscriptionJob.mockClear();

    const res = await request(app)
      .post(`/v1/projects/${projectId}/audios`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', minimalWavBuffer(), { filename: 'queue-check.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(201);
    const audioId = res.body.data.id;
    createdAudioIds.push(audioId);

    expect(mockAddTranscriptionJob).toHaveBeenCalledOnce();
    const [calledAudioId, calledPath] = mockAddTranscriptionJob.mock.calls[0];
    expect(calledAudioId).toBe(audioId);
    expect(path.isAbsolute(calledPath)).toBe(true);
    expect(calledPath).toMatch(/\.wav$/);
  });
});
