import { ipcMain } from 'electron';
import type { ActivityInput } from '../../shared/activity';
import { ipcActor } from '../auth/ipc-guard';
import { watchEveryCall } from '../ipc-safe';
import { listActivity, watchIpc } from './activity.service';

/** The login each window last told of: most calls do not bring it along. */
const logins = new Map<number, string>();

export function registerActivityIpc(): void {
  ipcMain.on('activity:who', (event, token: unknown) => {
    if (typeof token === 'string' && token) logins.set(event.sender.id, token);
    else logins.delete(event.sender.id);
  });
  watchEveryCall((event, channel, args, run) => watchIpc(channel, args, logins.get(event.sender.id), run));
  ipcMain.handle('activity:list', async (_, input: ActivityInput, token?: string) => {
    await ipcActor(token, ['admin']);
    return listActivity(input);
  });
}
