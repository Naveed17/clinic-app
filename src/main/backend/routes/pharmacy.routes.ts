import { Router } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { httpActor } from '../../auth/ipc-guard';
import { findOperation } from '../../pharmacy/operations';
import { requirePharmacy } from '../../pharmacy/pharmacy-access';
import { emitDataChange } from '../realtime';
import { asyncHandler } from '../utils/async-handler';

export function createPharmacyRouter(io: SocketIOServer): Router {
  const router = Router();

  router.post(
    '/:operation',
    (req, res, next) => {
      const operation = findOperation(req.params.operation);
      if (!operation) {
        res.status(404).json({ message: 'Unknown pharmacy operation.' });
        return;
      }
      requirePharmacy(operation.roles)(req, res, next);
    },
    asyncHandler(async (req, res) => {
      const operation = findOperation(req.params.operation);
      const actor = await httpActor(req);
      if (!operation || !actor) return;
      const result = await operation.run((req.body ?? {}) as never, actor);
      if (operation.writes) emitDataChange(io, 'pharmacy', 'updated');
      res.json(result);
    }),
  );

  return router;
}
