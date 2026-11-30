import { ipcMain } from 'electron';
import { Prisma } from '@prisma/client';

/**
 * Prisma returns money columns as `Decimal` objects. They carry a function on
 * the instance, so Electron cannot send them over IPC and the renderer gets
 * "An object could not be cloned". Every IPC reply goes through here and any
 * Decimal becomes a plain number. Imported first in index.ts so it wraps every
 * handler, including ones registered while modules load.
 */
function toIpcSafe(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object' || depth > 25) return value;
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toNumber();
  if (value instanceof Date || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
  if (Array.isArray(value)) return value.map((v) => toIpcSafe(v, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = toIpcSafe(v, depth + 1);
  return out;
}

const originalHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = ((channel: string, listener: Parameters<typeof ipcMain.handle>[1]) =>
  originalHandle(channel, async (event, ...args) => toIpcSafe(await listener(event, ...args)))) as typeof ipcMain.handle;
