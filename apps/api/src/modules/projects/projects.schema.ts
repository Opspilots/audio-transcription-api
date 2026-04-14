import { z } from 'zod';

export const createProjectSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  serviceType: z.enum(['code_review', 'development', 'marketing']),
  priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
  repoUrl: z.string().url().optional(),
  dueDate: z.string().date().optional(),
  assignedTo: z.string().uuid().optional(),
});

export const updateProjectSchema = createProjectSchema
  .partial()
  .extend({
    status: z.enum(['scoping', 'active', 'in_review', 'delivered', 'archived']).optional(),
  });

export const listProjectsSchema = z.object({
  status: z.string().optional(),
  serviceType: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
