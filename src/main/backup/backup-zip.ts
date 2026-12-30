/// <reference types="electron-vite/node" />
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, renameSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { allowSlowQueries, disconnectPrisma, getPrisma, getClinicDbPath } from '../database/client';
import { reviveRestoredSales } from '../database/sale-reset-note';
import { reviveRestoredStock } from '../database/stock-reset-note';
import { forgetPharmacySyncState } from '../database/pharmacy-schema';
import { getDocumentsRoot } from './docs-paths';
import createZipWorker from './zip.worker?nodeWorker';
import type { ZipWorkerInput, ZipWorkerResult } from './zip.worker';

export { getClinicDbPath };

export function defaultBackupFileName(at = new Date()): string {
  const stamp = at.toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  return `careflow-backup-${stamp}.zip`;
}

/**
 * A consistent copy of the live database in `destPath`, made while the app keeps working.
 *
 * `VACUUM INTO` writes everything committed so far, including what is still only in the -wal
 * file. Copying clinic.db after a PASSIVE checkpoint could miss that (the checkpoint stops early
 * when another connection is reading). SQLite does the work on the query engine's own threads,
 * so the app's main thread is not blocked.
 */
export async function snapshotDatabase(destPath: string): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });
  await rm(destPath, { force: true });
  const sqlPath = destPath.replaceAll('\\', '/').replaceAll("'", "''");
  try {
    await allowSlowQueries(() => getPrisma().$executeRawUnsafe(`VACUUM INTO '${sqlPath}'`));
  } catch (err) {
    // Fallback: flush what we can, then copy the file (without blocking the main thread).
    console.warn('[Backup] VACUUM INTO failed, copying the database file instead:', (err as Error)?.message || err);
    await getPrisma().$queryRawUnsafe('PRAGMA wal_checkpoint(PASSIVE);').catch(() => {});
    await rm(destPath, { force: true });
    await copyFile(getClinicDbPath(), destPath);
  }
}

function runZipWorker(input: ZipWorkerInput): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = createZipWorker({ workerData: input });
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    worker.once('message', (result: ZipWorkerResult) => {
      finish(result.ok ? undefined : new Error(`Backup ZIP failed: ${result.error}`));
    });
    worker.once('error', (err) => finish(err));
    worker.once('exit', (code) => finish(code === 0 ? undefined : new Error(`Backup ZIP worker stopped (code ${code}).`)));
  });
}

/**
 * Write a backup ZIP (clinic.db + documents) without freezing the app: the database snapshot is
 * made by SQLite, and the ZIP is built in a worker thread. Prisma stays connected throughout.
 */
export async function writeBackupZip(zipPath: string): Promise<void> {
  const snapshot = join(tmpdir(), `careflow-snapshot-${randomUUID()}.db`);
  try {
    const dbPath = getClinicDbPath();
    const hasDb = existsSync(dbPath);
    if (hasDb) await snapshotDatabase(snapshot);
    await runZipWorker({ zipPath, dbFile: hasDb ? snapshot : null, docsRoot: getDocumentsRoot() });
  } finally {
    await rm(snapshot, { force: true }).catch(() => {});
  }
}

/** The database alone, as a ZIP that the normal restore can read. Fails when there is no database. */
export async function writeDatabaseZip(zipPath: string): Promise<void> {
  const snapshot = join(tmpdir(), `careflow-snapshot-${randomUUID()}.db`);
  try {
    await snapshotDatabase(snapshot);
    await runZipWorker({ zipPath, dbFile: snapshot, docsRoot: null });
  } finally {
    await rm(snapshot, { force: true }).catch(() => {});
  }
}

/**
 * Put a restored database in place of the live one. Call after disconnectPrisma().
 * Removes the old -wal / -shm first: if they stayed, SQLite would replay the OLD database's
 * write-ahead log onto the restored file (old data coming back, or a corrupt database).
 */
export async function replaceClinicDatabase(sourceDb: string): Promise<void> {
  const target = getClinicDbPath();
  // Beside the live file, so that it can take its place in one step.
  const staged = `${target}.restored-${randomUUID()}`;
  try {
    // A copy: the file the user chose is not changed.
    copyFileSync(sourceDb, staged);
    await reviveRestoredSales(staged);
    await reviveRestoredStock(staged);
    for (let attempt = 1; ; attempt++) {
      try {
        for (const suffix of ['-wal', '-shm']) {
          rmSync(`${target}${suffix}`, { force: true });
        }
        // Not copied over it: that also works while another PC's request has the old file open, and
        // the old data would then be written into the new file. A rename is refused by Windows.
        renameSync(staged, target);
        break;
      } catch (err) {
        // Windows frees a closed file a moment later, or another PC's request opened it again.
        if (attempt >= 20 || !['EBUSY', 'EPERM'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err;
        await new Promise((resolve) => setTimeout(resolve, 300));
        await disconnectPrisma();
      }
    }
  } finally {
    for (const suffix of ['', '-wal', '-shm']) await rm(`${staged}${suffix}`, { force: true }).catch(() => {});
  }
  forgetPharmacySyncState();
}

export function copyDirRecursive(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src)) {
    const from = join(src, name);
    const to = join(dest, name);
    if (statSync(from).isDirectory()) {
      copyDirRecursive(from, to);
    } else {
      copyFileSync(from, to);
    }
  }
}
