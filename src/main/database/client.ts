import { app } from 'electron';
import { PrismaClient } from '@prisma/client';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync, copyFileSync, writeFileSync } from 'node:fs';
import { seedDefaultAdmin } from '../auth/seed';
import { readCachedJson, readCachedText } from '../config/file-cache';
import { logMainError } from '../crash-guard';
import { ensurePharmacyTables } from './pharmacy-schema';
import { ensureTestTokenTables } from './test-token-schema';

function getSavedLicenseKey(): string | null {
  const userData = app.getPath('userData');
  const key = (readCachedText(join(userData, 'license.dat')) || '').trim();
  if (key) return key;
  const cache = readCachedJson<{ key?: string }>(join(userData, 'license-cache.json'));
  return cache?.key ? String(cache.key) : null;
}

export function schemaIdForLicenseKey(key: string): string {
  const normalized = String(key || '').trim().toUpperCase();
  if (!normalized) return '';
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 16);
  return `lic_${hash}`;
}

export function getActiveSchemaId(): string {
  const key = getSavedLicenseKey();
  if (!key) return '';
  const cache = readCachedJson<{ key?: string; schemaId?: string }>(
    join(app.getPath('userData'), 'license-cache.json'),
  );
  if (cache?.key === key && cache?.schemaId) return cache.schemaId;
  return schemaIdForLicenseKey(key);
}

export function getClinicDbPath(): string {
  const schemaId = getActiveSchemaId();
  if (!schemaId) {
    return join(app.getPath('userData'), 'clinic.db');
  }

  const schemaDbPath = join(app.getPath('userData'), `clinic_${schemaId}.db`);
  const legacyDbPath = join(app.getPath('userData'), 'clinic.db');
  const legacyFlagPath = join(app.getPath('userData'), 'clinic_legacy_migrated.flag');

  // Legacy migration runs ONCE ONLY for the original installed license key.
  // Fresh/new license keys will NOT copy legacy data and will start with a clean database.
  if (!existsSync(schemaDbPath) && existsSync(legacyDbPath) && !existsSync(legacyFlagPath)) {
    try {
      copyFileSync(legacyDbPath, schemaDbPath);
      writeFileSync(legacyFlagPath, schemaId, 'utf-8');
      console.log(`[Database] Migrated legacy clinic.db to ${schemaDbPath}`);
    } catch (err) {
      console.error(`[Database] Failed to migrate legacy clinic.db:`, err);
    }
  }

  return schemaDbPath;
}

let prisma: PrismaClient | undefined;
let currentDbPath: string | undefined;
const initializedDbPaths = new Set<string>();
let initPromise: Promise<void> | undefined;

type MutationListener = () => void;
const mutationListeners = new Set<MutationListener>();

export function onDatabaseMutation(listener: MutationListener): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

export function notifyDatabaseMutation(): void {
  for (const listener of mutationListeners) {
    try {
      listener();
    } catch (e) {
      console.warn('[Database] Error in mutation listener:', e);
    }
  }
}

/** How long SQLite waits for a lock before "database is locked", in seconds. */
const SQLITE_BUSY_TIMEOUT_S = 15;

/**
 * SQLite settings. Run with $queryRawUnsafe: some PRAGMAs (busy_timeout, mmap_size) return a row,
 * and $executeRawUnsafe rejects any statement that returns one. Each runs on its own so one
 * failure can't skip the rest. busy_timeout is also set for every pooled connection through the
 * `socket_timeout` URL parameter, since a PRAGMA here reaches only one connection.
 */
export async function applySqlitePragmas(database: PrismaClient): Promise<void> {
  const pragmas = [
    'journal_mode = WAL',
    'synchronous = NORMAL',
    'temp_store = MEMORY',
    'cache_size = -64000',
    'mmap_size = 0',
    `busy_timeout = ${SQLITE_BUSY_TIMEOUT_S * 1000}`,
  ];
  for (const pragma of pragmas) {
    try {
      await database.$queryRawUnsafe(`PRAGMA ${pragma}`);
    } catch (err) {
      console.warn(`[Database] PRAGMA ${pragma} failed:`, (err as Error)?.message || err);
    }
  }
}

const READ_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

/**
 * A query that has not answered by now is treated as stuck (after sleep the engine can stop
 * answering without ever throwing). Kept below the renderer's 30s IPC limit so the app recovers
 * before the receptionist sees "timed out".
 */
const QUERY_TIMEOUT_MS = 20_000;
/** Startup migrations can legitimately run long on a big database. */
const SLOW_QUERY_TIMEOUT_MS = 10 * 60_000;
let slowQueryDepth = 0;

/** Run `fn` with the long time limit (startup migrations, backup snapshots). */
export async function allowSlowQueries<T>(fn: () => Promise<T>): Promise<T> {
  slowQueryDepth++;
  try {
    return await fn();
  } finally {
    slowQueryDepth--;
  }
}

/** If the engine keeps getting stuck, stop resetting in a loop and just report the error. */
const MAX_RESETS = 3;
const RESET_WINDOW_MS = 2 * 60_000;
let recentResets: number[] = [];

const RESET_MESSAGE = 'Database connection was reset. Please try the action again.';

class DatabaseTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`Database query timed out after ${Math.round(ms / 1000)}s (${label}).`);
    this.name = 'DatabaseTimeoutError';
  }
}

/** Thrown to queries that were still running on a client when it was thrown away. */
class DatabaseResetError extends Error {
  constructor() {
    super(RESET_MESSAGE);
    this.name = 'DatabaseResetError';
  }
}

/** Per-client bookkeeping: once dead, its in-flight queries are ended and new ones are rerouted. */
interface ClientState {
  dead: boolean;
  pending: Set<(err: Error) => void>;
}
const clientStates = new WeakMap<object, ClientState>();

/** The un-extended client behind `prisma`. */
let prismaBase: PrismaClient | undefined;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string, state?: ClientState): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let cancel: ((err: Error) => void) | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DatabaseTimeoutError(label, ms)), ms);
    cancel = reject;
  });
  if (state && cancel) state.pending.add(cancel);
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
    if (state && cancel) state.pending.delete(cancel);
  });
}

/** Errors that mean this Prisma client can no longer be trusted: throw it away and open a new one. */
function isConnectionBroken(err: unknown): boolean {
  if (err instanceof DatabaseTimeoutError) return true;
  const e = err as { message?: unknown; code?: unknown } | null;
  const msg = String(e?.message || '');
  return (
    e?.code === 'P2024' ||
    msg.includes('Engine has stopped') ||
    msg.includes('Engine is not yet connected') ||
    msg.includes("Can't reach database server") ||
    msg.includes('Connection closed') ||
    msg.includes('Response from the query engine was empty') ||
    msg.includes('Timed out fetching a new connection from the connection pool')
  );
}

