import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { getClinicDbPath } from './client';

/**
 * When the pharmacy sales were last reset, kept beside the database and not in it: a restored
 * backup is older than the reset and knows nothing of it. The other PCs and the cloud do, and
 * would empty the restored bills again at the next sync.
 */
const notePath = (): string => `${getClinicDbPath()}.sale-reset.json`;

function readNote(): number {
  try {
    if (!existsSync(notePath())) return 0;
    return Date.parse(String((JSON.parse(readFileSync(notePath(), 'utf8')) as { at?: string }).at)) || 0;
  } catch {
    return 0;
  }
}

export function noteSaleReset(at: string): void {
  if (!(Date.parse(at) > readNote())) return;
  try {
    writeFileSync(notePath(), JSON.stringify({ at }));
  } catch (err) {
    console.warn('[Pharmacy] The reset could not be noted:', err);
  }
}

/**
 * Before a restored database is put in place: its sales count as newer than the reset. Done on the
 * file itself, because the other PCs may sync the moment the database is open.
 */
export async function reviveRestoredSales(dbFile: string): Promise<void> {
  const at = readNote();
  if (!at) return;
  const db = new PrismaClient({ datasources: { db: { url: `file:${dbFile.replaceAll('\\', '/')}?connection_limit=1` } } });
  try {
    const tables = await db.$queryRawUnsafe<unknown[]>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'PharmacySale'`);
    if (tables.length === 0) return; // from before the module
    const [mark] = await db.$queryRawUnsafe<Array<{ packUnits: string | null }>>(
      `SELECT "packUnits" FROM "PharmacyProduct" WHERE "id" = 'setting:saleReset'`,
    );
    // A backup made after the reset has nothing to bring back.
    const known = Date.parse(String((JSON.parse(mark?.packUnits ?? '{}') as { at?: string }).at)) || 0;
    if (known >= at) return;
    const now = Date.now();
    await db.$transaction(
      [
        `"Invoice" SET "updatedAt" = ${now}`,
        `"InvoiceItem" SET "updatedAt" = ${now}`,
        `"Payment" SET "updatedAt" = ${now}`,
        `"Prescription" SET "updatedAt" = ${now} WHERE "invoiceId" IS NOT NULL`,
        `"PharmacyStockMovement" SET "updatedAt" = ${now} WHERE "saleLineId" IS NOT NULL AND "createdAt" <= ${at}`,
        `"PharmacySaleLine" SET "updatedAt" = ${now} WHERE "createdAt" <= ${at}`,
        `"PharmacySale" SET "updatedAt" = ${now} WHERE "createdAt" <= ${at}`,
        `"PharmacyProduct" SET "updatedAt" = ${now} WHERE "id" LIKE 'cash:%' AND "createdAt" <= ${at}`,
      ].map((change) => db.$executeRawUnsafe(`UPDATE ${change}`)),
    );
    // Everything into the one file that is copied next.
    await db.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    await db.$disconnect();
  }
}
