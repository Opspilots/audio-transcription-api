import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { requireAuth, requireRole } from '../../middleware/auth';
import { listAudioQuerySchema, updateAudioSchema, AUDIO_MAX_SIZE_BYTES } from './audio.schema';
import * as audioService from './audio.service';
import { AppError } from '../../middleware/errorHandler';
import { logger } from '../../config/logger';

const projectAudiosRouter = Router({ mergeParams: true });
const audiosRouter = Router();

// Configure multer — store to disk, validate MIME on upload
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      const uploadDir = audioService.buildUploadDir();
      cb(null, uploadDir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuidv4()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: AUDIO_MAX_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    try {
      // Multer calls fileFilter before the full file is stored — validate MIME here
      audioService.validateAudioFile(file as Express.Multer.File);
      cb(null, true);
    } catch (err) {
      cb(err as Error);
    }
  },
});

projectAudiosRouter.use(requireAuth);
audiosRouter.use(requireAuth);

// POST /v1/projects/:projectId/audios — upload a new audio file
projectAudiosRouter.post(
  '/',
  (req: Request, res: Response, next: NextFunction) => {
    upload.single('file')(req, res, (err) => {
      if (!err) return next();

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(413, 'FILE_TOO_LARGE', 'File exceeds the 25 MB limit'));
        }
        logger.warn('Multer error during audio upload', { code: err.code, message: err.message });
        return next(new AppError(400, 'UPLOAD_ERROR', err.message));
      }
      // fileFilter threw an AppError — pass it through
      next(err);
    });
  },
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'MISSING_FILE', 'No audio file provided. Send a multipart/form-data request with field "file"');
      }
      const recording = await audioService.uploadAudio(req.params.projectId, req.file, req.user!);
      res.status(201).json({ data: recording });
    } catch (err) {
      next(err);
    }
  },
);

// GET /v1/projects/:projectId/audios — list audio recordings for a project
projectAudiosRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = listAudioQuerySchema.parse(req.query);
    const result = await audioService.listAudios(req.params.projectId, query, req.user!);
    res.json({ data: result.data, meta: { total: result.total, page: query.page, limit: query.limit } });
  } catch (err) {
    next(err);
  }
});

// GET /v1/audios/:id — get a single audio recording
audiosRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const recording = await audioService.getAudio(req.params.id, req.user!);
    res.json({ data: recording });
  } catch (err) {
    next(err);
  }
});

// PATCH /v1/audios/:id — update status, transcription, or duration (internal/service use)
audiosRouter.patch('/:id', requireRole('admin', 'engineer'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = updateAudioSchema.parse(req.body);
    const recording = await audioService.updateAudio(req.params.id, input, req.user!);
    res.json({ data: recording });
  } catch (err) {
    next(err);
  }
});

// DELETE /v1/audios/:id — delete an audio recording and its file
audiosRouter.delete('/:id', requireRole('admin', 'engineer'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    await audioService.deleteAudio(req.params.id, req.user!);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

export { projectAudiosRouter, audiosRouter };