/**
 * Drop the given client, if it is still the current one, so the next getPrisma() opens a fresh
 * engine. The old client is disconnected in the background: if it is stuck we don't wait for it.
 */
function discardClient(client: PrismaClient, reason: string): void {
  if (prisma !== client) return;
  const base = prismaBase;
  prisma = undefined;
  prismaBase = undefined;
  const now = Date.now();
  recentResets = [...recentResets.filter((t) => now - t < RESET_WINDOW_MS), now];
  logMainError('database-recovery', `Prisma client reset: ${reason}`);
  // End every query still waiting on the stuck client now, instead of each waiting its own 20s.
  const state = clientStates.get(client);
  if (state) {
    state.dead = true;
    for (const cancel of [...state.pending]) cancel(new DatabaseResetError());
    state.pending.clear();
  }
  if (base) void withTimeout(base.$disconnect(), 5_000, '$disconnect').catch(() => {});
}

/** True while resets are rare enough that re-running a read on a fresh client is worth it. */
function mayRetry(): boolean {
  const now = Date.now();
  return recentResets.filter((t) => now - t < RESET_WINDOW_MS).length <= MAX_RESETS;
}

/**
 * Run a query on the CURRENT client. Used for queries that reach a client already thrown away
 * (a service that held on to `getPrisma()` from before the reset) and for the one retry of a read.
 * Returns undefined when the query cannot be forwarded.
 */
function runOnCurrentClient(model: string | undefined, operation: string, args: unknown): Promise<unknown> | undefined {
  const current = getPrisma() as unknown as Record<string, unknown>;
  if (model) {
    const delegate = current[model.charAt(0).toLowerCase() + model.slice(1)] as Record<string, unknown> | undefined;
    const fn = delegate?.[operation];
    return typeof fn === 'function' ? (fn as (a: unknown) => Promise<unknown>).call(delegate, args) : undefined;
  }
  // $queryRawUnsafe / $executeRawUnsafe arrive as [sql, ...values].
  const fn = current[operation];
  if (Array.isArray(args) && typeof fn === 'function') {
    return (fn as (...a: unknown[]) => Promise<unknown>).apply(current, args);
  }
  return undefined;
}

const MUTATION_OPERATIONS = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/** Safe to run a second time: model reads, and raw queries that don't change data. */
function isReadQuery(model: string | undefined, operation: string, args: unknown): boolean {
  if (model) return READ_OPERATIONS.has(operation);
  if (operation !== '$queryRawUnsafe' || !Array.isArray(args)) return false;
  const sql = String(args[0] ?? '');
  return /^\s*(select|with)\b/i.test(sql) && !/\b(insert|update|delete|replace|returning)\b/i.test(sql);
}

export function getPrisma(): PrismaClient {
  const targetDbPath = getClinicDbPath();
  if (prisma && currentDbPath !== targetDbPath) {
    const base = prismaBase;
    prisma = undefined;
    prismaBase = undefined;
    if (base) void withTimeout(base.$disconnect(), 5_000, '$disconnect').catch(() => {});
  }

  if (!prisma) {
    currentDbPath = targetDbPath;
    const baseClient = new PrismaClient({
      datasources: {
        // socket_timeout (seconds) is SQLite's busy_timeout for every pooled connection.
        db: { url: `file:${targetDbPath.replaceAll('\\', '/')}?socket_timeout=${SQLITE_BUSY_TIMEOUT_S}` },
      },
    });

    const state: ClientState = { dead: false, pending: new Set() };
    const extended = baseClient.$extends({
      query: {
        // Top-level $allOperations covers model queries and raw SQL alike, so a stuck
        // $queryRawUnsafe is caught too, not only findMany / create.
        async $allOperations({ model, operation, args, query }: { model?: string; operation: string; args: any; query: (args: any) => Promise<any> }) {
          const label = model ? `${model}.${operation}` : operation;
          const isRead = isReadQuery(model, operation, args);

          // This client was thrown away, but a service still holds it from before the reset.
          // Reads go to the fresh client right away. Writes fail fast instead: inside a
          // $transaction, running them elsewhere would break the all-or-nothing save.
          if (state.dead) {
            const forwarded = isRead ? runOnCurrentClient(model, operation, args) : undefined;
            if (forwarded) return await forwarded;
            throw new DatabaseResetError();
          }

          const ms = slowQueryDepth > 0 ? SLOW_QUERY_TIMEOUT_MS : QUERY_TIMEOUT_MS;
          try {
            const result = await withTimeout(query(args), ms, label, state);
            if (model && MUTATION_OPERATIONS.has(operation)) {
              notifyDatabaseMutation();
            }
            return result;
          } catch (err: unknown) {
            const endedByReset = err instanceof DatabaseResetError;
            if (!endedByReset && !isConnectionBroken(err)) throw err;
            if (!endedByReset) {
              const reason = `${label}: ${(err as Error)?.message || String(err)}`;
              console.warn(`[Database] ${reason}. Reopening the database connection...`);
              discardClient(extended as unknown as PrismaClient, reason);
            }
            // Re-run reads once on the fresh client. Never writes: one may already have been
            // committed before the engine stopped answering, and running it again could create a
            // duplicate invoice / token.
            if (isRead && mayRetry()) {
              const forwarded = runOnCurrentClient(model, operation, args);
              if (forwarded) return await forwarded;
            }
            throw new DatabaseResetError();
          }
        },
      },
    });
    clientStates.set(extended, state);

    prisma = extended as unknown as PrismaClient;
    prismaBase = baseClient;
    void applySqlitePragmas(prisma);
  }

  return prisma;
}

export async function ensureDatabaseReady(): Promise<PrismaClient> {
  const db = getPrisma();
  const targetDbPath = currentDbPath || getClinicDbPath();
  if (!initializedDbPaths.has(targetDbPath)) {
    if (!initPromise) {
      initPromise = allowSlowQueries(async () => {
        await initializeDatabase(db);
        try {
          await seedDefaultAdmin();
        } catch (err) {
          console.error('[Database] Failed to seed default admin:', err);
        }
        await ensureSoftDeleteColumns(db);
        await ensureListIndexes(db);
        initializedDbPaths.add(targetDbPath);
      }).finally(() => {
        initPromise = undefined;
      });
    }
    await initPromise;
  }
  return db;
}

let prescriptionColumnsChecked = false;

