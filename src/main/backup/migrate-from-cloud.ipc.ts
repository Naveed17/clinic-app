import { existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { getPrisma, initializeDatabase } from '../database/client';
import { isOnlineDatabaseMode, saveSettings } from '../config/settings';
import { seedDefaultAdmin } from '../auth/seed';
import { getDocsDir, resolveDocPath, toStoredDocPath } from './docs-paths';
import {
  clinicMigrateApi,
  TABLE_LABELS,
  TABLES,
  type MigrateProgress,
} from './migrate-to-cloud.ipc';
import { syncPharmacyWithCloud, type CloudPharmacyStatus } from '../sync/pharmacy-sync';
import { syncTestsWithCloud, type CloudTestsStatus } from '../sync/test-sync';

const BATCH = 40;

const WIPE_TABLES = [
  'LabReport',
  'PatientDocument',
  'Payment',
  'InvoiceItem',
  'Prescription',
  'Invoice',
  'LabOrder',
  'Token',
  'Appointment',
  'MedicineBatch',
  'Medicine',
  'DoctorAttendance',
  'DoctorSchedule',
  'DoctorProfile',
  'Patient',
  'ChatMessage',
  'User',
] as const;

/** Columns that exist on local SQLite (cloud may send extras like Patient.notes). */
const LOCAL_COLUMNS: Record<string, string[]> = {
  User: ['id', 'firstName', 'lastName', 'email', 'passwordHash', 'role', 'isActive', 'avatar', 'createdAt', 'updatedAt'],
  DoctorProfile: [
    'id', 'userId', 'specialization', 'qualification', 'experienceYears', 'phone', 'bio', 'avatar',
    'consultationFee', 'createdAt', 'updatedAt',
  ],
  DoctorSchedule: ['id', 'doctorId', 'dayOfWeek', 'startTime', 'endTime', 'isActive', 'createdAt', 'updatedAt'],
  DoctorAttendance: ['id', 'doctorId', 'date', 'checkInAt', 'checkOutAt', 'createdAt', 'updatedAt'],
  Patient: [
    'id', 'mrNumber', 'firstName', 'lastName', 'weight', 'dateOfBirth', 'phone', 'email', 'address',
    'emergencyContactName', 'emergencyContactPhone', 'bloodGroup', 'allergies', 'chronicConditions',
    'primaryDoctorId', 'notes', 'createdAt', 'updatedAt',
  ],
  Medicine: [
    'id', 'name', 'mg', 'genericName', 'categoryId', 'barcode', 'unit', 'rackNumber', 'minStockAlert',
    'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ],
  MedicineBatch: [
    'id', 'medicineId', 'batchNumber', 'expiryDate', 'purchasePrice', 'salePrice', 'unitTax', 'quantity',
    'createdAt', 'updatedAt',
  ],
  Appointment: [
    'id', 'patientId', 'providerId', 'startsAt', 'endsAt', 'status', 'reason', 'notes',
    'recurrenceRule', 'parentId', 'createdAt', 'updatedAt',
  ],
  Token: ['id', 'tokenNumber', 'date', 'patientId', 'doctorId', 'status', 'notes', 'reason', 'consultationFee', 'feeDiscount', 'feeRefunded', 'feePaid', 'feeCollected', 'feeCollectedAt', 'priority', 'vitals', 'createdAt', 'updatedAt'],
  Prescription: [
    'id', 'tokenId', 'diagnosis', 'medicines', 'tests', 'advice', 'thumbName', 'thumbnail',
    'pharmacyStatus', 'dispensedAt', 'invoiceId', 'createdAt', 'updatedAt',
  ],
  Invoice: [
    'id', 'patientId', 'appointmentId', 'invoiceNumber', 'status', 'issuedAt', 'dueAt', 'subtotal',
    'discount', 'tax', 'total', 'amountPaid', 'notes', 'createdAt', 'updatedAt',
  ],
  InvoiceItem: ['id', 'invoiceId', 'description', 'quantity', 'unitPrice', 'lineTotal', 'createdAt', 'updatedAt'],
  Payment: ['id', 'invoiceId', 'amount', 'method', 'paidAt', 'reference', 'notes', 'createdAt', 'updatedAt'],
  LabOrder: [
    'id', 'patientId', 'orderedById', 'tokenId', 'test', 'status', 'result', 'notes', 'orderedAt',
    'createdAt', 'updatedAt',
  ],
};

type JsonRow = Record<string, unknown>;
type ProgressCb = (progress: MigrateProgress) => void;

type ExportStatus = {
  tables: Record<string, number>;
  files: { patient: number; lab: number };
  empty: boolean;
} & CloudPharmacyStatus & CloudTestsStatus;

type FileListItem = {
  kind: 'patient' | 'lab';
  id: string;
  ownerId: string;
  name: string;
  mimeType: string;
  size: number;
  hasInline?: boolean;
  downloadUrl?: string | null;
};

function toSqlite(value: unknown): string | number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

async function insertRow(table: string, row: JsonRow): Promise<void> {
  const allowed = LOCAL_COLUMNS[table];
  if (!allowed || !row.id) return;
  // An empty tax takes the default: the column does not allow null, and the row would be skipped.
  const use = allowed.filter((col) => row[col] !== undefined && !(col === 'unitTax' && row[col] === null));
  if (!use.includes('id')) use.unshift('id');
  const values = use.map((col) => toSqlite(row[col]));
  const cols = use.map((col) => `"${col}"`).join(', ');
  const placeholders = use.map(() => '?').join(', ');
  await getPrisma().$executeRawUnsafe(
    `INSERT OR IGNORE INTO "${table}" (${cols}) VALUES (${placeholders})`,
    ...values,
  );
}

async function wipeLocalClinic(): Promise<void> {
  const db = getPrisma();
  // WIPE_TABLES is child-first, so no FK pragma is needed (a pragma would only hit one pooled connection).
  for (const table of WIPE_TABLES) {
    await db.$executeRawUnsafe(`DELETE FROM "${table}"`);
  }
}

function extFromMime(mimeType: string, name: string): string {
  const fromName = extname(name).replace(/^\./, '').toLowerCase();
  if (fromName && /^[a-z0-9]+$/.test(fromName)) return fromName;
  const raw = String(mimeType || '').toLowerCase().replace(/^\./, '');
  const sub = raw.includes('/') ? raw.split('/')[1] || 'bin' : raw;
  if (sub === 'jpeg') return 'jpg';
  return sub.replace(/[^a-z0-9]+/g, '') || 'bin';
}

function bufferFromInline(fileData: string): Buffer {
  const text = String(fileData || '');
  const idx = text.indexOf('base64,');
  return Buffer.from(idx >= 0 ? text.slice(idx + 7) : text, 'base64');
}

async function saveCloudFile(
  item: FileListItem,
  updatedAt: Date = new Date(),
): Promise<'uploaded' | 'skipped' | 'failed'> {
  try {
    let buffer: Buffer | null = null;
    if (item.downloadUrl) {
      const response = await fetch(item.downloadUrl, { signal: AbortSignal.timeout(5 * 60_000) });
      if (!response.ok) return 'failed';
      buffer = Buffer.from(await response.arrayBuffer());
    } else {
      const full = await clinicMigrateApi<{
        skipped?: boolean;
        fileData?: string | null;
        downloadUrl?: string | null;
      }>(
        `/api/clinic/migrate/export/file?kind=${encodeURIComponent(item.kind)}&id=${encodeURIComponent(item.id)}`,
      );
      if (full.skipped) return 'skipped';
      if (full.downloadUrl) {
        const response = await fetch(full.downloadUrl, { signal: AbortSignal.timeout(5 * 60_000) });
        if (!response.ok) return 'failed';
        buffer = Buffer.from(await response.arrayBuffer());
      } else if (full.fileData) {
        buffer = bufferFromInline(full.fileData);
      }
    }
    if (!buffer || !buffer.length) return 'skipped';

    const ext = extFromMime(item.mimeType, item.name);
    const sub = item.kind === 'lab' ? `lab/${item.ownerId}` : `patients/${item.ownerId}`;
    const absolute = join(getDocsDir(sub), `${item.id}.${ext}`);
    writeFileSync(absolute, buffer);
    const filePath = toStoredDocPath(absolute);
    const db = getPrisma();
    if (item.kind === 'lab') {
      const data = {
        labOrderId: item.ownerId,
        name: item.name || `${item.id}.${ext}`,
        filePath,
        mimeType: item.mimeType || ext,
        size: buffer.length,
      };
      await db.labReport.upsert({
        where: { id: item.id },
        create: { id: item.id, ...data, updatedAt },
        update: { ...data, updatedAt },
      });
    } else {
      const data = {
        patientId: item.ownerId,
        name: item.name || `${item.id}.${ext}`,
        filePath,
        mimeType: item.mimeType || ext,
        size: buffer.length,
      };
      await db.patientDocument.upsert({
        where: { id: item.id },
        create: { id: item.id, ...data, updatedAt },
        update: { ...data, updatedAt },
      });
    }
    return 'uploaded';
  } catch (err) {
    console.warn('[migrate-from-cloud] file failed', item.id, (err as Error).message);
    return 'failed';
  }
}

/**
 * Background cloud sync (offline-first): download patient documents / lab reports
 * that exist in the cloud (e.g. uploaded from another PC or the mobile app) but
 * are missing on this PC. Only lists cloud files when cloud and local counts differ.
 */
export async function pullMissingCloudDocuments(
  remoteCounts?: { patient?: number; lab?: number },
  /** Stamp before this sync's cut-off so downloaded files are not re-uploaded next sync. */
  updatedAt?: Date,
): Promise<{ downloaded: number; failed: number }> {
  const db = getPrisma();
  const result = { downloaded: 0, failed: 0 };

  for (const kind of ['patient', 'lab'] as const) {
    const table = kind === 'lab' ? 'LabReport' : 'PatientDocument';
    const localRows = await db.$queryRawUnsafe<Array<{ id: string; filePath: string | null }>>(
      `SELECT id, filePath FROM "${table}"`,
    );
    const remoteCount = Number(remoteCounts?.[kind] ?? -1);
    // Cheap check first: only list cloud files when counts differ.
    if (remoteCount >= 0 && remoteCount === localRows.length) continue;
    if (remoteCount === 0) continue;

    const haveFile = new Set(
      localRows.filter((r) => r.filePath && existsSync(resolveDocPath(r.filePath))).map((r) => r.id),
    );
    const deletedRows = await db
      .$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM "_DeletedRecord" WHERE "tableName" = ?`, table)
      .catch(() => [] as Array<{ id: string }>);
    const deletedLocally = new Set(deletedRows.map((r) => r.id));

    let offset = 0;
    for (;;) {
      const page = await clinicMigrateApi<{ items: FileListItem[] }>(
        `/api/clinic/migrate/export/files?kind=${kind}&offset=${offset}&limit=100`,
      );
      const items = Array.isArray(page.items) ? page.items : [];
      if (!items.length) break;
      for (const item of items) {
        if (haveFile.has(item.id) || deletedLocally.has(item.id)) continue;
        const status = await saveCloudFile({ ...item, kind }, updatedAt);
        if (status === 'uploaded') result.downloaded += 1;
        else if (status === 'failed') result.failed += 1;
      }
      offset += items.length;
      if (items.length < 100) break;
    }
  }
  return result;
}

export type MigrateFromCloudResult = {
  ok: boolean;
  error?: string;
  imported?: Record<string, number>;
  files?: { uploaded: number; skipped: number; failed: number };
};

export async function migrateCloudToLocal(onProgress?: ProgressCb): Promise<MigrateFromCloudResult> {
  const report = (percent: number, label: string) => {
    onProgress?.({ percent: Math.min(100, Math.max(0, Math.round(percent))), label });
  };

  if (!isOnlineDatabaseMode()) {
    return {
      ok: false,
      error: 'Turn on Online Database first, copy data to this PC, then switch the license back to Local.',
    };
  }

  report(1, 'Starting…');
  const status = await clinicMigrateApi<ExportStatus>('/api/clinic/migrate/export/status');
  if (status.empty) {
    return { ok: false, error: 'Online DB has no clinic data to copy.' };
  }

  report(4, 'Preparing local database…');
  await initializeDatabase();
  await wipeLocalClinic();
  report(8, 'Local database cleared');

  const imported: Record<string, number> = {};
  const tableSteps = TABLES.reduce(
    (n, table) => n + Math.max(1, Math.ceil((status.tables[table] || 0) / BATCH)),
    0,
  );
  const fileTotal = (status.files.patient || 0) + (status.files.lab || 0);
  const transferSteps = tableSteps + fileTotal + 1;
  let done = 0;
  const bump = (label: string) => {
    done += 1;
    const percent = 8 + Math.round((done / Math.max(1, transferSteps)) * 90);
    report(Math.min(99, percent), label);
  };

  for (const table of TABLES) {
    const label = TABLE_LABELS[table];
    const totalRows = status.tables[table] || 0;
    imported[table] = 0;
    if (!totalRows) {
      bump(`${label} — nothing to copy`);
      continue;
    }
    let offset = 0;
    while (offset < totalRows) {
      const page = await clinicMigrateApi<{ rows: JsonRow[] }>(
        `/api/clinic/migrate/export/rows?table=${encodeURIComponent(table)}&offset=${offset}&limit=${BATCH}`,
      );
      const rows = Array.isArray(page.rows) ? page.rows : [];
      if (!rows.length) break;
      for (const row of rows) {
        try {
          await insertRow(table, row);
          imported[table] += 1;
        } catch (err) {
          console.warn('[migrate-from-cloud] row failed', table, row.id, (err as Error).message);
        }
      }
      offset += rows.length;
      bump(`${label} — ${imported[table]}/${totalRows}`);
    }
  }

  // Not wiped above: these rows are only ever added, so both sides are put together.
  await syncPharmacyWithCloud(status, { all: true });
  await syncTestsWithCloud(status, { all: true });

  const files = { uploaded: 0, skipped: 0, failed: 0 };
  let fileDone = 0;
  for (const kind of ['patient', 'lab'] as const) {
    const total = kind === 'patient' ? status.files.patient || 0 : status.files.lab || 0;
    let offset = 0;
    while (offset < total) {
      const page = await clinicMigrateApi<{ items: FileListItem[] }>(
        `/api/clinic/migrate/export/files?kind=${kind}&offset=${offset}&limit=50`,
      );
      const items = Array.isArray(page.items) ? page.items : [];
      if (!items.length) break;
      for (const item of items) {
        const result = await saveCloudFile({ ...item, kind });
        files[result] += 1;
        fileDone += 1;
        const kindLabel = kind === 'lab' ? 'Lab reports' : 'Patient documents';
        bump(`${kindLabel} — ${fileDone}/${fileTotal}`);
      }
      offset += items.length;
    }
  }

  const meta = await clinicMigrateApi<{
    clinicName?: string;
    clinicAddress?: string;
    clinicPhone?: string;
    clinicLogo?: string;
  }>('/api/clinic/meta');
  saveSettings({
    clinicName: meta.clinicName || '',
    clinicAddress: meta.clinicAddress || '',
    clinicPhone: meta.clinicPhone || '',
    clinicLogo: meta.clinicLogo || '',
  });
  bump('Clinic settings');

  await seedDefaultAdmin();
  report(100, 'Done');
  return { ok: true, imported, files };
}

export function registerMigrateFromCloudIpc(): void {
  ipcMain.removeHandler('backup:migrate-from-cloud');
  ipcMain.handle('backup:migrate-from-cloud', async (event: IpcMainInvokeEvent) => {
    const send = (progress: MigrateProgress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('backup:migrate-progress', progress);
      }
    };
    try {
      return await migrateCloudToLocal(send);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Download from Online DB failed.' };
    }
  });
}
