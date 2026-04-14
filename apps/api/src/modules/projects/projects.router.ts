import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth';
import { createProjectSchema, updateProjectSchema, listProjectsSchema } from './projects.schema';
import * as projectsService from './projects.service';

const router = Router();

router.use(requireAuth);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = listProjectsSchema.parse(req.query);
    const result = await projectsService.listProjects(req.user!, query);
    res.json({ data: result.projects, meta: { page: result.page, total: result.total } });
  } catch (err) { next(err); }
});

router.post('/', requireRole('admin', 'engineer'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = createProjectSchema.parse(req.body);
    const project = await projectsService.createProject(input, req.user!);
    res.status(201).json({ data: project });
  } catch (err) { next(err); }
});

router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const project = await projectsService.getProject(req.params.id, req.user!);
    res.json({ data: project });
  } catch (err) { next(err); }
});

router.patch('/:id', requireRole('admin', 'engineer'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = updateProjectSchema.parse(req.body);
    const project = await projectsService.updateProject(req.params.id, input, req.user!);
    res.json({ data: project });
  } catch (err) { next(err); }
});

router.delete('/:id', requireRole('admin'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    await projectsService.archiveProject(req.params.id, req.user!);
    res.status(204).send();
  } catch (err) { next(err); }
});

export { router as projectsRouter };