/** Idempotent — safe to call before pharmacy queue / dispense queries. */
export async function ensurePrescriptionPharmacyColumns(
  database: PrismaClient = getPrisma(),
): Promise<void> {
  if (prescriptionColumnsChecked) return;
  try {
    const cols = (
      await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(Prescription)')
    ).map((r) => r.name);
    if (!cols.includes('pharmacyStatus')) {
      await database.$executeRawUnsafe(
        `ALTER TABLE "Prescription" ADD COLUMN "pharmacyStatus" TEXT NOT NULL DEFAULT 'PENDING'`,
      );
    }
    if (!cols.includes('dispensedAt')) {
      await database.$executeRawUnsafe('ALTER TABLE "Prescription" ADD COLUMN "dispensedAt" DATETIME');
    }
    if (!cols.includes('invoiceId')) {
      await database.$executeRawUnsafe('ALTER TABLE "Prescription" ADD COLUMN "invoiceId" TEXT');
    }
    prescriptionColumnsChecked = true;
  } catch {
    // Ignore if table does not exist yet during initial boot
  }
}

export async function initializeDatabase(database: PrismaClient = getPrisma()): Promise<void> {
  // Migrations / table rebuilds can take a while on a big database: give them the long limit.
  await allowSlowQueries(() => initializeDatabaseSchema(database));
}

