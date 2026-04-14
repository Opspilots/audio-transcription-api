import fs from 'fs';
import { Worker } from 'bullmq';
import OpenAI from 'openai';
import { pool } from '../db/pool';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { TranscriptionJobData } from './transcriptionQueue';

const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });

export const transcriptionWorker = new Worker<TranscriptionJobData>(
  'transcription',
  async (job) => {
    const { audioId, storagePath } = job.data;

    logger.info('Transcription job started', { audioId, jobId: job.id });

    // Mark as transcribing
    await pool.query(
      "UPDATE audio_recordings SET status = 'transcribing', updated_at = NOW() WHERE id = $1",
      [audioId],
    );

    // Call Whisper
    const fileStream = fs.createReadStream(storagePath);
    const response = await openai.audio.transcriptions.create({
      model: 'whisper-1',
      file: fileStream,
    });

    // Store transcription
    await pool.query(
      "UPDATE audio_recordings SET status = 'transcribed', transcription = $1, error_message = NULL, updated_at = NOW() WHERE id = $2",
      [response.text, audioId],
    );

    logger.info('Transcription complete', { audioId, jobId: job.id });
  },
  {
    connection: { url: env.REDIS_URL },
    concurrency: 3,
  },
);

transcriptionWorker.on('failed', async (job, err) => {
  if (!job) return;
  const { audioId } = job.data;
  logger.error('Transcription job failed', { audioId, jobId: job.id, err });

  // Only mark failed after all retries are exhausted
  if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
    await pool.query(
      "UPDATE audio_recordings SET status = 'failed', error_message = $1, updated_at = NOW() WHERE id = $2",
      [err.message, audioId],
    );
  }
});
