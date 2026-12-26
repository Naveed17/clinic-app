/**
 * Builds the backup ZIP off the main process thread. AdmZip reads and compresses every file
 * synchronously; doing that on the main thread froze the whole app (every search, every save)
 * for as long as the backup took.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import AdmZip from 'adm-zip';

export interface ZipWorkerInput {
  zipPath: string;
  /** Database file to store as clinic.db in the ZIP (a snapshot, not the live file). */
  dbFile: string | null;
  /** Null for a backup of the database alone. */
  docsRoot: string | null;
}

export type ZipWorkerResult = { ok: true } | { ok: false; error: string };

function run(input: ZipWorkerInput): void {
  const zip = new AdmZip();
  if (input.dbFile && existsSync(input.dbFile)) {
    zip.addLocalFile(input.dbFile, '', 'clinic.db');
  }
  if (input.docsRoot && existsSync(input.docsRoot) && readdirSync(input.docsRoot).length > 0) {
    zip.addLocalFolder(input.docsRoot, 'documents');
  }
  mkdirSync(dirname(input.zipPath), { recursive: true });
  zip.writeZip(input.zipPath);
}

try {
  run(workerData as ZipWorkerInput);
  parentPort?.postMessage({ ok: true } satisfies ZipWorkerResult);
} catch (err) {
  parentPort?.postMessage({ ok: false, error: (err as Error)?.message || String(err) } satisfies ZipWorkerResult);
}
