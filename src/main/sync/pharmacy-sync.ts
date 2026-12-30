import { getPrisma } from '../database/client';
import { PHARMACY_SYNC_LOG, PHARMACY_TABLES } from '../database/pharmacy-schema';
import { settleBill } from '../pharmacy/bills.service';
import { removedIn } from '../pharmacy/clinic-rows';
import { removeAgain } from '../pharmacy/products.service';
import { applyIncomingReset } from '../pharmacy/sale-reset.service';
import { noteIncomingStockReset } from '../pharmacy/stock-reset.service';
import { refreshBatchCost, refreshBatchTax, writeTx, type Tx } from '../pharmacy/stock';
import {
  cloudId, columnsOf, getMeta, lastSeq, logAgain, logState, newerOnly, readLog, rowsBy, setMeta, syncLogWithCloud,
  syncLogWithLan, toMs, upsertRow, type Applied, type LogChunk, type LogPart, type LogState, type Row,
} from './log-sync';
import { applyIncomingChanges } from './sync.engine';
import type { SyncChanges, SyncTableName } from './sync.types';

/**
 * Sync of the pharmacy tables. It is separate from the other tables because stock is the sum of
 * all movements: one row that never arrives makes the stock wrong for good. So rows are sent by
 * their place in this PC's log (see pharmacy-schema.ts), not by time, and older versions of the
 * app and the server, which know nothing of these tables, are left alone until they are updated.
 * How the log is exchanged is in log-sync.ts; here is what is special about the pharmacy.
 */

type PharmacyTable = (typeof PHARMACY_TABLES)[number];
export type PharmacyChunk = LogChunk<PharmacyTable>;

const THUMBNAIL_BUDGET = 5_000_000;

export const pharmacyLogState = (): Promise<LogState> => logState(PHARMACY_SYNC_LOG);

// ── Reading ──

/** The next rows after `since`. A bill always comes whole: with all its lines and its payments. */
export async function readPharmacyChunk(since: number): Promise<PharmacyChunk & { next: number; more: boolean }> {
  const { rows, next, more } = await readLog(PHARMACY_SYNC_LOG, PHARMACY_TABLES, since);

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
  return { rows, parents, next, more };
}

// ── Saving ──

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

/**
 * Item tax the cloud did not keep at first: a row that came from there has none, and is as new as
 * the one that has it. The log is told too, so that the tax goes on to the PCs behind this one.
 */
async function fillTax(tx: Tx, table: PharmacyTable, row: Row): Promise<number> {
  const [column, unknown] =
    table === 'PharmacyPurchaseItem' ? ['unitTax', 'IFNULL("unitTax", 0) = 0'] : table === 'PharmacySaleLine' ? ['tax', '"tax" IS NULL'] : [];
  if (!column || row[column] == null || (column === 'unitTax' && Number(row[column]) === 0)) return 0;
  const filled = await tx.$executeRawUnsafe(
    `UPDATE "${table}" SET "${column}" = ? WHERE "id" = ? AND "updatedAt" = ? AND ${unknown}`,
    Number(row[column]),
    row.id,
    toMs(row.updatedAt),
  );
  if (filled > 0) await logAgain(tx, PHARMACY_SYNC_LOG, table, row.id);
  return filled;
}

/** Totals that follow from the rows: worked out again when rows of several PCs came together. */
async function settle({ sales, batches, taxed, removed }: Touched): Promise<void> {
  for (const id of sales) await writeTx((tx) => settleBill(tx, id));
  for (const id of batches) await writeTx((tx) => refreshBatchCost(tx, id));
  for (const id of taxed) await writeTx((tx) => refreshBatchTax(tx, id));
  for (const id of removed) await writeTx((tx) => removeAgain(tx, id));
}

interface Touched {
  sales: Set<string>;
  batches: Set<string>;
  /** Batches of which a purchase came in that says its tax. */
  taxed: Set<string>;
  /** Products that another PC deleted. */
  removed: Set<string>;
}
const nothingYet = (): Touched => ({ sales: new Set(), batches: new Set(), taxed: new Set(), removed: new Set() });

