import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth';
import { submitReviewSchema, updateReviewSchema } from './reviews.schema';
import * as reviewsService from './reviews.service';

const projectReviewsRouter = Router({ mergeParams: true });
const reviewsRouter = Router();

projectReviewsRouter.use(requireAuth);
reviewsRouter.use(requireAuth);

projectReviewsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const reviews = await reviewsService.listReviews(req.params.projectId, req.user!);
    res.json({ data: reviews });
  } catch (err) { next(err); }
});

projectReviewsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = submitReviewSchema.parse(req.body);
    const review = await reviewsService.submitReview(req.params.projectId, input, req.user!);
    res.status(201).json({ data: review });
  } catch (err) { next(err); }
});

reviewsRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const review = await reviewsService.getReview(req.params.id, req.user!);
    res.json({ data: review });
  } catch (err) { next(err); }
});

reviewsRouter.patch('/:id', requireRole('admin', 'engineer'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = updateReviewSchema.parse(req.body);
    const review = await reviewsService.updateReview(req.params.id, input, req.user!);
    res.json({ data: review });
  } catch (err) { next(err); }
});

export { projectReviewsRouter, reviewsRouter };
