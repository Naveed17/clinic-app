import { randomUUID } from 'node:crypto';
import { STOCK_RESET_WORD, roundMoney, type StockResetInfo, type StockResetInput } from '../../shared/pharmacy';
import { allowSlowQueries, getPrisma } from '../database/client';
import { RESET_UNDONE, STOCK_RESET_ID, noteStockResets, stockResetRowId, type StockResetMark } from '../database/stock-reset-note';
import type { ActorContext } from '../utils/audit';
import { readJson, writeRow } from './clinic-rows';
import { backUp, fingerprint } from './sale-reset.service';
import { REAL, actorFields, isReal, stockByBatch, writeTx, type Tx } from './stock';

/**
 * Sets the stock of every batch to 0. Nothing is deleted: each batch gets one more movement that
 * takes away what is left, so it reaches the other PCs like a sale does. Its kind is its own, so
 * that no report counts it as a loss, on older versions too.
 *
 * On request the bills of Stock In and the accounts of the suppliers go as well. Those rows are
 * emptied, not deleted, for the same reason as in a reset of the sales.
 */
const CHUNK = 200;

interface Left {
  id: string;
  medicineId: string;
  quantity: number;
  unitCost: number;
}

async function stockLeft(db: Tx): Promise<{ rows: Left[]; batches: number; value: number }> {
  const [stock, batches] = await Promise.all([
    stockByBatch(db),
    db.medicineBatch.findMany({ select: { id: true, medicineId: true, purchasePrice: true } }),
  ]);
  const rows = batches.flatMap((b) => {
    const quantity = stock.get(b.id);
    return quantity === undefined ? [] : [{ id: b.id, medicineId: b.medicineId, quantity, unitCost: Number(b.purchasePrice) }];
  });
  return { rows, batches: rows.filter((r) => r.quantity !== 0).length, value: roundMoney(rows.reduce((sum, r) => sum + Math.max(0, r.quantity) * r.unitCost, 0)) };
}

async function purchasesLeft(db: Tx): Promise<{ purchases: number; owed: number; entries: number }> {
  const [purchases, ledger] = await Promise.all([
    db.pharmacyPurchase.count({ where: isReal }),
    db.pharmacySupplierLedger.aggregate({ where: isReal, _sum: { amount: true }, _count: { _all: true } }),
  ]);
  return { purchases, owed: roundMoney(Number(ledger._sum.amount ?? 0)), entries: ledger._count._all };
}

/** Refuses when there is nothing to reset, or not what the admin was shown. */
async function checkedStock(db: Tx, shown: StockResetInput): Promise<Awaited<ReturnType<typeof stockLeft>> & { purchases: number }> {
  const left = { ...(await stockLeft(db)), ...(await purchasesLeft(db)) };
  const also = shown.purchases;
  if (left.batches === 0 && !(also && left.purchases + left.entries > 0)) throw new Error('The stock is already 0.');
  if (
    left.batches !== shown.batches || Math.abs(left.value - shown.value) > 0.004 ||
    (also && (left.purchases !== also.count || Math.abs(left.owed - also.owed) > 0.004))
  ) {
    throw new Error('The stock has changed since you opened this window. Nothing was changed. Please check the numbers again.');
  }
  return left;
}

/** Empties every bill of Stock In, every return to a supplier and every entry of their accounts. */
async function emptyPurchases(tx: Tx, now: number): Promise<void> {
  const empty: Array<[table: string, set: string]> = [
    // Without its number the same paper bill can be entered again.
    ['PharmacyPurchase', '"supplierBillNumber" = NULL, "subtotal" = 0, "discount" = 0, "tax" = 0, "total" = 0, "purchasedAt" = 0'],
    ['PharmacyPurchaseItem', '"quantity" = 0, "freeQuantity" = 0, "baseQuantity" = 0, "unitCost" = 0, "unitTax" = 0, "salePrice" = 0, "lineTotal" = 0'],
    ['PharmacySupplierLedger', '"amount" = 0, "entryAt" = 0'],
  ];
  for (const [table, set] of empty) {
    await tx.$executeRawUnsafe(
      `UPDATE "${table}" SET ${set}, "createdAt" = 0, "updatedAt" = MAX(?, "updatedAt" + 1) WHERE "createdAt" > ${REAL}`,
      now,
    );
  }
}

export async function stockResetInfo(): Promise<StockResetInfo> {
  const db = getPrisma() as unknown as Tx;
  const { batches, value } = await stockLeft(db);
  const { purchases, owed } = await purchasesLeft(db);
  const row = await db.pharmacyProduct.findUnique({ where: { id: STOCK_RESET_ID } });
  const last = readJson<StockResetMark>(row?.packUnits);
  return {
    batches,
    value,
    purchases,
    owed,
    last: last.at ? { at: last.at, by: last.by ?? '', batches: last.batches ?? 0, backup: last.backup ?? '' } : null,
  };
}

