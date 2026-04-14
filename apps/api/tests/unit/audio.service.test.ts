/**
 * Unit tests for audio.service — pure logic that does not touch the database.
 *
 * Covers:
 *  - validateAudioFile: MIME type and size validation
 *  - buildUploadDir: directory creation and env-var override
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs';

// ── Mock heavy modules before importing the service ─────────────────────────

vi.mock('../../src/db/pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('../../src/workers/transcriptionQueue', () => ({
  addTranscriptionJob: vi.fn(),
  transcriptionQueue: { close: vi.fn() },
}));
vi.mock('../../src/config/env', () => ({
  env: {
    JWT_SECRET: 'test-secret-that-is-long-enough-32c',
    JWT_REFRESH_SECRET: 'test-refresh-secret-that-is-long-32',
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_IN: '30d',
    NODE_ENV: 'test',
    OPENAI_API_KEY: 'test-key',
  },
}));

import { validateAudioFile, buildUploadDir } from '../../src/modules/audio/audio.service';
import { ALLOWED_AUDIO_MIME_TYPES, AUDIO_MAX_SIZE_BYTES } from '../../src/modules/audio/audio.schema';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'test.wav',
    encoding: '7bit',
    mimetype: 'audio/wav',
    destination: '/tmp',
    filename: 'test.wav',
    path: '/tmp/test.wav',
    size: 1024,
    buffer: Buffer.alloc(0),
    stream: null as unknown as NodeJS.ReadableStream,
    ...overrides,
  };
}

// ── validateAudioFile ─────────────────────────────────────────────────────────

describe('validateAudioFile', () => {
  it.each(ALLOWED_AUDIO_MIME_TYPES)(
    'accepts MIME type %s',
    (mimeType) => {
      expect(() => validateAudioFile(makeFile({ mimetype: mimeType }))).not.toThrow();
    },
  );

  it('throws INVALID_MIME_TYPE for an unsupported format (text/plain)', () => {
    expect(() =>
      validateAudioFile(makeFile({ mimetype: 'text/plain' })),
    ).toThrow(expect.objectContaining({ code: 'INVALID_MIME_TYPE', statusCode: 400 }));
  });

  it('throws INVALID_MIME_TYPE for video/mp4', () => {
    expect(() =>
      validateAudioFile(makeFile({ mimetype: 'video/mp4' })),
    ).toThrow(expect.objectContaining({ code: 'INVALID_MIME_TYPE', statusCode: 400 }));
  });

  it('throws INVALID_MIME_TYPE for application/octet-stream', () => {
    expect(() =>
      validateAudioFile(makeFile({ mimetype: 'application/octet-stream' })),
    ).toThrow(expect.objectContaining({ code: 'INVALID_MIME_TYPE' }));
  });

  it('accepts a file exactly at the 25 MB size limit', () => {
    expect(() =>
      validateAudioFile(makeFile({ size: AUDIO_MAX_SIZE_BYTES })),
    ).not.toThrow();
  });

  it('throws FILE_TOO_LARGE for a file one byte over the limit', () => {
    expect(() =>
      validateAudioFile(makeFile({ size: AUDIO_MAX_SIZE_BYTES + 1 })),
    ).toThrow(expect.objectContaining({ code: 'FILE_TOO_LARGE', statusCode: 413 }));
  });

  it('includes the unsupported MIME type in the error message', () => {
    let errorMessage = '';
    try {
      validateAudioFile(makeFile({ mimetype: 'image/png' }));
    } catch (err: unknown) {
      errorMessage = (err as Error).message;
    }
    expect(errorMessage).toContain('image/png');
  });
});

// ── buildUploadDir ────────────────────────────────────────────────────────────

describe('buildUploadDir', () => {
  const originalUploadDir = process.env.UPLOAD_DIR;

  afterEach(() => {
    // Restore env after each test
    if (originalUploadDir === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = originalUploadDir;
    }
  });

  it('returns the directory from UPLOAD_DIR env var when set', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-test-'));
    process.env.UPLOAD_DIR = tmpDir;

    const result = buildUploadDir();

    expect(result).toBe(tmpDir);
    fs.rmdirSync(tmpDir, { recursive: true });
  });

  it('creates the directory if it does not already exist', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-test-base-'));
    const targetDir = path.join(tmpBase, 'nested', 'upload', 'dir');
    process.env.UPLOAD_DIR = targetDir;

    expect(fs.existsSync(targetDir)).toBe(false);

    buildUploadDir();

    expect(fs.existsSync(targetDir)).toBe(true);
    fs.rmdirSync(tmpBase, { recursive: true });
  });

  it('falls back to <cwd>/uploads/audio when UPLOAD_DIR is not set', () => {
    delete process.env.UPLOAD_DIR;

    const result = buildUploadDir();

    expect(result).toBe(path.join(process.cwd(), 'uploads', 'audio'));
    // Clean up if created
    try { fs.rmdirSync(result); } catch { /* may not exist */ }
  });
});
