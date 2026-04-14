import { Queue } from 'bullmq';
import { env } from '../config/env';

export interface TranscriptionJobData {
  audioId: string;
  storagePath: string;
}

export const transcriptionQueue = new Queue<TranscriptionJobData>('transcription', {
  connection: { url: env.REDIS_URL },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 500 },
  },
});

export async function addTranscriptionJob(audioId: string, storagePath: string): Promise<void> {
  await transcriptionQueue.add('transcribe', { audioId, storagePath });
}