async function initializeDatabaseSchema(database: PrismaClient): Promise<void> {
  await applySqlitePragmas(database);

  // Fast sequence table for atomic, zero-overhead sequence generation (e.g. MR numbers)
  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "_AppSequence" (
      "name" TEXT NOT NULL PRIMARY KEY,
      "nextVal" INTEGER NOT NULL DEFAULT 1
    )
  `);

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "firstName" TEXT NOT NULL,
      "lastName" TEXT NOT NULL,
      "email" TEXT NOT NULL UNIQUE,
      "passwordHash" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT 'RECEPTIONIST',
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "avatar" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  const userCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(User)')).map((r) => r.name);
  if (!userCols.includes('avatar')) {
    await database.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN "avatar" TEXT');
  }

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Patient" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "firstName" TEXT NOT NULL,
      "lastName" TEXT,
      "weight" REAL,
      "dateOfBirth" DATETIME,
      "phone" TEXT,
      "email" TEXT,
      "address" TEXT,
      "emergencyContactName" TEXT,
      "emergencyContactPhone" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Patient_lastName_firstName_idx" ON "Patient"("lastName", "firstName")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Patient_phone_idx" ON "Patient"("phone")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Patient_createdAt_idx" ON "Patient"("createdAt")',
  );

  // Patient Migrations
  const patientTableInfo = await database.$queryRawUnsafe<{ name: string; notnull: number | bigint }[]>('PRAGMA table_info(Patient)');
  const patientCols = patientTableInfo.map((r) => r.name);
  const lastNameCol = patientTableInfo.find((c) => c.name === 'lastName');
  if (lastNameCol && Number(lastNameCol.notnull) === 1) {
    try {
      await database.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
      await database.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "Patient_migration_tmp" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "mrNumber" TEXT NOT NULL DEFAULT '',
          "firstName" TEXT NOT NULL,
          "lastName" TEXT,
          "weight" REAL,
          "dateOfBirth" DATETIME,
          "gender" TEXT,
          "phone" TEXT,
          "email" TEXT,
          "address" TEXT,
          "emergencyContactName" TEXT,
          "emergencyContactPhone" TEXT,
          "bloodGroup" TEXT,
          "allergies" TEXT,
          "chronicConditions" TEXT,
          "primaryDoctorId" TEXT,
          "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" DATETIME NOT NULL,
          FOREIGN KEY ("primaryDoctorId") REFERENCES "User"("id") ON DELETE SET NULL
        )
      `);
      const tmpInfo = await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(Patient_migration_tmp)');
      const commonCols = patientTableInfo.filter((c) => tmpInfo.some((t) => t.name === c.name)).map((c) => `"${c.name}"`).join(', ');
      await database.$executeRawUnsafe(`INSERT INTO "Patient_migration_tmp" (${commonCols}) SELECT ${commonCols} FROM "Patient"`);
      await database.$executeRawUnsafe('DROP TABLE "Patient"');
      await database.$executeRawUnsafe('ALTER TABLE "Patient_migration_tmp" RENAME TO "Patient"');
      await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Patient_lastName_firstName_idx" ON "Patient"("lastName", "firstName")');
      await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Patient_phone_idx" ON "Patient"("phone")');
      await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Patient_createdAt_idx" ON "Patient"("createdAt")');
      await database.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "Patient_mrNumber_key" ON "Patient"("mrNumber")');
      await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Patient_mrNumber_idx" ON "Patient"("mrNumber")');
      await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Patient_primaryDoctorId_idx" ON "Patient"("primaryDoctorId")');
    } catch (err) {
      console.error('Failed to migrate Patient lastName column:', err);
    } finally {
      await database.$executeRawUnsafe('PRAGMA foreign_keys = ON');
    }
  }
  if (!patientCols.includes('bloodGroup')) await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "bloodGroup" TEXT');
  if (!patientCols.includes('allergies')) await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "allergies" TEXT');
  if (!patientCols.includes('chronicConditions')) await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "chronicConditions" TEXT');
  // Free-text notes (also used by the mobile app / cloud). Read & written with raw SQL in patient.service.
  if (!patientCols.includes('notes')) await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "notes" TEXT');
  if (!patientCols.includes('weight')) await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "weight" REAL');
  if (!patientCols.includes('mrNumber')) {
    await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "mrNumber" TEXT NOT NULL DEFAULT \'\'');
    const existing = await database.$queryRawUnsafe<{ id: string }[]>('SELECT id FROM "Patient" WHERE "mrNumber" = \'\' ORDER BY "createdAt" ASC');
    for (let i = 0; i < existing.length; i++) {
      const num = String(i + 1).padStart(5, '0');
      await database.$executeRawUnsafe(`UPDATE "Patient" SET "mrNumber" = ? WHERE "id" = ?`, `MR-${num}`, existing[i].id);
    }
    await database.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "Patient_mrNumber_key" ON "Patient"("mrNumber")');
    await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "Patient_mrNumber_idx" ON "Patient"("mrNumber")');
  }
  if (!patientCols.includes('primaryDoctorId')) {
    await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "primaryDoctorId" TEXT');
    await database.$executeRawUnsafe(
      'CREATE INDEX IF NOT EXISTS "Patient_primaryDoctorId_idx" ON "Patient"("primaryDoctorId")',
    );
  }
  if (!patientCols.includes('gender')) {
    await database.$executeRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "gender" TEXT');
  }

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Appointment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "patientId" TEXT NOT NULL,
      "providerId" TEXT NOT NULL,
      "startsAt" DATETIME NOT NULL,
      "endsAt" DATETIME NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
      "reason" TEXT,
      "notes" TEXT,
      "feeType" TEXT NOT NULL DEFAULT 'PAID',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT,
      FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE RESTRICT
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Appointment_patientId_startsAt_idx" ON "Appointment"("patientId", "startsAt")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Appointment_createdAt_idx" ON "Appointment"("createdAt")',
  );

  const apptCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(Appointment)')).map(r => r.name);
  if (!apptCols.includes('recurrenceRule')) await database.$executeRawUnsafe('ALTER TABLE "Appointment" ADD COLUMN "recurrenceRule" TEXT');
  if (!apptCols.includes('parentId')) await database.$executeRawUnsafe('ALTER TABLE "Appointment" ADD COLUMN "parentId" TEXT');
  if (!apptCols.includes('feeType')) await database.$executeRawUnsafe('ALTER TABLE "Appointment" ADD COLUMN "feeType" TEXT NOT NULL DEFAULT \'PAID\'');
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Appointment_providerId_startsAt_idx" ON "Appointment"("providerId", "startsAt")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Appointment_startsAt_status_idx" ON "Appointment"("startsAt", "status")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Appointment_providerId_startsAt_status_idx" ON "Appointment"("providerId", "startsAt", "status")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "idx_appointment_provider_patient" ON "Appointment"("providerId", "patientId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "idx_patient_primary_doctor" ON "Patient"("primaryDoctorId")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Invoice" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "patientId" TEXT NOT NULL,
      "appointmentId" TEXT UNIQUE,
      "invoiceNumber" TEXT NOT NULL UNIQUE,
      "status" TEXT NOT NULL DEFAULT 'DRAFT',
      "issuedAt" DATETIME,
      "dueAt" DATETIME,
      "subtotal" DECIMAL NOT NULL DEFAULT 0,
      "discount" DECIMAL NOT NULL DEFAULT 0,
      "tax" DECIMAL NOT NULL DEFAULT 0,
      "total" DECIMAL NOT NULL DEFAULT 0,
      "amountPaid" DECIMAL NOT NULL DEFAULT 0,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT
    )
  `);

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "InvoiceItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "invoiceId" TEXT NOT NULL,
      "description" TEXT NOT NULL,
      "quantity" INTEGER NOT NULL DEFAULT 1,
      "unitPrice" DECIMAL NOT NULL DEFAULT 0,
      "lineTotal" DECIMAL NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Invoice_patientId_createdAt_idx" ON "Invoice"("patientId", "createdAt")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Invoice_createdAt_idx" ON "Invoice"("createdAt")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "InvoiceItem_invoiceId_idx" ON "InvoiceItem"("invoiceId")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DoctorProfile" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "userId" TEXT NOT NULL UNIQUE,
      "specialization" TEXT NOT NULL,
      "qualification" TEXT,
      "experienceYears" INTEGER NOT NULL DEFAULT 0,
      "phone" TEXT,
      "bio" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE
    )
  `);
  const doctorProfileCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(DoctorProfile)')).map((r) => r.name);
  if (!doctorProfileCols.includes('avatar')) {
    await database.$executeRawUnsafe('ALTER TABLE "DoctorProfile" ADD COLUMN "avatar" TEXT');
  }
  if (!doctorProfileCols.includes('consultationFee')) {
    await database.$executeRawUnsafe(
      'ALTER TABLE "DoctorProfile" ADD COLUMN "consultationFee" DECIMAL NOT NULL DEFAULT 0',
    );
  }
  await database.$executeRawUnsafe(`
    UPDATE "User" SET "avatar" = (
      SELECT dp.avatar FROM "DoctorProfile" dp
       WHERE dp."userId" = "User".id AND dp.avatar IS NOT NULL AND TRIM(dp.avatar) <> ''
       LIMIT 1
    )
    WHERE ("avatar" IS NULL OR TRIM("avatar") = '')
      AND EXISTS (
        SELECT 1 FROM "DoctorProfile" dp
         WHERE dp."userId" = "User".id AND dp.avatar IS NOT NULL AND TRIM(dp.avatar) <> ''
      )
  `);

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LabOrder" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "patientId" TEXT NOT NULL,
      "orderedById" TEXT NOT NULL,
      "test" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'PENDING',
      "result" TEXT,
      "notes" TEXT,
      "orderedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT,
      FOREIGN KEY ("orderedById") REFERENCES "User"("id") ON DELETE RESTRICT
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "LabOrder_patientId_idx" ON "LabOrder"("patientId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "LabOrder_status_idx" ON "LabOrder"("status")',
  );

  const labOrderCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(LabOrder)')).map(r => r.name);
  if (!labOrderCols.includes('tokenId')) {
    await database.$executeRawUnsafe('ALTER TABLE "LabOrder" ADD COLUMN "tokenId" TEXT');
    await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "LabOrder_tokenId_idx" ON "LabOrder"("tokenId")');
  }
  if (!labOrderCols.includes('testId')) {
    await database.$executeRawUnsafe('ALTER TABLE "LabOrder" ADD COLUMN "testId" TEXT');
  }
  if (!labOrderCols.includes('price')) {
    await database.$executeRawUnsafe('ALTER TABLE "LabOrder" ADD COLUMN "price" DECIMAL NOT NULL DEFAULT 0');
  }

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LabTest" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "key" TEXT NOT NULL UNIQUE,
      "name" TEXT NOT NULL,
      "category" TEXT,
      "price" DECIMAL NOT NULL DEFAULT 0,
      "specimen" TEXT,
      "method" TEXT,
      "parametersJson" TEXT,
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "LabTest_name_idx" ON "LabTest"("name")');
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "LabTest_isActive_idx" ON "LabTest"("isActive")');

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LabOrderResult" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "labOrderId" TEXT NOT NULL,
      "paramId" TEXT NOT NULL,
      "paramName" TEXT NOT NULL,
      "value" TEXT NOT NULL,
      "numericValue" REAL,
      "unit" TEXT,
      "rangeLow" REAL,
      "rangeHigh" REAL,
      "flag" TEXT NOT NULL DEFAULT 'NORMAL',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("labOrderId") REFERENCES "LabOrder"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "LabOrderResult_labOrderId_idx" ON "LabOrderResult"("labOrderId")');
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "LabOrderResult_flag_idx" ON "LabOrderResult"("flag")');

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PatientDocument" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "patientId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "filePath" TEXT NOT NULL,
      "mimeType" TEXT NOT NULL,
      "size" INTEGER NOT NULL DEFAULT 0,
      "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "PatientDocument_patientId_idx" ON "PatientDocument"("patientId")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "LabReport" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "labOrderId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "filePath" TEXT NOT NULL,
      "mimeType" TEXT NOT NULL,
      "size" INTEGER NOT NULL DEFAULT 0,
      "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("labOrderId") REFERENCES "LabOrder"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "LabReport_labOrderId_idx" ON "LabReport"("labOrderId")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Payment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "invoiceId" TEXT NOT NULL,
      "amount" DECIMAL NOT NULL DEFAULT 0,
      "method" TEXT NOT NULL,
      "paidAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "reference" TEXT,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Payment_invoiceId_paidAt_idx" ON "Payment"("invoiceId", "paidAt")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Token" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tokenNumber" INTEGER NOT NULL,
      "date" TEXT NOT NULL,
      "patientId" TEXT NOT NULL,
      "doctorId" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'WAITING',
      "notes" TEXT,
      "reason" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT,
      FOREIGN KEY ("doctorId") REFERENCES "User"("id") ON DELETE RESTRICT
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "Token_date_tokenNumber_doctorId_key" ON "Token"("date", "tokenNumber", "doctorId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Token_date_doctorId_idx" ON "Token"("date", "doctorId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Token_date_status_idx" ON "Token"("date", "status")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Token_date_doctorId_status_idx" ON "Token"("date", "doctorId", "status")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Token_patientId_idx" ON "Token"("patientId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Token_patientId_date_idx" ON "Token"("patientId", "date")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "idx_token_doctor_patient" ON "Token"("doctorId", "patientId")',
  );

  const tokenCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(Token)')).map(r => r.name);
  if (!tokenCols.includes('reason')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "reason" TEXT');
  }
  if (!tokenCols.includes('consultationFee')) {
    await database.$executeRawUnsafe(
      'ALTER TABLE "Token" ADD COLUMN "consultationFee" DECIMAL NOT NULL DEFAULT 0',
    );
  }
  if (!tokenCols.includes('feeRefunded')) {
    await database.$executeRawUnsafe(
      'ALTER TABLE "Token" ADD COLUMN "feeRefunded" DECIMAL NOT NULL DEFAULT 0',
    );
  }
  if (!tokenCols.includes('feeDiscount')) {
    await database.$executeRawUnsafe(
      'ALTER TABLE "Token" ADD COLUMN "feeDiscount" DECIMAL NOT NULL DEFAULT 0',
    );
  }
  // OPD fee paid / unpaid. feePaid = amount taken when the token was issued (NULL = paid in
  // full, which is how every older token is treated); feeCollected = amount collected later.
  if (!tokenCols.includes('feePaid')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "feePaid" DECIMAL');
  }
  if (!tokenCols.includes('feeCollected')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "feeCollected" DECIMAL NOT NULL DEFAULT 0');
  }
  if (!tokenCols.includes('feeCollectedAt')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "feeCollectedAt" DATETIME');
  }
  if (!tokenCols.includes('priority')) {
    await database.$executeRawUnsafe(
      'ALTER TABLE "Token" ADD COLUMN "priority" TEXT NOT NULL DEFAULT \'NORMAL\'',
    );
  }
  if (!tokenCols.includes('vitals')) {
    await database.$executeRawUnsafe(
      'ALTER TABLE "Token" ADD COLUMN "vitals" TEXT',
    );
  }
  if (!tokenCols.includes('cancelledAt')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "cancelledAt" DATETIME');
  }
  if (!tokenCols.includes('cancelledBy')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "cancelledBy" TEXT');
  }
  if (!tokenCols.includes('cancelledReason')) {
    await database.$executeRawUnsafe('ALTER TABLE "Token" ADD COLUMN "cancelledReason" TEXT');
  }

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "CashTransaction" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tokenId" TEXT,
      "invoiceId" TEXT,
      "type" TEXT NOT NULL,
      "amount" DECIMAL NOT NULL DEFAULT 0,
      "method" TEXT NOT NULL DEFAULT 'CASH',
      "reason" TEXT,
      "userId" TEXT,
      "userName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "CashTransaction_tokenId_idx" ON "CashTransaction"("tokenId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "CashTransaction_createdAt_idx" ON "CashTransaction"("createdAt")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "AuditLog" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "action" TEXT NOT NULL,
      "entity" TEXT NOT NULL,
      "entityId" TEXT NOT NULL,
      "userId" TEXT,
      "userName" TEXT,
      "details" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt")',
  );

  // Normalize legacy duplicate TokenStatus values (#10)
  await database.$executeRawUnsafe(
    `UPDATE "Token" SET "status" = 'DONE' WHERE "status" = 'COMPLETED'`,
  );
  await database.$executeRawUnsafe(
    `UPDATE "Token" SET "status" = 'IN_PROGRESS' WHERE "status" = 'IN_CONSULTATION'`,
  );

  // Structured vitals & prescription items (#9)
  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "TokenVitals" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tokenId" TEXT NOT NULL UNIQUE,
      "bpSystolic" INTEGER,
      "bpDiastolic" INTEGER,
      "temperature" REAL,
      "pulse" INTEGER,
      "spo2" INTEGER,
      "weightKg" REAL,
      "respiratoryRate" INTEGER,
      "bloodSugar" REAL,
      "recordedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("tokenId") REFERENCES "Token"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "TokenVitals_bpSystolic_idx" ON "TokenVitals"("bpSystolic")');
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "TokenVitals_temperature_idx" ON "TokenVitals"("temperature")');

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PrescriptionItem" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "prescriptionId" TEXT NOT NULL,
      "medicineId" TEXT,
      "name" TEXT NOT NULL,
      "dosage" TEXT,
      "frequency" TEXT,
      "duration" TEXT,
      "route" TEXT,
      "instructions" TEXT,
      "quantity" INTEGER,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("prescriptionId") REFERENCES "Prescription"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "PrescriptionItem_prescriptionId_idx" ON "PrescriptionItem"("prescriptionId")');
  await database.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "PrescriptionItem_name_idx" ON "PrescriptionItem"("name")');

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DoctorSchedule" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "doctorId" TEXT NOT NULL,
      "dayOfWeek" INTEGER NOT NULL,
      "startTime" TEXT NOT NULL,
      "endTime" TEXT NOT NULL,
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("doctorId") REFERENCES "User"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "DoctorSchedule_doctorId_dayOfWeek_key" ON "DoctorSchedule"("doctorId", "dayOfWeek")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "DoctorSchedule_doctorId_idx" ON "DoctorSchedule"("doctorId")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DoctorAttendance" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "doctorId" TEXT NOT NULL,
      "date" TEXT NOT NULL,
      "checkInAt" DATETIME NOT NULL,
      "checkOutAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("doctorId") REFERENCES "User"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "DoctorAttendance_doctorId_date_key" ON "DoctorAttendance"("doctorId", "date")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "DoctorAttendance_doctorId_idx" ON "DoctorAttendance"("doctorId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "DoctorAttendance_date_idx" ON "DoctorAttendance"("date")',
  );

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Prescription" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tokenId" TEXT NOT NULL UNIQUE,
      "diagnosis" TEXT NOT NULL DEFAULT '',
      "medicines" TEXT NOT NULL DEFAULT '[]',
      "tests" TEXT NOT NULL DEFAULT '[]',
      "advice" TEXT NOT NULL DEFAULT '',
      "thumbName" TEXT,
      "thumbnail" TEXT,
      "pharmacyStatus" TEXT NOT NULL DEFAULT 'PENDING',
      "dispensedAt" DATETIME,
      "invoiceId" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("tokenId") REFERENCES "Token"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Prescription_tokenId_idx" ON "Prescription"("tokenId")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Prescription_pharmacyStatus_idx" ON "Prescription"("pharmacyStatus")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Prescription_createdAt_idx" ON "Prescription"("createdAt")',
  );
  const prescriptionCols = (
    await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(Prescription)')
  ).map((r) => r.name);
  if (!prescriptionCols.includes('thumbName')) {
    await database.$executeRawUnsafe('ALTER TABLE "Prescription" ADD COLUMN "thumbName" TEXT');
  }
  if (!prescriptionCols.includes('thumbnail')) {
    await database.$executeRawUnsafe('ALTER TABLE "Prescription" ADD COLUMN "thumbnail" TEXT');
  }
  await ensurePrescriptionPharmacyColumns(database);

  // ==========================================
  // MEDICINE CATALOG (invoice / Rx picker)
  // ==========================================

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Medicine" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL UNIQUE,
      "genericName" TEXT,
      "categoryId" TEXT,
      "barcode" TEXT UNIQUE,
      "unit" TEXT NOT NULL DEFAULT 'Tablet',
      "rackNumber" TEXT,
      "minStockAlert" INTEGER NOT NULL DEFAULT 10,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_name_idx" ON "Medicine"("name")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_genericName_idx" ON "Medicine"("genericName")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_barcode_idx" ON "Medicine"("barcode")',
  );

  // Migration for existing Medicine table if upgrading from simple schema
  const medCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(Medicine)')).map(r => r.name);
  if (!medCols.includes('genericName')) await database.$executeRawUnsafe('ALTER TABLE "Medicine" ADD COLUMN "genericName" TEXT');
  if (!medCols.includes('categoryId')) await database.$executeRawUnsafe('ALTER TABLE "Medicine" ADD COLUMN "categoryId" TEXT');
  if (!medCols.includes('barcode')) await database.$executeRawUnsafe('ALTER TABLE "Medicine" ADD COLUMN "barcode" TEXT');
  if (!medCols.includes('rackNumber')) await database.$executeRawUnsafe('ALTER TABLE "Medicine" ADD COLUMN "rackNumber" TEXT');
  if (!medCols.includes('minStockAlert')) await database.$executeRawUnsafe('ALTER TABLE "Medicine" ADD COLUMN "minStockAlert" INTEGER NOT NULL DEFAULT 10');
  if (!medCols.includes('unit')) await database.$executeRawUnsafe(`ALTER TABLE "Medicine" ADD COLUMN "unit" TEXT NOT NULL DEFAULT 'Tablet'`);
  if (!medCols.includes('mg')) await database.$executeRawUnsafe('ALTER TABLE "Medicine" ADD COLUMN "mg" INTEGER');

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "MedicineBatch" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "medicineId" TEXT NOT NULL,
      "batchNumber" TEXT NOT NULL,
      "expiryDate" DATETIME NOT NULL,
      "purchasePrice" DECIMAL NOT NULL DEFAULT 0,
      "salePrice" DECIMAL NOT NULL DEFAULT 0,
      "unitTax" DECIMAL NOT NULL DEFAULT 0,
      "quantity" INTEGER NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      FOREIGN KEY ("medicineId") REFERENCES "Medicine"("id") ON DELETE CASCADE
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "MedicineBatch_medicineId_batchNumber_key" ON "MedicineBatch"("medicineId", "batchNumber")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "MedicineBatch_expiryDate_idx" ON "MedicineBatch"("expiryDate")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "MedicineBatch_quantity_idx" ON "MedicineBatch"("quantity")',
  );

  const batchCols = (await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(MedicineBatch)')).map((r) => r.name);
  if (!batchCols.includes('unitTax')) {
    await database.$executeRawUnsafe('ALTER TABLE "MedicineBatch" ADD COLUMN "unitTax" DECIMAL NOT NULL DEFAULT 0');
  }

  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ChatMessage" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "roomId" TEXT NOT NULL DEFAULT 'staff',
      "senderId" TEXT NOT NULL,
      "senderName" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT '',
      "message" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "audioData" TEXT,
      "audioDuration" REAL
    )
  `);
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "ChatMessage_roomId_createdAt_idx" ON "ChatMessage"("roomId", "createdAt")',
  );

  const chatCols = (
    await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info(ChatMessage)')
  ).map((r) => r.name);
  if (!chatCols.includes('audioData')) {
    await database.$executeRawUnsafe('ALTER TABLE "ChatMessage" ADD COLUMN "audioData" TEXT');
  }
  if (!chatCols.includes('audioDuration')) {
    await database.$executeRawUnsafe('ALTER TABLE "ChatMessage" ADD COLUMN "audioDuration" REAL');
  }

  // Migrate legacy flat stock/price into MedicineBatch (one-time, when old columns still exist)
  if (medCols.includes('stock') || medCols.includes('price')) {
    try {
      const legacyRows = await database.$queryRawUnsafe<{
        id: string; name: string; stock: number | null; price: number | null;
      }[]>(`SELECT id, name,
        ${medCols.includes('stock') ? 'stock' : '0 as stock'},
        ${medCols.includes('price') ? 'price' : '0 as price'}
        FROM "Medicine"`);

      for (const row of legacyRows) {
        const stock = Number(row.stock ?? 0);
        const price = Number(row.price ?? 0);
        if (stock <= 0 && price <= 0) continue;

        const existingBatches = await database.$queryRawUnsafe<{ id: string }[]>(
          `SELECT id FROM "MedicineBatch" WHERE medicineId = ? LIMIT 1`,
          row.id,
        );
        if (existingBatches.length > 0) continue;

        const now = new Date().toISOString();
        const expiry = new Date(Date.now() + 2 * 365 * 24 * 60 * 60 * 1000).toISOString();
        await database.$executeRawUnsafe(
          `INSERT INTO "MedicineBatch" (id, medicineId, batchNumber, expiryDate, purchasePrice, salePrice, quantity, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(), row.id, 'LEGACY', expiry, price, price, Math.max(0, stock), now, now,
        );
      }
    } catch {
      // Ignore if legacy columns cannot be read
    }
  }

  await database.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
  await database.$executeRawUnsafe('DROP TABLE IF EXISTS "StockMovement"');
  await database.$executeRawUnsafe('DROP TABLE IF EXISTS "PurchaseOrderItem"');
  await database.$executeRawUnsafe('DROP TABLE IF EXISTS "PurchaseOrder"');
  await database.$executeRawUnsafe('DROP TABLE IF EXISTS "Supplier"');
  // Keep a stub category table: older DBs still have Medicine.categoryId → MedicineCategory.
  // Dropping only the parent table makes Prisma medicine.create() fail with P2021.
  await database.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "MedicineCategory" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL UNIQUE,
      "description" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await rebuildMedicineWithoutCategoryFk(database);
  await migrateMedicineNameMgUnique(database);
  await database.$executeRawUnsafe('PRAGMA foreign_keys = ON');

  try {
    await ensurePharmacyTables(database);
  } catch (err) {
    // An optional module must never stop a clinic from opening the app.
    console.error('[Database] Could not create the pharmacy tables:', err);
  }
  // Not optional: the other fees of the clinic are written to CashTransaction too, with its new column.
  await ensureTestTokenTables(database);

  await initializeSyncTombstones(database);
  await normalizeDateTimeStorage(database);
  await ensureSyncIndexes(database);
}

