import { useState, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Link,
  Paper,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme,
  alpha,
  LinearProgress,
  Snackbar,
  Dialog,
  DialogContent,
  DialogActions,
  CircularProgress,
  Radio,
  RadioGroup,
  FormControlLabel,
  IconButton,
  Tooltip,
} from '@mui/material';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import LaptopOutlinedIcon from '@mui/icons-material/LaptopOutlined';
import DevicesOutlinedIcon from '@mui/icons-material/DevicesOutlined';
import BackupOutlinedIcon from '@mui/icons-material/BackupOutlined';
import RestoreOutlinedIcon from '@mui/icons-material/RestoreOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import CloudOutlinedIcon from '@mui/icons-material/CloudOutlined';
import CloudDoneOutlinedIcon from '@mui/icons-material/CloudDoneOutlined';
import StorageOutlinedIcon from '@mui/icons-material/StorageOutlined';
import SecurityOutlinedIcon from '@mui/icons-material/SecurityOutlined';
import SystemUpdateAltOutlinedIcon from '@mui/icons-material/SystemUpdateAltOutlined';
import WifiTetheringOutlinedIcon from '@mui/icons-material/WifiTetheringOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import LocalPhoneOutlinedIcon from '@mui/icons-material/LocalPhoneOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import SyncOutlinedIcon from '@mui/icons-material/SyncOutlined';
import DeleteOutlineOutlinedIcon from '@mui/icons-material/DeleteOutlineOutlined';
import LocalPharmacyOutlinedIcon from '@mui/icons-material/LocalPharmacyOutlined';
import ApartmentOutlinedIcon from '@mui/icons-material/ApartmentOutlined';
import CheckIcon from '@mui/icons-material/Check';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import { RecycleBinTab } from './RecycleBinTab';
import { useUpdate } from '@/context/updateProvider';
import { useDatabaseMode } from '@/context/DatabaseModeProvider';
import { useSync } from '@/context/SyncContext';
import { useAuth } from '@/features/auth/AuthContext';
import { LicenceSettings } from '@/features/pharmacy/LicenceSettings';
import { TestListSettings } from '@/features/tests/TestListSettings';
import { SaleReset } from '@/features/pharmacy/SaleReset';
import { StockReset } from '@/features/pharmacy/StockReset';
import { useLicense, useRefreshLicenseModules } from '@/features/auth/LicenseModulesContext';
import { ConfirmDialog, FormDialogTitle, dialogActionsSx, dialogContentSx, dialogPaperProps } from '@/components/DialogUI';
import { PhoneInputField } from '@/components/PhoneInputField';
import { showAppToast } from '@/components/AppToast';
import { SectionTitle, cardSx } from './SettingsCard';
import { WhatsAppCampaignDialog } from '@/features/settings/WhatsAppCampaignDialog';
import { fileToClinicLogoDataUrl } from '@/utils/avatarImage';
import { errorText } from '@/utils/errorText';
import { invalidateClinicLogoCache, notifyClinicBrandChanged, resolveClinicLogoSrc } from '@/utils/clinicBrandLogo';
import { CAREFLOW_BRAND, supportWhatsAppHref } from '@shared/careflowSupport';
import { copySupportPhone, openSupportEmail, openSupportWhatsApp } from '@/utils/careflowSupportActions';
import { TokenAudioSettingsContent } from '@/features/waiting-room/TokenAudioSettings';
import { TOKEN_SLIP_SHADES, resolveTokenSlipShade } from '@shared/invoicePaper';

type ServerMode = 'local' | 'lan-server' | 'lan-client';

type DriveSchedule = 'off' | 'daily' | 'weekly' | 'monthly';

type GoogleDriveStatus = {
  connected: boolean;
  email: string;
  schedule: DriveSchedule;
  lastBackupAt: string | null;
  configured: boolean;
};

interface Settings {
  serverMode: ServerMode;
  clientApiUrl: string;
  lanPort: number;
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  clinicLogo?: string;
  databaseMode?: 'local' | 'online';
  clinicalApiUrl?: string;
  schemaId?: string;
  aiEnabled?: boolean;
  groqApiKey?: string;
  groqModel?: string;
  whatsappEnabled?: boolean;
  whatsappToken?: string;
  whatsappPhoneNumberId?: string;
  whatsappDisplayNumber?: string;
  tokenSlipContrast?: string;
}

/** Two cards side by side, one below the other in a small window. */
const cardPairSx = { display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.5 };

/** What the Save button stores. The rest of the page saves as soon as it is changed. */
const FORM_KEYS = ['clinicName', 'clinicAddress', 'clinicPhone', 'clinicLogo', 'serverMode', 'lanPort', 'clientApiUrl'] as const;
const formOf = (s: Settings) => Object.fromEntries(FORM_KEYS.map((k) => [k, s[k] ?? ''])) as Pick<Settings, (typeof FORM_KEYS)[number]>;
const sameForm = (a: Settings, b: Settings): boolean => FORM_KEYS.every((k) => (a[k] ?? '') === (b[k] ?? ''));

const REPLACES = 'All clinic data on this PC is replaced by this backup. Anything added after it was made is lost.';

type Question = { title: string; message: string; confirmLabel: string; cancelLabel?: string; run: () => void };

