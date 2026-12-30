import { ipcMain, app } from 'electron';
import { machineIdSync } from 'node-machine-id';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import { saveSettings, getSettings, saveDatabaseModeSettings, type DatabaseMode, resolveOnlineApiOrigin, isUnusableOnlineOrigin } from '../config/settings';
import { getActiveSchemaId, schemaIdForLicenseKey } from '../database/client';
import { demoJustEnded, forgetDemoEnded, scheduleDemoCleanup } from './demo-cleanup';
import { invalidateFileCache, readCachedJson, readCachedText } from '../config/file-cache';

const API_BASE_URL = process.env.API_BASE_URL || 'https://clinic-license-six.vercel.app/api';

/** Origin used for online clinical HTTP (no trailing /api). */
function apiOriginFromEnv(): string {
  return resolveOnlineApiOrigin();
}

function normalizeClinicalApiUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
}

function isUsableClinicalApiUrl(url: string): boolean {
  return Boolean(url) && !isUnusableOnlineOrigin(url);
}
function getLicenseFilePath(): string {
  return join(app.getPath('userData'), 'license.dat');
}
function getModulesCacheFilePath(): string {
  return join(app.getPath('userData'), 'license-modules.json');
}
function getLicenseCacheFilePath(): string {
  return join(app.getPath('userData'), 'license-cache.json');
}
function getSupportCacheFilePath(): string {
  return join(app.getPath('userData'), 'careflow-support.json');
}

export type CareFlowSupportContact = { phone: string; email: string };

export async function getCareFlowSupport(): Promise<CareFlowSupportContact> {
  try {
    const response = await fetch(`${API_BASE_URL}/support`);
    const data = (await response.json()) as { ok?: boolean; phone?: string; email?: string };
    const phone = String(data.phone || '').trim();
    const email = String(data.email || '').trim();
    if (phone || email) {
      try {
        writeFileSync(getSupportCacheFilePath(), JSON.stringify({ phone, email }), 'utf-8');
      } catch { /* ignore */ }
      return { phone, email };
    }
  } catch { /* offline — use cache */ }
  try {
    const cached = JSON.parse(readFileSync(getSupportCacheFilePath(), 'utf-8')) as CareFlowSupportContact;
    return {
      phone: String(cached.phone || '').trim(),
      email: String(cached.email || '').trim(),
    };
  } catch {
    return { phone: '', email: '' };
  }
}

type ModulesCache = { key: string; modules: Record<string, boolean>; updatedAt: string };
type LicenseCache = {
  key: string;
  expiresAt: string | null;
  licenseType?: 'monthly' | 'annual' | 'lifetime';
  activatedAt: string;
  updatedAt: string;
  databaseMode?: DatabaseMode;
  clinicalApiUrl?: string | null;
  schemaId?: string | null;
  updatesEnabled?: boolean;
  /** Trial key, as last confirmed by the license server. */
  isDemo?: boolean;
  lastGate?: 'ok' | 'blocked';
  lastReason?: string;
};

export type LicenseGate =
  | { state: 'ok' }
  | { state: 'none'; reason?: string }
  | { state: 'blocked'; reason: string };

const DISABLED_FALLBACK =
  'This license has been disabled. Contact CareFlow customer support.';
const EXPIRED_REASON = 'License has expired. Contact CareFlow customer support.';
const DEMO_ENDED_REASON = 'Your CareFlow demo has ended. Enter your license key to continue.';
const DEMO_OFFLINE_REASON =
  'Your CareFlow demo has ended. Connect this PC to the internet, then enter your license key.';

function expiredReason(key: string): string {
  return getLicenseCache(key)?.isDemo ? DEMO_OFFLINE_REASON : EXPIRED_REASON;
}

function getHWID(): string {
  try { return machineIdSync(); } catch { return 'UNKNOWN_HWID'; }
}

export function getLicenseApiBase(): string {
  return API_BASE_URL;
}