/** The lists of bills and appointments, newest first. With the index on isDeleted alone SQLite sorts the whole table. */
async function ensureListIndexes(database: PrismaClient): Promise<void> {
  for (const [table, column] of [['Invoice', 'createdAt'], ['Appointment', 'startsAt']]) {
    try {
      await database.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "${table}_isDeleted_${column}_idx" ON "${table}"("isDeleted", "${column}")`,
      );
    } catch (err) {
      console.warn(`[Database] Could not create the list index on ${table}:`, err);
    }
  }
}

/** Track deletions for two-way peer sync so records deleted on one machine are pruned on the other. */
/** Index updatedAt on every synced table so "changed since" sync scans use an index range. */
async function ensureSyncIndexes(database: PrismaClient): Promise<void> {
  const tables = [
    'User', 'DoctorProfile', 'DoctorSchedule', 'DoctorAttendance', 'Patient', 'Medicine',
    'MedicineBatch', 'Appointment', 'Token', 'Prescription', 'Invoice', 'InvoiceItem',
    'Payment', 'LabOrder', 'LabReport', 'PatientDocument',
  ];
  for (const table of tables) {
    try {
      await database.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "${table}_updatedAt_idx" ON "${table}"("updatedAt")`,
      );
    } catch (err) {
      // Never block startup on an index; sync still works (just slower).
      console.warn(`[Database] Could not create updatedAt index on ${table}:`, err);
    }
  }
}

