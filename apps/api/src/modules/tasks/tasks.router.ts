import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../../middleware/auth';
import { createTaskSchema, updateTaskSchema } from './tasks.schema';
import * as tasksService from './tasks.service';

// Mounted at /projects/:projectId/tasks and also /tasks/:id for direct access
const projectTasksRouter = Router({ mergeParams: true });
const tasksRouter = Router();

projectTasksRouter.use(requireAuth);
tasksRouter.use(requireAuth);

projectTasksRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const tasks = await tasksService.listTasks(req.params.projectId, req.user!);
    res.json({ data: tasks });
  } catch (err) { next(err); }
});

projectTasksRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = createTaskSchema.parse(req.body);
    const task = await tasksService.createTask(req.params.projectId, input, req.user!);
    res.status(201).json({ data: task });
  } catch (err) { next(err); }
});

tasksRouter.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const task = await tasksService.getTask(req.params.id, req.user!);
    res.json({ data: task });
  } catch (err) { next(err); }
});

tasksRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = updateTaskSchema.parse(req.body);
    const task = await tasksService.updateTask(req.params.id, input, req.user!);
    res.json({ data: task });
  } catch (err) { next(err); }
});

tasksRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await tasksService.cancelTask(req.params.id, req.user!);
    res.status(204).send();
  } catch (err) { next(err); }
});

export { projectTasksRouter, tasksRouter };