export function getLicenseAuth(): { key: string; hwid: string } | null {
  const key = getSavedKey();
  if (!key) return null;
  return { key, hwid: getHWID() };
}
function getDeviceName(): string {
  try { return os.hostname() || 'Unknown Device'; } catch { return 'Unknown Device'; }
}
export function getSavedKey(): string | null {
  const saved = (readCachedText(getLicenseFilePath()) || '').trim();
  if (saved) return saved;
  try {
    const cache = readCachedJson<LicenseCache>(getLicenseCacheFilePath());
    if (!cache) return null;
    const key = String(cache.key || '').trim();
    if (!key) return null;
    try {
      writeFileSync(getLicenseFilePath(), key, 'utf-8');
      invalidateFileCache(getLicenseFilePath());
    } catch { /* still use cache key */ }
    return key;
  } catch {
    return null;
  }
}
export function getLicenseCache(key: string): LicenseCache | null {
  const cache = readCachedJson<LicenseCache>(getLicenseCacheFilePath());
  if (!cache || cache.key !== key) return null;
  return cache;
}
function rememberGate(key: string, lastGate: 'ok' | 'blocked', lastReason?: string): void {
  try {
    const existing = getLicenseCache(key);
    const cache: LicenseCache = {
      key,
      expiresAt: existing?.expiresAt ?? null,
      licenseType: existing?.licenseType,
      activatedAt: existing?.activatedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      databaseMode: existing?.databaseMode ?? 'local',
      clinicalApiUrl: existing?.clinicalApiUrl ?? null,
      schemaId: existing?.schemaId ?? null,
      isDemo: existing?.isDemo,
      lastGate,
      lastReason: lastGate === 'ok' ? undefined : (lastReason || existing?.lastReason),
    };
    writeFileSync(getLicenseCacheFilePath(), JSON.stringify(cache, null, 2), 'utf-8');
  } catch { /* ignore */ }
}