async function initializeSyncTombstones(database: PrismaClient): Promise<void> {
  try {
    await database.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "_DeletedRecord" (
        "id" TEXT NOT NULL,
        "tableName" TEXT NOT NULL,
        "deletedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY ("id", "tableName")
      )
    `);
    await database.$executeRawUnsafe(
      'CREATE INDEX IF NOT EXISTS "_DeletedRecord_deletedAt_idx" ON "_DeletedRecord"("deletedAt")',
    );

    const tablesToTrack = [
      'Patient',
      'Appointment',
      'Token',
      'Prescription',
      'Invoice',
      'InvoiceItem',
      'Payment',
      'LabOrder',
      'LabReport',
      'PatientDocument',
      'Medicine',
      'MedicineBatch',
      'DoctorSchedule',
      'DoctorAttendance',
    ];

    for (const table of tablesToTrack) {
      await database.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS "trig_${table}_deleted" AFTER DELETE ON "${table}"
        BEGIN
          INSERT OR REPLACE INTO "_DeletedRecord" ("id", "tableName", "deletedAt")
          VALUES (OLD.id, '${table}', datetime('now'));
        END;
      `);
    }
  } catch (err) {
    console.warn('[Database] Failed to initialize sync tombstones/triggers:', err);
  }
}

/** Drop leftover FK to MedicineCategory so catalog inserts do not require that table. */
async function rebuildMedicineWithoutCategoryFk(database: PrismaClient): Promise<void> {
  const fks = await database.$queryRawUnsafe<{ table: string }[]>(
    'PRAGMA foreign_key_list("Medicine")',
  );
  if (!fks.some((fk) => String(fk.table) === 'MedicineCategory')) return;

  const cols = (
    await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Medicine")')
  ).map((r) => r.name);
  const dest = [
    'id',
    'name',
    'genericName',
    'categoryId',
    'barcode',
    'unit',
    'rackNumber',
    'minStockAlert',
    'mg',
    'createdAt',
    'updatedAt',
  ];
  const copy = dest.filter((c) => cols.includes(c));

  await database.$executeRawUnsafe('DROP TABLE IF EXISTS "Medicine_rebuild"');
  await database.$executeRawUnsafe(`
    CREATE TABLE "Medicine_rebuild" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL,
      "genericName" TEXT,
      "categoryId" TEXT,
      "barcode" TEXT UNIQUE,
      "unit" TEXT NOT NULL DEFAULT 'Tablet',
      "rackNumber" TEXT,
      "minStockAlert" INTEGER NOT NULL DEFAULT 10,
      "mg" INTEGER,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  await database.$executeRawUnsafe(
    `INSERT INTO "Medicine_rebuild" (${copy.map((c) => `"${c}"`).join(', ')})
     SELECT ${copy.map((c) => `"${c}"`).join(', ')} FROM "Medicine"`,
  );
  await database.$executeRawUnsafe('DROP TABLE "Medicine"');
  await database.$executeRawUnsafe('ALTER TABLE "Medicine_rebuild" RENAME TO "Medicine"');
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_name_idx" ON "Medicine"("name")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_genericName_idx" ON "Medicine"("genericName")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_barcode_idx" ON "Medicine"("barcode")',
  );
}

/** Allow same medicine name with different mg strengths (Tab/Capsule/Injection). */
async function migrateMedicineNameMgUnique(database: PrismaClient): Promise<void> {
  const indexes = await database.$queryRawUnsafe<{ name: string }[]>(
    `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='Medicine'`,
  );
  if (indexes.some((i) => i.name === 'Medicine_name_mg_key')) return;

  const cols = (
    await database.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Medicine")')
  ).map((r) => r.name);
  const dest = [
    'id',
    'name',
    'genericName',
    'categoryId',
    'barcode',
    'unit',
    'rackNumber',
    'minStockAlert',
    'mg',
    'createdAt',
    'updatedAt',
  ];
  const copy = dest.filter((c) => cols.includes(c));

  await database.$executeRawUnsafe('PRAGMA foreign_keys=OFF');
  await database.$executeRawUnsafe('DROP TABLE IF EXISTS "Medicine_rebuild"');
  await database.$executeRawUnsafe(`
    CREATE TABLE "Medicine_rebuild" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL,
      "genericName" TEXT,
      "categoryId" TEXT,
      "barcode" TEXT UNIQUE,
      "unit" TEXT NOT NULL DEFAULT 'Tablet',
      "rackNumber" TEXT,
      "minStockAlert" INTEGER NOT NULL DEFAULT 10,
      "mg" INTEGER,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  await database.$executeRawUnsafe(
    `INSERT INTO "Medicine_rebuild" (${copy.map((c) => `"${c}"`).join(', ')})
     SELECT ${copy.map((c) => `"${c}"`).join(', ')} FROM "Medicine"`,
  );
  await database.$executeRawUnsafe('DROP TABLE "Medicine"');
  await database.$executeRawUnsafe('ALTER TABLE "Medicine_rebuild" RENAME TO "Medicine"');
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_name_idx" ON "Medicine"("name")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_genericName_idx" ON "Medicine"("genericName")',
  );
  await database.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Medicine_barcode_idx" ON "Medicine"("barcode")',
  );
  await database.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS "Medicine_name_mg_key" ON "Medicine"("name", IFNULL("mg", -1))',
  );
  await database.$executeRawUnsafe('PRAGMA foreign_keys=ON');
}

