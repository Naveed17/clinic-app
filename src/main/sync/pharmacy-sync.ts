import { randomUUID } from 'node:crypto';
import { clinicMigrateApi } from '../backup/migrate-to-cloud.ipc';
import { getPrisma } from '../database/client';
import { PHARMACY_SYNC_LOG, PHARMACY_SYNC_META, PHARMACY_TABLES } from '../database/pharmacy-schema';
import { getLicenseRuntimeMeta } from '../license/license.ipc';
import { settleBill } from '../pharmacy/bills.service';
import { applyIncomingReset } from '../pharmacy/sale-reset.service';
import { refreshBatchCost, writeTx, type Tx } from '../pharmacy/stock';
import { lanFetch } from './lan-auth';
import { applyIncomingChanges } from './sync.engine';
import type { SyncChanges, SyncTableName } from './sync.types';

/**
 * Sync of the pharmacy tables. It is separate from the other tables because stock is the sum of
 * all movements: one row that never arrives makes the stock wrong for good. So rows are sent by
 * their place in this PC's log (see pharmacy-schema.ts), not by time, and older versions of the
 * app and the server, which know nothing of these tables, are left alone until they are updated.
 */

type Row = Record<string, unknown>;
type PharmacyTable = (typeof PHARMACY_TABLES)[number];
type PharmacyRows = Partial<Record<PharmacyTable, Row[]>>;

export interface PharmacyChunk {
  rows: PharmacyRows;
  /** Medicines, patients and bills the rows belong to, in case those did not arrive yet. */
  parents: SyncChanges;
}
export interface PharmacyLogState {
  epoch: string;
  seq: number;
}
/** What the log said before and after a chunk was saved. */
type Applied = { changed: number; before: number; after: number };

const CHUNK_ROWS = 150;
const THUMBNAIL_BUDGET = 5_000_000;
/** Covers saves that were still running on the server when the time was read. */
const CLOUD_OVERLAP_MS = 2 * 60_000;

const num = (value: unknown): number => Number(value ?? 0);
const marks = (values: unknown[]): string => values.map(() => '?').join(', ');

function toMs(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === 'number' || typeof value === 'bigint') return Number(value);
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isNaN(ms) ? 0 : ms;
}

// ── This PC's log ──

async function getMeta(tx: Tx, key: string): Promise<string | null> {
  const rows = await tx.$queryRawUnsafe<Array<{ value: string }>>(
    `SELECT "value" FROM "${PHARMACY_SYNC_META}" WHERE "key" = ?`,
    key,
  );
  return rows[0]?.value ?? null;
}