export function SettingsPage(): React.JSX.Element {
  const theme = useTheme();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { can } = useLicense();
  const refreshLicenseModules = useRefreshLicenseModules();
  const { isOnline, ready: databaseModeReady, refresh: refreshDatabaseMode } = useDatabaseMode();
  const { status: syncStatus, syncNow: triggerPeerSync } = useSync();
  const [syncingManual, setSyncingManual] = useState(false);

  // Context Hook Integration for Global Auto-Updater State
  const {
    progress: downloadProgress,
    progressInfo,
    isChecking,
    isDownloading,
    isReady: isUpdateReady,
    error: updateError,
    checkForUpdates,
    installUpdate
  } = useUpdate();

  const downloadIndeterminate =
    isDownloading && (progressInfo.phase === 'starting' || downloadProgress <= 0);
  const downloadStatusText =
    downloadIndeterminate
      ? 'Preparing download…'
      : progressInfo.label
        ? `Downloading ${progressInfo.label}`
        : 'Downloading update...';

  const [settings, setSettings] = useState<Settings | null>(null);
  const [stored, setStored] = useState<Settings | null>(null);
  const [saveError, setSaveError] = useState('');
  const [question, setQuestion] = useState<Question | null>(null);
  const [voiceUnsaved, setVoiceUnsaved] = useState(false);
  const [lanIp, setLanIp] = useState<string>('...');
  const [backupLoading, setBackupLoading] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [logoError, setLogoError] = useState('');

  // Update States & Notifications
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'available' | 'latest' | 'error'>('idle');
  const [currentVersion, setCurrentVersion] = useState<string>('1.0.0');
  const [toastMessage, setToastMessage] = useState<{ msg: string; severity: 'info' | 'success' | 'error' | 'warning' } | null>(null);

  useEffect(() => {
    void window.clinic?.update?.getVersion?.().then((ver: string) => {
      if (ver) setCurrentVersion(ver);
    });
  }, []);

  // Listen to Context downloading & error state changes dynamically
  useEffect(() => {
    if (isUpdateReady) {
      setToastMessage({
        msg: 'Update downloaded successfully! Click "Restart & Install Update".',
        severity: 'success',
      });
    }
  }, [isUpdateReady]);

  useEffect(() => {
    if (updateError) {
      setToastMessage({
        msg: `Update Error: ${updateError}`,
        severity: 'error',
      });
      setUpdateStatus('error');
    }
  }, [updateError]);

  const [settingsTab, setSettingsTab] = useState<'general' | 'announcements' | 'ai' | 'whatsapp' | 'pharmacy' | 'tests' | 'backup' | 'support' | 'recycle-bin'>('general');
  const [supportContact, setSupportContact] = useState<{ phone: string; email: string } | null>(null);
  const [supportLoading, setSupportLoading] = useState(false);
  const [waTesting, setWaTesting] = useState(false);
  const [waTest, setWaTest] = useState<{ ok: boolean; name?: string; phone?: string; error?: string } | null>(null);
  const [waCampaignOpen, setWaCampaignOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTest, setAiTest] = useState<{ ok: boolean; error?: string } | null>(null);
  const [connectionOk, setConnectionOk] = useState<boolean | null>(null);
  const [prevMode, setPrevMode] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<{ ip: string; port: number; name: string }[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<boolean | null>(null);
  const [drive, setDrive] = useState<GoogleDriveStatus | null>(null);
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [driveUploading, setDriveUploading] = useState(false);
  const [driveRestoreOpen, setDriveRestoreOpen] = useState(false);
  const [driveFiles, setDriveFiles] = useState<Array<{ id: string; name: string; size: number; createdTime: string }>>([]);
  const [driveFilesLoading, setDriveFilesLoading] = useState(false);
  const [selectedDriveFile, setSelectedDriveFile] = useState<string>('');
  const [driveRestoreLoading, setDriveRestoreLoading] = useState(false);
  const [driveProgress, setDriveProgress] = useState<{ percent: number; label: string }>({ percent: 0, label: '' });

  type CloudVaultSchedule = 'off' | 'daily' | 'weekly';
  interface CloudVaultItem {
    id: string;
    licenseKey: string;
    fileName: string;
    originalName: string;
    fileSize: number;
    mimeType: string;
    format: string;
    deviceName?: string;
    backupType: 'auto' | 'manual';
    notes?: string;
    createdAt: string;
  }

  const [cloudVaultStatus, setCloudVaultStatus] = useState<{
    enabled: boolean;
    schedule: CloudVaultSchedule;
    lastBackupAt: string | null;
    licenseKey: string | null;
    serverUrl: string;
  } | null>(null);
  const [cloudVaultList, setCloudVaultList] = useState<CloudVaultItem[]>([]);
  const [cloudVaultLoading, setCloudVaultLoading] = useState(false);
  const [cloudVaultUploading, setCloudVaultUploading] = useState(false);
  const [cloudVaultRestoringId, setCloudVaultRestoringId] = useState<string | null>(null);
  const [cloudVaultDeletingId, setCloudVaultDeletingId] = useState<string | null>(null);

  const loadCloudVaultData = async () => {
    try {
      setCloudVaultLoading(true);
      const status = await window.clinic?.backup.cloudStatus();
      if (status) setCloudVaultStatus(status);
      const res = await window.clinic?.backup.cloudList();
      if (res?.ok && res.backups) {
        setCloudVaultList(res.backups);
      }
    } catch {
      /* ignore */
    } finally {
      setCloudVaultLoading(false);
    }
  };

  async function handleCloudVaultSchedule(sch: CloudVaultSchedule) {
    try {
      const updated = await window.clinic?.backup.cloudSchedule(sch);
      if (updated) setCloudVaultStatus(updated);
      showAppToast({ type: 'success', message: `Cloud backup schedule set to ${sch}.` });
    } catch {
      showAppToast({ type: 'error', message: 'Could not update cloud backup schedule.' });
    }
  }

  async function handleCloudVaultBackupNow() {
    setCloudVaultUploading(true);
    try {
      const res = await window.clinic?.backup.cloudBackupNow();
      if (res?.ok) {
        showAppToast({ type: 'success', message: 'Backup successfully uploaded to Cloud Vault!' });
        await loadCloudVaultData();
      } else {
        showAppToast({ type: 'error', message: res?.error || 'Failed to upload backup to cloud vault.' });
      }
    } catch (e: any) {
      showAppToast({ type: 'error', message: e?.message || 'Cloud backup failed.' });
    } finally {
      setCloudVaultUploading(false);
    }
  }

  async function handleCloudVaultRestore(item: CloudVaultItem) {
    setCloudVaultRestoringId(item.id);
    try {
      const res = await window.clinic?.backup.cloudRestore(item.id);
      if (res?.ok) {
        showAppToast({ type: 'success', message: 'Cloud backup restored successfully! Reloading…' });
        setTimeout(() => {
          window.location.reload();
        }, 1200);
      } else {
        showAppToast({ type: 'error', message: res?.error || 'Restore from cloud vault failed.' });
      }
    } catch (e: any) {
      showAppToast({ type: 'error', message: e?.message || 'Restore failed.' });
    } finally {
      setCloudVaultRestoringId(null);
    }
  }

  async function handleCloudVaultDelete(item: CloudVaultItem) {
    setCloudVaultDeletingId(item.id);
    try {
      const res = await window.clinic?.backup.cloudDelete(item.id);
      if (res?.ok) {
        showAppToast({ type: 'success', message: 'Cloud backup snapshot deleted.' });
        await loadCloudVaultData();
      } else {
        showAppToast({ type: 'error', message: res?.error || 'Failed to delete snapshot.' });
      }
    } catch (e: any) {
      showAppToast({ type: 'error', message: e?.message || 'Delete failed.' });
    } finally {
      setCloudVaultDeletingId(null);
    }
  }

  useEffect(() => {
    const unsub = window.clinic?.backup?.onGoogleProgress?.((p) => {
      setDriveProgress({
        percent: Math.min(100, Math.max(0, Math.round(p.percent))),
        label: p.label || 'Restoring from Drive…',
      });
    });
    return () => unsub?.();
  }, []);

  async function handleOpenDriveRestore() {
    setDriveRestoreOpen(true);
    setDriveFilesLoading(true);
    setSelectedDriveFile('');
    try {
      const res = await window.clinic?.backup.googleList();
      if (res?.ok && res.files) {
        setDriveFiles(res.files);
        if (res.files[0]) setSelectedDriveFile(res.files[0].id);
      } else {
        showAppToast({ type: 'error', message: res?.error || 'Could not load backups from Google Drive.' });
      }
    } finally {
      setDriveFilesLoading(false);
    }
  }

  async function handleConfirmDriveRestore() {
    if (!selectedDriveFile) return;
    setDriveRestoreLoading(true);
    setDriveProgress({ percent: 5, label: 'Connecting to Google Drive…' });
    try {
      const res = await window.clinic?.backup.googleRestore(selectedDriveFile);
      if (res?.ok) {
        showAppToast({ type: 'success', message: 'Google Drive backup restored successfully! Reloading…' });
        setTimeout(() => {
          window.location.reload();
        }, 1200);
      } else {
        showAppToast({ type: 'error', message: res?.error || 'Restore from Google Drive failed.' });
      }
    } finally {
      setDriveRestoreLoading(false);
    }
  }

  useEffect(() => {
    if (settingsTab !== 'backup') return;
    void window.clinic?.backup.googleStatus().then(setDrive);
    if (isOnline) void loadCloudVaultData();
  }, [settingsTab, isOnline]);

  useEffect(() => {
    if (settingsTab !== 'support') return;
    setSupportLoading(true);
    void window.clinic?.license
      .support()
      .then((contact) => {
        setSupportContact({
          phone: String(contact?.phone || '').trim(),
          email: String(contact?.email || '').trim(),
        });
      })
      .catch(() => {
        setSupportContact({ phone: '', email: '' });
      })
      .finally(() => setSupportLoading(false));
  }, [settingsTab]);

  async function handleGoogleConnect(): Promise<void> {
    setDriveConnecting(true);
    const result = await window.clinic?.backup.googleConnect();
    setDriveConnecting(false);
    if (result?.canceled) return;
    if (result?.ok) {
      const status = await window.clinic?.backup.googleStatus();
      if (status) setDrive(status);
      showAppToast({ type: 'success', message: `Connected ${result.email || 'Google Drive'}` });
    } else {
      showAppToast({ type: 'error', message: result?.error ?? 'Could not connect Google Drive.' });
    }
  }

  async function handleGoogleDisconnect(): Promise<void> {
    const status = await window.clinic?.backup.googleDisconnect();
    if (status) setDrive(status);
    showAppToast({ type: 'success', message: 'Google Drive disconnected.' });
  }

  async function handleGoogleSchedule(schedule: DriveSchedule): Promise<void> {
    const status = await window.clinic?.backup.googleSchedule(schedule);
    if (status) setDrive(status);
  }

  async function handleGoogleBackupNow(): Promise<void> {
    setDriveUploading(true);
    const result = await window.clinic?.backup.googleBackupNow();
    setDriveUploading(false);
    const status = await window.clinic?.backup.googleStatus();
    if (status) setDrive(status);
    if (result?.ok) {
      showAppToast({ type: 'success', message: `Uploaded ${result.name || 'backup'} to Google Drive.` });
    } else {
      showAppToast({ type: 'error', message: result?.error ?? 'Google Drive backup failed.' });
    }
  }

  async function handleBackup() {
    setBackupLoading(true);
    const result = await window.clinic?.backup.create() as { ok?: boolean; canceled?: boolean; path?: string; mode?: string; error?: string } | undefined;
    setBackupLoading(false);
    if (result?.canceled) return;
    if (result?.ok) {
      const extra = result.mode === 'full' ? ' (database + documents)' : result.mode === 'db' ? ' (database only)' : '';
      showAppToast({ type: 'success', message: `Backup saved${extra}` });
    } else {
      showAppToast({ type: 'error', message: result?.error ?? 'Backup failed.' });
    }
  }

  async function handleRestore() {
    setRestoreLoading(true);
    const result = await window.clinic?.backup.restore() as { ok?: boolean; canceled?: boolean; mode?: string; error?: string } | undefined;
    setRestoreLoading(false);
    if (result?.canceled) return;
    if (result?.ok) {
      showAppToast({ type: 'success', message: 'Backup restored. Reloading…' });
      setTimeout(() => window.location.reload(), 1200);
    } else {
      showAppToast({ type: 'error', message: result?.error ?? 'Restore failed.' });
    }
  }

  // Update Check & Download Handlers
  async function handleCheckUpdate() {
    try {
      setUpdateStatus('checking');
      setToastMessage({ msg: 'Checking for updates...', severity: 'info' });

      const res = await checkForUpdates();

      if (res === 'available' || (typeof res === 'object' && res?.updateInfo)) {
        setUpdateStatus('available');
        setToastMessage({ msg: 'New update found! Downloading in background...', severity: 'info' });
      } else if (res === 'latest') {
        setUpdateStatus('latest');
        setToastMessage({ msg: `You are on the latest version (v${currentVersion}).`, severity: 'success' });
      } else if (typeof res === 'object' && (res as any)?.disabled) {
        setUpdateStatus('idle');
        setToastMessage({
          msg: (res as any).error || 'Updates are disabled for this license.',
          severity: 'warning',
        });
      } else if (typeof res === 'object' && res?.error) {
        setUpdateStatus('error');
        setToastMessage({ msg: `Update check failed: ${res.error}`, severity: 'error' });
      } else {
        setUpdateStatus('latest');
        setToastMessage({ msg: `App is up to date (v${currentVersion}).`, severity: 'info' });
      }
    } catch (err: any) {
      console.error('Failed to check or download update:', err);
      setUpdateStatus('error');
      setToastMessage({
        msg: err?.message || 'Error occurred while checking update.',
        severity: 'error'
      });
    } finally {
      setTimeout(() => {
        setUpdateStatus((current) => (current === 'checking' ? 'idle' : current));
      }, 4000);
    }
  }

  useEffect(() => {
    if (!databaseModeReady) return;
    void window.clinic?.settings.get().then((s) => {
      setStored(s);
      // Coming online loads the settings again: what is being typed stays.
      setSettings((now) => (now ? { ...s, ...formOf(now) } : s));
      setPrevMode(s.serverMode);
      if (s.serverMode === 'lan-client' && s.clientApiUrl) {
        void window.clinic?.settings.testConnection(s.clientApiUrl).then((ok) => setConnectionOk(ok ?? false));
      }
    }).catch(() => {
      setSettings({
        serverMode: 'local',
        clientApiUrl: '',
        lanPort: 3333,
        clinicName: '',
        clinicAddress: '',
        clinicPhone: '',
        clinicLogo: '',
        databaseMode: 'local',
        aiEnabled: false,
        groqApiKey: '',
        groqModel: 'gemini-2.0-flash',
        whatsappEnabled: false,
        whatsappToken: '',
        whatsappPhoneNumberId: '',
        whatsappDisplayNumber: '',
        tokenSlipContrast: 'gray-900',
      });
    });
    void window.clinic?.settings.lanIp().then((ip) => setLanIp(ip));
  }, [databaseModeReady, isOnline]);

  async function handleScan() {
    setScanning(true); setDiscovered([]); setTestResult(null);
    const servers = await window.clinic?.settings.scan();
    setDiscovered(servers ?? []);
    setScanning(false);
  }

  async function handleTestConnection() {
    if (!settings?.clientApiUrl) return;
    setTesting(true); setTestResult(null);
    const ok = await window.clinic?.settings.testConnection(settings.clientApiUrl);
    setTestResult(ok ?? false);
    setTesting(false);
  }

  async function handleManualSync() {
    setSyncingManual(true);
    try {
      const res = await triggerPeerSync();
      if (res?.ok) {
        showAppToast({
          type: 'success',
          message: `Sync successful! ${res.recordsSynced ?? 0} records merged.`,
        });
      } else {
        showAppToast({
          type: 'error',
          message: res?.error || 'Could not reach peer machine. Ensure both devices are on the same Wi-Fi.',
        });
      }
    } catch (err: any) {
      showAppToast({
        type: 'error',
        message: err?.message || 'Sync failed.',
      });
    } finally {
      setSyncingManual(false);
    }
  }

  // An answer to the last try to save goes once something is changed.
  useEffect(() => setSaveError(''), [settings]);

  const portWrong = settings?.serverMode !== 'lan-client' && !(Number.isInteger(settings?.lanPort) && settings!.lanPort >= 1 && settings!.lanPort <= 65535);
  const urlWrong = settings?.serverMode === 'lan-client' && !/^https?:\/\/\S+$/i.test(settings.clientApiUrl.trim());
  const unsaved = Boolean(settings && stored && !sameForm(settings, stored));
  // Logging out goes to the login page: that must not be held up.
  const leaving = useBlocker(({ currentLocation, nextLocation }) => (unsaved || voiceUnsaved) && nextLocation.pathname !== currentLocation.pathname && nextLocation.pathname !== '/login');

  async function handleSave() {
    if (!settings) return;
    if (portWrong || urlWrong) {
      setSaveError(portWrong ? 'Enter a server port from 1 to 65535.' : 'Enter the server URL, such as http://192.168.1.5:3333.');
      return;
    }
    setSaveError('');
    setSaving(true);
    try {
      const prev = await window.clinic?.settings.get();
      const form = { ...formOf(settings), clientApiUrl: settings.clientApiUrl.trim() };
      const needsRelaunch =
        (prevMode !== null && prevMode !== form.serverMode) ||
        (prev?.lanPort !== form.lanPort) ||
        (form.serverMode === 'lan-client' && prev?.clientApiUrl !== form.clientApiUrl);

      await window.clinic?.settings.save(form);
      setSettings((s) => s && ({ ...s, clientApiUrl: form.clientApiUrl }));
      setStored({ ...settings, ...form });
      invalidateClinicLogoCache();
      notifyClinicBrandChanged();
      await refreshDatabaseMode();
      setPrevMode(form.serverMode);

      if (needsRelaunch) {
        showAppToast({ type: 'success', message: 'Settings saved — restarting…' });
        setTimeout(() => {
          void window.clinic?.settings.relaunch?.();
        }, 900);
      } else {
        showAppToast({ type: 'success', message: 'Settings saved' });
      }
    } catch (err) {
      setSaveError(err instanceof Error ? errorText(err.message) : 'Could not save the settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestWhatsApp(): Promise<void> {
    if (!settings) return;
    setWaTesting(true);
    setWaTest(null);
    try {
      const result = await window.clinic.whatsapp.test();
      setWaTest(result);
    } catch (err) {
      setWaTest({ ok: false, error: err instanceof Error ? errorText(err.message) : 'Test failed.' });
    } finally {
      setWaTesting(false);
    }
  }

  async function handleTestAi(): Promise<void> {
    if (!settings) return;
    setAiTesting(true);
    setAiTest(null);
    try {
      const result = await window.clinic.ai.test();
      setAiTest(result);
    } catch (err) {
      setAiTest({ ok: false, error: err instanceof Error ? errorText(err.message) : 'Test failed.' });
    } finally {
      setAiTesting(false);
    }
  }

  useEffect(() => {
    void refreshLicenseModules();
  }, [refreshLicenseModules]);

  useEffect(() => {
    if (settingsTab === 'ai' && !can('ai')) setSettingsTab('general');
    if (settingsTab === 'whatsapp' && !can('whatsapp')) setSettingsTab('general');
    if (settingsTab === 'pharmacy' && !can('pharmacy')) setSettingsTab('general');
    if (settingsTab === 'tests' && !can('testTokens')) setSettingsTab('general');
  }, [can, settingsTab]);

  const supportPhone = supportContact?.phone || '';
  const supportEmail = supportContact?.email || '';
  const supportWhatsApp = supportWhatsAppHref(supportPhone);
  const hasSupportContact = Boolean(supportPhone || supportEmail);

  if (!isAdmin) {
    return (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '75vh',
          width: '100%',
        }}
      >
        <Paper
          elevation={0}
          sx={{
            p: 4,
            borderRadius: 2,
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: 'background.paper',
            maxWidth: 480,
            width: '100%',
            boxShadow: '0 8px 24px rgba(0,0,0,0.04)',
          }}
        >
          <Typography variant="h6" fontWeight={700} textAlign="center" sx={{ mb: 0.5 }}>
            Software Update
          </Typography>
          <Typography variant="body2" color="text.secondary" textAlign="center" sx={{ mb: 3 }}>
            Check for software updates and install the latest version of CareFlow.
          </Typography>

          <Stack direction="row" alignItems="center" justifyContent="center" spacing={1} sx={{ mb: 3 }}>
            <Typography variant="body2" color="text.secondary">Current Version:</Typography>
            <Chip label={`v${currentVersion}`} size="small" variant="outlined" color="primary" sx={{ fontWeight: 600, height: 22 }} />
          </Stack>

          <Box sx={{ width: '100%' }}>
            {isUpdateReady ? (
              <Button
                variant="contained"
                color="success"
                fullWidth
                size="large"
                startIcon={<SystemUpdateAltOutlinedIcon />}
                onClick={installUpdate}
              >
                Restart & Install Update
              </Button>
            ) : (
              <Button
                variant="outlined"
                fullWidth
                size="large"
                startIcon={<SystemUpdateAltOutlinedIcon />}
                loading={updateStatus === 'checking' || isChecking}
                disabled={isDownloading}
                onClick={() => void handleCheckUpdate()}
              >
                {(updateStatus === 'checking' || isChecking) ? 'Checking...' : 'Check for Updates'}
              </Button>
            )}

            {/* Downloading Linear Progress */}
            {isDownloading && (
              <Box sx={{ width: '100%', mt: 2.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    {downloadStatusText}
                  </Typography>
                  <Typography variant="caption" color="primary.main" fontWeight={700}>
                    {downloadIndeterminate ? '…' : `${downloadProgress}%`}
                  </Typography>
                </Stack>
                <LinearProgress
                  variant={downloadIndeterminate ? 'indeterminate' : 'determinate'}
                  value={downloadIndeterminate ? undefined : downloadProgress}
                  sx={{ height: 6, borderRadius: 3 }}
                />
              </Box>
            )}
          </Box>

          {/* Primary Notification Toast / Snackbar for Updates & Dynamic Errors */}
          <Snackbar
            open={Boolean(toastMessage)}
            autoHideDuration={4000}
            onClose={() => setToastMessage(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          >
            {toastMessage ? (
              <Alert severity={toastMessage.severity} onClose={() => setToastMessage(null)}>
                {toastMessage.msg}
              </Alert>
            ) : undefined}
          </Snackbar>
        </Paper>
      </Box>
    );
  }

  return (
    <Paper
      elevation={0}
      sx={{
        p: { xs: 2, md: 3 },
        borderRadius: 1,
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
        maxWidth: 1120,
        width: '100%',
        mx: 'auto',
        height: 'calc(100vh - 20px)',
        maxHeight: 'calc(100vh - 20px)',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {!settings ? (
        <Stack spacing={2} sx={{ py: 2 }}>
          <Skeleton variant="rounded" height={48} sx={{ borderRadius: 2 }} />
          <Skeleton variant="rounded" height={220} sx={{ borderRadius: 3 }} />
          <Skeleton variant="rounded" height={160} sx={{ borderRadius: 3 }} />
        </Stack>
      ) : (
        <Stack spacing={0} sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <Tabs
            value={settingsTab}
            variant="scrollable"
            allowScrollButtonsMobile
            onChange={(_, v: 'general' | 'announcements' | 'ai' | 'whatsapp' | 'pharmacy' | 'tests' | 'backup' | 'support' | 'recycle-bin') => {
              // The voice form is only there while its tab is open; the General form stays.
              if (!voiceUnsaved) setSettingsTab(v);
              else setQuestion({ title: 'Leave without saving?', message: 'The changed voice settings are not saved yet.', confirmLabel: 'Leave', cancelLabel: 'Keep editing', run: () => setSettingsTab(v) });
            }}
            sx={{
              mb: 3,
              minHeight: 44,
              borderBottom: 1,
              borderColor: 'divider',
              flexShrink: 0,
              '& .MuiTab-root': {
                minHeight: 44,
                textTransform: 'none',
                fontWeight: 700,
                fontSize: 14,
                gap: 0.75,
              },
            }}
          >
            <Tab
              value="general"
              icon={<TuneOutlinedIcon sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="General"
            />
            <Tab
              value="announcements"
              icon={<CampaignOutlinedIcon sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Token Voice & Draft"
            />
            {can('ai') && (
              <Tab
                value="ai"
                icon={<AutoAwesomeOutlinedIcon sx={{ fontSize: 18 }} />}
                iconPosition="start"
                label="AI"
              />
            )}
            {can('whatsapp') && (
              <Tab
                value="whatsapp"
                icon={<WhatsAppIcon sx={{ fontSize: 18 }} />}
                iconPosition="start"
                label="WhatsApp"
              />
            )}
            {can('pharmacy') && (
              <Tab
                value="pharmacy"
                icon={<LocalPharmacyOutlinedIcon sx={{ fontSize: 18 }} />}
                iconPosition="start"
                label="Pharmacy"
              />
            )}
            {can('testTokens') && (
              <Tab
                value="tests"
                icon={<MonitorHeartOutlinedIcon sx={{ fontSize: 18 }} />}
                iconPosition="start"
                label="Tests"
              />
            )}
            <Tab
              value="backup"
              icon={<BackupOutlinedIcon sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Backup & Restore"
            />
            <Tab
              value="recycle-bin"
              icon={<DeleteOutlineOutlinedIcon sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Recycle Bin"
            />
            <Tab
              value="support"
              icon={<SupportAgentOutlinedIcon sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Support"
            />
          </Tabs>

          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              pr: 0.5,
              '&::-webkit-scrollbar': { width: 6 },
              '&::-webkit-scrollbar-track': { bgcolor: 'transparent' },
              '&::-webkit-scrollbar-thumb': { bgcolor: 'rgba(0,0,0,0.15)', borderRadius: 99 },
            }}
          >
            {settingsTab === 'general' && (
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={2.5} alignItems={{ xs: 'stretch', md: 'flex-start' }} sx={{ pb: 1 }}>
                {/* Left Side: Clinic Info, Backup & App Update */}
                <Stack spacing={2.5} sx={{ width: { md: 340 }, flexShrink: 0 }}>
                  <Paper elevation={0} sx={cardSx}>
                  <SectionTitle icon={<ApartmentOutlinedIcon />} title="Clinic information" />
                  <Stack spacing={2}>
                    <TextField
                      label="Clinic Name"
                      size="small"
                      fullWidth
                      value={settings.clinicName}
                      onChange={(e) => setSettings((s) => s && ({ ...s, clinicName: e.target.value }))}
                    />
                    <TextField
                      label="Address"
                      size="small"
                      fullWidth
                      value={settings.clinicAddress}
                      onChange={(e) => setSettings((s) => s && ({ ...s, clinicAddress: e.target.value }))}
                    />
                    <PhoneInputField
                      label="Phone"
                      size="small"
                      value={settings.clinicPhone}
                      onChange={(digits) => setSettings((s) => s && ({ ...s, clinicPhone: digits }))}
                    />
                    <Box>
                      <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" sx={{ mb: 0.75 }}>
                        Clinic logo
                      </Typography>
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Box
                          sx={{
                            width: 56,
                            height: 56,
                            borderRadius: 2,
                            border: '1px solid',
                            borderColor: 'divider',
                            bgcolor: 'background.paper',
                            overflow: 'hidden',
                            p: 0.5,
                            flexShrink: 0,
                          }}
                        >
                          <Box
                            component="img"
                            src={resolveClinicLogoSrc(settings.clinicLogo)}
                            alt="Clinic logo"
                            sx={{ width: '100%', height: '100%', objectFit: 'contain' }}
                          />
                        </Box>
                        <Box>
                          <Stack direction="row" spacing={1}>
                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<ImageOutlinedIcon />}
                              onClick={() => logoInputRef.current?.click()}
                              sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
                            >
                              {settings.clinicLogo ? 'Change' : 'Upload'}
                            </Button>
                            {settings.clinicLogo ? (
                              <Button
                                size="small"
                                onClick={() => { setSettings((s) => s && ({ ...s, clinicLogo: '' })); setLogoError(''); }}
                                sx={{ textTransform: 'none', fontWeight: 600 }}
                              >
                                Use CareFlow
                              </Button>
                            ) : null}
                          </Stack>
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                            Printed on slips and bills.
                          </Typography>
                          {logoError ? (
                            <Typography variant="caption" color="error" display="block">{logoError}</Typography>
                          ) : null}
                        </Box>
                      </Stack>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          void fileToClinicLogoDataUrl(file)
                            .then((dataUrl) => {
                              setLogoError('');
                              setSettings((s) => s && ({ ...s, clinicLogo: dataUrl }));
                            })
                            .catch((err: unknown) => {
                              setLogoError(err instanceof Error ? err.message : 'Unable to use that image.');
                            });
                        }}
                      />
                    </Box>

                    {/* Token Slip Text Color & Darkness (Gray 400 - 900) */}
                    {(() => {
                      const currentShade = resolveTokenSlipShade(settings.tokenSlipContrast);
                      return (
                        <Box sx={{ pt: 1 }}>
                          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                            <Typography variant="caption" color="text.secondary" fontWeight={600}>
                              Token Slip Text Darkness
                            </Typography>
                            <Chip
                              label={currentShade.id === 'gray-900' ? 'Recommended' : currentShade.step}
                              size="small"
                              sx={{
                                height: 20,
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                bgcolor: alpha(theme.palette.primary.main, 0.1),
                                color: 'primary.main',
                              }}
                            />
                          </Stack>

                          {/* Color Swatches from 400 to 900 */}
                          <Box
                            sx={{
                              display: 'flex',
                              gap: 0.75,
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            {TOKEN_SLIP_SHADES.map((shade) => {
                              const isSelected = currentShade.id === shade.id;
                              const isLight = shade.id === 'gray-400';
                              return (
                                <Tooltip key={shade.id} title={`${shade.label} (${shade.hex}) — ${shade.description}`} arrow>
                                  <Box
                                    onClick={() => {
                                      if (typeof window !== 'undefined') {
                                        localStorage.setItem('careflow_token_slip_contrast', shade.id);
                                        window.dispatchEvent(new CustomEvent('careflow-settings-changed', { detail: { tokenSlipContrast: shade.id } }));
                                      }
                                      setSettings((s) => s && ({ ...s, tokenSlipContrast: shade.id }));
                                      void window.clinic?.settings.save({ tokenSlipContrast: shade.id });
                                    }}
                                    sx={{
                                      display: 'flex',
                                      flexDirection: 'column',
                                      alignItems: 'center',
                                      gap: 0.5,
                                      cursor: 'pointer',
                                      flex: 1,
                                      minWidth: 0,
                                    }}
                                  >
                                    <Box
                                      sx={{
                                        width: 36,
                                        height: 36,
                                        borderRadius: '10px',
                                        bgcolor: shade.hex,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        position: 'relative',
                                        cursor: 'pointer',
                                        transition: 'all 0.18s ease',
                                        border: '2px solid',
                                        borderColor: isSelected
                                          ? theme.palette.mode === 'dark'
                                            ? '#ffffff'
                                            : theme.palette.primary.main
                                          : 'transparent',
                                        boxShadow: isSelected
                                          ? `0 0 0 2.5px ${alpha(theme.palette.primary.main, 0.45)}, 0 2px 6px rgba(0,0,0,0.25)`
                                          : '0 1px 3px rgba(0,0,0,0.12)',
                                        transform: isSelected ? 'scale(1.08)' : 'scale(1)',
                                        '&:hover': {
                                          transform: 'scale(1.12)',
                                          boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                                        },
                                      }}
                                    >
                                      {isSelected && (
                                        <CheckIcon
                                          sx={{
                                            color: isLight ? '#111827' : '#ffffff',
                                            fontSize: 20,
                                            fontWeight: 'bold',
                                            filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.6))',
                                          }}
                                        />
                                      )}
                                    </Box>
                                    <Typography
                                      variant="caption"
                                      sx={{
                                        fontSize: '0.66rem',
                                        fontWeight: isSelected ? 800 : 600,
                                        color: isSelected ? 'primary.main' : 'text.secondary',
                                      }}
                                    >
                                      {shade.step}
                                    </Typography>
                                  </Box>
                                </Tooltip>
                              );
                            })}
                          </Box>
                        </Box>
                      );
                    })()}
                  </Stack>

                  </Paper>

                  {/* App Update Section */}
                  <Paper elevation={0} sx={cardSx}>
                  <SectionTitle icon={<SystemUpdateAltOutlinedIcon />} title="App update" />

                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
                    <Typography variant="body2" color="text.secondary">Current Version:</Typography>
                    <Chip label={`v${currentVersion}`} size="small" variant="outlined" color="primary" sx={{ fontWeight: 600, height: 22 }} />
                  </Stack>

                  <Box sx={{ width: '100%' }}>
                    {isUpdateReady ? (
                      <Button
                        variant="contained"
                        color="success"
                        fullWidth
                        startIcon={<SystemUpdateAltOutlinedIcon />}
                        onClick={installUpdate}
                      >
                        Restart & Install Update
                      </Button>
                    ) : (
                      <Button
                        variant="outlined"
                        fullWidth
                        startIcon={<SystemUpdateAltOutlinedIcon />}
                        loading={updateStatus === 'checking' || isChecking}
                        disabled={isDownloading}
                        onClick={() => void handleCheckUpdate()}
                      >
                        {(updateStatus === 'checking' || isChecking) ? 'Checking...' : 'Check for Updates'}
                      </Button>
                    )}

                    {isDownloading && (
                      <Box sx={{ width: '100%', mt: 2 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                          <Typography variant="caption" color="text.secondary" fontWeight={600}>
                            {downloadStatusText}
                          </Typography>
                          <Typography variant="caption" color="primary.main" fontWeight={700}>
                            {downloadIndeterminate ? '…' : `${downloadProgress}%`}
                          </Typography>
                        </Stack>
                        <LinearProgress
                          variant={downloadIndeterminate ? 'indeterminate' : 'determinate'}
                          value={downloadIndeterminate ? undefined : downloadProgress}
                          sx={{ height: 6, borderRadius: 3 }}
                        />
                      </Box>
                    )}
                  </Box>
                  </Paper>
                </Stack>

                {/* Right Side: Network Settings */}
                <Stack spacing={2.5} flex={1} sx={{ minWidth: 0 }}>
                  <Paper elevation={0} sx={cardSx}>
                  <Stack spacing={2.5}>
                  <Box>
                    <SectionTitle icon={<DnsOutlinedIcon />} title="Network" text="How this computer connects to the clinic." />
                    {settings?.serverMode === 'lan-client' && connectionOk === false && (
                      <Alert severity="error">
                        The server cannot be reached, so this computer is working on its own. Check the server URL and save again.
                      </Alert>
                    )}
                  </Box>

                      <Box>
                        <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" sx={{ mb: 1 }}>Machine role</Typography>
                        <ToggleButtonGroup
                          value={settings.serverMode}
                          exclusive
                          onChange={(_e, val) => val && setSettings((s) => s && ({ ...s, serverMode: val as ServerMode }))}
                          sx={{ gap: 1, width: '100%', flexDirection: { xs: 'column', sm: 'row' } }}
                        >
                          {([
                            { value: 'local', icon: <LaptopOutlinedIcon />, label: 'Standalone', desc: 'Only this machine, no sharing' },
                            { value: 'lan-server', icon: <DnsOutlinedIcon />, label: 'LAN Server', desc: 'Share data with other machines' },
                            { value: 'lan-client', icon: <DevicesOutlinedIcon />, label: 'LAN Client', desc: 'Connect to another machine' },
                          ] as const).map(({ value, icon, label, desc }) => (
                            <ToggleButton
                              key={value}
                              value={value}
                              sx={{
                                flex: 1,
                                flexDirection: 'column',
                                gap: 0.5,
                                py: 2,
                                px: 3,
                                borderRadius: '12px !important',
                                border: `1px solid ${theme.palette.divider} !important`,
                                textTransform: 'none',
                                '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.06) },
                                '&&.Mui-selected, &&.Mui-selected:hover': {
                                  color: 'primary.main',
                                  borderColor: `${theme.palette.primary.main} !important`,
                                  bgcolor: alpha(theme.palette.primary.main, 0.1),
                                },
                              }}
                            >
                              {icon}
                              <Typography variant="caption" fontWeight={700}>{label}</Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem', lineHeight: 1.35 }}>{desc}</Typography>
                            </ToggleButton>
                          ))}
                        </ToggleButtonGroup>
                      </Box>

                      {settings.serverMode !== 'lan-client' && (
                        <>
                          <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
                            <Typography variant="body2" color="text.secondary">Other computers connect to</Typography>
                            <Chip label={`http://${lanIp}:${settings.lanPort || 3333}`} size="small" color="primary" variant="outlined" sx={{ fontWeight: 600, borderRadius: 1 }} />
                          </Stack>
                          <TextField
                            label="Server Port"
                            type="number"
                            value={settings.lanPort || ''}
                            onChange={(e) => setSettings((s) => s && ({ ...s, lanPort: Number(e.target.value) }))}
                            size="small"
                            sx={{ maxWidth: 180 }}
                            error={Boolean(saveError) && portWrong}
                            helperText="Usually 3333"
                          />
                        </>
                      )}

                      {settings.serverMode === 'lan-client' && (
                        <Stack spacing={2}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Button
                              variant="outlined"
                              size="small"
                              startIcon={<WifiTetheringOutlinedIcon />}
                              loading={scanning}
                              onClick={() => void handleScan()}
                            >
                              Scan Network
                            </Button>
                            {discovered.length > 0 && (
                              <Typography variant="caption" color="text.secondary">{discovered.length} server(s) found</Typography>
                            )}
                          </Stack>

                          {discovered.length > 0 && (
                            <Stack spacing={0.5}>
                              {discovered.map((s) => (
                                <Chip
                                  key={s.ip}
                                  label={`${s.name}: http://${s.ip}:${s.port}`}
                                  size="small"
                                  clickable
                                  onClick={() => {
                                    setSettings((prev) => prev && ({ ...prev, clientApiUrl: `http://${s.ip}:${s.port}` }));
                                    setTestResult(null);
                                  }}
                                  sx={{ justifyContent: 'flex-start' }}
                                />
                              ))}
                            </Stack>
                          )}

                          <Stack direction="row" spacing={1} alignItems="flex-start">
                            <TextField
                              label="Server URL"
                              size="small"
                              fullWidth
                              placeholder="http://192.168.1.x:3333"
                              error={Boolean(saveError) && urlWrong}
                              value={settings.clientApiUrl}
                              onChange={(e) => { setSettings((s) => s && ({ ...s, clientApiUrl: e.target.value })); setTestResult(null); }}
                            />
                            <Button
                              variant="outlined"
                              size="small"
                              sx={{ whiteSpace: 'nowrap', mt: 0.5 }}
                              disabled={!settings.clientApiUrl}
                              loading={testing}
                              onClick={() => void handleTestConnection()}
                            >
                              Test
                            </Button>
                          </Stack>

                          {testResult !== null && (
                            <Alert severity={testResult ? 'success' : 'error'}>
                              {testResult ? 'Connection successful!' : 'Could not reach server. Check the URL and firewall.'}
                            </Alert>
                          )}
                        </Stack>
                      )}

                  </Stack>
                  </Paper>

                      {/* Local Peer Sync Card */}
                      <Paper elevation={0} sx={cardSx}>
                        <Stack spacing={2}>
                          <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
                            <Stack direction="row" alignItems="center" spacing={1.5}>
                              <Box
                                sx={{
                                  width: 40,
                                  height: 40,
                                  borderRadius: '50%',
                                  flexShrink: 0,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  bgcolor: (t) => alpha(t.palette.primary.main, 0.12),
                                  color: 'primary.main',
                                }}
                              >
                                <SyncOutlinedIcon
                                  sx={{
                                    fontSize: 22,
                                    animation: syncStatus.state === 'syncing' || syncingManual ? 'spin 1.2s linear infinite' : 'none',
                                    '@keyframes spin': {
                                      '0%': { transform: 'rotate(0deg)' },
                                      '100%': { transform: 'rotate(360deg)' },
                                    },
                                  }}
                                />
                              </Box>
                              <Box>
                                <Typography fontWeight={700}>Sync between computers</Typography>
                                <Typography variant="body2" color="text.secondary">Over the clinic Wi-Fi, no internet needed.</Typography>
                              </Box>
                            </Stack>

                            <Button
                              variant="contained"
                              size="small"
                              startIcon={<SyncOutlinedIcon />}
                              disabled={syncStatus.state === 'syncing' || syncingManual}
                              onClick={() => void handleManualSync()}
                              sx={{ textTransform: 'none', borderRadius: 2, px: 2 }}
                            >
                              {syncStatus.state === 'syncing' || syncingManual ? 'Syncing...' : 'Sync Now'}
                            </Button>
                          </Stack>

                          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" sx={{ pt: 0.5 }}>
                            <Chip
                              size="small"
                              label={
                                syncStatus.state === 'syncing' || syncingManual
                                  ? syncStatus.progress?.percent
                                    ? `Syncing ${syncStatus.progress.percent}%`
                                    : 'Syncing…'
                                  : syncStatus.state === 'synced'
                                    ? 'Synced'
                                    : syncStatus.state === 'error'
                                      ? 'Not synced'
                                      : 'Auto-sync on'
                              }
                              color={
                                syncStatus.state === 'synced'
                                  ? 'success'
                                  : syncStatus.state === 'syncing' || syncingManual
                                    ? 'primary'
                                    : syncStatus.state === 'error'
                                      ? 'warning'
                                      : 'default'
                              }
                              variant="outlined"
                            />

                            {syncStatus.lastSyncTime ? (
                              <Typography variant="caption" color="text.secondary">
                                Last synced: {new Date(syncStatus.lastSyncTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                {typeof syncStatus.recordsSyncedLastTime === 'number' && syncStatus.recordsSyncedLastTime > 0
                                  ? ` (${syncStatus.recordsSyncedLastTime} records merged)`
                                  : ''}
                              </Typography>
                            ) : (
                              <Typography variant="caption" color="text.secondary">
                                Checks every 25 seconds.
                              </Typography>
                            )}
                          </Stack>

                          {(syncStatus.state === 'syncing' || syncingManual) && (
                            <Box sx={{ width: '100%', pt: 0.5 }}>
                              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                                  {syncStatus.progress?.label || syncStatus.message || 'Synchronizing with clinic peer...'}
                                </Typography>
                                <Typography variant="caption" color="primary.main" fontWeight={700}>
                                  {syncStatus.progress?.percent ?? 0}%
                                </Typography>
                              </Stack>
                              <LinearProgress
                                variant={typeof syncStatus.progress?.percent === 'number' && syncStatus.progress.percent > 0 ? 'determinate' : 'indeterminate'}
                                value={syncStatus.progress?.percent ?? 0}
                                sx={{ height: 6, borderRadius: 3 }}
                              />
                            </Box>
                          )}

                          {syncStatus.peerUrl && (
                            <Typography variant="caption" color="text.secondary">
                              Other computer: {syncStatus.peerName ? `${syncStatus.peerName}, ` : ''}{syncStatus.peerUrl}
                            </Typography>
                          )}

                          {syncStatus.message && syncStatus.state === 'error' && (
                            <Alert severity="info" sx={{ py: 0.5, fontSize: 13 }}>
                              {syncStatus.message}. Connect both computers to the same Wi-Fi.
                            </Alert>
                          )}
                        </Stack>
                      </Paper>
                </Stack>
              </Stack>
            )}

            {settingsTab === 'announcements' && (
              <Box sx={{ width: '100%', pb: 1 }}>
                <TokenAudioSettingsContent onUnsaved={setVoiceUnsaved} />
              </Box>
            )}

            {settingsTab === 'ai' && can('ai') && (
              <Paper elevation={0} sx={cardSx}>
                <SectionTitle icon={<AutoAwesomeOutlinedIcon />} title="AI Assist" text="Prescription drafts and history summaries. Included in this clinic's license." />
                <Stack spacing={2}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Button
                      variant="outlined"
                      disabled={aiTesting}
                      onClick={() => void handleTestAi()}
                    >
                      {aiTesting ? 'Testing…' : 'Test connection'}
                    </Button>
                    {aiTest && (
                      <Alert severity={aiTest.ok ? 'success' : 'error'} sx={{ py: 0.25, flex: 1 }}>
                        {aiTest.ok ? 'CareFlow AI is ready.' : aiTest.error}
                      </Alert>
                    )}
                  </Stack>
                </Stack>
              </Paper>
            )}

            {settingsTab === 'whatsapp' && can('whatsapp') && (
              <Box sx={cardPairSx}>
                <Paper elevation={0} sx={cardSx}>
                <SectionTitle icon={<WhatsAppIcon />} title="WhatsApp" text="Messages and documents go from CareFlow's number. Included in this clinic's license." />
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Button
                      variant="outlined"
                      disabled={waTesting}
                      onClick={() => void handleTestWhatsApp()}
                    >
                      {waTesting ? 'Testing…' : 'Test connection'}
                    </Button>
                    {waTest && (
                      <Alert severity={waTest.ok ? 'success' : 'error'} sx={{ py: 0.25, flex: 1 }}>
                        {waTest.ok
                          ? `CareFlow WhatsApp ready${waTest.name ? ` — ${waTest.name}` : ''}${waTest.phone ? ` (${waTest.phone})` : ''}`
                          : waTest.error}
                      </Alert>
                    )}
                  </Stack>
                </Paper>

                <Paper elevation={0} sx={cardSx}>
                <SectionTitle icon={<CampaignOutlinedIcon />} title="Campaign" text="One message to every patient with a WhatsApp number." />
                <Button
                  variant="contained"
                  startIcon={<CampaignOutlinedIcon />}
                  onClick={() => setWaCampaignOpen(true)}
                >
                  New campaign
                </Button>
                </Paper>
              </Box>
            )}

            {settingsTab === 'pharmacy' && can('pharmacy') && (
              <Stack spacing={2.5}>
                <LicenceSettings />
                <Box sx={cardPairSx}>
                  <SaleReset />
                  <StockReset />
                </Box>
              </Stack>
            )}

            {settingsTab === 'tests' && can('testTokens') && <TestListSettings />}

            {settingsTab === 'backup' && (
              <Stack spacing={2.5} sx={{ width: '100%', pb: 1 }}>
                    <Paper elevation={0} sx={cardSx}>
                    <SectionTitle icon={<BackupOutlinedIcon />} title="Backup & restore" text="One ZIP file with all clinic data and documents." />
                    <Stack direction="row" gap={1.5} flexWrap="wrap">
                      <Button
                        variant="outlined"
                        startIcon={<BackupOutlinedIcon />}
                        loading={backupLoading}
                        onClick={() => void handleBackup()}
                      >
                        Create Backup
                      </Button>
                      <Button
                        variant="outlined"
                        color="warning"
                        startIcon={<RestoreOutlinedIcon />}
                        loading={restoreLoading}
                        onClick={() => setQuestion({ title: 'Restore a backup?', message: `You choose the file next. ${REPLACES}`, confirmLabel: 'Choose file', run: () => void handleRestore() })}
                      >
                        Restore Backup
                      </Button>
                    </Stack>
                    </Paper>

                    {isOnline && (

                    <Paper elevation={0} sx={cardSx}>
                      <Stack spacing={2}>
                        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
                          <SectionTitle icon={<CloudDoneOutlinedIcon />} title="Cloud Vault" text="Encrypted copies on the CareFlow server. The last 5 are kept." />
                          <Chip
                            icon={<SecurityOutlinedIcon sx={{ fontSize: '16px !important' }} />}
                            label={cloudVaultStatus?.licenseKey ? `License: ${cloudVaultStatus.licenseKey.slice(0, 10)}...` : 'Vault Active'}
                            size="small"
                            color="primary"
                            variant="outlined"
                            sx={{ fontWeight: 600 }}
                          />
                        </Stack>

                        <Stack
                          direction={{ xs: 'column', sm: 'row' }}
                          spacing={2}
                          justifyContent="space-between"
                          alignItems={{ xs: 'flex-start', sm: 'center' }}
                        >
                          <Stack spacing={0.5}>
                            <Typography variant="caption" fontWeight={600} color="text.secondary">
                              Automatic backup
                            </Typography>
                            <ToggleButtonGroup
                              exclusive
                              size="small"
                              value={cloudVaultStatus?.schedule || 'daily'}
                              onChange={(_e, val: CloudVaultSchedule | null) => {
                                if (val) void handleCloudVaultSchedule(val);
                              }}
                            >
                              <ToggleButton value="daily" sx={{ px: 2, textTransform: 'none', fontWeight: 700 }}>
                                Daily (Recommended)
                              </ToggleButton>
                              <ToggleButton value="weekly" sx={{ px: 2, textTransform: 'none', fontWeight: 700 }}>
                                Weekly
                              </ToggleButton>
                              <ToggleButton value="off" sx={{ px: 2, textTransform: 'none', fontWeight: 700 }}>
                                Off
                              </ToggleButton>
                            </ToggleButtonGroup>
                          </Stack>

                          <Stack direction="row" spacing={1.5} alignItems="center">
                            <Button
                              variant="contained"
                              startIcon={<CloudUploadOutlinedIcon />}
                              loading={cloudVaultUploading}
                              onClick={() => void handleCloudVaultBackupNow()}
                              sx={{ fontWeight: 700 }}
                            >
                              Back up now
                            </Button>
                            <Tooltip title="Refresh">
                              <span>
                                <IconButton
                                  size="small"
                                  onClick={() => void loadCloudVaultData()}
                                  disabled={cloudVaultLoading}
                                >
                                  <SyncOutlinedIcon fontSize="small" />
                                </IconButton>
                              </span>
                            </Tooltip>
                          </Stack>
                        </Stack>

                        {cloudVaultStatus?.lastBackupAt && (
                          <Typography variant="caption" color="text.secondary">
                            Last backup: <strong>{new Date(cloudVaultStatus.lastBackupAt).toLocaleString()}</strong>
                          </Typography>
                        )}

                        {/* Snapshots Table / List */}
                        <Box sx={{ mt: 1 }}>
                          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                            <Typography variant="body2" fontWeight={800}>
                              Cloud backups ({cloudVaultList.length})
                            </Typography>
                          </Stack>

                          {cloudVaultLoading && cloudVaultList.length === 0 ? (
                            <LinearProgress sx={{ my: 2, borderRadius: 1 }} />
                          ) : cloudVaultList.length === 0 ? (
                            <Alert severity="info" variant="outlined" sx={{ borderRadius: 1.5 }}>
                              No cloud backups yet.
                            </Alert>
                          ) : (
                            <Stack spacing={1}>
                              {cloudVaultList.map((item) => (
                                <Paper
                                  key={item.id}
                                  variant="outlined"
                                  sx={{
                                    p: 1.5,
                                    borderRadius: 1.5,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    flexWrap: 'wrap',
                                    gap: 1.5,
                                    bgcolor: 'background.paper',
                                    borderColor: 'divider',
                                    '&:hover': {
                                      borderColor: 'primary.main',
                                      boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                                    },
                                  }}
                                >
                                  <Stack direction="row" alignItems="center" spacing={1.5} sx={{ minWidth: 220 }}>
                                    <StorageOutlinedIcon sx={{ color: 'primary.main', fontSize: 24 }} />
                                    <div>
                                      <Typography variant="body2" fontWeight={700}>
                                        {new Date(item.createdAt).toLocaleString(undefined, {
                                          dateStyle: 'medium',
                                          timeStyle: 'short',
                                        })}
                                      </Typography>
                                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
                                        <Chip
                                          label={item.backupType === 'auto' ? 'Automatic' : 'Manual'}
                                          size="small"
                                          color={item.backupType === 'auto' ? 'success' : 'primary'}
                                          sx={{ height: 18, fontSize: '0.68rem', fontWeight: 700 }}
                                        />
                                        <Typography variant="caption" color="text.secondary">
                                          {(item.fileSize / (1024 * 1024)).toFixed(2)} MB
                                        </Typography>
                                        {item.deviceName && (
                                          <Typography variant="caption" color="text.secondary">
                                            • {item.deviceName}
                                          </Typography>
                                        )}
                                      </Stack>
                                    </div>
                                  </Stack>

                                  <Stack direction="row" spacing={1} alignItems="center">
                                    <Button
                                      size="small"
                                      variant="outlined"
                                      color="warning"
                                      startIcon={<RestoreOutlinedIcon />}
                                      loading={cloudVaultRestoringId === item.id}
                                      onClick={() => setQuestion({
                                        title: 'Restore this backup?',
                                        message: `Backup of ${new Date(item.createdAt).toLocaleString()}. ${REPLACES}`,
                                        confirmLabel: 'Restore',
                                        run: () => void handleCloudVaultRestore(item),
                                      })}
                                      sx={{ fontWeight: 700 }}
                                    >
                                      Restore
                                    </Button>
                                    <Tooltip title="Delete from Cloud">
                                      <span>
                                        <IconButton
                                          size="small"
                                          color="error"
                                          disabled={cloudVaultDeletingId === item.id}
                                          onClick={() => setQuestion({
                                            title: 'Delete this backup?',
                                            message: `The cloud backup of ${new Date(item.createdAt).toLocaleString()} is deleted for good.`,
                                            confirmLabel: 'Delete',
                                            run: () => void handleCloudVaultDelete(item),
                                          })}
                                        >
                                          <DeleteOutlineOutlinedIcon fontSize="small" />
                                        </IconButton>
                                      </span>
                                    </Tooltip>
                                  </Stack>
                                </Paper>
                              ))}
                            </Stack>
                          )}
                        </Box>
                      </Stack>
                    </Paper>
                    )}

                    <Paper elevation={0} sx={cardSx}>
                    <SectionTitle icon={<CloudOutlinedIcon />} title="Google Drive" text="Backups go to a CareFlow Backups folder in your own Drive." />
                    {drive?.connected ? (
                      <Stack spacing={1.5}>
                        <Alert severity="success">
                          Connected as <strong>{drive.email}</strong>
                        </Alert>
                        <Typography variant="caption" color="text.secondary" fontWeight={600}>Automatic backup</Typography>
                        <ToggleButtonGroup
                          exclusive
                          value={drive.schedule}
                          onChange={(_e, val: DriveSchedule | null) => {
                            if (val) void handleGoogleSchedule(val);
                          }}
                          sx={{ flexWrap: 'wrap', gap: 1 }}
                        >
                          {([
                            { value: 'off', label: 'Off' },
                            { value: 'daily', label: 'Daily (Recommended)' },
                            { value: 'weekly', label: 'Weekly' },
                            { value: 'monthly', label: 'Monthly' },
                          ] as const).map((opt) => (
                            <ToggleButton key={opt.value} value={opt.value} sx={{ px: 2, py: 0.75, textTransform: 'none', fontWeight: 700 }}>
                              {opt.label}
                            </ToggleButton>
                          ))}
                        </ToggleButtonGroup>
                        {drive.lastBackupAt && (
                          <Typography variant="caption" color="text.secondary">
                            Last Drive backup: {new Date(drive.lastBackupAt).toLocaleString()}
                          </Typography>
                        )}
                        <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center">
                          <Button
                            variant="contained"
                            startIcon={<CloudUploadOutlinedIcon />}
                            loading={driveUploading}
                            onClick={() => void handleGoogleBackupNow()}
                          >
                            Backup Now to Drive
                          </Button>
                          <Button
                            variant="outlined"
                            color="warning"
                            startIcon={<CloudDownloadOutlinedIcon />}
                            onClick={() => void handleOpenDriveRestore()}
                          >
                            Restore from Drive
                          </Button>
                          <Button color="inherit" sx={{ color: 'text.secondary' }} onClick={() => void handleGoogleDisconnect()}>
                            Disconnect
                          </Button>
                        </Stack>

                        {/* Google Drive Restore Dialog */}
                        <Dialog
                          open={driveRestoreOpen}
                          onClose={() => !driveRestoreLoading && setDriveRestoreOpen(false)}
                          maxWidth="sm"
                          fullWidth
                          PaperProps={dialogPaperProps}
                        >
                          <FormDialogTitle icon={<CloudDownloadOutlinedIcon />} title="Restore from Google Drive" />
                          <DialogContent sx={dialogContentSx}>
                            {driveRestoreLoading ? (
                              <Box sx={{ py: 3 }}>
                                <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
                                  <Typography variant="body2" fontWeight={600}>{driveProgress.label}</Typography>
                                  <Typography variant="body2" fontWeight={800} color="primary.main">{driveProgress.percent}%</Typography>
                                </Stack>
                                <LinearProgress variant="determinate" value={driveProgress.percent} sx={{ height: 8, borderRadius: 1 }} />
                              </Box>
                            ) : driveFilesLoading ? (
                              <Box sx={{ py: 4, textAlign: 'center' }}>
                                <CircularProgress size={32} />
                                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                                  Fetching backups from Google Drive…
                                </Typography>
                              </Box>
                            ) : driveFiles.length === 0 ? (
                              <Alert severity="info">No backups in your Google Drive yet.</Alert>
                            ) : (
                              <Stack spacing={1.5}>
                                <RadioGroup
                                  value={selectedDriveFile}
                                  onChange={(_e, val) => setSelectedDriveFile(val)}
                                >
                                  {driveFiles.map((file) => (
                                    <Paper
                                      key={file.id}
                                      variant="outlined"
                                      sx={{
                                        p: 1.5,
                                        mb: 1,
                                        borderRadius: 1,
                                        borderColor: selectedDriveFile === file.id ? 'primary.main' : 'divider',
                                        bgcolor: selectedDriveFile === file.id ? alpha(theme.palette.primary.main, 0.05) : 'background.paper',
                                        cursor: 'pointer',
                                      }}
                                      onClick={() => setSelectedDriveFile(file.id)}
                                    >
                                      <FormControlLabel
                                        value={file.id}
                                        control={<Radio size="small" />}
                                        label={
                                          <Box>
                                            <Typography variant="body2" fontWeight={700}>{file.name}</Typography>
                                            <Typography variant="caption" color="text.secondary">
                                              {new Date(file.createdTime).toLocaleString()} {file.size ? ` • ${(file.size / (1024 * 1024)).toFixed(2)} MB` : ''}
                                            </Typography>
                                          </Box>
                                        }
                                        sx={{ width: '100%', m: 0 }}
                                      />
                                    </Paper>
                                  ))}
                                </RadioGroup>
                              </Stack>
                            )}
                          </DialogContent>
                          <DialogActions sx={dialogActionsSx}>
                            <Button disabled={driveRestoreLoading} onClick={() => setDriveRestoreOpen(false)}>
                              Cancel
                            </Button>
                            <Button
                              variant="contained"
                              color="warning"
                              disabled={!selectedDriveFile || driveRestoreLoading || driveFilesLoading}
                              onClick={() => setQuestion({ title: 'Restore this backup?', message: REPLACES, confirmLabel: 'Restore', run: () => void handleConfirmDriveRestore() })}
                            >
                              {driveRestoreLoading ? 'Restoring…' : 'Restore Selected'}
                            </Button>
                          </DialogActions>
                        </Dialog>
                      </Stack>
                    ) : (
                      <Stack spacing={1.5} alignItems="flex-start">
                        <Button
                          variant="contained"
                          startIcon={<CloudOutlinedIcon />}
                          loading={driveConnecting}
                          onClick={() => void handleGoogleConnect()}
                          sx={{ fontWeight: 700 }}
                        >
                          Connect Google Drive
                        </Button>
                      </Stack>
                    )}
                    </Paper>
              </Stack>
            )}

            {settingsTab === 'support' && (
              <Box sx={cardPairSx}>
                <Paper elevation={0} sx={cardSx}>
                <SectionTitle icon={<SupportAgentOutlinedIcon />} title="Customer support" text={`Ask ${CAREFLOW_BRAND} about the license, billing or a problem.`} />
                {supportLoading ? (
                  <Stack spacing={1.5}>
                    <Skeleton variant="rounded" height={22} width="55%" />
                    <Skeleton variant="rounded" height={22} width="70%" />
                    <Skeleton variant="rounded" height={22} width="40%" />
                  </Stack>
                ) : hasSupportContact ? (
                    <Stack spacing={1.5}>
                      {supportPhone && (
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <LocalPhoneOutlinedIcon sx={{ fontSize: 20, color: 'primary.main' }} />
                          <Link
                            component="button"
                            type="button"
                            underline="hover"
                            color="text.primary"
                            onClick={() => void copySupportPhone(supportPhone)}
                            sx={{ fontSize: 15.5, fontWeight: 600, cursor: 'pointer', border: 0, background: 'none', p: 0, font: 'inherit' }}
                          >
                            {supportPhone}
                          </Link>
                          <Typography variant="caption" color="text.secondary">
                            Click to copy
                          </Typography>
                        </Stack>
                      )}
                      {supportEmail && (
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <EmailOutlinedIcon sx={{ fontSize: 20, color: 'primary.main' }} />
                          <Link
                            component="button"
                            type="button"
                            underline="hover"
                            color="text.primary"
                            onClick={() => openSupportEmail(supportEmail)}
                            sx={{ fontSize: 15.5, fontWeight: 600, cursor: 'pointer', border: 0, background: 'none', p: 0, font: 'inherit' }}
                          >
                            {supportEmail}
                          </Link>
                        </Stack>
                      )}
                      {supportWhatsApp && (
                        <Link
                          component="button"
                          type="button"
                          underline="hover"
                          color="primary.main"
                          onClick={() => openSupportWhatsApp(supportPhone)}
                          sx={{ fontSize: 14.5, fontWeight: 600, pl: 0.25, cursor: 'pointer', border: 0, background: 'none', font: 'inherit', textAlign: 'left' }}
                        >
                          WhatsApp {CAREFLOW_BRAND}
                        </Link>
                      )}
                    </Stack>
                ) : (
                  <Alert severity="info">
                    Support contact details are unavailable right now. Check your internet connection and try again later.
                  </Alert>
                )}

                </Paper>

                <Paper elevation={0} sx={cardSx}>
                <SectionTitle icon={<SecurityOutlinedIcon />} title="Privacy" text="Clinic data stays on this computer and in your own backups." />
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => setPrivacyOpen(true)}
                  sx={{ textTransform: 'none', fontWeight: 600 }}
                >
                  View Privacy Policy
                </Button>
                </Paper>
              </Box>
            )}

            {settingsTab === 'recycle-bin' && (
              <RecycleBinTab />
            )}
          </Box>

          {settingsTab === 'general' && (
            <>
              <Divider sx={{ my: 2, flexShrink: 0 }} />

              <Stack direction="row" alignItems="center" spacing={2} sx={{ flexShrink: 0 }}>
                <Button variant="contained" loading={saving} disabled={!unsaved} onClick={() => void handleSave()}>
                  Save Settings
                </Button>
                {saveError && <Alert severity="error" sx={{ py: 0 }}>{saveError}</Alert>}
              </Stack>
            </>
          )}
        </Stack>
      )}

      <WhatsAppCampaignDialog
        open={waCampaignOpen}
        onClose={() => setWaCampaignOpen(false)}
        clinicName={settings?.clinicName || ''}
        enabled={can('whatsapp')}
      />

      <ConfirmDialog
        open={Boolean(question)}
        title={question?.title ?? ''}
        message={question?.message ?? ''}
        confirmLabel={question?.confirmLabel}
        cancelLabel={question?.cancelLabel}
        onConfirm={() => {
          question?.run();
          setQuestion(null);
        }}
        onClose={() => setQuestion(null)}
      />
      <ConfirmDialog
        open={leaving.state === 'blocked'}
        title="Leave without saving?"
        message="The changed settings are not saved yet."
        confirmLabel="Leave"
        cancelLabel="Keep editing"
        onConfirm={() => leaving.proceed?.()}
        onClose={() => leaving.reset?.()}
      />

      {/* Privacy Policy Dialog */}
      <Dialog
        PaperProps={dialogPaperProps}
        open={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <FormDialogTitle icon={<SecurityOutlinedIcon />} title="Privacy policy" />
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2} sx={{ py: 1 }}>
            <Typography variant="body2" color="text.secondary">
              <strong>CareFlow Clinic Management System</strong> ("we", "our") is committed to safeguarding patient confidentiality and medical clinic data.
            </Typography>

            <Typography variant="subtitle2" fontWeight={700}>
              1. Local Data Privacy & Storage
            </Typography>
            <Typography variant="body2" color="text.secondary">
              CareFlow runs locally on your computer. All patient records, prescriptions, invoices, and lab reports are stored securely in a local database on your device.
            </Typography>

            <Typography variant="subtitle2" fontWeight={700}>
              2. Google Drive Backup Access
            </Typography>
            <Typography variant="body2" color="text.secondary">
              When you enable Google Drive Cloud Backup, CareFlow uses restricted scope access (<code>drive.file</code>) to upload database ZIP files exclusively into a <strong>CareFlow Backups</strong> folder inside your personal Google Drive account. We do not access, share, or sell your personal files or patient data to any third party.
            </Typography>

            <Typography variant="subtitle2" fontWeight={700}>
              3. Data Control & Revocation
            </Typography>
            <Typography variant="body2" color="text.secondary">
              You maintain complete ownership of your clinic data. You can disconnect Google Drive integration at any time from Settings or via your Google Account Security Settings page.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setPrivacyOpen(false)} variant="contained">
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Primary Notification Toast / Snackbar for Updates & Dynamic Errors */}
      <Snackbar
        open={Boolean(toastMessage)}
        autoHideDuration={4000}
        onClose={() => setToastMessage(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        {toastMessage ? (
          <Alert severity={toastMessage.severity} onClose={() => setToastMessage(null)} >
            {toastMessage.msg}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Paper>
  );
}