function toIsoExpiry(value: unknown): string | null {
  if (value == null || value === '') return null;
  const date = new Date(value as string);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function asLicenseType(value: unknown): 'monthly' | 'annual' | 'lifetime' | undefined {
  return value === 'monthly' || value === 'annual' || value === 'lifetime' ? value : undefined;
}

function saveLicenseCache(
  key: string,
  expiresAt?: string | null,
  extra?: {
    databaseMode?: DatabaseMode;
    clinicalApiUrl?: string | null;
    schemaId?: string | null;
    updatesEnabled?: boolean;
    licenseType?: 'monthly' | 'annual' | 'lifetime';
    isDemo?: boolean;
    lastGate?: 'ok' | 'blocked';
    lastReason?: string;
  },
): void {
  try {
    const existing = getLicenseCache(key);
    const cache: LicenseCache = {
      key,
      expiresAt: expiresAt !== undefined ? expiresAt : (existing?.expiresAt ?? null),
      licenseType: extra?.licenseType ?? existing?.licenseType,
      activatedAt: existing?.activatedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      databaseMode: extra?.databaseMode ?? existing?.databaseMode ?? 'local',
      clinicalApiUrl: extra?.clinicalApiUrl ?? existing?.clinicalApiUrl ?? null,
      schemaId: extra?.schemaId ?? existing?.schemaId ?? null,
      updatesEnabled:
        extra?.updatesEnabled !== undefined ? extra.updatesEnabled : existing?.updatesEnabled !== false,
      isDemo: extra?.isDemo ?? existing?.isDemo,
      lastGate: extra?.lastGate ?? existing?.lastGate,
      lastReason: extra?.lastGate === 'ok' ? undefined : (extra?.lastReason ?? existing?.lastReason),
    };
    writeFileSync(getLicenseCacheFilePath(), JSON.stringify(cache, null, 2), 'utf-8');
  } catch { /* ignore */ }
}
function getCachedModules(key: string): Record<string, boolean> | null {
  const cache = readCachedJson<ModulesCache>(getModulesCacheFilePath());
  if (!cache || cache.key !== key || !cache.modules || typeof cache.modules !== 'object') return null;
  if (!Object.values(cache.modules).every((v) => typeof v === 'boolean')) return null;
  return { ...cache.modules };
}

const DEFAULT_MODULE_FALLBACKS: Record<string, boolean> = {
  doctorDashboard: true,
  labDashboard: true,
  billing: true,
  reports: true,
  opdReports: true,
  statistics: true,
  tokens: true,
  manageDoctors: true,
  managePatients: true,
  manageMedicines: true,
  manageUsers: true,
  pharmacy: false,
  whatsapp: false,
  ai: false,
  chat: true,
  // Off unless the license server says so; on while developing.
  testTokens: !app.isPackaged,
};

/** Sync read of cached license modules (no network). Fallback to default if pending. */
export function isLicenseModuleEnabled(moduleKey: string): boolean {
  const savedKey = getSavedKey();
  if (!savedKey) return DEFAULT_MODULE_FALLBACKS[moduleKey] ?? false;
  if (isLocallyExpired(savedKey)) return false;
  const modules = getCachedModules(savedKey);
  if (!modules) {
    void getLicenseModules().catch(() => {});
    return DEFAULT_MODULE_FALLBACKS[moduleKey] ?? false;
  }
  if (modules[moduleKey] !== undefined) {
    return modules[moduleKey] === true;
  }
  return DEFAULT_MODULE_FALLBACKS[moduleKey] ?? false;
}

/** OPD daily reports page. */
export function isOpdReportsLicensed(): boolean {
  return isLicenseModuleEnabled('opdReports');
}
function saveModulesCache(key: string, modules: Record<string, boolean>, checkedAt = Date.now()): void {
  try {
    writeFileSync(getModulesCacheFilePath(), JSON.stringify({ key, modules, updatedAt: new Date(checkedAt).toISOString() }), 'utf-8');
  } catch { /* ignore */ }
}
function isLocallyExpired(key: string): boolean {
  const cache = getLicenseCache(key);
  if (!cache || !cache.expiresAt) return false;
  const end = new Date(cache.expiresAt);
  if (Number.isNaN(end.getTime())) return false;
  return Date.now() > end.getTime();
}

function clearLocalLicense(): void {
  for (const file of [getLicenseFilePath(), getModulesCacheFilePath(), getLicenseCacheFilePath()]) {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch { /* ignore */ }
  }
  invalidateFileCache();
}

/**
 * The server confirmed that this demo is over: note its database for deletion, drop the key and
 * restart, which is when the files go (see demo-cleanup.ts). Never called on an offline guess or
 * the PC clock. Returns false when nothing was changed.
 */
function endDemo(key: string): boolean {
  const schemaId = getActiveSchemaId();
  // A new key was entered while the answer was on its way.
  if (getSavedKey() !== key || !schemaId) return false;
  if (!scheduleDemoCleanup(schemaId)) return false;
  clearLocalLicense();
  const tellServer = fetch(`${API_BASE_URL}/license/demo-ended`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
    signal: AbortSignal.timeout(4000),
  }).catch(() => {}); // The server also erases ended demos on its own every night.
  void tellServer.finally(() => {
    app.relaunch();
    app.exit(0);
  });
  return true;
}

/** Backend deleted the key, or device was removed/unlinked from license. */
function isLicenseMissingOnServer(
  data: { valid?: boolean; error?: string; code?: string; message?: string },
  httpStatus: number,
): boolean {
  const code = String(data.code || '').trim().toLowerCase();
  if (code === 'not_found' || code === 'missing' || code === 'device') return true;
  if (httpStatus === 404) return true;
  const err = String(data.error || data.message || '').trim().toLowerCase();
  if (!err) return false;
  if (err.includes('has been disabled')) return false;
  if (
    err.includes('not found') ||
    err.includes('does not exist') ||
    err.includes('no such license') ||
    err.includes('not activated for this license')
  ) {
    return true;
  }
  // Current / previous validate payload when the key row was deleted
  if (err === 'license invalid or disabled.') return true;
  return false;
}

type LicenseApiExtras = {
  databaseMode?: DatabaseMode;
  clinicalApiUrl?: string | null;
  schemaId?: string | null;
  onlineDatabase?: boolean;
  localDatabase?: boolean;
  updatesEnabled?: boolean;
  licenseType?: string;
  isDemo?: boolean;
};