async function setMeta(tx: Tx, key: string, value: string | number): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT OR REPLACE INTO "${PHARMACY_SYNC_META}" ("key", "value") VALUES (?, ?)`,
    key,
    String(value),
  );
}

async function lastSeq(tx: Tx): Promise<number> {
  const rows = await tx.$queryRawUnsafe<Array<{ n: number | bigint | null }>>(
    `SELECT MAX("seq") AS n FROM "${PHARMACY_SYNC_LOG}"`,
  );
  return num(rows[0]?.n);
}

export async function pharmacyLogState(): Promise<PharmacyLogState> {
  const db = getPrisma();
  const epoch = await getMeta(db, 'epoch');
  if (!epoch) throw new Error('The pharmacy sync log is missing.');
  return { epoch, seq: await lastSeq(db) };
}

// ── Reading ──

async function rowsBy(table: string, column: string, ids: Iterable<unknown>): Promise<Row[]> {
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

/** The next rows after `since`. A bill always comes whole: with all its lines and its payments. */
export async function readPharmacyChunk(since: number): Promise<PharmacyChunk & { next: number; more: boolean }> {
  const log = await getPrisma().$queryRawUnsafe<Array<{ seq: number | bigint; tableName: PharmacyTable; id: string }>>(
    `SELECT * FROM "${PHARMACY_SYNC_LOG}" WHERE "seq" > ? ORDER BY "seq" LIMIT ?`,
    since,
    CHUNK_ROWS,
  );
  const rows: PharmacyRows = {};
  for (const table of PHARMACY_TABLES) {
    const ids = log.filter((l) => l.tableName === table).map((l) => l.id);
    if (ids.length > 0) rows[table] = await rowsBy(table, 'id', ids);
  }

  const saleIds = [...(rows.PharmacySale ?? []).map((r) => r.id), ...(rows.PharmacySaleLine ?? []).map((r) => r.saleId)];
  const parents: SyncChanges = {};
  if (saleIds.length > 0) {
    rows.PharmacySale = await rowsBy('PharmacySale', 'id', saleIds);
    rows.PharmacySaleLine = await rowsBy('PharmacySaleLine', 'saleId', saleIds);
    parents.Prescription = await rowsBy('Prescription', 'id', rows.PharmacySale.map((r) => r.prescriptionId));
    parents.Token = await rowsBy('Token', 'id', parents.Prescription.map((r) => r.tokenId));
    parents.Patient = await rowsBy('Patient', 'id', rows.PharmacySale.map((r) => r.patientId));
    parents.Invoice = await rowsBy('Invoice', 'id', saleIds);
    parents.InvoiceItem = await rowsBy('InvoiceItem', 'invoiceId', saleIds);
    parents.Payment = await rowsBy('Payment', 'invoiceId', saleIds);
    // The picture of a prescription can be large. The normal sync brings it anyway.
    let budget = THUMBNAIL_BUDGET;
    for (const rx of parents.Prescription) {
      budget -= String(rx.thumbnail ?? '').length;
      if (budget < 0) {
        delete rx.thumbnail;
        delete rx.thumbName;
      }
    }
  }
  const medicineIds = [
    ...(rows.PharmacyProduct ?? []).map((r) => r.id),
    ...[rows.PharmacyPurchaseItem, rows.PharmacyStockMovement, rows.PharmacySaleLine].flatMap((list) =>
      (list ?? []).map((r) => r.medicineId),
    ),
  ];
  parents.Medicine = await rowsBy('Medicine', 'id', medicineIds);
  parents.MedicineBatch = await rowsBy('MedicineBatch', 'medicineId', medicineIds);
  return { rows, parents, next: num(log.at(-1)?.seq ?? since), more: log.length === CHUNK_ROWS };
}

// ── Saving ──

/** Only what is newer than the row here, and was not deleted here since. */
async function newerOnly(table: SyncTableName, rows: Row[]): Promise<Row[]> {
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

/**
 * Two PCs that could not reach each other may each have added the same medicine. Names are unique,
 * so one of the two would be refused and its stock would have no medicine. The one with the higher
 * id gets a short mark after its name instead; every PC picks the same one.
 */
async function makeNamesUnique(rows: Row[]): Promise<string[]> {
  const db = getPrisma();
  const affected: string[] = [];
  for (const row of rows) {
    const [other] = await db.$queryRawUnsafe<Row[]>(
      `SELECT * FROM "Medicine" WHERE name = ? AND IFNULL(mg, -1) = IFNULL(?, -1) AND id != ? LIMIT 1`,
      row.name,
      row.mg ?? null,
      row.id,
    );
    if (!other) continue;
    const loser = String(row.id) > String(other.id) ? row : other;
    const name = `${String(row.name)} (${String(loser.id).slice(0, 4)})`;
    const updatedAt = toMs(loser.updatedAt) + 1;
    affected.push(String(row.id), String(other.id));
    if (loser === row) Object.assign(row, { name, updatedAt });
    else await db.$executeRawUnsafe(`UPDATE "Medicine" SET name = ?, updatedAt = ? WHERE id = ?`, name, updatedAt, loser.id);
  }
  return affected;
}

async function upsert(tx: Tx, table: PharmacyTable, columns: Set<string>, row: Row): Promise<number> {
  const names = Object.keys(row).filter((c) => columns.has(c));
  const values = names.map((c) => {
    const value = row[c] ?? null;
    return value !== null && (c.endsWith('At') || c === 'expiryDate') ? toMs(value) : value;
  });
  return tx.$executeRawUnsafe(
    `INSERT INTO "${table}" (${names.map((c) => `"${c}"`).join(', ')}) VALUES (${marks(names)})
     ON CONFLICT("id") DO UPDATE SET ${names.map((c) => `"${c}" = excluded."${c}"`).join(', ')}
     WHERE excluded."updatedAt" > "${table}"."updatedAt"`,
    ...values,
  );
}

/** Totals that follow from the rows: worked out again when rows of several PCs came together. */
async function settle(saleIds: Set<string>, batchIds: Set<string>): Promise<void> {
  for (const id of saleIds) await writeTx((tx) => settleBill(tx, id));
  for (const id of batchIds) await writeTx((tx) => refreshBatchCost(tx, id));
}

interface Touched {
  sales: Set<string>;
  batches: Set<string>;
}

async function saveChunk(chunk: PharmacyChunk, touched: Touched, peerHas?: (tx: Tx, a: Applied) => Promise<void>): Promise<Applied> {
  const parents: SyncChanges = {};
  for (const [table, rows] of Object.entries(chunk.parents ?? {}) as Array<[SyncTableName, Row[]]>) {
    const newer = rows?.length ? await newerOnly(table, rows) : [];
    if (newer.length > 0) parents[table] = newer;
  }
  const affected = parents.Medicine ? await makeNamesUnique(parents.Medicine) : [];
  const { appliedChanges } = await applyIncomingChanges(parents, []);

  const applied = await writeTx(async (tx) => {
    const before = await lastSeq(tx);
    let changed = 0;
    for (const table of PHARMACY_TABLES) {
      const rows = chunk.rows?.[table] ?? [];
      if (rows.length === 0) continue;
      const info = await tx.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${table}")`);
      const columns = new Set(info.map((c) => c.name));
      for (const row of rows) {
        if (!row.id || (await upsert(tx, table, columns, row)) === 0) continue;
        changed += 1;
        if (table === 'PharmacySaleLine' && row.kind === 'RETURN') touched.sales.add(String(row.saleId));
        if (table === 'PharmacyStockMovement' && (row.kind === 'PURCHASE' || row.kind === 'OPENING')) {
          touched.batches.add(String(row.batchId));
        }
      }
    }
    await applyIncomingReset(tx, chunk.rows ?? {});
    const result = { changed, before, after: await lastSeq(tx) };
    await peerHas?.(tx, result);
    return result;
  });
  // Send both medicines on once more: a peer may have refused one of them until now.
  if (affected.length > 0) {
    await writeTx((tx) =>
      tx.pharmacyProduct.updateMany({ where: { id: { in: affected } }, data: { updatedAt: new Date() } }),
    );
  }
  return { ...applied, changed: applied.changed + appliedChanges };
}