async function saveChunk(chunk: PharmacyChunk, touched: Touched, peerHas?: (tx: Tx, a: Applied) => Promise<void>): Promise<Applied> {
  const parents: SyncChanges = {};
  for (const [table, rows] of Object.entries(chunk.parents ?? {}) as Array<[SyncTableName, Row[]]>) {
    const newer = rows?.length ? await newerOnly(table, rows) : [];
    if (newer.length > 0) parents[table] = newer;
  }
  const affected = parents.Medicine ? await makeNamesUnique(parents.Medicine) : [];
  const { appliedChanges } = await applyIncomingChanges(parents, []);

  const applied = await writeTx(async (tx) => {
    const before = await lastSeq(tx, PHARMACY_SYNC_LOG);
    let changed = 0;
    for (const table of PHARMACY_TABLES) {
      const rows = chunk.rows?.[table] ?? [];
      if (rows.length === 0) continue;
      const columns = await columnsOf(tx, table);
      for (const row of rows) {
        if (!row.id || ((await upsertRow(tx, table, columns, row)) || (await fillTax(tx, table, row))) === 0) continue;
        changed += 1;
        const removed = table === 'PharmacyProduct' ? removedIn(row) : null;
        if (removed) touched.removed.add(removed);
        if (table === 'PharmacyPurchaseItem' && row.unitTax != null) touched.taxed.add(String(row.batchId));
        if (table === 'PharmacySaleLine' && row.kind === 'RETURN') touched.sales.add(String(row.saleId));
        if (table === 'PharmacyStockMovement' && (row.kind === 'PURCHASE' || row.kind === 'OPENING')) {
          touched.batches.add(String(row.batchId));
        }
      }
    }
    await applyIncomingReset(tx, chunk.rows ?? {});
    noteIncomingStockReset(chunk.rows?.PharmacyProduct);
    const result = { changed, before, after: await lastSeq(tx, PHARMACY_SYNC_LOG) };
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
  const touched = nothingYet();
  const applied = await saveChunk(chunk, touched);
  await settle(touched);
  return applied;
}

function pharmacy(): LogPart {
  const touched = nothingYet();
  return {
    name: 'Pharmacy',
    path: 'pharmacy',
    prefix: '',
    log: PHARMACY_SYNC_LOG,
    read: readPharmacyChunk,
    save: (chunk, peerHas) => saveChunk(chunk, touched, peerHas),
    settle: () => settle(touched),
  };
}

export const syncPharmacyWithLan = (url: string, peer: LogState | undefined): Promise<{ received: number; note?: string }> =>
  syncLogWithLan(pharmacy(), url, peer);

// ── With the cloud ──

export interface CloudPharmacyStatus {
  serverTime?: string;
  /** Missing on a server that does not know the pharmacy tables yet. */
  pharmacy?: { latest: string | null; /** It keeps the tax of an item. */ itemTax?: boolean };
}

/** No cloud server knew the item tax before this day. */
const ITEM_TAX_SINCE = '2026-12-29T00:00:00.000Z';

export async function syncPharmacyWithCloud(
  status: CloudPharmacyStatus,
  opts: { all?: boolean } = {},
): Promise<{ sent: number; received: number; note?: string }> {
  // Once, as soon as the server keeps the item tax: send what it lost, and fetch what others sent.
  const taxKey = `itemTax:cloud:${cloudId()}`;
  const catchUp = status.pharmacy?.itemTax === true && !(await getMeta(getPrisma(), taxKey));
  if (catchUp) {
    await writeTx(async (tx) => {
      const rows = await tx.$queryRawUnsafe<Array<{ t: PharmacyTable; id: string }>>(
        `SELECT 'PharmacyPurchaseItem' AS t, "id" FROM "PharmacyPurchaseItem" WHERE "unitTax" <> 0
         UNION ALL SELECT 'PharmacySaleLine', "id" FROM "PharmacySaleLine" WHERE "tax" IS NOT NULL`,
      );
      for (const row of rows) await logAgain(tx, PHARMACY_SYNC_LOG, row.t, row.id);
    });
  }
  const result = await syncLogWithCloud(
    pharmacy(),
    { serverTime: status.serverTime, known: status.pharmacy },
    { ...opts, ...(catchUp ? { notAfter: ITEM_TAX_SINCE } : {}) },
  );
  if (catchUp) await setMeta(getPrisma(), taxKey, 1);
  return result;
}
