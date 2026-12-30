import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { getClinicDbPath } from './client';

/**
 * When the stock was reset, kept beside the database and not in it, for the same reason as the
 * resets of the sales (sale-reset-note.ts): a restored backup knows nothing of a later reset, but
 * the other PCs and the cloud do, and would set the restored stock to 0 again.
 */
export const STOCK_RESET_ID = 'setting:stockReset';

export interface StockResetMark {
  at: string;
  by: string;
  batches: number;
  value: number;
  /** Bills of Stock In that went with it. */
  purchases?: number;
  backup: string;
  /** Of every reset, this one included. */
  times: string[];
}

/** The reason of a reset that a restored backup took back. */
export const RESET_UNDONE = 'Stock reset, undone by a restored backup';

/** The same id on every PC for the n-th reset of a batch. */
export function stockResetRowId(batchId: string, n: number): string {
  const h = createHash('sha256').update(['stock-reset', batchId, String(n)].join('\u0000')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

const notePath = (): string => `${getClinicDbPath()}.stock-reset.json`;

function timesIn(json: string | null | undefined): string[] {
  try {
    const times = (JSON.parse(json ?? '{}') as { times?: unknown }).times;
    return Array.isArray(times) ? times.map(String) : [];
  } catch {
    return [];
  }
}

function readNote(): string[] {
  try {
    return existsSync(notePath()) ? timesIn(readFileSync(notePath(), 'utf8')) : [];
  } catch {
    return [];
  }
}

export function noteStockResets(times: string[]): void {
  const known = readNote();
  const all = [...new Set([...known, ...times])].sort();
  if (all.length === known.length) return;
  try {
    writeFileSync(notePath(), JSON.stringify({ times: all }));
  } catch (err) {
    console.warn('[Pharmacy] The stock reset could not be noted:', err);
  }
}

/**
 * Before a restored database is put in place: the resets made after that backup are written into
 * it with the quantity 0, newer than the ones the other PCs have. So they are undone there too.
 */
export async function reviveRestoredStock(dbFile: string): Promise<void> {
  const noted = readNote();
  if (noted.length === 0) return;
  const db = new PrismaClient({ datasources: { db: { url: `file:${dbFile.replaceAll('\\', '/')}?connection_limit=1` } } });
  try {
    const tables = await db.$queryRawUnsafe<unknown[]>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'PharmacyStockMovement'`);
    if (tables.length === 0) return; // from before the module
    const [mark] = await db.$queryRawUnsafe<Array<{ packUnits: string | null }>>(
      `SELECT "packUnits" FROM "PharmacyProduct" WHERE "id" = '${STOCK_RESET_ID}'`,
    );
    const known = new Set(timesIn(mark?.packUnits));
    const later = noted.filter((t) => !known.has(t)).length;
    if (later === 0) return; // a backup made after the reset has nothing to bring back
    const batches = await db.$queryRawUnsafe<Array<{ batchId: string; medicineId: string; resets: number | bigint }>>(
      `SELECT "batchId", MAX("medicineId") AS "medicineId", SUM("kind" = 'RESET') AS resets FROM "PharmacyStockMovement" GROUP BY "batchId"`,
    );
    const now = Date.now();
    await db.$transaction([
      // A reset may have emptied these as well: then the ones of the backup are the newer ones.
      ...['PharmacyPurchase', 'PharmacyPurchaseItem', 'PharmacySupplierLedger'].map((table) =>
        db.$executeRawUnsafe(`UPDATE "${table}" SET "updatedAt" = ${now} WHERE "createdAt" > 0`),
      ),
      ...batches.flatMap((b) =>
        Array.from({ length: later }, (_, i) =>
          db.$executeRawUnsafe(
            `INSERT OR IGNORE INTO "PharmacyStockMovement" ("id", "medicineId", "batchId", "kind", "quantity", "unitCost", "reason", "createdAt", "updatedAt")
             VALUES (?, ?, ?, 'RESET', 0, 0, ?, ?, ?)`,
            stockResetRowId(b.batchId, Number(b.resets) + i),
            b.medicineId,
            b.batchId,
            RESET_UNDONE,
            now,
            now,
          ),
        ),
      ),
    ]);
    // Everything into the one file that is copied next.
    await db.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    await db.$disconnect();
  }
}