/** Save rows another PC sent to this one. */
export async function receivePharmacyChunk(chunk: PharmacyChunk): Promise<Applied> {
  const touched: Touched = { sales: new Set(), batches: new Set() };
  const applied = await saveChunk(chunk, touched);
  await settle(touched.sales, touched.batches);
  return applied;
}

// ── With the main PC ──

async function lanJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await lanFetch(url, init);
  if (!res.ok) throw new Error(`Pharmacy sync failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 150)}`);
  return (await res.json()) as T;
}

export const MAIN_PC_TOO_OLD = 'Pharmacy is waiting: update CareFlow on the main PC';

/** Returns how many rows came in, and a remark for the sync status if something has to be done. */
export async function syncPharmacyWithLan(url: string, peer: PharmacyLogState | undefined): Promise<{ received: number; note?: string }> {
  let own = await pharmacyLogState();
  // Nothing is lost: the rows stay in the log and go out once the main PC is updated.
  if (!peer?.epoch) return own.seq > 0 ? { received: 0, note: MAIN_PC_TOO_OLD } : { received: 0 };
  if (peer.epoch === own.epoch) {
    // This database was copied from that PC as a file. From here on it is a log of its own.
    await writeTx(async (tx) => {
      await tx.$executeRawUnsafe(`DELETE FROM "${PHARMACY_SYNC_META}"`);
      await setMeta(tx, 'epoch', randomUUID());
    });
    own = await pharmacyLogState();
  }

  const db = getPrisma();
  const sentKey = `sent:${peer.epoch}`;
  const gotKey = `got:${peer.epoch}`;
  let sent = num(await getMeta(db, sentKey));
  let got = num(await getMeta(db, gotKey));
  if (sent > own.seq) sent = 0;
  if (got > peer.seq) got = 0;

  for (let more = own.seq > sent; more; ) {
    const { rows, parents, next, more: rest } = await readPharmacyChunk(sent);
    const reply = await lanJson<Applied>(`${url}/api/sync/pharmacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows, parents }),
    });
    await setMeta(db, sentKey, next);
    // The main PC wrote only our own rows in between: no need to fetch them back.
    if (reply.before === got) {
      got = reply.after;
      await setMeta(db, gotKey, got);
    }
    peer = { ...peer, seq: Math.max(peer.seq, reply.after) };
    sent = next;
    more = rest;
  }

  let received = 0;
  const touched: Touched = { sales: new Set(), batches: new Set() };
  for (let more = peer.seq > got; more; ) {
    const page = await lanJson<PharmacyChunk & { next: number; more: boolean }>(`${url}/api/sync/pharmacy?since=${got}`);
    const applied = await saveChunk(page, touched, async (tx, a) => {
      await setMeta(tx, gotKey, page.next);
      // Everything new in our log came from there, so it does not have to go back.
      if (a.before === sent) await setMeta(tx, sentKey, a.after);
      sent = a.before === sent ? a.after : sent;
    });
    received += applied.changed;
    got = page.next;
    more = page.more;
  }
  await settle(touched.sales, touched.batches);
  return { received };
}

// ── With the cloud ──

export interface CloudPharmacyStatus {
  serverTime?: string;
  /** Missing on a server that does not know the pharmacy tables yet. */
  pharmacy?: { latest: string | null };
}

/** Dates as the cloud expects them. */
function forCloud(chunk: PharmacyChunk): PharmacyChunk {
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

export async function syncPharmacyWithCloud(
  status: CloudPharmacyStatus,
  opts: { all?: boolean } = {},
): Promise<{ sent: number; received: number; note?: string }> {
  const db = getPrisma();
  const own = await pharmacyLogState();
  if (!status.pharmacy || !status.serverTime) {
    return own.seq > 0
      ? { sent: 0, received: 0, note: 'Pharmacy is not in the cloud yet: the cloud server needs its update' }
      : { sent: 0, received: 0 };
  }
  const schemaId = getLicenseRuntimeMeta().schemaId || 'default';
  const sentKey = `sent:cloud:${schemaId}`;
  const gotKey = `got:cloud:${schemaId}`;
  const latest = status.pharmacy.latest;

  let from = opts.all || !latest ? 0 : num(await getMeta(db, sentKey));
  if (from > own.seq) from = 0;
  let sent = 0;
  for (let more = own.seq > from; more; ) {
    const { rows, parents, next, more: rest } = await readPharmacyChunk(from);
    const reply = await clinicMigrateApi<{ saved: number }>('/api/clinic/migrate/pharmacy', {
      method: 'POST',
      body: JSON.stringify(forCloud({ rows, parents })),
    });
    sent += num(reply.saved);
    from = next;
    await setMeta(db, sentKey, from);
    more = rest;
  }

  let received = 0;
  const got = opts.all ? null : await getMeta(db, gotKey);
  const since = got ? Date.parse(got) - CLOUD_OVERLAP_MS : null;
  if (latest && (since === null || Date.parse(latest) > since)) {
    const touched: Touched = { sales: new Set(), batches: new Set() };
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({
        ...(since === null ? {} : { since: new Date(since).toISOString() }),
        ...(cursor ? { cursor } : {}),
      });
      const page: PharmacyChunk & { next: string | null } = await clinicMigrateApi(`/api/clinic/migrate/pharmacy?${query}`);
      const applied = await saveChunk(page, touched, async (tx, a) => {
        if (a.before === from) {
          from = a.after;
          await setMeta(tx, sentKey, from);
        }
      });
      received += applied.changed;
      cursor = page.next;
    } while (cursor);
    await settle(touched.sales, touched.batches);
  }
  await setMeta(db, gotKey, status.serverTime);
  return { sent, received };
}
