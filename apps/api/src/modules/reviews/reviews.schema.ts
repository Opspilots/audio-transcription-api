import { z } from 'zod';

export const submitReviewSchema = z.object({
  repoUrl: z.string().url(),
  branch: z.string().default('main'),
  commitSha: z.string().length(40).optional(),
});

export const updateReviewSchema = z.object({
  status: z.enum(['pending', 'processing', 'complete', 'failed']).optional(),
  findings: z.array(z.object({
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
    file: z.string(),
    line: z.number().int().optional(),
    message: z.string(),
    rule: z.string().optional(),
  })).optional(),
  reportUrl: z.string().url().optional(),
  reviewedBy: z.string().uuid().optional(),
});

export type SubmitReviewInput = z.infer<typeof submitReviewSchema>;
export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;