export function applyDatabaseModeFromApi(key: string, data: LicenseApiExtras & { expiresAt?: string | Date | null }): void {
  const databaseMode: DatabaseMode =
    data.databaseMode === 'online' || data.onlineDatabase === true ? 'online' : 'local';
  const fromApi = normalizeClinicalApiUrl(data.clinicalApiUrl || '');
  // Prefer env/live origin when API returns empty or localhost (common on Vercel without PUBLIC_API_BASE_URL)
  const clinicalApiUrl = isUsableClinicalApiUrl(fromApi) ? fromApi : apiOriginFromEnv();
  const schemaId = (data.schemaId || '').trim();
  const existing = getLicenseCache(key);
  const expiresAt =
    data.expiresAt !== undefined ? toIsoExpiry(data.expiresAt) : (existing?.expiresAt ?? null);

  saveLicenseCache(key, expiresAt, {
    databaseMode,
    clinicalApiUrl: databaseMode === 'online' ? clinicalApiUrl || null : null,
    schemaId: schemaId || null,
    updatesEnabled:
      data.updatesEnabled !== undefined ? Boolean(data.updatesEnabled) : existing?.updatesEnabled !== false,
    licenseType: asLicenseType(data.licenseType),
    isDemo: data.isDemo,
    lastGate: 'ok',
  });

  saveDatabaseModeSettings({
    databaseMode,
    clinicalApiUrl: databaseMode === 'online' ? clinicalApiUrl : '',
    schemaId: databaseMode === 'online' ? schemaId : '',
  });
}

// ── Modules ───────────────────────────────────────────────────────────────────
const KNOWN_MODULE_KEYS = [
  'doctorDashboard',
  'labDashboard',
  'billing',
  'reports',
  'opdReports',
  'statistics',
  'tokens',
  'manageDoctors',
  'managePatients',
  'manageMedicines',
  'manageUsers',
  'pharmacy',
  'whatsapp',
  'ai',
  'chat',
  'testTokens',
] as const;

function normalizeModulesPayload(modules?: Record<string, boolean> | null): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const key of KNOWN_MODULE_KEYS) {
    out[key] = modules?.[key] ?? DEFAULT_MODULE_FALLBACKS[key] ?? false;
  }
  out.billing = true;
  out.manageMedicines = true;
  out.reports = true;
  out.chat = true;
  return out;
}

/**
 * The main PC's answer about the on-demand modules (pharmacy, test tokens), received over LAN sync.
 * A PC without internet cannot ask the license server, so it follows the main PC when that PC's
 * answer is newer.
 */
export function adoptLanModuleFlags(flag?: { enabled?: unknown; checkedAt?: unknown; testTokens?: unknown } | null): void {
  const key = getSavedKey();
  const checkedAt = Math.min(Number(flag?.checkedAt), Date.now());
  if (!key || typeof flag?.enabled !== 'boolean' || !Number.isFinite(checkedAt)) return;
  const cache = readCachedJson<ModulesCache>(getModulesCacheFilePath());
  const own = getCachedModules(key);
  // Never got its own answer yet: do not invent the other modules for it.
  if (!own) return;
  // Not sent by a main PC with an older version.
  const testTokens = typeof flag.testTokens === 'boolean' ? flag.testTokens : own.testTokens;
  if (own.pharmacy === flag.enabled && own.testTokens === testTokens) return;
  if (checkedAt <= (Date.parse(cache?.updatedAt ?? '') || 0)) return;
  const next = { ...normalizeModulesPayload(own), pharmacy: flag.enabled };
  saveModulesCache(key, testTokens === undefined ? next : { ...next, testTokens }, checkedAt);
}

/** This PC's last confirmed answer, for other PCs on the LAN. Null when it never got one. */
export function lanModuleFlags(): { enabled: boolean; checkedAt: number; testTokens: boolean } | null {
  const key = getSavedKey();
  const modules = key ? getCachedModules(key) : null;
  const checkedAt = Date.parse(readCachedJson<ModulesCache>(getModulesCacheFilePath())?.updatedAt ?? '');
  if (!modules || !Number.isFinite(checkedAt)) return null;
  return { enabled: modules.pharmacy === true, checkedAt, testTokens: modules.testTokens === true };
}

