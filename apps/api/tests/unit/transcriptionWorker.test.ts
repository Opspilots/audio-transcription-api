/**
 * Unit tests for the transcription worker job processor.
 *
 * The worker is a BullMQ Worker that:
 *  1. Sets status → 'transcribing'
 *  2. Calls OpenAI Whisper with the audio file stream
 *  3. On success: sets status → 'transcribed' + stores transcription text
 *  4. On failure (after all retries): sets status → 'failed' + stores error_message
 *
 * All external dependencies (DB pool, OpenAI, BullMQ) are mocked.
 * Temporary files are created for storagePaths so fs.createReadStream does not throw.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';

// ── Mocks (hoisted before all imports) ───────────────────────────────────────

const mockPoolQuery = vi.fn();
vi.mock('../../src/db/pool', () => ({
  pool: { query: mockPoolQuery },
}));

vi.mock('../../src/config/env', () => ({
  env: {
    OPENAI_API_KEY: 'test-key',
    REDIS_URL: 'redis://localhost:6379',
    NODE_ENV: 'test',
  },
}));

const mockCreateTranscription = vi.fn();
vi.mock('openai', () => ({
  default: vi.fn().mockImplementation(() => ({
    audio: {
      transcriptions: {
        create: mockCreateTranscription,
      },
    },
  })),
}));

// Prevent BullMQ Worker from connecting to Redis — capture the job processor fn
type JobProcessor = (job: unknown) => Promise<void>;
let capturedProcessor: JobProcessor | undefined;

type FailedHandler = (job: unknown, err: Error) => Promise<void>;
const registeredHandlers: Record<string, FailedHandler> = {};

vi.mock('bullmq', () => ({
  Worker: vi.fn().mockImplementation((_queue: string, processor: JobProcessor) => {
    capturedProcessor = processor;
    return {
      on: vi.fn().mockImplementation((event: string, handler: FailedHandler) => {
        registeredHandlers[event] = handler;
      }),
      close: vi.fn(),
    };
  }),
  Queue: vi.fn().mockImplementation(() => ({
    add: vi.fn(),
    close: vi.fn(),
  })),
}));

// ── Import module under test (after mocks are established) ───────────────────

await import('../../src/workers/transcriptionWorker');

// ── Fake ReadStream returned by fs.createReadStream ──────────────────────────
// Prevents async ENOENT errors from real file system access in unit tests.

const fakeStream = { pipe: vi.fn(), on: vi.fn() } as unknown as fs.ReadStream;

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeJob(overrides: Partial<{
  id: string;
  data: { audioId: string; storagePath: string };
  attemptsMade: number;
  opts: { attempts: number };
}> = {}) {
  return {
    id: 'job-1',
    data: { audioId: 'audio-uuid-1', storagePath: '/audio/file.wav' },
    attemptsMade: 1,
    opts: { attempts: 3 },
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('transcription worker — job processor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Stub fs.createReadStream so no real file I/O occurs in unit tests
    vi.spyOn(fs, 'createReadStream').mockReturnValue(fakeStream);
  });

  it('sets status to transcribing before calling Whisper', async () => {
    mockCreateTranscription.mockResolvedValueOnce({ text: 'Hello world.' });

    await capturedProcessor!(makeJob());

    // First DB call must set status = 'transcribing'
    const firstCall = mockPoolQuery.mock.calls[0];
    expect(firstCall[0]).toContain("status = 'transcribing'");
    expect(firstCall[1]).toEqual(['audio-uuid-1']);
  });

  it('calls OpenAI Whisper with the whisper-1 model and the audio stream', async () => {
    mockCreateTranscription.mockResolvedValueOnce({ text: 'Test transcript.' });

    await capturedProcessor!(makeJob());

    expect(fs.createReadStream).toHaveBeenCalledWith('/audio/file.wav');
    expect(mockCreateTranscription).toHaveBeenCalledOnce();
    expect(mockCreateTranscription).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'whisper-1', file: fakeStream }),
    );
  });

  it('sets status to transcribed and stores the transcription text on success', async () => {
    const transcriptionText = 'The quick brown fox.';
    mockCreateTranscription.mockResolvedValueOnce({ text: transcriptionText });

    await capturedProcessor!(makeJob());

    // Second DB call must set status = 'transcribed' with the text
    const secondCall = mockPoolQuery.mock.calls[1];
    expect(secondCall[0]).toContain("status = 'transcribed'");
    expect(secondCall[1]).toEqual([transcriptionText, 'audio-uuid-1']);

    expect(mockPoolQuery).toHaveBeenCalledTimes(2);
  });

  it('propagates the error when OpenAI rejects so BullMQ can retry', async () => {
    const apiError = new Error('OpenAI 429 rate limit');
    mockCreateTranscription.mockRejectedValueOnce(apiError);

    await expect(capturedProcessor!(makeJob())).rejects.toThrow('OpenAI 429 rate limit');
  });

  it('only sets transcribing before the error — does not mark as failed in the processor', async () => {
    mockCreateTranscription.mockRejectedValueOnce(new Error('timeout'));

    try {
      await capturedProcessor!(makeJob());
    } catch {
      // expected to reject
    }

    // Only the 'transcribing' update should have been executed; no 'failed' update
    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    expect(mockPoolQuery.mock.calls[0][0]).toContain("status = 'transcribing'");
  });
});

describe('transcription worker — failed event handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(fs, 'createReadStream').mockReturnValue(fakeStream);
  });

  it('marks status as failed with the error message after all retries are exhausted', async () => {
    const handler = registeredHandlers['failed'];
    expect(handler).toBeDefined();

    // attemptsMade (3) === opts.attempts (3) → final failure
    const job = makeJob({ attemptsMade: 3, opts: { attempts: 3 } });
    await handler(job, new Error('Service unavailable'));

    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("status = 'failed'"),
      ['Service unavailable', 'audio-uuid-1'],
    );
  });

  it('does not mark as failed when retries remain (attemptsMade < attempts)', async () => {
    const handler = registeredHandlers['failed'];
    expect(handler).toBeDefined();

    // attemptsMade (1) < opts.attempts (3) → more retries to go
    const job = makeJob({ attemptsMade: 1, opts: { attempts: 3 } });
    await handler(job, new Error('transient error'));

    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it('gracefully handles a null job (BullMQ passes null on some failure paths)', async () => {
    const handler = registeredHandlers['failed'];
    expect(handler).toBeDefined();

    // Should not throw
    await expect(handler(null, new Error('boom'))).resolves.toBeUndefined();
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });
});
