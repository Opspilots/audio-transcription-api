import './config/env'; // Validate env first
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { initSentry } from './config/sentry';
import { logger } from './config/logger';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { healthRouter } from './middleware/health';
import { authRouter } from './modules/auth/auth.router';
import { projectsRouter } from './modules/projects/projects.router';
import { projectTasksRouter, tasksRouter } from './modules/tasks/tasks.router';
import { projectReviewsRouter, reviewsRouter } from './modules/reviews/reviews.router';
import { notificationsRouter } from './modules/notifications/notifications.router';
import { projectAudiosRouter, audiosRouter } from './modules/audio/audio.router';
import { transcriptionWorker } from './workers/transcriptionWorker';

initSentry();

const app = express();

// Security middleware
app.use(helmet());
app.use(cors({
  origin: env.CORS_ORIGINS.split(',').map((o) => o.trim()),
  credentials: true,
}));

// Body parsing — keep JSON limit low; multipart audio is handled by multer per-route
app.use(express.json({ limit: '1mb' }));

// Global rate limiting
app.use(rateLimit({
  windowMs: 60_000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
}));

// Observability (no auth needed)
app.use(healthRouter);

// API routes
const v1 = express.Router();

v1.use('/auth', authRouter);
v1.use('/projects', projectsRouter);
v1.use('/projects/:projectId/tasks', projectTasksRouter);
v1.use('/projects/:projectId/reviews', projectReviewsRouter);
v1.use('/tasks', tasksRouter);
v1.use('/reviews', reviewsRouter);
v1.use('/notifications', notificationsRouter);
v1.use('/projects/:projectId/audios', projectAudiosRouter);
v1.use('/audios', audiosRouter);

app.use('/v1', v1);

// Error handler (must be last)
app.use(errorHandler);

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on port ${env.PORT}`, { env: env.NODE_ENV });
});

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  Promise.all([
    new Promise<void>((resolve) => server.close(() => resolve())),
    transcriptionWorker.close(),
  ]).then(() => {
    logger.info('Server and workers closed');
    process.exit(0);
  });
});

export { app };
