import type { Prisma } from '@prisma/client';
import type { RequestHandler } from 'express';
import type { ActivityInput, ActivityPage } from '../../shared/activity';
import { httpActor, ipcActor } from '../auth/ipc-guard';
import { getPrisma } from '../database/client';
import { recordAuditLog, type ActorContext } from '../utils/audit';
import { localDayBoundsFromDateStr } from '../utils/date';
import { ACTIONS, matchRequest, readEntry, ruleOf } from './activity-rules';

const REPEAT_MS = 10 * 60_000;
const lastSaved = new Map<string, number>();

function seenLately(key: string): boolean {
  const now = Date.now();
  for (const [k, at] of lastSaved) if (now - at > REPEAT_MS) lastSaved.delete(k);
  if (lastSaved.has(key)) return true;
  lastSaved.set(key, now);
  return false;
}

/** Writes one line. The work itself is done by now, so a problem here must not reach the user. */
async function note(name: string, args: unknown[], result: unknown, before: string, actor?: ActorContext): Promise<void> {
  const rule = ruleOf(name);
  if (!rule) return;
  try {
    const entityId = String(rule.id?.(args, result) ?? '');
    if (rule.repeats && seenLately(`${name} ${entityId} ${actor?.userId ?? ''}`)) return;
    const text = (await rule.text?.(args, result, before)) ?? '';
    await recordAuditLog({ action: name, entity: rule.area, entityId, details: { text }, actor });
  } catch (err) {
    console.warn('[Activity] Not written down:', name, err);
  }
}

/** Some work answers "not done" instead of failing: a cancelled file dialog, too little stock, a wrong password. */
const notDone = (result: unknown): boolean =>
  (Array.isArray(result) && result.length === 0) || (typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false);

const nameOfLogin = (result: unknown): ActorContext => {
  const user = result as { id?: string; name?: string } | null;
  return { userId: user?.id ?? null, userName: user?.name ?? null };
};

async function lookBefore(name: string, args: unknown[]): Promise<string> {
  try {
    return (await ruleOf(name)?.before?.(args)) ?? '';
  } catch {
    return '';
  }
}

/** Runs the work of a screen on this PC and writes it down. `token` is the login of that screen. */
export async function watchIpc(channel: string, args: unknown[], token: string | undefined, run: () => unknown): Promise<unknown> {
  // One channel for many operations.
  const [, module] = /^(pharmacy|tests):call$/.exec(channel) ?? [];
  const name = module ? `${module}:${String(args[0])}` : channel;
  if (!ruleOf(name)) return run();
  const given = module ? [args[1]] : args;
  const before = await lookBefore(name, given);
  const result = await run();
  if (name === 'auth:login') {
    void (notDone(result) ? note('auth:login-failed', given, result, '') : note(name, given, result, '', nameOfLogin(result)));
  } else if (!notDone(result)) {
    // Who it was is asked after the work: it must not wait for this.
    void ipcActor(token, ['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist'])
      .catch(() => undefined)
      .then((actor) => note(name, given, result, before, actor));
  }
  return result;
}

/** The same for the PCs that work through this one. */
export const watchHttp: RequestHandler = (req, res, next) => {
  const found = matchRequest(req.method, req.path.replace(/\/$/, ''), req.body);
  if (!found || !ruleOf(found.name)) return next();
  let result: unknown;
  const json = res.json.bind(res);
  res.json = (body) => {
    result = body;
    return json(body);
  };
  void lookBefore(found.name, found.args).then((before) => {
    res.on('finish', () => {
      const failed = res.statusCode >= 400 || notDone(result);
      if (found.name === 'auth:login') {
        void (failed ? note('auth:login-failed', found.args, result, '') : note(found.name, found.args, result, '', nameOfLogin(result)));
      } else if (!failed) {
        void httpActor(req).then((actor) => note(found.name, found.args, result, before, actor));
      }
    });
    next();
  });
};

export async function listActivity(input: ActivityInput): Promise<ActivityPage> {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(String(input?.from)) || !day.test(String(input?.to))) throw new Error('Choose the dates.');
  const db = getPrisma();
  const period = { createdAt: { gte: localDayBoundsFromDateStr(input.from).dayStart, lte: localDayBoundsFromDateStr(input.to).dayEnd } };
  const search = String(input.search ?? '').trim();
  const where: Prisma.AuditLogWhereInput = {
    ...period,
    ...(input.userId && { userId: String(input.userId) }),
    AND: [
      ...(input.area ? [{ action: { in: ACTIONS.filter((a) => a.area === input.area).map((a) => a.action) } }] : []),
      ...(search
        ? [{
            OR: [
              { userName: { contains: search } },
              { details: { contains: search } },
              { action: { in: ACTIONS.filter((a) => a.title.toLowerCase().includes(search.toLowerCase())).map((a) => a.action) } },
            ],
          }]
        : []),
    ],
  };
  const perPage = Math.min(100, Math.max(1, Math.trunc(Number(input.perPage)) || 25));
  const page = Math.max(0, Math.trunc(Number(input.page)) || 0);
  const [rows, total, people] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page * perPage, take: perPage }),
    db.auditLog.count({ where }),
    db.auditLog.findMany({ where: { ...period, userId: { not: null } }, distinct: ['userId'], orderBy: { createdAt: 'desc' }, select: { userId: true, userName: true } }),
  ]);
  return {
    rows: rows.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), who: r.userName ?? '', ...readEntry(r.action, r.details) })),
    total,
    people: people.map((p) => ({ id: p.userId ?? '', name: p.userName || 'No name' })).sort((a, b) => a.name.localeCompare(b.name)),
    areas: [...new Set(ACTIONS.map((a) => a.area))],
  };
}
