import { randomUUID } from 'node:crypto';
import { clinicMigrateApi } from '../backup/migrate-to-cloud.ipc';
import { getPrisma } from '../database/client';
import { PHARMACY_SYNC_META } from '../database/pharmacy-schema';
import { getLicenseRuntimeMeta } from '../license/license.ipc';
import { writeTx, type Tx } from '../pharmacy/stock';
import { lanFetch } from './lan-auth';
import type { SyncChanges, SyncTableName } from './sync.types';

/**
 * Sync by a log of row changes (see pharmacy-schema.ts), used for the pharmacy and for the test
 * tokens. Rows are sent by their place in this PC's log, not by time, and on a path of their own:
 * older versions of the app and the server, which do not know the tables, are left alone, and
 * nothing is lost until they are updated.
 */

export type Row = Record<string, unknown>;

export interface LogChunk<T extends string = string> {
  rows: Partial<Record<T, Row[]>>;
  /** Records the rows belong to, in case those did not arrive yet. */
  parents: SyncChanges;
}
export interface LogState {
  epoch: string;
  seq: number;
}
/** What the log said before and after a chunk was saved. */
export interface Applied {
  changed: number;
  before: number;
  after: number;
  /** Rows were not saved just as they came, so the sender has to fetch them. */
  corrected?: number;
}
export type LogPage = LogChunk & { next: number; more: boolean };

/** One group of tables. Made anew for every sync, as it may remember what has to be settled. */
export interface LogPart {
  name: string;
  /** Last part of the address, on the main PC and in the cloud. */
  path: string;
  /** Before the names of this part in the bookkeeping table. */
  prefix: string;
  log: string;
  read(since: number): Promise<LogPage>;
  save(chunk: LogChunk, peerHas?: (tx: Tx, a: Applied) => Promise<void>): Promise<Applied>;
  settle?(): Promise<void>;
}

export const CHUNK_ROWS = 150;
/** Covers saves that were still running on the server when the time was read. */
const CLOUD_OVERLAP_MS = 2 * 60_000;

export const num = (value: unknown): number => Number(value ?? 0);
export const marks = (values: unknown[]): string => values.map(() => '?').join(', ');

export function toMs(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === 'number' || typeof value === 'bigint') return Number(value);
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isNaN(ms) ? 0 : ms;
}

// ── This PC's log ──

export async function getMeta(tx: Tx, key: string): Promise<string | null> {
  const rows = await tx.$queryRawUnsafe<Array<{ value: string }>>(
    `SELECT "value" FROM "${PHARMACY_SYNC_META}" WHERE "key" = ?`,
    key,
  );
  return rows[0]?.value ?? null;
}

