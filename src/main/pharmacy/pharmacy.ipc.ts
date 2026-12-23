import { ipcMain } from 'electron';
import type { Server as SocketIOServer } from 'socket.io';
import { emitDataChange } from '../backend/realtime';
import { findOperation } from './operations';
import { pharmacyActor } from './pharmacy-access';

export function registerPharmacyIpc(io?: SocketIOServer): void {
  ipcMain.handle('pharmacy:call', async (_, name: unknown, input: unknown, authToken?: string) => {
    const operation = findOperation(name);
    if (!operation) throw new Error('Unknown pharmacy operation.');
    const actor = await pharmacyActor(authToken, operation.roles);
    const result = await operation.run((input ?? {}) as never, actor);
    if (operation.writes && io) emitDataChange(io, 'pharmacy', 'updated');
    return result;
  });
}