let running = false;

export async function resetStock(
  input: StockResetInput,
  actor: ActorContext,
): Promise<{ batches: number; value: number; purchases: number; backup: string }> {
  const word = String(input.word ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (word !== STOCK_RESET_WORD) throw new Error(`Type ${STOCK_RESET_WORD} to confirm.`);
  if (running) throw new Error('A reset is already running.');
  running = true;
  try {
    return await allowSlowQueries(async () => {
      await checkedStock(getPrisma() as unknown as Tx, input);
      const backup = await backUp('stock-reset').catch((err: unknown) => {
        throw new Error(`Nothing was changed, because the backup failed: ${err instanceof Error ? err.message : String(err)}`);
      });
      return writeTx(async (tx) => {
        if ((await fingerprint(tx)) !== backup.mark) throw new Error('The stock changed while the backup was made. Nothing was changed. Please try again.');
        const { rows, batches, value, purchases: found } = await checkedStock(tx, input);
        const purchases = input.purchases ? found : 0;
        const earlier = await tx.pharmacyStockMovement.groupBy({ by: ['batchId'], where: { kind: 'RESET' }, _count: { _all: true } });
        const times = new Map(earlier.map((e) => [e.batchId, e._count._all]));
        const now = new Date();
        // Also for a batch that is at 0: a later reset of the sales would put its goods back.
        const data = rows.map((r) => ({
          // Two PCs that reset while they could not reach each other take the stock away once.
          id: stockResetRowId(r.id, times.get(r.id) ?? 0),
          medicineId: r.medicineId,
          batchId: r.id,
          kind: 'RESET',
          quantity: 0 - r.quantity,
          unitCost: r.unitCost,
          reason: 'Stock reset',
          createdAt: now,
          ...actorFields(actor),
        }));
        for (let i = 0; i < data.length; i += CHUNK) await tx.pharmacyStockMovement.createMany({ data: data.slice(i, i + CHUNK) });
        if (input.purchases) await emptyPurchases(tx, now.getTime());

        const at = now.toISOString();
        const before = readJson<StockResetMark>((await tx.pharmacyProduct.findUnique({ where: { id: STOCK_RESET_ID } }))?.packUnits);
        const done = { at, by: actor.userName ?? '', batches, value, purchases, backup: backup.path };
        const mark: StockResetMark = { ...done, times: [...(before.times ?? []), at] };
        await writeRow(tx, STOCK_RESET_ID, mark);
        await tx.auditLog.create({
          data: {
            id: randomUUID(), action: 'RESET_PHARMACY_STOCK', entity: 'PharmacyStockMovement', entityId: 'all',
            userId: actor.userId ?? null, userName: actor.userName ?? null, details: JSON.stringify(done),
          },
        });
        // Last, and inside: without this note a restored backup would be set to 0 again by the next sync.
        noteStockResets(mark.times);
        return { batches, value, purchases, backup: backup.path };
      }, 180_000);
    });
  } finally {
    running = false;
  }
}

/** After a sync: `products` are the PharmacyProduct rows that came in. */
export function noteIncomingStockReset(products: Array<Record<string, unknown>> = []): void {
  const mark = products.find((r) => r.id === STOCK_RESET_ID);
  if (mark) noteStockResets(readJson<StockResetMark>(mark.packUnits as string | undefined).times ?? []);
}

/**
 * Before a reset of the sales puts these movements back into the stock: what was sold before a
 * reset of the stock must not come back to the shelf, so that reset takes it away as well.
 */
export async function keepStockReset(tx: Tx, movements: Array<{ batchId: string; quantity: number; createdAt: Date }>): Promise<void> {
  if (movements.length === 0) return;
  const resets = await tx.pharmacyStockMovement.findMany({
    where: { kind: 'RESET', reason: { not: RESET_UNDONE } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, batchId: true, quantity: true, createdAt: true },
  });
  const byBatch = new Map<string, typeof resets>();
  for (const r of resets) byBatch.set(r.batchId, [...(byBatch.get(r.batchId) ?? []), r]);
  const more = new Map<string, number>();
  for (const m of movements) {
    const reset = byBatch.get(m.batchId)?.find((r) => r.createdAt >= m.createdAt);
    if (reset) more.set(reset.id, (more.get(reset.id) ?? 0) + m.quantity);
  }
  for (const [id, quantity] of more) {
    if (quantity !== 0) await tx.pharmacyStockMovement.update({ where: { id }, data: { quantity: { increment: quantity } } });
  }
}
