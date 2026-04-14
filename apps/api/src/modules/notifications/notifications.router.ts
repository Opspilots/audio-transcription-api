import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../../middleware/auth';
import { z } from 'zod';
import * as notificationsService from './notifications.service';

const router = Router();

router.use(requireAuth);

const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    const result = await notificationsService.listNotifications(req.user!, { page, limit });
    res.json({ data: result.notifications, meta: { page: result.page, total: result.total } });
  } catch (err) { next(err); }
});

router.patch('/:id/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await notificationsService.markRead(req.params.id, req.user!.sub);
    res.status(204).send();
  } catch (err) { next(err); }
});

router.patch('/read-all', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await notificationsService.markAllRead(req.user!.sub);
    res.status(204).send();
  } catch (err) { next(err); }
});

export { router as notificationsRouter };