const DATETIME_STORAGE_COLUMNS: { table: string; cols: string[] }[] = [
  { table: 'User', cols: ['createdAt', 'updatedAt'] },
  { table: 'DoctorProfile', cols: ['createdAt', 'updatedAt'] },
  { table: 'DoctorSchedule', cols: ['createdAt', 'updatedAt'] },
  { table: 'DoctorAttendance', cols: ['checkInAt', 'checkOutAt', 'createdAt', 'updatedAt'] },
  { table: 'Patient', cols: ['dateOfBirth', 'createdAt', 'updatedAt', 'deletedAt'] },
  { table: 'PatientDocument', cols: ['uploadedAt', 'createdAt', 'updatedAt'] },
  { table: 'Appointment', cols: ['startsAt', 'endsAt', 'createdAt', 'updatedAt', 'deletedAt'] },
  { table: 'Invoice', cols: ['issuedAt', 'dueAt', 'createdAt', 'updatedAt', 'deletedAt'] },
  { table: 'InvoiceItem', cols: ['createdAt', 'updatedAt'] },
  { table: 'Payment', cols: ['paidAt', 'createdAt', 'updatedAt'] },
  { table: 'LabOrder', cols: ['orderedAt', 'createdAt', 'updatedAt'] },
  { table: 'LabReport', cols: ['uploadedAt', 'createdAt', 'updatedAt'] },
  { table: 'Token', cols: ['createdAt', 'updatedAt', 'feeCollectedAt'] },
  { table: 'Prescription', cols: ['dispensedAt', 'createdAt', 'updatedAt'] },
  { table: 'Medicine', cols: ['createdAt', 'updatedAt', 'deletedAt'] },
  { table: 'MedicineBatch', cols: ['expiryDate', 'createdAt', 'updatedAt'] },
  { table: 'ChatMessage', cols: ['createdAt'] },
];