export async function getLicenseModules(): Promise<Record<string, boolean> | null> {
  const savedKey = getSavedKey();
  if (!savedKey) return null;
  if (isLocallyExpired(savedKey)) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const response = await fetch(`${API_BASE_URL}/license/modules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: savedKey }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = (await response.json()) as {
      ok: boolean;
      error?: string;
      modules?: Record<string, boolean>;
      expiresAt?: string | null;
    } & LicenseApiExtras;
    if (!data.ok || !data.modules) {
      const expired = /expir/i.test(String(data.error || ''));
      if (expired) {
        const nextExpiry = toIsoExpiry(data.expiresAt) ?? getLicenseCache(savedKey)?.expiresAt ?? null;
        saveLicenseCache(savedKey, nextExpiry, { lastGate: 'blocked', lastReason: expiredReason(savedKey) });
        return null;
      }
      const cached = getCachedModules(savedKey);
      return cached ? normalizeModulesPayload(cached) : null;
    }

    applyDatabaseModeFromApi(savedKey, data);
    if (isLocallyExpired(savedKey)) {
      rememberGate(savedKey, 'blocked', expiredReason(savedKey));
      return null;
    }
    const normalized = normalizeModulesPayload(data.modules);
    saveModulesCache(savedKey, normalized);
    return normalized;
  } catch {
    if (isLocallyExpired(savedKey)) return null;
    const cached = getCachedModules(savedKey);
    return cached ? normalizeModulesPayload(cached) : null;
  }
}

// ── Validate ──────────────────────────────────────────────────────────────────
export async function getLicenseGate(): Promise<LicenseGate> {
  const savedKey = getSavedKey();
  if (!savedKey) return { state: 'none', reason: demoJustEnded() ? DEMO_ENDED_REASON : undefined };
  try {
    const hwid = getHWID();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const response = await fetch(`${API_BASE_URL}/license/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: savedKey, hwid }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = (await response.json()) as {
      ok: boolean;
      valid: boolean;
      error?: string;
      code?: string;
      message?: string;
      expiresAt?: string | null;
    } & LicenseApiExtras;
    if (!data.valid || response.status !== 200) {
      // Ended, or its key was deleted for good. Only a key the server itself called a demo counts.
      const demoOver =
        response.status === 200 &&
        (data.code === 'demo_ended' ||
          (data.code === 'not_found' && getLicenseCache(savedKey)?.isDemo === true));
      if (demoOver && endDemo(savedKey)) return { state: 'none', reason: DEMO_ENDED_REASON };
      if (isLicenseMissingOnServer(data, response.status)) {
        clearLocalLicense();
        return { state: 'none' };
      }
      const reason = String(data.error || data.message || '').trim() || DISABLED_FALLBACK;
      rememberGate(savedKey, 'blocked', reason);
      return { state: 'blocked', reason };
    }
    applyDatabaseModeFromApi(savedKey, data);
    if (isLocallyExpired(savedKey)) {
      rememberGate(savedKey, 'blocked', expiredReason(savedKey));
      return { state: 'blocked', reason: expiredReason(savedKey) };
    }
    void getLicenseModules().catch(() => {});
    return { state: 'ok' };
  } catch {
    const cache = getLicenseCache(savedKey);
    if (isLocallyExpired(savedKey)) {
      return { state: 'blocked', reason: expiredReason(savedKey) };
    }
    if (cache?.lastGate === 'blocked') {
      return { state: 'blocked', reason: cache.lastReason || DISABLED_FALLBACK };
    }
    return { state: 'ok' };
  }
}

export async function isLicenseActivated(): Promise<boolean> {
  return (await getLicenseGate()).state === 'ok';
}

export function getLicenseRuntimeMeta(): {
  key: string | null;
  hwid: string;
  databaseMode: DatabaseMode;
  clinicalApiUrl: string;
  schemaId: string;
} {
  const key = getSavedKey();
  const cache = key ? getLicenseCache(key) : null;
  return {
    key,
    hwid: getHWID(),
    databaseMode: cache?.databaseMode === 'online' ? 'online' : 'local',
    clinicalApiUrl: cache?.clinicalApiUrl || '',
    schemaId: cache?.schemaId || '',
  };
}

