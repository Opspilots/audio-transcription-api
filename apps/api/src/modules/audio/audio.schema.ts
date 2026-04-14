import { z } from 'zod';

export const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/mpeg',        // mp3
  'audio/mp4',         // m4a
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/x-m4a',
] as const;

export const AUDIO_MAX_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB (Whisper API limit)

export const listAudioQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const updateAudioSchema = z.object({
  status: z.enum(['uploaded', 'queued', 'transcribing', 'transcribed', 'failed']).optional(),
  transcription: z.string().optional(),
  error_message: z.string().optional(),
  duration_sec: z.number().positive().optional(),
});

export type ListAudioQuery = z.infer<typeof listAudioQuerySchema>;
export type UpdateAudioInput = z.infer<typeof updateAudioSchema>;