export async function setMeta(tx: Tx, key: string, value: string | number): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT OR REPLACE INTO "${PHARMACY_SYNC_META}" ("key", "value") VALUES (?, ?)`,
    key,
    String(value),
  );
}

export async function lastSeq(tx: Tx, log: string): Promise<number> {
  const rows = await tx.$queryRawUnsafe<Array<{ n: number | bigint | null }>>(`SELECT MAX("seq") AS n FROM "${log}"`);
  return num(rows[0]?.n);
}

export async function logState(log: string): Promise<LogState> {
  const db = getPrisma();
  const epoch = await getMeta(db, 'epoch');
  if (!epoch) throw new Error('The sync log is missing.');
  return { epoch, seq: await lastSeq(db, log) };
}

/** The next changed rows after `since`: their ids by table, and where the page after them starts. */
export async function readLog<T extends string>(
  log: string,
  tables: readonly T[],
  since: number,
): Promise<{ rows: Partial<Record<T, Row[]>>; next: number; more: boolean }> {
  const entries = await getPrisma().$queryRawUnsafe<Array<{ seq: number | bigint; tableName: T; id: string }>>(
    `SELECT * FROM "${log}" WHERE "seq" > ? ORDER BY "seq" LIMIT ?`,
    since,
    CHUNK_ROWS,
  );
  const rows: Partial<Record<T, Row[]>> = {};
  for (const table of tables) {
    const ids = entries.filter((l) => l.tableName === table).map((l) => l.id);
    if (ids.length > 0) rows[table] = await rowsBy(table, 'id', ids);
  }
  return { rows, next: num(entries.at(-1)?.seq ?? since), more: entries.length === CHUNK_ROWS };
}

/** Puts a row at the end of the log, so that it is sent once more. */
export async function logAgain(tx: Tx, log: string, table: string, id: unknown): Promise<void> {
  await tx.$executeRawUnsafe(`DELETE FROM "${log}" WHERE "tableName" = ? AND "id" = ?`, table, id);
  await tx.$executeRawUnsafe(`INSERT INTO "${log}" ("tableName", "id") VALUES (?, ?)`, table, id);
}

// ── Reading and saving rows ──

export async function rowsBy(table: string, column: string, ids: Iterable<unknown>): Promise<Row[]> {
  const values = [...new Set(ids)].filter((v) => v != null && v !== '');
  const out: Row[] = [];
  for (let i = 0; i < values.length; i += 400) {
    const part = values.slice(i, i + 400);
    out.push(
      ...(await getPrisma().$queryRawUnsafe<Row[]>(
        `SELECT * FROM "${table}" WHERE "${column}" IN (${marks(part)})`,
        ...part,
      )),
    );
  }
  return out;
}

/** Only what is newer than the row here, and was not deleted here since. */
export async function newerOnly(table: SyncTableName, rows: Row[]): Promise<Row[]> {
  const ids = rows.map((r) => r.id);
  const here = new Map((await rowsBy(table, 'id', ids)).map((r) => [r.id, toMs(r.updatedAt)]));
  const deleted = new Map<unknown, number>();
  const missing = ids.filter((id) => !here.has(id));
  for (let i = 0; i < missing.length; i += 400) {
    const part = missing.slice(i, i + 400);
    const found = await getPrisma().$queryRawUnsafe<Array<{ id: string; at: number | bigint }>>(
      `SELECT "id", CASE typeof("deletedAt") WHEN 'integer' THEN "deletedAt"
                ELSE CAST((julianday("deletedAt") - 2440587.5) * 86400000 AS INTEGER) END AS at
         FROM "_DeletedRecord" WHERE "tableName" = ? AND "id" IN (${marks(part)})`,
      table,
      ...part,
    );
    for (const d of found) deleted.set(d.id, num(d.at));
  }
  return rows.filter((r) => toMs(r.updatedAt) > (here.get(r.id) ?? deleted.get(r.id) ?? -1));
}

export async function columnsOf(tx: Tx, table: string): Promise<Set<string>> {
  const info = await tx.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${table}")`);
  return new Set(info.map((c) => c.name));
}

/** Saves the row if it is newer than the one here, or if `orIf` (SQL) says so for one just as new. */
export async function upsertRow(tx: Tx, table: string, columns: Set<string>, row: Row, orIf?: string): Promise<number> {
  const names = Object.keys(row).filter((c) => columns.has(c));
  const values = names.map((c) => {
    const value = row[c] ?? null;
    return value !== null && (c.endsWith('At') || c === 'expiryDate') ? toMs(value) : value;
  });
  return tx.$executeRawUnsafe(
    `INSERT INTO "${table}" (${names.map((c) => `"${c}"`).join(', ')}) VALUES (${marks(names)})
     ON CONFLICT("id") DO UPDATE SET ${names.map((c) => `"${c}" = excluded."${c}"`).join(', ')}
     WHERE excluded."updatedAt" > "${table}"."updatedAt"${
       orIf ? ` OR (excluded."updatedAt" = "${table}"."updatedAt" AND ${orIf})` : ''
     }`,
    ...values,
  );
}

// ── With the main PC ──

async function lanJson<T>(part: LogPart, url: string, init?: RequestInit): Promise<T> {
  const res = await lanFetch(url, init);
  if (!res.ok) throw new Error(`${part.name} sync failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 150)}`);
  return (await res.json()) as T;
}

