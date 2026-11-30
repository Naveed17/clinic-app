import jwt from 'jsonwebtoken';
import type { Request } from 'express';
import { getPrisma } from '../database/client';
import { getJwtSecret, type JwtPayload } from '../backend/middleware/auth';
import type { AppRole } from '../backend/types';
import type { ActorContext } from '../utils/audit';

/** Who may do what with tokens (same rules on IPC and HTTP). */
export const TOKEN_ROLES = {
  deskStaff: ['admin', 'doctor', 'receptionist'] as AppRole[],
  cashStaff: ['admin', 'receptionist'] as AppRole[],
  prescribers: ['admin', 'doctor'] as AppRole[],
};

async function nameOf(userId: string): Promise<string | null> {
  try {
    const u = await getPrisma().user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}`.trim() || null : null;
  } catch {
    return null;
  }
}

/**
 * Checks the logged-in user on the main computer, where the screen talks over
 * IPC and the HTTP role checks never run. The screen sends the login JWT; its
 * signature proves who it is. Expiry is not enforced here because staff keep
 * the desktop app open through a whole shift.
 */
export async function ipcActor(token: unknown, roles: AppRole[]): Promise<ActorContext> {
  if (typeof token !== 'string' || !token) throw new Error('Please log in again.');
  let payload: JwtPayload;
  try {
    payload = jwt.verify(token, getJwtSecret(), { ignoreExpiration: true }) as JwtPayload;
  } catch {
    throw new Error('Please log in again.');
  }
  if (!roles.includes(payload.role)) throw new Error('You are not allowed to do this.');
  return { userId: payload.userId, userName: (await nameOf(payload.userId)) ?? payload.role };
}

/** Actor for an HTTP request that already passed `authenticate` (real name, not the role). */
export async function httpActor(req: Request): Promise<ActorContext | undefined> {
  if (!req.user) return undefined;
  return { userId: req.user.userId, userName: (await nameOf(req.user.userId)) ?? req.user.role };
}
