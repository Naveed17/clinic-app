import { ipcMain } from 'electron';
import type { Server as SocketIOServer } from 'socket.io';
import { ipcActor } from '../auth/ipc-guard';
import { announceTestOperation, findTestOperation } from './operations';

export function registerClinicTestsIpc(io?: SocketIOServer): void {
  ipcMain.handle('tests:call', async (_, name: unknown, input: unknown, authToken?: string) => {
    const operation = findTestOperation(name);
    const actor = await ipcActor(authToken, operation.roles);
    const result = await operation.run((input ?? {}) as never, actor);
    announceTestOperation(io, operation, result);
    return result;
  });
}
