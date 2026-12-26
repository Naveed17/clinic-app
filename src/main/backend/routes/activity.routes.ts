import { Router } from 'express';
import type { ActivityInput } from '../../../shared/activity';
import { listActivity } from '../../activity/activity.service';
import { requireRole } from '../middleware/auth';
import { asyncHandler } from '../utils/async-handler';

export function createActivityRouter(): Router {
  const router = Router();
  router.post('/list', requireRole(['admin']), asyncHandler(async (req, res) => {
    res.json(await listActivity(req.body as ActivityInput));
  }));
  return router;
}
