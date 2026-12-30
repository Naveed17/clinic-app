import { Router } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { httpActor } from '../../auth/ipc-guard';
import { announceTestOperation, findTestOperation } from '../../clinic-tests/operations';
import { requireRole } from '../middleware/auth';
import { asyncHandler } from '../utils/async-handler';

export function createTestsRouter(io: SocketIOServer): Router {
  const router = Router();

  router.post(
    '/:operation',
    (req, res, next) => {
      try {
        requireRole(findTestOperation(req.params.operation).roles)(req, res, next);
      } catch (err) {
        res.status(403).json({ message: (err as Error).message });
      }
    },
    asyncHandler(async (req, res) => {
      const operation = findTestOperation(req.params.operation);
      const actor = await httpActor(req);
      if (!actor) return;
      const result = await operation.run((req.body ?? {}) as never, actor);
      announceTestOperation(io, operation, result);
      res.json(result);
    }),
  );

  return router;
}