/**
 * Prisma with SQLite expects and writes DateTime columns as integer milliseconds.
 * If legacy/imported rows contain ISO text strings, SQLite's type affinity considers
 * all TEXT greater than all INTEGER, breaking ORDER BY DESC and date range queries.
 * This migration normalizes any legacy TEXT DateTime values to Unix epoch milliseconds.
 */
export async function normalizeDateTimeStorage(database: PrismaClient): Promise<void> {
  try {
    for (const { table, cols } of DATETIME_STORAGE_COLUMNS) {
      const tableExists = await database.$queryRawUnsafe<{ name: string }[]>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name = ?`,
        table,
      );
      if (!tableExists || tableExists.length === 0) continue;
      const tableCols = (
        await database.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`)
      ).map((c) => c.name);

      for (const col of cols) {
        if (!tableCols.includes(col)) continue;
        await database.$executeRawUnsafe(`
          UPDATE "${table}" 
          SET "${col}" = CAST(ROUND((julianday("${col}") - 2440587.5) * 86400000) AS INTEGER)
          WHERE typeof("${col}") = 'text' AND "${col}" IS NOT NULL AND "${col}" != ''
        `);
      }
    }
  } catch (err) {
    console.error('[Database] Failed to normalize DateTime storage classes:', err);
  }
}

export async function ensureSoftDeleteColumns(database: PrismaClient = getPrisma()): Promise<void> {
  const tables = ['Patient', 'Appointment', 'Invoice', 'Medicine'];
  for (const table of tables) {
    try {
      const tableExists = await database.$queryRawUnsafe<{ name: string }[]>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name = ?`,
        table,
      );
      if (!tableExists || tableExists.length === 0) continue;

      const cols = (
        await database.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`)
      ).map((r) => r.name);

      if (!cols.includes('isDeleted')) {
        await database.$executeRawUnsafe(
          `ALTER TABLE "${table}" ADD COLUMN "isDeleted" BOOLEAN NOT NULL DEFAULT 0`,
        );
        await database.$executeRawUnsafe(
          `CREATE INDEX IF NOT EXISTS "${table}_isDeleted_idx" ON "${table}"("isDeleted")`,
        );
      }
      if (!cols.includes('deletedAt')) {
        await database.$executeRawUnsafe(
          `ALTER TABLE "${table}" ADD COLUMN "deletedAt" DATETIME`,
        );
      }
    } catch (err) {
      console.warn(`[Database] Failed to ensure soft delete columns for ${table}:`, err);
    }
  }
}

/**
 * Quick health check (used after the PC wakes from sleep). A check that errors OR simply never
 * answers within 5s throws the client away, so the receptionist's next search gets a fresh engine
 * instead of waiting on a stuck one.
 */
export async function ensurePrismaConnected(): Promise<PrismaClient> {
  const db = getPrisma();
  const base = prismaBase;
  try {
    // Check on the base client so a hang here is judged by this 5s limit, not the raw-SQL one.
    await withTimeout((base ?? db).$queryRawUnsafe('SELECT 1'), 5_000, 'health check');
    return db;
  } catch (err) {
    console.warn('[Database] Health check failed, reopening the database connection...', err);
    discardClient(db, `health check: ${(err as Error)?.message || String(err)}`);
    const fresh = getPrisma();
    await withTimeout(fresh.$queryRawUnsafe('SELECT 1'), 5_000, 'health check (retry)').catch((e) => {
      logMainError('database-recovery', `Health check still failing after reset: ${(e as Error)?.message || String(e)}`);
    });
    return fresh;
  }
}

export async function disconnectPrisma(): Promise<void> {
  if (prisma) {
    const old = prismaBase ?? prisma;
    prisma = undefined;
    prismaBase = undefined;
    currentDbPath = undefined;
    initializedDbPaths.clear();
    initPromise = undefined;
    try {
      // A stuck engine must not stall a restore or app quit.
      await withTimeout(old.$disconnect(), 5_000, '$disconnect');
    } catch (err) {
      console.warn('[Database] Error disconnecting prisma:', err);
    }
  }
}

export async function resetPrismaConnection(): Promise<PrismaClient> {
  await disconnectPrisma();
  const db = getPrisma();
  await applySqlitePragmas(db).catch(() => {});
  return ensureDatabaseReady();
}
