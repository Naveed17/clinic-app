import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

/**
 * Tables of the on-demand Pharmacy module. They are created for every clinic (and stay empty
 * while the module is off), so turning the module on, off and on again never touches data.
 *
 * Rules for this file:
 * - Only add. Never rebuild or drop a table here; clinics upgrade with real data in them.
 * - Every name starts with "Pharmacy". Startup drops the old Supplier / PurchaseOrder /
 *   StockMovement tables by name, so those names must not come back.
 * - No foreign keys. Rows can arrive from another PC in any order, and Medicine is rebuilt
 *   by older migrations, which a foreign key from here would break.
 * - Stock is never stored as a number. It is the sum of PharmacyStockMovement.quantity, so
 *   two PCs selling at the same time cannot overwrite each other's stock.
 */
const TABLES: string[] = [
  // Pharmacy details of a catalog medicine. id = Medicine.id, so two PCs make the same row.
  `CREATE TABLE IF NOT EXISTS "PharmacyProduct" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "company" TEXT,
    "category" TEXT,
    "packUnits" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "PharmacySupplier" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  // kind: PURCHASE or RETURN (goods sent back to the supplier).
  `CREATE TABLE IF NOT EXISTS "PharmacyPurchase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purchaseNumber" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PURCHASE',
    "returnOfId" TEXT,
    "supplierId" TEXT NOT NULL,
    "supplierBillNumber" TEXT,
    "purchasedAt" DATETIME NOT NULL,
    "subtotal" DECIMAL NOT NULL DEFAULT 0,
    "discount" DECIMAL NOT NULL DEFAULT 0,
    "tax" DECIMAL NOT NULL DEFAULT 0,
    "total" DECIMAL NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  // quantity / freeQuantity are in "unit"; baseQuantity is the total in the smallest unit.
  `CREATE TABLE IF NOT EXISTS "PharmacyPurchaseItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purchaseId" TEXT NOT NULL,
    "returnOfItemId" TEXT,
    "medicineId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "expiryDate" DATETIME,
    "unit" TEXT NOT NULL,
    "unitSize" INTEGER NOT NULL DEFAULT 1,
    "quantity" INTEGER NOT NULL,
    "freeQuantity" INTEGER NOT NULL DEFAULT 0,
    "baseQuantity" INTEGER NOT NULL,
    "unitCost" DECIMAL NOT NULL DEFAULT 0,
    "unitTax" DECIMAL NOT NULL DEFAULT 0,
    "salePrice" DECIMAL NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  // Append-only. amount > 0: the clinic owes the supplier more; amount < 0: it owes less.
  `CREATE TABLE IF NOT EXISTS "PharmacySupplierLedger" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "supplierId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "purchaseId" TEXT,
    "method" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "entryAt" DATETIME NOT NULL,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  // Append-only. quantity is in the smallest unit: > 0 came in, < 0 went out.
  `CREATE TABLE IF NOT EXISTS "PharmacyStockMovement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "medicineId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitCost" DECIMAL NOT NULL DEFAULT 0,
    "purchaseItemId" TEXT,
    "saleLineId" TEXT,
    "reason" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  // Marks an Invoice as a pharmacy bill. id = Invoice.id.
  `CREATE TABLE IF NOT EXISTS "PharmacySale" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "patientId" TEXT NOT NULL,
    "prescriptionId" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  // Append-only. kind: SALE or RETURN; lineType: MEDICINE or SERVICE (no stock).
  `CREATE TABLE IF NOT EXISTS "PharmacySaleLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "saleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'SALE',
    "lineType" TEXT NOT NULL DEFAULT 'MEDICINE',
    "returnOfLineId" TEXT,
    "medicineId" TEXT,
    "batchId" TEXT,
    "labOrderId" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "unitSize" INTEGER NOT NULL DEFAULT 1,
    "quantity" INTEGER NOT NULL,
    "baseQuantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL NOT NULL DEFAULT 0,
    "discount" DECIMAL NOT NULL DEFAULT 0,
    "unitCost" DECIMAL NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL NOT NULL DEFAULT 0,
    "tax" DECIMAL,
    "reason" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
];

/** Columns added after a table first existed. Always nullable, and also written in TABLES. */
const ADDED_COLUMNS: Array<[table: string, column: string, type: string]> = [
  ['PharmacyPurchase', 'returnOfId', 'TEXT'],
  ['PharmacyPurchaseItem', 'returnOfItemId', 'TEXT'],
  ['PharmacyPurchaseItem', 'unitTax', 'DECIMAL DEFAULT 0'],
  ['PharmacySaleLine', 'tax', 'DECIMAL'],
];

export const PHARMACY_TABLES = [
  'PharmacyProduct',
  'PharmacySupplier',
  'PharmacyPurchase',
  'PharmacyPurchaseItem',
  'PharmacySupplierLedger',
  'PharmacyStockMovement',
  'PharmacySale',
  'PharmacySaleLine',
] as const;

/**
 * Bookkeeping of this PC, never sent to another one.
 * - Log: every pharmacy row this PC wrote or received, in that order. Sync sends "everything after
 *   number N". Going by time instead, a bill made on a PC that was offline would arrive with an
 *   old time and never reach the other PCs, and their stock would stay wrong.
 * - Meta: the id of this database ("epoch") and how far each peer has it ("sent:" / "got:").
 */
export const PHARMACY_SYNC_LOG = '_PharmacySyncLog';
export const PHARMACY_SYNC_META = '_PharmacySyncMeta';

let databaseReplaced = false;
/** After restoring a backup, so that everything is compared with the other PCs once more. */
export function forgetPharmacySyncState(): void {
  databaseReplaced = true;
}

/** `alsoWatch`: a column of which a change also counts when `updatedAt` stays the same. */
export async function ensureSyncLog(
  database: PrismaClient, log: string, tables: readonly string[], alsoWatch: Record<string, string> = {},
): Promise<void> {
  const known = await database.$queryRawUnsafe<{ name: string }[]>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${log}'`,
  );
  await database.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${log}" (
        "seq" INTEGER PRIMARY KEY AUTOINCREMENT, "tableName" TEXT NOT NULL, "id" TEXT NOT NULL)`,
    );
    await tx.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "${log}_row_idx" ON "${log}"("tableName", "id")`,
    );
    await tx.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${PHARMACY_SYNC_META}" ("key" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL)`,
    );
    for (const table of tables) {
      const write = `BEGIN
        DELETE FROM "${log}" WHERE "tableName" = '${table}' AND "id" = NEW."id";
        INSERT INTO "${log}" ("tableName", "id") VALUES ('${table}', NEW."id");
      END`;
      await tx.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "trig_${table}_log_insert" AFTER INSERT ON "${table}" ${write}`);
      await tx.$executeRawUnsafe(
        `CREATE TRIGGER IF NOT EXISTS "trig_${table}_log_update" AFTER UPDATE ON "${table}"
         WHEN OLD."updatedAt" IS NOT NEW."updatedAt"${
           alsoWatch[table] ? ` OR OLD."${alsoWatch[table]}" IS NOT NEW."${alsoWatch[table]}"` : ''
         } ${write}`,
      );
      if (known.length === 0) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "${log}" ("tableName", "id") SELECT '${table}', "id" FROM "${table}" ORDER BY "createdAt"`,
        );
      }
    }
    if (databaseReplaced) await tx.$executeRawUnsafe(`DELETE FROM "${PHARMACY_SYNC_META}"`);
    await tx.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "${PHARMACY_SYNC_META}" ("key", "value") VALUES ('epoch', ?)`,
      randomUUID(),
    );
  }, { timeout: 120_000, maxWait: 30_000 });
  databaseReplaced = false;
}

const INDEXES: Array<[table: (typeof PHARMACY_TABLES)[number], columns: string[]]> = [
  ...PHARMACY_TABLES.map((t): [typeof t, string[]] => [t, ['updatedAt']]),
  ['PharmacySupplier', ['name']],
  ['PharmacyPurchase', ['supplierId', 'purchasedAt']],
  ['PharmacyPurchase', ['returnOfId']],
  ['PharmacyPurchaseItem', ['purchaseId']],
  ['PharmacyPurchaseItem', ['medicineId']],
  ['PharmacySupplierLedger', ['supplierId', 'entryAt']],
  ['PharmacyStockMovement', ['medicineId', 'batchId']],
  ['PharmacyStockMovement', ['batchId']],
  ['PharmacyStockMovement', ['purchaseItemId']],
  ['PharmacyStockMovement', ['createdAt']],
  ['PharmacySale', ['patientId']],
  ['PharmacySale', ['prescriptionId']],
  ['PharmacySale', ['createdAt']],
  ['PharmacySaleLine', ['saleId']],
  ['PharmacySaleLine', ['medicineId']],
];

/** Safe to run on every start: creates what is missing and changes nothing else. */
export async function ensurePharmacyTables(database: PrismaClient): Promise<void> {
  for (const sql of TABLES) await database.$executeRawUnsafe(sql);
  for (const [table, column, type] of ADDED_COLUMNS) {
    const columns = await database.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`);
    if (!columns.some((c) => c.name === column)) {
      await database.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${type}`);
    }
  }
  for (const [table, columns] of INDEXES) {
    await database.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "${table}_${columns.join('_')}_idx" ON "${table}"(${columns.map((c) => `"${c}"`).join(', ')})`,
    );
  }
  await ensureSyncLog(database, PHARMACY_SYNC_LOG, PHARMACY_TABLES);
}
