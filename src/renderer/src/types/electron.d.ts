import type { LabCatalogItem, LabIncomeReport } from './lab';
import type { Token, TokenInput, TokenPerson } from './token';
import type { Patient, PatientInput, PatientListInput } from './patient';
import type { Appointment, AppointmentInput, AppointmentPerson } from './appointment';
import type { Invoice, InvoiceInput, InvoicePerson } from './invoice';
import type { ReportSummary } from './report';
import type { LabOrder } from './lab';
import type { GlobalSearchResult } from './search';
import type { ChatMessage, ChatMessageInput } from './chat';
import type { Medicine } from './medicine';
import type { PatientLedger } from './ledger';

declare global {
  interface Window {
    clinic: {
      getApiUrl?: () => Promise<string>;
      activity: {
        list: (input: import('@shared/activity').ActivityInput) => Promise<import('@shared/activity').ActivityPage>;
      };
      pharmacy: {
        call: (operation: string, input?: unknown) => Promise<unknown>;
      };
      tests: {
        call: (operation: string, input?: unknown) => Promise<unknown>;
      };
      medicines: {
        search: (query: string) => Promise<Medicine[]>;
        list: () => Promise<Medicine[]>;
        create: (name: string, price: number, type?: string, mg?: number | null) => Promise<Medicine>;
        updatePrice: (id: string, price: number) => Promise<Medicine>;
        update: (id: string, name: string, price: number, type?: string, mg?: number | null) => Promise<Medicine>;
        delete: (id: string) => Promise<{ ok: boolean; id: string } | void>;
      };
      license: {
        status: () => Promise<boolean>;
        gate: () => Promise<{ state: 'ok' | 'none' | 'blocked'; reason?: string }>;
        demo: () => Promise<{ endsAt: string | null }>;
        support: () => Promise<{ phone: string; email: string }>;
        activate: (key: string) => Promise<{ ok: boolean; error?: string; databaseMode?: 'local' | 'online' }>;
        modules: () => Promise<Record<string, boolean> | null>;
        databaseMode: () => Promise<{
          key?: string | null;
          databaseMode: 'local' | 'online';
          clinicalApiUrl: string;
          schemaId: string;
        }>;
      };
      patients: {
        get: (id: string) => Promise<Patient | null>;
        list: (input: PatientListInput) => Promise<{ data: Patient[]; total: number }>;
        create: (input: PatientInput) => Promise<Patient>;
        update: (id: string, input: PatientInput) => Promise<Patient>;
        delete: (id: string) => Promise<void>;
        getAddresses: (query?: string) => Promise<string[]>;
        ledger: (id: string) => Promise<PatientLedger>;
        getPhones: (query?: string) => Promise<Array<{
          phone: string;
          formattedPhone: string;
          patientName: string;
          address?: string | null;
          count: number;
        }>>;
      };
      tokens: {
        getForPatient: (patientId: string, date: string, doctorId?: string) => Promise<Token | null>;
        getById: (tokenId: string) => Promise<Token | null>;
        upsertPrescription: any;
        list: (date: string) => Promise<Token[]>;
        listPrescriptions: (date: string) => Promise<import('./token').PrescriptionFeedItem[]>;
        prescriptionsByPatient: (patientId: string) => Promise<Array<{
          prescription: import('./token').Prescription;
          doctor: { firstName: string; lastName: string };
          tokenNumber?: number;
          date?: string;
        }>>;
        doctors: () => Promise<TokenPerson[]>;
        patients: (search?: string, includePatientId?: string) => Promise<TokenPerson[]>;
        weekVisits: (patientId: string, doctorId: string, date: string) => Promise<{ count: number }>;
        create: (input: TokenInput) => Promise<Token>;
        updateStatus: (id: string, status: string) => Promise<Token>;
        updatePriority: (id: string, priority: string) => Promise<Token>;
        updateVitals: (id: string, vitals: unknown) => Promise<Token>;
        refundFee: (id: string, amount?: number, reason?: string) => Promise<Token>;
        collectFee: (id: string, amount?: number) => Promise<Token>;
        delete: (id: string, reason?: string) => Promise<{ ok: boolean; refunded?: number } | void>;
      };
      appointments: {
        list: () => Promise<Appointment[]>;
        listByPatient: (patientId: string) => Promise<Appointment[]>;
        get: (id: string) => Promise<Appointment | null>;
        patients: () => Promise<AppointmentPerson[]>;
        doctors: () => Promise<AppointmentPerson[]>;
        create: (input: AppointmentInput) => Promise<Appointment>;
        ensureSameDay: (input: AppointmentInput) => Promise<Appointment>;
        update: (id: string, input: AppointmentInput) => Promise<Appointment>;
        updateStatus: (id: string, status: Appointment['status']) => Promise<Appointment>;
        cancel: (id: string) => Promise<Appointment>;
        delete: (id: string) => Promise<void>;
      };
      invoices: {
        list: () => Promise<Invoice[]>;
        listByPatient: (patientId: string) => Promise<Invoice[]>;
        get: (id: string) => Promise<Invoice | null>;
        patients: () => Promise<InvoicePerson[]>;
        create: (input: InvoiceInput) => Promise<Invoice>;
        update: (id: string, input: import('./invoice').InvoiceUpdateInput) => Promise<Invoice>;
        addPayment: (invoiceId: string, amount: number, method: string, reference?: string) => Promise<Invoice>;
        refund: (invoiceId: string, amount: number, method: string, reason?: string) => Promise<Invoice>;
        void: (id: string) => Promise<Invoice>;
        delete: (id: string) => Promise<void>;
        payments: (invoiceId: string) => Promise<import('./invoice').Payment[]>;
      };
      reports: {
        summary: () => Promise<ReportSummary>;
        opd: (input: import('./report').OpdReportInput) => Promise<import('./report').OpdDailyReport>;
      };
      chat: {
        list: (roomId?: string) => Promise<ChatMessage[]>;
        staff: () => Promise<import('./chat').ChatStaff[]>;
        inbox: (userId?: string) => Promise<import('./chat').ChatInboxItem[]>;
        send: (input: ChatMessageInput) => Promise<ChatMessage>;
      };
      realtime: {
        connect: () => Promise<void>;
        identify: (userId: string) => Promise<void>;
        disconnect: () => void;
        onNotification: (handler: (notification: unknown) => void) => () => void;
        onDataChanged: (handler: (e: { entity: string; action: string }) => void) => () => void;
        onChatMessage: (handler: (message: unknown) => void) => () => void;
        onPresence: (handler: (payload: { userIds: string[] }) => void) => () => void;
      };
      users: {
        list: (input: unknown) => Promise<unknown>;
        create: (input: unknown) => Promise<unknown>;
        update: (id: string, input: unknown) => Promise<unknown>;
        delete: (id: string) => Promise<unknown>;
      };
      doctors: {
        list: (input: unknown) => Promise<unknown>;
        getOne: (id: string) => Promise<import('./doctor').Doctor & { schedules: { dayOfWeek: number; startTime: string; endTime: string; isActive: boolean }[]; totalAppointments: number; todayTokens: number }>;
        attendance: (id: string, year: number, month: number) => Promise<{ date: string; checkInAt: string; checkOutAt: string | null }[]>;
        create: (input: unknown) => Promise<unknown>;
        update: (id: string, input: unknown) => Promise<unknown>;
        delete: (id: string) => Promise<unknown>;
      };
      schedule: {
        get: (doctorId: string) => Promise<{ id: string; doctorId: string; dayOfWeek: number; startTime: string; endTime: string; isActive: boolean }[]>;
        upsert: (doctorId: string, slots: { dayOfWeek: number; startTime: string; endTime: string; isActive: boolean }[]) => Promise<{ id: string; doctorId: string; dayOfWeek: number; startTime: string; endTime: string; isActive: boolean }[]>;
      };
      print: {
        pdf: (
          base64: string,
          options?: { printDialog?: boolean; paper?: 'pos80' | 'A4' },
        ) => Promise<{ ok: boolean; error?: string }>;
        html: (
          html: string,
          options?: { printDialog?: boolean; paper?: 'pos80' | 'A4'; needPrinter?: boolean },
        ) => Promise<{ ok: boolean; error?: string }>;
        captureHtml: (
          html: string,
          options?: { width?: number; height?: number },
        ) => Promise<{ ok: boolean; base64?: string; error?: string }>;
      };
      ai: {
        test: (input?: { apiKey?: string }) => Promise<{ ok: boolean; error?: string }>;
        suggestPrescription: (
          input: {
            diagnosis?: string;
            age?: string;
            sex?: string;
            currentText?: string;
            patientName?: string;
            medicines?: Array<{
              name: string;
              dosage?: string;
              duration?: string;
              instructions?: string;
            }>;
          },
          onDelta?: (delta: string) => void,
        ) => Promise<{ ok: boolean; html?: string; error?: string }>;
        summarizePatient: (
          input: {
            patientName?: string;
            visits: Array<{ date?: string; diagnosis?: string; advice?: string }>;
          },
          onDelta?: (delta: string) => void,
        ) => Promise<{ ok: boolean; summary?: string; error?: string }>;
        interpretLabReport: (
          input: {
            testName: string;
            specimen?: string;
            patientAge?: string;
            rows: Array<{ name: string; value: string; unit: string; range: string; flag: string }>;
          },
          onDelta?: (delta: string) => void,
        ) => Promise<{ ok: boolean; html?: string; error?: string }>;
      };
      mcp: {
        callTool: (name: string, args?: Record<string, unknown>) => Promise<any>;
        askAssistant: (
          query: string,
          userContext: {
            userId: string;
            role: string;
            name?: string;
            history?: Array<{ sender: string; text: string; data?: any }>;
          },
        ) => Promise<{ reply: string; toolUsed: string; data?: any; error?: string }>;
      };
      whatsapp: {
        status: () => Promise<{ enabled: boolean; configured: boolean; displayNumber: string }>;
        embeddedConfig: () => Promise<{ configured: boolean; appId: string; configId: string }>;
        embeddedExchange: (input: {
          code: string;
          phoneNumberId?: string | null;
          wabaId?: string | null;
        }) => Promise<{
          success: boolean;
          token?: string;
          phoneNumberId?: string;
          displayNumber?: string;
          wabaId?: string;
          error?: string;
        }>;
        test: () => Promise<{ ok: boolean; name?: string; phone?: string; error?: string }>;
        campaign: (input: {
          text: string;
          phones: string[];
          imageBase64?: string;
          imageMime?: string;
          imageName?: string;
        }) => Promise<{ sent: number; failed: number; skipped: number; errors: string[] }>;
        sendMessage: (input: { phone?: string; text: string }) => Promise<{ success: boolean; error?: string }>;
      };
      settings: {
        get: () => Promise<{ serverMode: 'local' | 'lan-server' | 'lan-client'; clientApiUrl: string; lanPort: number; clinicName: string; clinicAddress: string; clinicPhone: string; clinicLogo?: string; setupDone: boolean; databaseMode?: 'local' | 'online'; clinicalApiUrl?: string; schemaId?: string; aiEnabled?: boolean; groqApiKey?: string; groqModel?: string; whatsappEnabled?: boolean; whatsappToken?: string; whatsappPhoneNumberId?: string; whatsappDisplayNumber?: string; tokenSlipContrast?: string }>;
        save: (patch: unknown) => Promise<{ serverMode: 'local' | 'lan-server' | 'lan-client'; clientApiUrl: string; lanPort: number; clinicName: string; clinicAddress: string; clinicPhone: string; clinicLogo?: string; setupDone: boolean; databaseMode?: 'local' | 'online'; clinicalApiUrl?: string; schemaId?: string; aiEnabled?: boolean; groqApiKey?: string; groqModel?: string; whatsappEnabled?: boolean; whatsappToken?: string; whatsappPhoneNumberId?: string; whatsappDisplayNumber?: string; tokenSlipContrast?: string }>;
        relaunch: () => Promise<void>;
        lanIp: () => Promise<string>;
        testConnection: (url: string) => Promise<boolean>;
        scan: () => Promise<{ ip: string; port: number; name: string }[]>;
        onServerFound: (handler: (server: { ip: string; port: number; name: string }) => void) => () => void;
        onLanReconnected: (handler: (url: string) => void) => () => void;
        onSystemResumed: (handler: () => void) => () => void;
        onSyncRenumber: (
          handler: (info: { entity: 'Token' | 'Patient'; id: string; date?: string; oldNumber: string | number; newNumber: string | number }) => void,
        ) => () => void;
      };
      backup: {
        create: () => Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }>;
        restore: () => Promise<{ ok: boolean; canceled?: boolean; error?: string }>;
        migrateToCloud: () => Promise<{
          ok: boolean;
          error?: string;
          imported?: Record<string, number>;
          files?: { uploaded: number; skipped: number; failed: number };
        }>;
        migrateFromCloud: () => Promise<{
          ok: boolean;
          error?: string;
          imported?: Record<string, number>;
          files?: { uploaded: number; skipped: number; failed: number };
        }>;
        onMigrateProgress: (handler: (progress: { percent: number; label: string }) => void) => () => void;
        googleStatus: () => Promise<{
          connected: boolean;
          email: string;
          schedule: 'off' | 'daily' | 'weekly' | 'monthly';
          lastBackupAt: string | null;
          configured: boolean;
        }>;
        googleConnect: () => Promise<{ ok: boolean; email?: string; error?: string; canceled?: boolean }>;
        googleDisconnect: () => Promise<{
          connected: boolean;
          email: string;
          schedule: 'off' | 'daily' | 'weekly' | 'monthly';
          lastBackupAt: string | null;
          configured: boolean;
        }>;
        googleSchedule: (
          schedule: 'off' | 'daily' | 'weekly' | 'monthly',
        ) => Promise<{
          connected: boolean;
          email: string;
          schedule: 'off' | 'daily' | 'weekly' | 'monthly';
          lastBackupAt: string | null;
          configured: boolean;
        }>;
        googleBackupNow: () => Promise<{ ok: boolean; name?: string; error?: string }>;
        googleList: () => Promise<{ ok: boolean; files?: Array<{ id: string; name: string; size: number; createdTime: string }>; error?: string }>;
        googleRestore: (fileId: string) => Promise<{ ok: boolean; error?: string }>;
        onGoogleProgress: (handler: (progress: { percent: number; label: string }) => void) => () => void;
        cloudStatus: () => Promise<{
          enabled: boolean;
          schedule: 'off' | 'daily' | 'weekly';
          lastBackupAt: string | null;
          licenseKey: string | null;
          serverUrl: string;
        }>;
        cloudSchedule: (
          schedule: 'off' | 'daily' | 'weekly',
        ) => Promise<{
          enabled: boolean;
          schedule: 'off' | 'daily' | 'weekly';
          lastBackupAt: string | null;
          licenseKey: string | null;
          serverUrl: string;
        }>;
        cloudBackupNow: (notes?: string) => Promise<{ ok: boolean; data?: any; error?: string }>;
        cloudList: () => Promise<{
          ok: boolean;
          backups?: Array<{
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
          }>;
          error?: string;
        }>;
        cloudRestore: (backupId: string) => Promise<{ ok: boolean; error?: string }>;
        cloudDelete: (backupId: string) => Promise<{ ok: boolean; error?: string }>;
      };
      docs: {
        patient: {
          list: (patientId: string) => Promise<{ id: string; name: string; filePath: string; uploadedAt: string }[]>;
          upload: (patientId: string) => Promise<{ id: string; name: string }[]>;
          delete: (id: string) => Promise<void>;
          open: (id: string) => Promise<{ type: 'pdf' | 'image'; name: string; data: string } | null>;
          whatsapp: (id: string, phone?: string) => Promise<{ success: boolean; error?: string }>;
        };
        lab: {
          list: (labOrderId: string) => Promise<{ id: string; name: string; filePath: string; uploadedAt: string }[]>;
          upload: (labOrderId: string) => Promise<{ id: string; name: string }[]>;
          delete: (id: string) => Promise<void>;
          open: (id: string) => Promise<{ type: 'pdf' | 'image'; name: string; data: string } | null>;
        };
      };
      lab: {
        listByToken: (tokenId: string) => Promise<LabOrder[]>;
        listByPatient: (patientId: string) => Promise<LabOrder[]>;
        list: () => Promise<LabOrder[]>;
        get: (id: string) => Promise<LabOrder | null>;
        patients: () => Promise<{ id: string; firstName: string; lastName: string }[]>;
        create: (input: { patientId: string; orderedById: string; test: string; tokenId?: string; notes?: string }) => Promise<LabOrder>;
        updateStatus: (id: string, status: string) => Promise<LabOrder>;
        saveResult: (id: string, result: string) => Promise<LabOrder>;
        catalog: (includeInactive?: boolean) => Promise<LabCatalogItem[]>;
        saveCatalog: (input: { id?: string; key: string; name: string; price: number; specimen?: string | null; isActive?: boolean }) => Promise<LabCatalogItem>;
        deleteCatalog: (id: string) => Promise<{ ok: boolean } | void>;
        income: (dateFrom?: string, dateTo?: string) => Promise<LabIncomeReport>;
      };
      update: {
        check: () => Promise<'available' | 'latest' | 'error' | { error?: string }>;
        install: () => Promise<void>;
        onAvailable?: (handler: (version?: string) => void) => () => void;
        onProgress: (handler: (progress: number | {
          percent: number;
          transferred?: number;
          total?: number;
          bytesPerSecond?: number;
          phase?: string;
          label?: string;
        }) => void) => () => void;
        onReady: (handler: () => void) => () => void;
        onError?: (handler: (err: string) => void) => () => void;
        getVersion: () => Promise<string>;
      };
      auth: {
        login: (email: string, password: string) => Promise<{ id: string; name: string; email: string; role: string; avatar: string; token?: string } | { blocked: true; error?: string } | null>;
        directory: () => Promise<Array<{ id: string; name: string; email: string; role: string; avatar: string | null }>>;
        changePassword: (userId: string, current: string, next: string) => Promise<{ ok: boolean; error?: string }>;
        updateAvatar: (userId: string, avatar: string | null) => Promise<{ ok: boolean; avatar: string | null }>;
      };
      search: {
        global: (query: string, role?: string) => Promise<GlobalSearchResult>;
      };
      sync: {
        status: () => Promise<{
          state: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
          lastSyncTime: number | null;
          peerUrl: string | null;
          peerName?: string;
          message?: string;
          recordsSyncedLastTime?: number;
          progress?: { percent: number; label: string };
        }>;
        trigger: (customPeerUrl?: string) => Promise<{ ok: boolean; recordsSynced?: number; error?: string }>;
        resolvePeer: () => Promise<string | null>;
        onStatusChange?: (callback: (status: {
          state: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
          lastSyncTime: number | null;
          peerUrl: string | null;
          peerName?: string;
          message?: string;
          recordsSyncedLastTime?: number;
          progress?: { percent: number; label: string };
        }) => void) => () => void;
        onDataChanged?: (callback: (data: { entity: string; action: string }) => void) => () => void;
      };
      recycleBin: {
        list: () => Promise<Array<{
          id: string;
          entityType: 'patient' | 'appointment' | 'invoice' | 'medicine';
          title: string;
          subtitle: string;
          deletedAt: string;
          createdAt: string;
        }>>;
        restore: (entityType: string, id: string) => Promise<{ ok: boolean }>;
        purge: (entityType: string, id: string) => Promise<{ ok: boolean }>;
      };
    };
  }
}

export {};