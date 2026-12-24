import { app } from 'electron';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { getDocumentsRoot, resolveDocPath } from '../backup/docs-paths';
import { logMainError } from '../crash-guard';

/**
 * Erasing an ended demo from this PC.
 *
 * Every license key has its own clinic_<schemaId>.db, so only the demo key's file goes. The work is
 * written down first and done at the next start, before any database is opened: Windows cannot
 * delete a file that is in use, and a power cut in between just means it is done one start later.
 */
type PendingCleanup = { schemaId: string; attempts: number };
type DocRefs = { patients: Set<string>; labOrders: Set<string>; files: Set<string> };

/** After this many failed starts the documents are left behind, so the database still goes. */
const MAX_ATTEMPTS = 3;
const SCHEMA_ID = /^lic_[a-zA-Z0-9]{6,64}$/;

const pendingPath = (): string => join(app.getPath('userData'), 'demo-cleanup.json');
const endedPath = (): string => join(app.getPath('userData'), 'demo-ended.flag');

/** Returns false when the note could not be saved, in which case nothing may be cleared yet. */
export function scheduleDemoCleanup(schemaId: string): boolean {
  if (!SCHEMA_ID.test(schemaId)) return false;
  try {
    writeFileSync(pendingPath(), JSON.stringify({ schemaId, attempts: 0 } satisfies PendingCleanup), 'utf-8');
    writeFileSync(endedPath(), new Date().toISOString(), 'utf-8');
    return true;
  } catch (err) {
    logMainError('demo-cleanup', err);
    return false;
  }
}

/** True from the end of a demo until the next key is activated. */
export function demoJustEnded(): boolean {
  return existsSync(endedPath());
}

export function forgetDemoEnded(): void {
  rmSync(endedPath(), { force: true });
}

async function readDocRefs(dbFile: string): Promise<DocRefs> {
  const db = new PrismaClient({ datasources: { db: { url: `file:${dbFile.replaceAll('\\', '/')}` } } });
  try {
    const tables = new Set(
      (await db.$queryRawUnsafe<Array<{ name: string }>>(`SELECT name FROM sqlite_master WHERE type = 'table'`)).map((t) => t.name),
    );
    const column = async (table: string, col: string): Promise<string[]> =>
      tables.has(table)
        ? (await db.$queryRawUnsafe<Array<{ v: string | null }>>(`SELECT "${col}" AS v FROM "${table}"`)).map((r) => String(r.v ?? '')).filter(Boolean)
        : [];
    return {
      patients: new Set(await column('Patient', 'id')),
      labOrders: new Set(await column('LabOrder', 'id')),
      files: new Set([...(await column('PatientDocument', 'filePath')), ...(await column('LabReport', 'filePath'))].map((f) => normalize(resolveDocPath(f)).toLowerCase())),
    };
  } finally {
    await db.$disconnect().catch(() => {});
  }
}

/** The documents folder is shared by all keys, so anything another clinic on this PC still uses stays. */
async function removeDemoDocuments(demoDb: string): Promise<void> {
  const userData = app.getPath('userData');
  const demo = await readDocRefs(demoDb);
  const others: DocRefs[] = [];
  for (const name of readdirSync(userData)) {
    const file = join(userData, name);
    if (/^clinic(_lic_[a-zA-Z0-9]+)?\.db$/.test(name) && file !== demoDb) others.push(await readDocRefs(file));
  }

  const root = getDocumentsRoot();
  const usedElsewhere = (file: string): boolean => others.some((o) => o.files.has(file));
  const removeFolders = (sub: string, ids: Set<string>, pick: (refs: DocRefs) => Set<string>): void => {
    for (const id of ids) {
      if (!/^[\w-]+$/.test(id) || others.some((o) => pick(o).has(id))) continue;
      const dir = normalize(join(root, sub, id));
      const prefix = dir.toLowerCase() + sep;
      if (others.some((o) => [...o.files].some((f) => f.startsWith(prefix)))) continue;
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  };
  removeFolders('patients', demo.patients, (o) => o.patients);
  removeFolders('lab', demo.labOrders, (o) => o.labOrders);

  const rootPrefix = normalize(root).toLowerCase() + sep;
  for (const file of demo.files) {
    if (file.startsWith(rootPrefix) && !usedElsewhere(file)) rmSync(file, { force: true, maxRetries: 3 });
  }
}

function forgetSyncState(schemaId: string): void {
  const file = join(app.getPath('userData'), 'sync-state.json');
  if (!existsSync(file)) return;
  try {
    const state = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>;
    for (const key of Object.keys(state)) if (key.endsWith(`_${schemaId}`)) delete state[key];
    writeFileSync(file, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    logMainError('demo-cleanup', err);
  }
}

/** Run once at startup, before the database opens. `activeSchemaId` is the key now in use, if any. */
export async function runPendingDemoCleanup(activeSchemaId: string): Promise<void> {
  if (!existsSync(pendingPath())) return;
  let pending: PendingCleanup;
  try {
    pending = JSON.parse(readFileSync(pendingPath(), 'utf-8')) as PendingCleanup;
  } catch {
    rmSync(pendingPath(), { force: true });
    return;
  }
  const schemaId = String(pending.schemaId || '');
  // The same key is in use again (the demo was extended or bought), so its data is wanted.
  if (!SCHEMA_ID.test(schemaId) || schemaId === activeSchemaId) {
    rmSync(pendingPath(), { force: true });
    return;
  }

  const userData = app.getPath('userData');
  const dbFile = join(userData, `clinic_${schemaId}.db`);
  const attempts = (Number(pending.attempts) || 0) + 1;
  try {
    if (existsSync(dbFile)) {
      try {
        await removeDemoDocuments(dbFile);
      } catch (err) {
        if (attempts < MAX_ATTEMPTS) throw err;
        logMainError('demo-cleanup', err);
      }
    }
    for (const suffix of ['-wal', '-shm', '-journal', '']) rmSync(dbFile + suffix, { force: true, maxRetries: 5, retryDelay: 200 });
    rmSync(join(userData, `settings_${schemaId}.json`), { force: true });
    forgetSyncState(schemaId);
    // The next key must start empty, not from a leftover pre-license clinic.db.
    const legacyFlag = join(userData, 'clinic_legacy_migrated.flag');
    if (!existsSync(legacyFlag)) writeFileSync(legacyFlag, schemaId, 'utf-8');
    rmSync(pendingPath(), { force: true });
    console.log('[Demo] Demo data erased from this PC');
  } catch (err) {
    logMainError('demo-cleanup', err);
    try {
      writeFileSync(pendingPath(), JSON.stringify({ schemaId, attempts } satisfies PendingCleanup), 'utf-8');
    } catch { /* the old note is still there */ }
  }
}