/** Returns how many rows came in, and a remark for the sync status if something has to be done. */
export async function syncLogWithLan(part: LogPart, url: string, peer: LogState | undefined): Promise<{ received: number; note?: string }> {
  let own = await logState(part.log);
  // Nothing is lost: the rows stay in the log and go out once the main PC is updated.
  if (!peer?.epoch) return own.seq > 0 ? { received: 0, note: `${part.name} is waiting: update CareFlow on the main PC` } : { received: 0 };
  if (peer.epoch === own.epoch) {
    // This database was copied from that PC as a file. From here on it is a log of its own.
    await writeTx(async (tx) => {
      await tx.$executeRawUnsafe(`DELETE FROM "${PHARMACY_SYNC_META}"`);
      await setMeta(tx, 'epoch', randomUUID());
    });
    own = await logState(part.log);
  }

  const db = getPrisma();
  const address = `${url}/api/sync/${part.path}`;
  const sentKey = `${part.prefix}sent:${peer.epoch}`;
  const gotKey = `${part.prefix}got:${peer.epoch}`;
  let sent = num(await getMeta(db, sentKey));
  let got = num(await getMeta(db, gotKey));
  if (sent > own.seq) sent = 0;
  if (got > peer.seq) got = 0;

  for (let more = own.seq > sent; more; ) {
    const { rows, parents, next, more: rest } = await part.read(sent);
    const reply = await lanJson<Applied>(part, address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows, parents }),
    });
    await setMeta(db, sentKey, next);
    // The main PC wrote only our own rows in between: no need to fetch them back.
    if (reply.before === got && !reply.corrected) {
      got = reply.after;
      await setMeta(db, gotKey, got);
    }
    peer = { ...peer, seq: Math.max(peer.seq, reply.after) };
    sent = next;
    more = rest;
  }

  let received = 0;
  for (let more = peer.seq > got; more; ) {
    const page = await lanJson<LogPage>(part, `${address}?since=${got}`);
    const applied = await part.save(page, async (tx, a) => {
      await setMeta(tx, gotKey, page.next);
      // Everything new in our log came from there, so it does not have to go back.
      if (a.before !== sent || a.corrected) return;
      await setMeta(tx, sentKey, a.after);
      sent = a.after;
    });
    received += applied.changed;
    got = page.next;
    more = page.more;
  }
  await part.settle?.();
  return { received };
}

// ── With the cloud ──

/** Dates as the cloud expects them. */
function forCloud(chunk: LogChunk): LogChunk {
  const dates = (row: Row): Row =>
    Object.fromEntries(
      Object.entries(row).map(([c, v]) => {
        const isDate = v != null && (c.endsWith('At') || c === 'expiryDate' || c === 'dateOfBirth');
        return [c, isDate ? new Date(toMs(v)).toISOString() : v];
      }),
    );
  const all = <T extends object>(tables: T): T =>
    Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, (rows as Row[]).map(dates)])) as T;
  // The normal sync has already sent these two, and they are large.
  const parents = { ...chunk.parents };
  delete parents.Token;
  delete parents.Prescription;
  return { rows: all(chunk.rows), parents: all(parents) };
}

export const cloudId = (): string => getLicenseRuntimeMeta().schemaId || 'default';

/** `all`: compare everything once more. `notAfter`: fetch at least what the cloud got since then. */
export async function syncLogWithCloud(
  part: LogPart,
  status: { serverTime?: string; known: { latest: string | null } | undefined },
  opts: { all?: boolean; notAfter?: string } = {},
): Promise<{ sent: number; received: number; note?: string }> {
  const db = getPrisma();
  const own = await logState(part.log);
  if (!status.known || !status.serverTime) {
    return own.seq > 0
      ? { sent: 0, received: 0, note: `${part.name} is not in the cloud yet: the cloud server needs its update` }
      : { sent: 0, received: 0 };
  }
  const address = `/api/clinic/migrate/${part.path}`;
  const sentKey = `${part.prefix}sent:cloud:${cloudId()}`;
  const gotKey = `${part.prefix}got:cloud:${cloudId()}`;
  const latest = status.known.latest;

  let from = opts.all || !latest ? 0 : num(await getMeta(db, sentKey));
  if (from > own.seq) from = 0;
  let sent = 0;
  let corrected = 0;
  for (let more = own.seq > from; more; ) {
    const { rows, parents, next, more: rest } = await part.read(from);
    const reply = await clinicMigrateApi<{ saved: number; renumbered?: number }>(address, {
      method: 'POST',
      body: JSON.stringify(forCloud({ rows, parents })),
    });
    sent += num(reply.saved);
    corrected += num(reply.renumbered);
    from = next;
    await setMeta(db, sentKey, from);
    more = rest;
  }

  let received = 0;
  const got = opts.all ? null : await getMeta(db, gotKey);
  const since = got ? Math.min(Date.parse(got) - CLOUD_OVERLAP_MS, opts.notAfter ? Date.parse(opts.notAfter) : Infinity) : null;
  if (corrected > 0 || (latest && (since === null || Date.parse(latest) > since))) {
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({
        ...(since === null ? {} : { since: new Date(since).toISOString() }),
        ...(cursor ? { cursor } : {}),
      });
      const page: LogChunk & { next: string | null } = await clinicMigrateApi(`${address}?${query}`);
      const applied = await part.save(page, async (tx, a) => {
        if (a.before !== from || a.corrected) return;
        from = a.after;
        await setMeta(tx, sentKey, from);
      });
      received += applied.changed;
      cursor = page.next;
    } while (cursor);
    await part.settle?.();
  }
  await setMeta(db, gotKey, status.serverTime);
  return { sent, received };
}
