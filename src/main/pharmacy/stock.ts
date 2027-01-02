import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../database/client';
import {
  NO_EXPIRY,
  expiryDateOf,
  isExpired,
  parseExpiryDate,
  roundUnitPrice,
  type OpeningStockInput,
  type PackUnit,
} from '../../shared/pharmacy';
import { STOCK_RESET_ID } from '../database/stock-reset-note';
import type { ActorContext } from '../utils/audit';
import { readJson } from './clinic-rows';

export type Tx = Prisma.TransactionClient;

/** A row taken away by a reset is emptied and gets the time 0. Nothing real is older than this (1973). */
export const REAL = 100_000_000_000;
/** For `where`: only the rows that were not taken away by a reset. */
export const isReal = { createdAt: { gt: new Date(REAL) } };

/** The pharmacy write that is running, if any. */
let lastWrite: Promise<unknown> = Promise.resolve();

/**
 * Every pharmacy write, one after the other. The LAN PCs write through this same process, so two
 * bills saved at the same moment are queued here, and the second one sees the stock the first one
 * left. Leaving the waiting to SQLite instead made bills time out when several came at once. Its
 * write lock is still taken before anything is read, against the other parts of the app.
 */
export function writeTx<T>(work: (tx: Tx) => Promise<T>, timeout = 18_000): Promise<T> {
  const run = lastWrite.then(() =>
    getPrisma().$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('UPDATE "PharmacySale" SET "updatedAt" = "updatedAt" WHERE 0');
        return work(tx);
      },
      // Longer than Prisma's 5 seconds: a big bill on a slow clinic PC.
      { timeout, maxWait: 8_000 },
    ),
  );
  lastWrite = run.catch(() => undefined);
  return run;
}

/** The simple Medicines screen keeps its price in a batch with this number. It never has stock. */
const PRICE_BATCH = 'DEFAULT';

export function actorFields(actor: ActorContext): { createdById: string | null; createdByName: string | null } {
  return { createdById: actor.userId ?? null, createdByName: actor.userName ?? null };
}

/** The same id on every PC, so one batch received on two PCs stays one batch after sync. */
export function stableId(...parts: string[]): string {
  const h = createHash('sha256').update(parts.join('\u0000')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function requireInt(value: unknown, label: string, min = 0): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > 10_000_000) {
    throw new Error(`${label} must be a whole number${min > 0 ? ` of at least ${min}` : ''}.`);
  }
  return n;
}

export function requireAmount(value: unknown, label: string): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) throw new Error(`${label} is not a valid amount.`);
  return n;
}