export async function checkUpdatesAllowed(): Promise<{ allowed: boolean; reason?: string }> {
  const savedKey = getSavedKey();
  if (!savedKey) {
    return { allowed: false, reason: 'Please activate your license to receive software updates.' };
  }

  const hwid = getHWID();

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const response = await fetch(`${API_BASE_URL}/license/updates-allowed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: savedKey, hwid }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (response.ok) {
      const data = (await response.json()) as {
        ok?: boolean;
        allowed?: boolean;
        updatesEnabled?: boolean;
        message?: string;
      };
      const isAllowed = data.updatesEnabled !== false && data.allowed !== false;
      saveLicenseCache(savedKey, undefined, { updatesEnabled: isAllowed });
      if (!isAllowed) {
        return {
          allowed: false,
          reason:
            data.message || 'Application updates have been disabled for this license by the administrator.',
        };
      }
      return { allowed: true };
    }
  } catch {
    // Network / offline fallback - check cache
  }

  const cache = getLicenseCache(savedKey);
  if (cache && cache.updatesEnabled === false) {
    return {
      allowed: false,
      reason: 'Application updates have been disabled for this license by the administrator.',
    };
  }

  return { allowed: true };
}

// ── IPC ───────────────────────────────────────────────────────────────────────
export function registerLicenseIpc(): void {
  ipcMain.handle('license:status', () => isLicenseActivated());
  ipcMain.handle('license:gate', () => getLicenseGate());
  ipcMain.handle('license:demo', () => {
    const key = getSavedKey();
    const cache = key ? getLicenseCache(key) : null;
    return { endsAt: cache?.isDemo ? cache.expiresAt : null };
  });
  ipcMain.handle('license:support', () => getCareFlowSupport());
  ipcMain.handle('license:modules', () => getLicenseModules());
  ipcMain.handle('license:check-updates-allowed', () => checkUpdatesAllowed());
  ipcMain.handle('license:database-mode', () => {
    const meta = getLicenseRuntimeMeta();
    return {
      key: meta.key,
      databaseMode: meta.databaseMode,
      clinicalApiUrl: meta.clinicalApiUrl,
      schemaId: meta.schemaId,
    };
  });

    ipcMain.handle('license:cloud-suspended', () => {
      const key = getSavedKey();
      if (key) {
        applyDatabaseModeFromApi(key, { databaseMode: 'local', onlineDatabase: false });
      } else {
        saveDatabaseModeSettings({
          databaseMode: 'local',
          clinicalApiUrl: '',
          schemaId: '',
        });
      }
      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 50);
      return { ok: true };
    });

  ipcMain.handle('license:activate', async (_e, key: string) => {
    const formattedKey = key.trim().toUpperCase();
    if (!formattedKey) return { ok: false, error: 'Please enter a key.' };
    try {
      const hwid = getHWID();
      const deviceName = getDeviceName();
      const response = await fetch(`${API_BASE_URL}/license/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: formattedKey, hwid, deviceName }),
      });
      const data = (await response.json()) as {
        ok: boolean;
        error?: string;
        expiresAt?: string | null;
      } & LicenseApiExtras;
      if (data.ok) {
        writeFileSync(getLicenseFilePath(), formattedKey, 'utf-8');
        invalidateFileCache();
        forgetDemoEnded();
        applyDatabaseModeFromApi(formattedKey, data);
        try { unlinkSync(getModulesCacheFilePath()); } catch { /* ignore */ }

        // Force setupDone: false for fresh license key activation so SetupWizard runs
        const schemaId = data.schemaId || schemaIdForLicenseKey(formattedKey);
        const schemaSettingsPath = join(app.getPath('userData'), `settings_${schemaId}.json`);
        try {
          let existingSettings: Record<string, unknown> = {};
          if (existsSync(schemaSettingsPath)) {
            existingSettings = JSON.parse(readFileSync(schemaSettingsPath, 'utf-8')) as Record<string, unknown>;
          }
          if (existingSettings.setupDone !== true) {
            writeFileSync(
              schemaSettingsPath,
              JSON.stringify({ ...getSettings(), ...existingSettings, setupDone: false }, null, 2),
              'utf-8',
            );
            console.log(`[License] Fresh license activation ${schemaId}: set setupDone to false`);
          }
        } catch { /* ignore */ }

        return {
          ok: true,
          databaseMode: data.databaseMode === 'online' || data.onlineDatabase ? 'online' : 'local',
        };
      }
      return { ok: false, error: data.error || 'Activation failed.' };
    } catch {
      return { ok: false, error: 'Cannot connect to server. Check your internet connection.' };
    }
  });
}
