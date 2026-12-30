import type { PrismaClient } from '@prisma/client';
import { ensureSyncLog } from './pharmacy-schema';

export const TEST_TABLES = ['ClinicTest', 'TestToken', 'TestTokenItem', 'TestRequest'] as const;
/** What still has to go to the other PCs. Works like the log of the pharmacy tables. */
export const TEST_SYNC_LOG = '_TestSyncLog';

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "ClinicTest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "price" DECIMAL NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "TestToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenNumber" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'OUTSIDE',
    "doctorId" TEXT,
    "outsideDoctor" TEXT,
    "subtotal" DECIMAL NOT NULL DEFAULT 0,
    "discount" DECIMAL NOT NULL DEFAULT 0,
    "total" DECIMAL NOT NULL DEFAULT 0,
    "refunded" DECIMAL NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL DEFAULT 'CASH',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "cancelledAt" DATETIME,
    "cancelledBy" TEXT,
    "cancelledReason" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "TestTokenItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "testTokenId" TEXT NOT NULL,
    "testId" TEXT,
    "name" TEXT NOT NULL,
    "price" DECIMAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "TestRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "patientId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "testId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "testTokenId" TEXT,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS "TestRequest_patientId_idx" ON "TestRequest"("patientId")',
  'CREATE INDEX IF NOT EXISTS "TestRequest_status_createdAt_idx" ON "TestRequest"("status", "createdAt")',
  'CREATE INDEX IF NOT EXISTS "TestRequest_testTokenId_idx" ON "TestRequest"("testTokenId")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "TestToken_date_tokenNumber_key" ON "TestToken"("date", "tokenNumber")',
  'CREATE INDEX IF NOT EXISTS "TestToken_patientId_idx" ON "TestToken"("patientId")',
  'CREATE INDEX IF NOT EXISTS "TestTokenItem_testTokenId_idx" ON "TestTokenItem"("testTokenId")',
];

/** Safe to run on every start: creates what is missing and changes nothing else. */
export async function ensureTestTokenTables(database: PrismaClient): Promise<void> {
  for (const sql of STATEMENTS) await database.$executeRawUnsafe(sql);
  const cash = await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("CashTransaction")');
  if (!cash.some((c) => c.name === 'testTokenId')) {
    await database.$executeRawUnsafe('ALTER TABLE "CashTransaction" ADD COLUMN "testTokenId" TEXT');
  }
  try {
    await ensureSyncLog(database, TEST_SYNC_LOG, TEST_TABLES, { TestToken: 'tokenNumber' });
  } catch (err) {
    // Without it the tests are only not synced. That must not stop a clinic from opening the app.
    console.error('[Database] Could not create the sync log of the test tokens:', err);
  }
}