export function cleanText(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/** Find the batch, or open it. Refuses expired goods and one batch number with two expiries. */
export async function ensureBatch(
  tx: Tx,
  medicineId: string,
  label: string,
  batchNumber: string | null | undefined,
  expiry: string | null,
  salePrice: number,
): Promise<{ id: string; batchNumber: string; expiryDate: Date }> {
  const day = expiry === null ? null : parseExpiryDate(expiry);
  if (expiry !== null && !day) throw new Error(`${label}: the expiry is not valid.`);
  const expiryDate = day ? expiryDateOf(day) : NO_EXPIRY;
  const month = day?.slice(0, 7);
  const monthEnd = month ? expiryDateOf(month) : NO_EXPIRY;
  if (isExpired(expiryDate)) throw new Error(`${label}: this batch is already expired.`);

  const number = cleanText(batchNumber)?.toUpperCase() ?? (day ? `EXP-${expiryDate.getTime() === monthEnd.getTime() ? month : day}` : 'NO-BATCH');
  if (number === PRICE_BATCH) throw new Error(`${label}: please enter the batch number printed on the pack.`);

  const batches = await tx.medicineBatch.findMany({ where: { medicineId } });
  const existing = batches.find((b) => b.batchNumber.trim().toUpperCase() === number);
  if (existing) {
    if (existing.expiryDate.getTime() !== expiryDate.getTime()) {
      // The last day of a month can also mean that only the month was known, so the same month with
      // an exact day is the same batch, and the exact day is kept.
      const sameMonth = existing.expiryDate.toISOString().slice(0, 7) === month;
      if (sameMonth && expiryDate.getTime() === monthEnd.getTime()) {
        return { id: existing.id, batchNumber: existing.batchNumber, expiryDate: existing.expiryDate };
      }
      const monthOnly = sameMonth && existing.expiryDate.getTime() === monthEnd.getTime();
      const used = monthOnly ? 0 : await tx.pharmacyStockMovement.count({ where: { batchId: existing.id } });
      if (used > 0) {
        throw new Error(`${label}: batch ${number} was already received with a different expiry date.`);
      }
      await tx.medicineBatch.update({ where: { id: existing.id }, data: { expiryDate } });
    }
    return { id: existing.id, batchNumber: existing.batchNumber, expiryDate };
  }
  const created = await tx.medicineBatch.create({
    data: { id: stableId('batch', medicineId, number), medicineId, batchNumber: number, expiryDate, salePrice },
  });
  return { id: created.id, batchNumber: number, expiryDate };
}

/** Average cost of everything received into the batch. The profit of a sale is based on it. */
export async function refreshBatchCost(tx: Tx, batchId: string): Promise<void> {
  const received = await tx.pharmacyStockMovement.findMany({
    where: { batchId, kind: { in: ['OPENING', 'PURCHASE'] } },
    select: { quantity: true, unitCost: true },
  });
  const units = received.reduce((sum, m) => sum + m.quantity, 0);
  if (units <= 0) return;
  const cost = received.reduce((sum, m) => sum + m.quantity * Number(m.unitCost), 0) / units;
  const purchasePrice = roundUnitPrice(cost);
  const batch = await tx.medicineBatch.findUnique({ where: { id: batchId }, select: { purchasePrice: true } });
  if (!batch || Number(batch.purchasePrice) === purchasePrice) return;
  await tx.medicineBatch.update({ where: { id: batchId }, data: { purchasePrice } });
}

/** Tax of one unit on the last purchase of this batch that is known here. Null without a purchase. */
export async function lastItemTax(tx: Tx, batchId: string): Promise<number | null> {
  const item = await tx.pharmacyPurchaseItem.findFirst({
    where: { batchId, returnOfItemId: null, ...isReal },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { unitTax: true },
  });
  return item ? roundUnitPrice(Number(item.unitTax ?? 0)) : null;
}

/** After a purchase came from another PC: the batch itself may have come without its tax. */
export async function refreshBatchTax(tx: Tx, batchId: string): Promise<void> {
  const unitTax = await lastItemTax(tx, batchId);
  const batch = await tx.medicineBatch.findUnique({ where: { id: batchId }, select: { unitTax: true } });
  if (unitTax === null || !batch || Number(batch.unitTax) === unitTax) return;
  await tx.medicineBatch.update({ where: { id: batchId }, data: { unitTax } });
}

/** The same batch the simple Medicines screen takes its price from. */
export function priceOf(batches: Array<{ salePrice: unknown; expiryDate: Date; quantity: number }>): number {
  const sorted = [...batches].sort(
    (a, b) => b.quantity - a.quantity || a.expiryDate.getTime() - b.expiryDate.getTime(),
  );
  return Number(sorted.find((b) => Number(b.salePrice) > 0)?.salePrice ?? 0);
}

/**
 * A product has one sale price. It is written to all its batches, so the simple Medicines
 * screen shows the right price too when the module is turned off.
 */
export async function setSalePrice(tx: Tx, medicineId: string, price: number): Promise<void> {
  const salePrice = roundUnitPrice(price);
  const batches = await tx.medicineBatch.findMany({ where: { medicineId } });
  if (batches.length === 0) {
    if (salePrice <= 0) return;
    await tx.medicineBatch.create({
      data: {
        id: stableId('batch', medicineId, PRICE_BATCH),
        medicineId,
        batchNumber: PRICE_BATCH,
        expiryDate: new Date(Date.now() + 2 * 365 * 86_400_000),
        purchasePrice: 0,
        salePrice,
      },
    });
    return;
  }
  if (batches.every((b) => Number(b.salePrice) === salePrice)) return;
  await tx.medicineBatch.updateMany({ where: { medicineId }, data: { salePrice } });
  // The batches travel to the other PCs along with the product.
  await tx.pharmacyProduct.updateMany({ where: { id: medicineId }, data: { updatedAt: new Date() } });
}

/**
 * Stock that was on the shelf before the module started. One entry per batch with a fixed id,
 * so importing the same file twice does not count the stock twice.
 */
export async function addOpeningStock(
  tx: Tx,
  medicineId: string,
  label: string,
  opening: OpeningStockInput,
  actor: ActorContext,
): Promise<void> {
  const quantity = requireInt(opening.quantity, `${label}: opening quantity`, 1);
  const unitCost = roundUnitPrice(requireAmount(opening.unitCost, `${label}: cost`));
  if (unitCost <= 0) throw new Error(`${label}: enter the cost price of the opening stock.`);

  const traded = await tx.pharmacyStockMovement.count({ where: { medicineId, kind: { not: 'OPENING' } } });
  if (traded > 0) throw new Error(`${label}: this product is already in use, so opening stock cannot be added.`);

  const batches = await tx.medicineBatch.findMany({ where: { medicineId } });
  const batch = await ensureBatch(tx, medicineId, label, opening.batchNumber, opening.expiry, priceOf(batches));
  const id = stableId('opening', batch.id);
  if (await tx.pharmacyStockMovement.findUnique({ where: { id } })) {
    throw new Error(`${label}: opening stock of batch ${batch.batchNumber} was already added.`);
  }
  await tx.pharmacyStockMovement.create({
    data: { id, medicineId, batchId: batch.id, kind: 'OPENING', quantity, unitCost, ...actorFields(actor) },
  });
  await refreshBatchCost(tx, batch.id);
}

/** Base units on hand per batch. */
export async function stockByBatch(tx: Tx, where: Prisma.PharmacyStockMovementWhereInput = {}): Promise<Map<string, number>> {
  if (Object.keys(where).length === 0) {
    const all = await tx.$queryRawUnsafe<Array<{ id: string; n: number | bigint }>>(
      'SELECT "batchId" AS id, SUM("quantity") AS n FROM "PharmacyStockMovement" GROUP BY "batchId"',
    );
    return new Map(all.map((r) => [r.id, Number(r.n)]));
  }
  const rows = await tx.pharmacyStockMovement.groupBy({ by: ['batchId'], where, _sum: { quantity: true } });
  return new Map(rows.map((r) => [r.batchId, r._sum.quantity ?? 0]));
}

/**
 * The medicines that have stock, purchases or sales, of all or of one. What a reset took away does
 * not count: emptied rows, and movements from before a reset of the stock in a batch that is at 0.
 */
export async function withHistory(tx: Pick<Tx, '$queryRawUnsafe' | 'pharmacyProduct'>, medicineId?: string): Promise<Set<string>> {
  const mark = await tx.pharmacyProduct.findUnique({ where: { id: STOCK_RESET_ID }, select: { packUnits: true } });
  const resetAt = Date.parse(readJson<{ at: string }>(mark?.packUnits).at ?? '') || 0;
  const one = medicineId === undefined ? [] : [medicineId];
  const only = one.length > 0 ? 'AND "medicineId" = ?' : '';
  const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT "medicineId" AS id FROM "PharmacyStockMovement" WHERE 1 ${only} GROUP BY "medicineId", "batchId"
       HAVING SUM("quantity") <> 0 OR MAX(CASE WHEN "quantity" <> 0 AND "kind" <> 'RESET' THEN "createdAt" ELSE 0 END) > ?
     UNION SELECT "medicineId" FROM "PharmacyPurchaseItem" WHERE "createdAt" > ${REAL} ${only}
     UNION SELECT "medicineId" FROM "PharmacySaleLine" WHERE "medicineId" IS NOT NULL AND "createdAt" > ${REAL} ${only}`,
    ...one,
    resetAt,
    ...one,
    ...one,
  );
  return new Set(rows.map((r) => r.id));
}

/** New price of a pack that has its own. */
export async function setPackPrice(tx: Tx, medicineId: string, size: number, price: number): Promise<void> {
  const row = await tx.pharmacyProduct.findUnique({ where: { id: medicineId } });
  if (!row?.packUnits) return;
  const units = (JSON.parse(row.packUnits) as PackUnit[]).map((u) => (u.size === size ? { ...u, price } : u));
  await tx.pharmacyProduct.update({ where: { id: medicineId }, data: { packUnits: JSON.stringify(units) } });
}
