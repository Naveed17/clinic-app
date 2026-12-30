import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import LocalHospitalOutlinedIcon from '@mui/icons-material/LocalHospitalOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import MoneyOffOutlinedIcon from '@mui/icons-material/MoneyOffOutlined';
import ConfirmationNumberOutlinedIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography,
} from '@mui/material';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { DateRangePickerField } from '@/components/DateRangePickerField';
import { alpha, useTheme } from '@mui/material/styles';
import { useMemo, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useDebounce } from '@/hooks/useDebounce';
import { FetchingBar, StatCardsSkeleton, TableRowsSkeleton } from '@/components/LoadingUI';
import {
  chipSx,
  SearchField,
  tableSx,
  TablePager,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from '@/components/TableUI';
import { summarizeTests, testFeeHeld, testTokenNumber, type TestsReport } from '@shared/clinicTests';
import { DoctorAvatar } from '@/components/DoctorAvatar';
import { useLicense } from '@/features/auth/LicenseModulesContext';
import { TestsByNameCard, TestsReportTable } from '@/features/tests/TestsReportTables';
import { useTestsQuery } from '@/features/tests/testsApi';
import { reportsService } from '@/services/reports.service';
import type { OpdDailyReport } from '@/types/report';
import type { TokenPerson } from '@/types/token';
import { OpdReportPrint } from '@/features/reports/OpdReportPrint';
import type { OpdPrintSection } from '@/features/reports/OpdReportPdf';

const selectMenuProps = {
  PaperProps: {
    sx: {
      borderRadius: 1,
      boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
      mt: 0.5,
      '& .MuiList-root': {
        py: 0.5,
      },
      '& .MuiMenuItem-root': {
        borderRadius: 0.5,
        mx: 0.5,
        my: 0.25,
        fontSize: 13,
      },
    },
  },
};

const invoiceStatusConfig: Record<string, { label: string; color: 'default' | 'warning' | 'info' | 'success' | 'error' }> = {
  DRAFT: { label: 'Draft', color: 'default' },
  ISSUED: { label: 'Issued', color: 'info' },
  PARTIALLY_PAID: { label: 'Partial', color: 'warning' },
  PAID: { label: 'Paid', color: 'success' },
  REFUNDED: { label: 'Refunded', color: 'error' },
  VOID: { label: 'Void', color: 'error' },
};

const feeStatusConfig: Record<string, { label: string; color: 'warning' | 'success' | 'default' | 'info' }> = {
  WAITING: { label: 'Waiting', color: 'warning' },
  IN_PROGRESS: { label: 'In Progress', color: 'info' },
  DONE: { label: 'Done', color: 'success' },
  SKIPPED: { label: 'Skipped', color: 'default' },
};

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getYesterdayYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toYmd(d);
}

function getThisWeekRange(): [string, string] {
  const now = new Date();
  const day = now.getDay();
  const diff = now.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(now);
  monday.setDate(diff);
  return [toYmd(monday), toYmd(now)];
}

function getThisMonthRange(): [string, string] {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  return [toYmd(first), toYmd(now)];
}

type DatePresetKey = 'today' | 'yesterday' | 'week' | 'month';

function getPresetRange(preset: DatePresetKey): [string, string] {
  if (preset === 'today') return [todayYmd(), todayYmd()];
  if (preset === 'yesterday') return [getYesterdayYmd(), getYesterdayYmd()];
  if (preset === 'week') return getThisWeekRange();
  return getThisMonthRange();
}

function getActiveDatePreset(from: string, to: string): DatePresetKey | 'custom' {
  const t = todayYmd();
  if (from === t && to === t) return 'today';
  const y = getYesterdayYmd();
  if (from === y && to === y) return 'yesterday';
  const [wFrom, wTo] = getThisWeekRange();
  if (from === wFrom && to === wTo) return 'week';
  const [mFrom, mTo] = getThisMonthRange();
  if (from === mFrom && to === mTo) return 'month';
  return 'custom';
}

function money(value: number): string {
  return `Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value) || 0)}`;
}

function doctorLabel(doctor: Pick<TokenPerson, 'firstName' | 'lastName'>): string {
  return `${doctor.firstName} ${doctor.lastName}`.trim();
}

function DoctorCell({
  name,
  avatar,
  size = 32,
}: {
  name: string;
  avatar?: string | null;
  size?: number;
}): React.JSX.Element {
  const display = name === '—' ? 'Doctor' : name;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      <DoctorAvatar src={avatar} name={display.startsWith('Dr.') ? display : `Dr. ${display}`} size={size} />
      <Typography fontSize={13} fontWeight={600} noWrap>{name}</Typography>
    </Box>
  );
}

function formatShortYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function formatInvoiceWhen(iso: string): string {
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

type ReportTab = 'invoices' | 'fees' | 'tests';

function exportToCsv<T extends object>(filename: string, rows: T[], headers: { key: string; label: string }[]) {
  if (!rows || rows.length === 0) return;
  const headerLine = headers.map(h => `"${h.label.replace(/"/g, '""')}"`).join(',');
  const dataLines = rows.map(r =>
    headers.map(h => `"${String((r as Record<string, unknown>)[h.key] ?? '').replace(/"/g, '""')}"`).join(',')
  );
  const csvContent = '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function OpdReportsPage(): React.JSX.Element {
  const theme = useTheme();
  const navigate = useNavigate();
  const [dateFrom, setDateFrom] = useState(todayYmd);
  const [dateTo, setDateTo] = useState(todayYmd);
  const [doctorId, setDoctorId] = useState('');
  const [tab, setTab] = useState<ReportTab>('invoices');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [feeTypeFilter, setFeeTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const [rowsPerPage] = useState(10);
  const [isPageChanging, setIsPageChanging] = useState(false);
  const [preview, setPreview] = useState<{ report: OpdDailyReport; tests?: TestsReport; section: OpdPrintSection } | null>(null);

  // Remember which preset was clicked: on a Monday "This Week" and on the 1st "This Month" have the same
  // range as "Today", so matching by dates alone would always highlight "Today".
  const [chosenPreset, setChosenPreset] = useState<DatePresetKey | null>('today');
  const activePreset = useMemo(() => {
    if (chosenPreset) {
      const [from, to] = getPresetRange(chosenPreset);
      if (from === dateFrom && to === dateTo) return chosenPreset;
    }
    return getActiveDatePreset(dateFrom, dateTo);
  }, [chosenPreset, dateFrom, dateTo]);

  const handlePageChange = (newPage: number) => {
    setIsPageChanging(true);
    setPage(newPage);
    setTimeout(() => setIsPageChanging(false), 250);
  };

  useEffect(() => {
    setPage(0);
  }, [dateFrom, dateTo, doctorId, tab, debouncedSearch, feeTypeFilter, statusFilter]);

  const detailFrom = '/opd-reports';

  const doctors = useQuery<TokenPerson[]>({
    queryKey: ['token-doctors'],
    queryFn: () => window.clinic.tokens.doctors(),
    staleTime: 60_000,
  });
  const doctorList = useMemo(() => doctors.data ?? [], [doctors.data]);
  const doctorById = useMemo(() => new Map(doctorList.map((doctor) => [doctor.id, doctor])), [doctorList]);
  const doctorByName = useMemo(() => {
    const map = new Map<string, TokenPerson>();
    for (const doctor of doctorList) map.set(doctorLabel(doctor), doctor);
    return map;
  }, [doctorList]);

  const isRange = dateFrom !== dateTo;

  const report = useQuery({
    queryKey: ['reports:opd', dateFrom, dateTo, doctorId],
    queryFn: () =>
      reportsService.opd({
        dateFrom,
        dateTo,
        ...(doctorId ? { doctorId } : {}),
      }),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const { can } = useLicense();
  const withTests = can('testTokens');
  const testsQuery = useTestsQuery('report.get', { dateFrom, dateTo, ...(doctorId ? { doctorId } : {}) }, withTests);
  const tests = withTests ? testsQuery.data : undefined;

  const data = report.data;
  const q = debouncedSearch.trim().toLowerCase();
  const activeStatus = statusFilter.trim().toUpperCase();

  const invoiceRows = useMemo(() => {
    const rows = data?.invoices.rows ?? [];
    return rows.filter((row) => {
      if (activeStatus !== 'ALL' && String(row.status || '').toUpperCase() !== activeStatus) return false;
      if (!q) return true;
      return `${row.invoiceNumber} ${row.patientName} ${row.doctors} ${row.status}`.toLowerCase().includes(q);
    });
  }, [data, q, activeStatus]);

  const feeRows = useMemo(() => {
    const rows = (data?.fees.rows ?? []).slice();
    rows.sort((a, b) => {
      const dDiff = String(b.date).localeCompare(String(a.date));
      if (dDiff !== 0) return dDiff;
      return Number(b.tokenNumber) - Number(a.tokenNumber);
    });
    return rows.filter((row) => {
      if (feeTypeFilter !== 'ALL' && row.feeType !== feeTypeFilter) return false;
      if (activeStatus !== 'ALL' && String(row.status || '').toUpperCase() !== activeStatus) return false;
      if (!q) return true;
      return `${row.tokenNumber} ${row.patientName} ${row.mrNumber ?? ''} ${row.doctorName} ${row.status}`.toLowerCase().includes(q);
    });
  }, [data, q, feeTypeFilter, activeStatus]);

  const testRows = useMemo(
    () => (tests?.rows ?? []).filter((t) => {
      const status = t.status === 'CANCELLED' ? 'CANCELLED' : t.refunded > 0 ? 'REFUNDED' : 'PAID';
      if (activeStatus !== 'ALL' && status !== activeStatus) return false;
      return !q || [testTokenNumber(t.tokenNumber), t.patient.name, t.patient.mrNumber, t.doctorName ?? '', t.source === 'OUTSIDE' ? 'outside' : '', ...t.items.map((i) => i.name)]
        .some((v) => v.toLowerCase().includes(q));
    }),
    [tests, q, activeStatus],
  );
  const testTotals = useMemo(() => summarizeTests(testRows), [testRows]);

  // What the parts shared by all sections say for the chosen one.
  const view = {
    invoices: {
      title: 'Invoices & Billing', icon: <ReceiptLongOutlinedIcon sx={{ fontSize: 19 }} />, count: invoiceRows.length, countLabel: 'Invoices',
      print: 'Print Invoices', search: 'Search invoice or patient...', one: 'Bills', none: 'No bills yet', ready: Boolean(data),
    },
    fees: {
      title: 'Doctor Fees (Tokens)', icon: <LocalHospitalOutlinedIcon sx={{ fontSize: 19 }} />, count: feeRows.length, countLabel: 'Tokens',
      print: 'Print Doctor Fees', search: 'Search token, patient or MR#...', one: 'Patients', none: 'No visits yet', ready: Boolean(data),
    },
    tests: {
      title: 'Tests', icon: <MonitorHeartOutlinedIcon sx={{ fontSize: 19 }} />, count: testRows.length, countLabel: 'Test tokens',
      print: 'Print Tests', search: 'Search token, patient or test...', one: 'Tokens', none: 'No tests yet', ready: Boolean(data && tests),
    },
  }[tab];
  // A full print must not leave the tests out without a word.
  const allReady = Boolean(data) && (!withTests || Boolean(tests));

  const paginatedInvoiceRows = useMemo(() => {
    return invoiceRows.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);
  }, [invoiceRows, page, rowsPerPage]);

  const paginatedTestRows = useMemo(() => testRows.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage), [testRows, page, rowsPerPage]);

  const paginatedFeeRows = useMemo(() => {
    return feeRows.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);
  }, [feeRows, page, rowsPerPage]);

  // Aggregate stats
  const overallPaid = data?.fees.paidCount ?? feeRows.filter((r) => r.feeType === 'PAID').length;
  const overallHalf = data?.fees.halfCount ?? feeRows.filter((r) => r.feeType === 'HALF').length;
  const overallDiscounted = data?.fees.discountedCount ?? feeRows.filter((r) => r.feeType === 'DISCOUNTED').length;
  const overallFree = data?.fees.freeCount ?? feeRows.filter((r) => r.feeType === 'FREE').length;

  // Totals for filtered rows
  const invoiceTotals = useMemo(() => {
    return invoiceRows.reduce(
      (acc, r) => {
        acc.total += Number(r.total) || 0;
        acc.paid += Number(r.amountPaid) || 0;
        acc.due += Number(r.outstanding) || 0;
        return acc;
      },
      { total: 0, paid: 0, due: 0 }
    );
  }, [invoiceRows]);

  const feeTotals = useMemo(() => {
    return feeRows.reduce(
      (acc, r) => {
        acc.fee += Number(r.consultationFee) || 0;
        acc.discount += Number(r.feeDiscount) || 0;
        acc.refunded += Number(r.feeRefunded) || 0;
        acc.net += Number(r.net) || 0;
        acc.unpaid += Number(r.unpaid) || 0;
        return acc;
      },
      { fee: 0, discount: 0, refunded: 0, net: 0, unpaid: 0 }
    );
  }, [feeRows]);

  // Collection efficiency
  const totalBilled = data?.invoices.billed ?? 0;
  const totalCollected = data?.invoices.collected ?? 0;
  const pharmacy = data?.invoices.pharmacy;
  // No bills in the period → no rate (show a dash, not 100%)
  const collectionRate: number | null = totalBilled > 0 ? Math.min(100, Math.round((totalCollected / totalBilled) * 100)) : null;

  // Preset handlers
  const handlePresetSelect = (preset: DatePresetKey) => {
    setChosenPreset(preset);
    if (preset === 'today') {
      const t = todayYmd();
      setDateFrom(t);
      setDateTo(t);
    } else if (preset === 'yesterday') {
      const y = getYesterdayYmd();
      setDateFrom(y);
      setDateTo(y);
    } else if (preset === 'week') {
      const [from, to] = getThisWeekRange();
      setDateFrom(from);
      setDateTo(to);
    } else if (preset === 'month') {
      const [from, to] = getThisMonthRange();
      setDateFrom(from);
      setDateTo(to);
    }
  };

  const handleExportCsv = () => {
    if (tab === 'invoices') {
      exportToCsv(
        `OPD_Invoices_${dateFrom}_${dateTo}`,
        invoiceRows,
        [
          { key: 'invoiceNumber', label: 'Invoice #' },
          { key: 'createdAt', label: 'Date/Time' },
          { key: 'patientName', label: 'Patient Name' },
          { key: 'doctors', label: 'Doctor' },
          { key: 'status', label: 'Status' },
          { key: 'total', label: 'Total (Rs)' },
          { key: 'amountPaid', label: 'Paid (Rs)' },
          { key: 'outstanding', label: 'Due (Rs)' },
          { key: 'refunded', label: 'Refunded (Rs)' },
        ]
      );
    } else if (tab === 'tests') {
      exportToCsv(
        `OPD_Tests_${dateFrom}_${dateTo}`,
        testRows.map((t) => ({
          token: testTokenNumber(t.tokenNumber),
          date: t.date,
          patient: t.patient.name,
          mrNumber: t.patient.mrNumber,
          tests: t.items.map((i) => i.name).join(' + '),
          source: t.source === 'OUTSIDE' ? 'Outside' : 'Clinic',
          doctor: t.doctorName ?? '',
          status: t.status === 'CANCELLED' ? 'Cancelled' : t.refunded > 0 ? 'Refunded' : 'Paid',
          method: t.method,
          fee: t.subtotal,
          discount: t.discount,
          refunded: t.refunded,
          received: testFeeHeld(t),
        })),
        [
          { key: 'token', label: 'Token #' },
          { key: 'date', label: 'Date' },
          { key: 'patient', label: 'Patient Name' },
          { key: 'mrNumber', label: 'MR Number' },
          { key: 'tests', label: 'Tests' },
          { key: 'source', label: 'Asked From' },
          { key: 'doctor', label: 'Doctor' },
          { key: 'status', label: 'Status' },
          { key: 'method', label: 'Paid By' },
          { key: 'fee', label: 'Fee (Rs)' },
          { key: 'discount', label: 'Discount (Rs)' },
          { key: 'refunded', label: 'Refunded (Rs)' },
          { key: 'received', label: 'Received (Rs)' },
        ]
      );
    } else {
      exportToCsv(
        `OPD_Doctor_Fees_${dateFrom}_${dateTo}`,
        feeRows,
        [
          { key: 'tokenNumber', label: 'Token #' },
          { key: 'date', label: 'Date' },
          { key: 'patientName', label: 'Patient Name' },
          { key: 'mrNumber', label: 'MR Number' },
          { key: 'doctorName', label: 'Doctor' },
          { key: 'feeType', label: 'Fee Type' },
          { key: 'status', label: 'Status' },
          { key: 'consultationFee', label: 'Consultation Fee (Rs)' },
          { key: 'feeDiscount', label: 'Discount (Rs)' },
          { key: 'feeRefunded', label: 'Refunded (Rs)' },
          { key: 'net', label: 'Net Payable (Rs)' },
          { key: 'received', label: 'Received (Rs)' },
          { key: 'unpaid', label: 'Unpaid (Rs)' },
        ]
      );
    }
  };

  const hasActiveFilters = search || statusFilter !== 'ALL' || feeTypeFilter !== 'ALL' || doctorId;

  const handleResetFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setFeeTypeFilter('ALL');
    setDoctorId('');
  };

  const cardColors = (color: string) => ({ color, bg: alpha(color, 0.08), borderColor: alpha(color, 0.25) });
  const summaryCards = tab === 'tests'
    ? [
      {
        label: 'Test Tokens',
        value: String(tests?.count ?? 0),
        subText: `${tests?.outside ?? 0} outside · ${(tests?.count ?? 0) - (tests?.outside ?? 0)} doctors here`,
        badge: `${tests?.cancelled ?? 0} cancelled`,
        icon: <MonitorHeartOutlinedIcon fontSize="medium" />,
        ...cardColors(theme.palette.primary.main),
      },
      {
        label: 'Test Fees',
        value: money(tests?.billed ?? 0),
        subText: 'Before discount and refunds',
        badge: 'Billed',
        icon: <AssessmentOutlinedIcon fontSize="medium" />,
        ...cardColors(theme.palette.info.main),
      },
      {
        label: 'Discount & Refunds',
        value: money((tests?.discount ?? 0) + (tests?.refunded ?? 0)),
        subText: `${money(tests?.discount ?? 0)} off · ${money(tests?.refunded ?? 0)} back`,
        badge: 'Relief',
        icon: <UndoOutlinedIcon fontSize="medium" />,
        ...cardColors(theme.palette.warning.main),
      },
      {
        label: 'Received',
        value: money(tests?.received ?? 0),
        subText: 'What stays with the clinic',
        badge: 'Net',
        icon: <AccountBalanceWalletOutlinedIcon fontSize="medium" />,
        ...cardColors(theme.palette.success.main),
      },
    ]
    : tab === 'invoices'
    ? [
      {
        label: 'Total Invoices',
        value: String(data?.invoices.count ?? 0),
        subText: `${data?.invoices.rows.filter(r => r.status === 'PAID').length ?? 0} Paid · ${data?.invoices.rows.filter(r => r.status === 'PARTIALLY_PAID').length ?? 0} Partial`,
        badge: `${data?.invoices.count ?? 0} bills`,
        icon: <ReceiptLongOutlinedIcon fontSize="medium" />,
        color: theme.palette.primary.main,
        bg: alpha(theme.palette.primary.main, 0.08),
        borderColor: alpha(theme.palette.primary.main, 0.25),
      },
      {
        label: 'Gross Billed',
        value: money(data?.invoices.billed ?? 0),
        subText: 'Total invoiced volume',
        badge: 'Total Revenue',
        icon: <AssessmentOutlinedIcon fontSize="medium" />,
        color: theme.palette.info.main,
        bg: alpha(theme.palette.info.main, 0.08),
        borderColor: alpha(theme.palette.info.main, 0.25),
      },
      {
        label: 'Collected Revenue',
        value: money(data?.invoices.collected ?? 0),
        subText: pharmacy?.count
          ? `Pharmacy ${money(pharmacy.collected)} · Other ${money(totalCollected - pharmacy.collected)}`
          : collectionRate === null ? 'Recovery rate: —' : `Recovery rate: ${collectionRate}%`,
        badge: collectionRate === null ? 'No bills yet' : `${collectionRate}% Collected`,
        icon: <AccountBalanceWalletOutlinedIcon fontSize="medium" />,
        color: theme.palette.success.main,
        bg: alpha(theme.palette.success.main, 0.08),
        borderColor: alpha(theme.palette.success.main, 0.25),
      },
      {
        label: 'Outstanding Due',
        value: money(data?.invoices.outstanding ?? 0),
        subText: `${data?.invoices.rows.filter(r => r.outstanding > 0).length ?? 0} pending payment`,
        badge: 'Unsettled',
        icon: <UndoOutlinedIcon fontSize="medium" />,
        color: theme.palette.warning.main,
        bg: alpha(theme.palette.warning.main, 0.08),
        borderColor: alpha(theme.palette.warning.main, 0.25),
      },
    ]
    : [
      {
        label: 'Total OPD Tokens',
        value: String(data?.fees.count ?? 0),
        subText: `${overallPaid} Paid · ${overallHalf} Half · ${overallFree} Free`,
        badge: `${data?.fees.count ?? 0} checkups`,
        icon: <ConfirmationNumberOutlinedIcon fontSize="medium" />,
        color: theme.palette.primary.main,
        bg: alpha(theme.palette.primary.main, 0.08),
        borderColor: alpha(theme.palette.primary.main, 0.25),
      },
      {
        label: 'Gross Consultation',
        value: money(data?.fees.collected ?? 0),
        subText: `From ${data?.fees.count ?? 0} OPD checkups`,
        badge: 'Gross Fees',
        icon: <LocalHospitalOutlinedIcon fontSize="medium" />,
        color: theme.palette.info.main,
        bg: alpha(theme.palette.info.main, 0.08),
        borderColor: alpha(theme.palette.info.main, 0.25),
      },
      {
        label: 'Discounts & Relief',
        value: money(data?.fees.discounted ?? 0),
        subText: `${overallDiscounted} discounted checkups`,
        badge: 'Waivers',
        icon: <PaymentsOutlinedIcon fontSize="medium" />,
        color: theme.palette.warning.main,
        bg: alpha(theme.palette.warning.main, 0.08),
        borderColor: alpha(theme.palette.warning.main, 0.25),
      },
      {
        label: 'Net Doctor Settlement',
        value: money(data?.fees.net ?? 0),
        subText:
          (data?.fees.unpaid ?? 0) > 0
            ? `${money(data?.fees.received ?? 0)} received so far`
            : 'Net payable after relief & refunds',
        badge: 'Net Settlement',
        icon: <AccountBalanceWalletOutlinedIcon fontSize="medium" />,
        color: theme.palette.success.main,
        bg: alpha(theme.palette.success.main, 0.08),
        borderColor: alpha(theme.palette.success.main, 0.25),
      },
      {
        label: 'Unpaid Fees',
        value: money(data?.fees.unpaid ?? 0),
        subText:
          (data?.fees.unpaidCount ?? 0) > 0
            ? `${data?.fees.unpaidCount} visit${data?.fees.unpaidCount === 1 ? '' : 's'} on pay later`
            : 'All consultation fees received',
        badge: 'Dues',
        icon: <MoneyOffOutlinedIcon fontSize="medium" />,
        color: (data?.fees.unpaid ?? 0) > 0 ? theme.palette.error.main : theme.palette.success.main,
        bg: alpha((data?.fees.unpaid ?? 0) > 0 ? theme.palette.error.main : theme.palette.success.main, 0.08),
        borderColor: alpha((data?.fees.unpaid ?? 0) > 0 ? theme.palette.error.main : theme.palette.success.main, 0.25),
      },
    ];

  function handlePrint(section: OpdPrintSection): void {
    if (!data) return;
    setPreview({ report: data, tests, section });
  }

  // ── Look & feel (shared with the Dashboard cards) ──
  const isDark = theme.palette.mode === 'dark';
  const cardSx = {
    borderRadius: '24px',
    border: '1px solid',
    borderColor: 'divider',
    bgcolor: 'background.paper',
    boxShadow: isDark ? 'none' : `0 4px 20px ${alpha(theme.palette.common.black, 0.03)}`,
  } as const;
  // White field used for Date range and Doctor on the green banner
  const fieldDarkBg = `color-mix(in srgb, ${theme.palette.primary.main} 14%, ${theme.palette.background.paper} 86%)`;
  const bannerFieldSx = {
    height: 44,
    borderRadius: '12px',
    // Dark mode: same surface as the cards (slight green tint), not the near-black input colour
    bgcolor: isDark ? `${fieldDarkBg} !important` : 'background.paper',
    backdropFilter: 'none',
    '& .MuiSelect-select, & .MuiOutlinedInput-input': { bgcolor: 'transparent !important' },
    boxShadow: `0 4px 14px ${alpha(theme.palette.common.black, 0.12)}`,
    transition: 'box-shadow 0.15s',
    '&:hover': { boxShadow: `0 6px 18px ${alpha(theme.palette.common.black, 0.18)}` },
    '&.Mui-focused': { boxShadow: `0 0 0 3px ${alpha(theme.palette.common.white, 0.45)}` },
  } as const;
  const roundBtnSx = {
    width: 30,
    height: 30,
    border: '1px solid',
    borderColor: 'divider',
    color: 'text.secondary',
  } as const;
  const squareBtnSx = {
    width: 40,
    height: 40,
    borderRadius: '12px',
    border: '1px solid',
    borderColor: 'divider',
    color: 'text.primary',
    '&:hover': { color: 'primary.main', borderColor: alpha(theme.palette.primary.main, 0.4), bgcolor: alpha(theme.palette.primary.main, 0.06) },
  } as const;
  const selectedDoctor = doctorId ? doctorById.get(doctorId) : undefined;
  const selectedDoctorRow = doctorId ? data?.fees.byDoctor.find((row) => row.doctorId === doctorId) : undefined;
  function stepDoctor(direction: 1 | -1): void {
    if (doctorList.length === 0) return;
    // Cycle: All Doctors → each doctor → back to All Doctors
    const ids = ['', ...doctorList.map((doctor) => doctor.id)];
    const current = Math.max(0, ids.indexOf(doctorId));
    setDoctorId(ids[(current + direction + ids.length) % ids.length]);
  }
  const donutTrack = alpha(theme.palette.text.primary, isDark ? 0.12 : 0.07);
  const feeLegend = [
    { label: 'Paid', count: overallPaid, color: theme.palette.primary.main },
    { label: 'Discount', count: overallDiscounted, color: theme.palette.info.main },
    { label: 'Half', count: overallHalf, color: theme.palette.warning.main },
    { label: 'Free', count: overallFree, color: theme.palette.success.main },
  ];
  // Invoices tab: how many bills in the period are paid, partial, unpaid or refunded/void (counts only)
  const invoiceStatusLegend = (() => {
    const counts = { paid: 0, partial: 0, unpaid: 0, closed: 0 };
    for (const row of data?.invoices.rows ?? []) {
      const status = String(row.status || '').toUpperCase();
      if (status === 'PAID') counts.paid += 1;
      else if (status === 'PARTIALLY_PAID') counts.partial += 1;
      else if (status === 'REFUNDED' || status === 'VOID') counts.closed += 1;
      else counts.unpaid += 1;
    }
    return [
      { label: 'Paid', count: counts.paid, color: theme.palette.success.main },
      { label: 'Partial', count: counts.partial, color: theme.palette.warning.main },
      { label: 'Unpaid', count: counts.unpaid, color: theme.palette.error.main },
      { label: 'Refunded / Void', count: counts.closed, color: theme.palette.text.disabled },
    ];
  })();
  const testLegend = [
    { label: 'From outside', count: tests?.outside ?? 0, color: theme.palette.primary.main },
    { label: 'Doctors here', count: (tests?.count ?? 0) - (tests?.outside ?? 0), color: theme.palette.info.main },
    { label: 'Cancelled', count: tests?.cancelled ?? 0, color: theme.palette.text.disabled },
  ];
  const donutItems = tab === 'tests' ? testLegend : tab === 'invoices' ? invoiceStatusLegend : feeLegend;
  const donutTotal = tab === 'tests' ? (tests?.rows.length ?? 0) : tab === 'invoices' ? (data?.invoices.rows.length ?? 0) : (data?.fees.count ?? 0);
  const donutBackground = (() => {
    if (donutTotal <= 0) return `conic-gradient(${donutTrack} 0 100%)`;
    let start = 0;
    const stops = donutItems.map((item) => {
      const end = start + (item.count / donutTotal) * 100;
      const stop = `${item.color} ${start}% ${end}%`;
      start = end;
      return stop;
    });
    if (start < 100) stops.push(`${donutTrack} ${start}% 100%`);
    return `conic-gradient(${stops.join(', ')})`;
  })();
  const donutLegend = donutItems.map((item) => ({ label: item.label, value: String(item.count), color: item.color }));
  const sectionTabSx = {
    position: 'relative' as const,
    zIndex: 1,
    minHeight: 0,
    pl: 0.75,
    pr: 2.5,
    py: 0.75,
    borderRadius: 99,
    fontSize: 14,
    fontWeight: 700,
    textTransform: 'none' as const,
    color: 'text.secondary',
    alignItems: 'flex-start',
    '&.Mui-selected': { fontWeight: 800, color: 'text.primary' },
  };
  const sectionTabs = [
    {
      value: 'invoices' as const,
      label: 'Invoices & Billing',
      hint: 'Bills, payments and dues',
      count: invoiceRows.length,
      icon: <ReceiptLongOutlinedIcon sx={{ fontSize: 18 }} />,
    },
    {
      value: 'fees' as const,
      label: 'Doctor Fees (Tokens)',
      hint: 'Consultation fees and doctor settlement',
      count: feeRows.length,
      icon: <LocalHospitalOutlinedIcon sx={{ fontSize: 18 }} />,
    },
    ...(withTests
      ? [{
        value: 'tests' as const,
        label: 'Tests',
        hint: 'ECG, ultrasound and others',
        count: testRows.length,
        icon: <MonitorHeartOutlinedIcon sx={{ fontSize: 18 }} />,
      }]
      : []),
  ];
  const datePresets: { key: 'today' | 'yesterday' | 'week' | 'month'; label: string }[] = [
    { key: 'today', label: 'Today' },
    { key: 'yesterday', label: 'Yesterday' },
    { key: 'week', label: 'This Week' },
    { key: 'month', label: 'This Month' },
  ];
  const periodLabel = isRange
    ? `${formatShortYmd(dateFrom)} – ${formatShortYmd(dateTo)}`
    : (() => {
      const [y, m, d] = dateFrom.split('-').map(Number);
      return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    })();

  return (
    <>
      <Stack spacing={2.5} sx={{ pb: 3, minWidth: 0 }}>
        {/* ── Header banner: title + filters (Dashboard-style gradient with rings) ── */}
        <Paper
          elevation={0}
          sx={{
            p: { xs: 2.25, md: 2.75 },
            borderRadius: '24px',
            border: 'none',
            background: `linear-gradient(135deg, ${theme.palette.primary.dark} 0%, ${theme.palette.primary.main} 55%, ${theme.palette.primary.light} 100%)`,
            color: 'common.white',
            position: 'relative',
            overflow: 'hidden',
            boxShadow: `0 12px 32px ${alpha(theme.palette.primary.main, isDark ? 0.18 : 0.28)}`,
          }}
        >
          {/* Decorative rings */}
          <Box sx={{ position: 'absolute', left: -70, bottom: -120, width: 220, height: 220, borderRadius: '50%', border: `2px solid ${alpha(theme.palette.common.white, 0.14)}`, pointerEvents: 'none' }} />
          <Box sx={{ position: 'absolute', right: -50, top: -110, width: 280, height: 280, borderRadius: '50%', border: `2px solid ${alpha(theme.palette.common.white, 0.18)}`, pointerEvents: 'none' }} />
          <Box sx={{ position: 'absolute', right: 70, top: -170, width: 360, height: 360, borderRadius: '50%', border: `2px solid ${alpha(theme.palette.common.white, 0.1)}`, pointerEvents: 'none' }} />
          <Box sx={{ position: 'absolute', right: '38%', bottom: -60, width: 120, height: 120, borderRadius: '50%', bgcolor: alpha(theme.palette.common.white, 0.06), pointerEvents: 'none' }} />

          <Box
            sx={{
              position: 'relative',
              zIndex: 1,
              display: 'flex',
              flexDirection: { xs: 'column', lg: 'row' },
              alignItems: { xs: 'flex-start', lg: 'center' },
              justifyContent: 'space-between',
              gap: 2.25,
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                <Box sx={{ width: 30, height: 30, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.common.white, 0.2) }}>
                  <AssessmentOutlinedIcon sx={{ fontSize: 18 }} />
                </Box>
                <Typography variant="caption" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9 }}>
                  Daily Settlement & Financial Audit
                </Typography>
              </Stack>
              <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em', lineHeight: 1.15 }}>
                OPD Reports
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5, opacity: 0.9, fontWeight: 600 }}>
                {periodLabel}
              </Typography>
            </Box>

            <Stack direction="column" alignItems={{ xs: 'flex-start', lg: 'flex-end' }} spacing={1.25} sx={{ flexShrink: 0, maxWidth: '100%' }}>
              {/* Presets — MUI Tabs with a sliding white pill */}
              <Tabs
                value={activePreset === 'custom' ? false : activePreset}
                onChange={(_e, next: 'today' | 'yesterday' | 'week' | 'month') => handlePresetSelect(next)}
                aria-label="Date presets"
                sx={{
                  minHeight: 0,
                  p: '4px',
                  borderRadius: 99,
                  bgcolor: isDark ? fieldDarkBg : alpha(theme.palette.common.white, 0.16),
                  border: `1px solid ${isDark ? theme.palette.divider : alpha(theme.palette.common.white, 0.22)}`,
                  '& .MuiTabs-indicator': {
                    height: '100%',
                    borderRadius: 99,
                    bgcolor: isDark ? 'primary.main' : 'common.white',
                    boxShadow: `0 2px 8px ${alpha(theme.palette.common.black, 0.15)}`,
                    zIndex: 0,
                    transition: 'all 300ms cubic-bezier(0.4, 0, 0.2, 1)',
                  },
                }}
              >
                {datePresets.map((preset) => (
                  <Tab
                    key={preset.key}
                    value={preset.key}
                    label={preset.label}
                    disableRipple
                    sx={{
                      position: 'relative',
                      zIndex: 1,
                      minHeight: 0,
                      minWidth: 0,
                      px: 1.75,
                      py: 0.7,
                      borderRadius: 99,
                      fontSize: 13,
                      fontWeight: 600,
                      lineHeight: 1.6,
                      textTransform: 'none',
                      color: isDark ? 'text.secondary' : 'common.white',
                      transition: 'color 250ms',
                      '&:hover': { bgcolor: alpha(theme.palette.common.white, isDark ? 0.05 : 0.1), color: isDark ? 'text.primary' : undefined },
                      '&.Mui-selected': { color: isDark ? 'primary.contrastText' : 'primary.dark', fontWeight: 800 },
                    }}
                  />
                ))}
              </Tabs>

              <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap>
                {/* Date + doctor — two matching white fields (label inside, same height) */}
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    flexWrap: 'wrap',
                    color: 'text.primary',
                    // Date range field: same shape as the doctor field
                    '& .MuiTextField-root': { minWidth: 230, width: 230 },
                    '& .MuiTextField-root .MuiOutlinedInput-root': {
                      ...bannerFieldSx,
                      pr: 1.25,
                      // The shared field is read-only, which the theme paints grey; keep it white like the doctor field
                      '&.Mui-readOnly, &.Mui-readOnly:hover': {
                        backgroundColor: `${isDark ? fieldDarkBg : theme.palette.background.paper} !important`,
                        boxShadow: `0 4px 14px ${alpha(theme.palette.common.black, 0.12)} !important`,
                      },
                    },
                    '& .MuiTextField-root .MuiOutlinedInput-input.MuiInputBase-readOnly, & .MuiTextField-root .MuiOutlinedInput-input': {
                      color: 'text.primary',
                      WebkitTextFillColor: theme.palette.text.primary,
                    },
                    '& .MuiTextField-root .MuiOutlinedInput-input': {
                      pt: '19px',
                      pb: '5px',
                      pl: 1.75,
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    },
                    '& .MuiTextField-root .MuiInputLabel-root': {
                      transform: 'translate(14px, 6px) scale(1)',
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: 'text.secondary',
                    },
                    '& .MuiTextField-root .MuiOutlinedInput-notchedOutline': { border: 'none' },
                    '& .MuiTextField-root .MuiOutlinedInput-notchedOutline legend': { display: 'none' },
                  }}
                >
                  <LocalizationProvider dateAdapter={AdapterDateFns}>
                    <DateRangePickerField
                      dateFrom={dateFrom}
                      dateTo={dateTo}
                      onChange={(from, to) => {
                        setDateFrom(from);
                        setDateTo(to);
                      }}
                    />
                  </LocalizationProvider>

                  <Select
                    size="small"
                    value={doctorId}
                    displayEmpty
                    onChange={(e) => setDoctorId(String(e.target.value))}
                    inputProps={{ 'aria-label': 'Doctor' }}
                    MenuProps={selectMenuProps}
                    sx={{
                      ...bannerFieldSx,
                      minWidth: 210,
                      '& .MuiOutlinedInput-notchedOutline': { border: 'none' },
                      '& .MuiSelect-select': { display: 'flex', alignItems: 'center', py: 0, pl: 1.75, height: '100% !important' },
                    }}
                    renderValue={(value) => {
                      const doctor = value ? doctorById.get(String(value)) : undefined;
                      return (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                          <Box sx={{ minWidth: 0, lineHeight: 1.15 }}>
                            <Typography fontSize={10.5} color="text.secondary" fontWeight={600} sx={{ lineHeight: 1.2 }}>
                              Doctor
                            </Typography>
                            <Typography fontSize={13} fontWeight={700} noWrap sx={{ lineHeight: 1.25 }}>
                              {doctor ? doctorLabel(doctor) : 'All Doctors'}
                            </Typography>
                          </Box>
                        </Box>
                      );
                    }}
                  >
                    <MenuItem value="">
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                        <Box sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.14), color: 'primary.main' }}>
                          <LocalHospitalOutlinedIcon sx={{ fontSize: 15 }} />
                        </Box>
                        <Typography fontSize={13}>All Doctors</Typography>
                      </Box>
                    </MenuItem>
                    {doctorList.map((doctor) => (
                      <MenuItem key={doctor.id} value={doctor.id}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                          <DoctorAvatar src={doctor.avatar} name={doctorLabel(doctor)} size={26} />
                          <Typography fontSize={13}>{doctorLabel(doctor)}</Typography>
                        </Box>
                      </MenuItem>
                    ))}
                  </Select>
                </Box>

                <Button
                  variant="outlined"
                  disabled={!view.ready || view.count === 0}
                  startIcon={<FileDownloadOutlinedIcon />}
                  onClick={handleExportCsv}
                  sx={{
                    borderRadius: 999,
                    fontWeight: 700,
                    px: 2,
                    height: 42,
                    textTransform: 'none',
                    color: isDark ? 'text.primary' : 'common.white',
                    bgcolor: isDark ? fieldDarkBg : 'transparent',
                    borderColor: isDark ? theme.palette.divider : alpha(theme.palette.common.white, 0.6),
                    '&:hover': { borderColor: isDark ? alpha(theme.palette.primary.main, 0.5) : 'common.white', bgcolor: isDark ? fieldDarkBg : alpha(theme.palette.common.white, 0.12) },
                    '&.Mui-disabled': { color: alpha(theme.palette.common.white, isDark ? 0.35 : 0.55), borderColor: isDark ? theme.palette.divider : alpha(theme.palette.common.white, 0.3), bgcolor: isDark ? fieldDarkBg : 'transparent' },
                  }}
                >
                  Export CSV
                </Button>
                <Button
                  variant="contained"
                  disabled={!allReady}
                  startIcon={<PrintOutlinedIcon />}
                  onClick={() => handlePrint('all')}
                  sx={{
                    borderRadius: 999,
                    fontWeight: 800,
                    px: 2.5,
                    height: 42,
                    textTransform: 'none',
                    bgcolor: isDark ? fieldDarkBg : 'common.white',
                    color: isDark ? 'primary.light' : 'primary.dark',
                    boxShadow: `0 6px 16px ${alpha(theme.palette.common.black, 0.15)}`,
                    '&:hover': { bgcolor: isDark ? fieldDarkBg : alpha(theme.palette.common.white, 0.9), boxShadow: isDark ? `0 0 0 2px ${alpha(theme.palette.primary.main, 0.5)}` : undefined },
                    '&.Mui-disabled': { bgcolor: isDark ? fieldDarkBg : alpha(theme.palette.common.white, 0.35), color: alpha(theme.palette.common.white, isDark ? 0.35 : 0.7) },
                  }}
                >
                  Print all
                </Button>
              </Stack>
            </Stack>
          </Box>
        </Paper>

        {/* ── Section switcher: changes the cards, the doctor summary and the table below ── */}
        <Paper
          elevation={0}
          sx={{
            ...cardSx,
            borderRadius: 99,
            p: 0.75,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1.5,
            flexWrap: 'wrap',
          }}
        >
          <Tabs
            value={tab}
            onChange={(_e, next: ReportTab) => {
              setTab(next);
              setSearch('');
              setStatusFilter('ALL');
              setFeeTypeFilter('ALL');
            }}
            aria-label="Report section"
            sx={{
              bgcolor: alpha(theme.palette.text.primary, isDark ? 0.08 : 0.05),
              borderRadius: 99,
              p: '4px',
              minHeight: 0,
              '& .MuiTabs-indicator': {
                height: '100%',
                borderRadius: 99,
                bgcolor: 'background.paper',
                boxShadow: theme.shadows[3],
                zIndex: 0,
                transition: 'all 300ms cubic-bezier(0.4, 0, 0.2, 1)',
              },
            }}
          >
            {sectionTabs.map((section) => {
              const selected = tab === section.value;
              return (
                <Tab
                  key={section.value}
                  value={section.value}
                  disableRipple
                  sx={sectionTabSx}
                  label={
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <Box
                        sx={{
                          width: 34,
                          height: 34,
                          borderRadius: '50%',
                          display: 'grid',
                          placeItems: 'center',
                          flexShrink: 0,
                          color: selected ? 'common.white' : 'text.secondary',
                          background: selected
                            ? `linear-gradient(135deg, ${theme.palette.primary.dark} 0%, ${theme.palette.primary.main} 100%)`
                            : alpha(theme.palette.text.primary, 0.06),
                          transition: 'background 250ms, color 250ms',
                        }}
                      >
                        {section.icon}
                      </Box>
                      <Box sx={{ textAlign: 'left' }}>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                          <span>{section.label}</span>
                          <Chip
                            label={String(section.count)}
                            size="small"
                            color={selected ? 'primary' : 'default'}
                            sx={{ fontWeight: 700, height: 20, fontSize: 11, borderRadius: 99 }}
                          />
                        </Stack>
                        <Typography component="span" sx={{ display: 'block', fontSize: 11, fontWeight: 500, color: 'text.secondary', lineHeight: 1.3 }}>
                          {section.hint}
                        </Typography>
                      </Box>
                    </Stack>
                  }
                />
              );
            })}
          </Tabs>
          <Typography fontSize={12} color="text.secondary" sx={{ px: 1.5, display: { xs: 'none', [withTests ? 'xl' : 'md']: 'block' } }}>
            Cards, summary and table below follow this selection
          </Typography>
        </Paper>

        {/* ── Cards row: Doctor card · Donut card · KPI cards ── */}
        {report.isLoading || (tab === 'tests' && testsQuery.isLoading) ? (
          <StatCardsSkeleton count={summaryCards.length} />
        ) : (
          <Box
            sx={{
              display: 'grid',
              gap: 2,
              gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', lg: '250px 320px minmax(0, 1fr)' },
              alignItems: 'stretch',
            }}
          >
            {/* Doctor card (reference card 1) */}
            <Paper elevation={0} sx={{ ...cardSx, p: 2, display: 'flex', flexDirection: 'column' }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Box>
                  <Typography fontWeight={800} fontSize={15}>Doctor</Typography>
                  <Typography fontSize={11.5} color="text.secondary">
                    {doctorId ? 'Settlement for one doctor' : `${doctorList.length} doctors`}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5}>
                  <IconButton size="small" aria-label="Previous doctor" onClick={() => stepDoctor(-1)} disabled={doctorList.length === 0} sx={roundBtnSx}>
                    <ChevronLeftIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" aria-label="Next doctor" onClick={() => stepDoctor(1)} disabled={doctorList.length === 0} sx={roundBtnSx}>
                    <ChevronRightIcon fontSize="small" />
                  </IconButton>
                </Stack>
              </Stack>

              <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', py: 2 }}>
                {selectedDoctor ? (
                  <Box sx={{ p: '4px', borderRadius: '50%', border: '3px solid', borderColor: alpha(theme.palette.primary.main, 0.35) }}>
                    <DoctorAvatar src={selectedDoctor.avatar} name={doctorLabel(selectedDoctor)} size={92} />
                  </Box>
                ) : (
                  <Box sx={{ display: 'flex', justifyContent: 'center', '& > *:not(:first-of-type)': { ml: -1.5 } }}>
                    {doctorList.slice(0, 3).map((doctor) => (
                      <Box key={doctor.id} sx={{ borderRadius: '50%', border: '3px solid', borderColor: 'background.paper', bgcolor: 'background.paper' }}>
                        <DoctorAvatar src={doctor.avatar} name={doctorLabel(doctor)} size={doctorList.length === 1 ? 92 : 60} />
                      </Box>
                    ))}
                    {doctorList.length === 0 ? (
                      <Box sx={{ width: 92, height: 92, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.1), color: 'primary.main' }}>
                        <LocalHospitalOutlinedIcon sx={{ fontSize: 40 }} />
                      </Box>
                    ) : null}
                  </Box>
                )}
                <Typography fontWeight={800} fontSize={16} sx={{ mt: 1.5, maxWidth: '100%' }} noWrap>
                  {selectedDoctor ? `Dr. ${doctorLabel(selectedDoctor).replace(/^Dr\.?\s*/i, '')}` : 'All Doctors'}
                </Typography>
                <Typography fontSize={12} color="text.secondary">
                  {tab === 'tests' && selectedDoctor
                    ? `${tests?.count ?? 0} test tokens · Received ${money(tests?.received ?? 0)}`
                    : selectedDoctorRow
                    ? `${selectedDoctorRow.tokens} tokens · Net ${money(selectedDoctorRow.net)}`
                    : 'Use the arrows to pick a doctor'}
                </Typography>
              </Box>

              <Stack direction="row" spacing={1} justifyContent="center">
                <Tooltip title="Print all">
                  <span>
                    <IconButton aria-label="Print all" onClick={() => handlePrint('all')} disabled={!allReady} sx={squareBtnSx}>
                      <PrintOutlinedIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Export CSV">
                  <span>
                    <IconButton
                      aria-label="Export CSV"
                      onClick={handleExportCsv}
                      disabled={!view.ready || view.count === 0}
                      sx={squareBtnSx}
                    >
                      <FileDownloadOutlinedIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Show all doctors">
                  <span>
                    <IconButton aria-label="Show all doctors" onClick={() => setDoctorId('')} disabled={!doctorId} sx={squareBtnSx}>
                      <RestartAltOutlinedIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            </Paper>

            {/* Donut card (reference card 3) */}
            <Paper elevation={0} sx={{ ...cardSx, p: 2, display: 'flex', flexDirection: 'column' }}>
              <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontWeight={800} fontSize={15} noWrap>
                    {tab === 'tests' ? 'Who Asked for the Test' : tab === 'invoices' ? 'Bill Status' : 'OPD Checkup Distribution'}
                  </Typography>
                  <Typography fontSize={11.5} color="text.secondary" noWrap>
                    {tab === 'tests'
                      ? `Received: ${money(tests?.received ?? 0)}`
                      : tab === 'invoices'
                      ? `Collected: ${money(totalCollected)} of ${money(totalBilled)}`
                      : `${data?.fees.byDoctor.length ?? 0} Active Doctors · Net: ${money(data?.fees.net ?? 0)}`}
                  </Typography>
                </Box>
                <Tooltip title={view.print}>
                  <span>
                    <IconButton
                      size="small"
                      aria-label={view.print}
                      onClick={() => handlePrint(tab)}
                      disabled={!view.ready}
                      sx={roundBtnSx}
                    >
                      <PrintOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>

              <Box sx={{ display: 'grid', placeItems: 'center', py: 1.75 }}>
                <Box
                  role="img"
                  aria-label={`${donutTotal} ${view.one.toLowerCase()}`}
                  sx={{ width: 150, height: 150, borderRadius: '50%', background: donutBackground, display: 'grid', placeItems: 'center' }}
                >
                  <Box sx={{ width: 112, height: 112, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                    <Box>
                      <Typography fontWeight={900} fontSize={30} sx={{ lineHeight: 1, letterSpacing: '-0.03em', color: donutTotal > 0 ? 'text.primary' : 'text.disabled' }}>
                        {donutTotal}
                      </Typography>
                      <Typography fontSize={11} color="text.secondary" fontWeight={600} sx={{ mt: 0.4 }}>
                        {donutTotal > 0 ? view.one : view.none}
                      </Typography>
                    </Box>
                  </Box>
                </Box>
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${donutLegend.length}, minmax(0, 1fr))`, gap: 1.25, mt: 'auto' }}>
                {donutLegend.map((item) => (
                  <Box key={item.label} sx={{ minWidth: 0 }}>
                    <Typography fontWeight={900} fontSize={donutLegend.length > 2 ? 15 : 14} noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {item.value}
                    </Typography>
                    <Box sx={{ height: 5, borderRadius: 99, bgcolor: item.color, my: 0.6 }} />
                    <Typography fontSize={11} color="text.secondary" fontWeight={600} sx={{ lineHeight: 1.25 }}>
                      {item.label}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Paper>

            {/* KPI cards */}
            <Box
              sx={{
                display: 'grid',
                gap: 2,
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                gridColumn: { md: '1 / -1', lg: 'auto' },
              }}
            >
              {summaryCards.map((card, index) => (
                <Paper
                  key={card.label}
                  elevation={0}
                  sx={{
                    ...cardSx,
                    p: 1.75,
                    borderLeft: '4px solid',
                    borderLeftColor: card.color,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gridColumn: { sm: summaryCards.length % 2 === 1 && index === summaryCards.length - 1 ? '1 / -1' : 'auto' },
                    transition: 'transform 0.2s, box-shadow 0.2s',
                    '&:hover': {
                      transform: 'translateY(-2px)',
                      boxShadow: isDark ? 'none' : `0 8px 24px ${alpha(theme.palette.common.black, 0.06)}`,
                    },
                  }}
                >
                  <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography fontWeight={800} fontSize={13.5} noWrap>{card.label}</Typography>
                      <Typography fontSize={11.5} color="text.secondary" noWrap>{card.subText}</Typography>
                    </Box>
                    <Box
                      sx={{
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        flexShrink: 0,
                        display: 'grid',
                        placeItems: 'center',
                        color: card.color,
                        bgcolor: alpha(card.color, isDark ? 0.18 : 0.1),
                        '& svg': { fontSize: 18 },
                      }}
                    >
                      {card.icon}
                    </Box>
                  </Stack>
                  <Stack direction="row" alignItems="flex-end" justifyContent="space-between" spacing={1} sx={{ mt: 'auto', pt: 1.25 }}>
                    <Typography fontWeight={900} sx={{ fontSize: 22, lineHeight: 1.1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                      {card.value}
                    </Typography>
                    <Chip
                      label={card.badge}
                      size="small"
                      sx={{ height: 20, fontSize: 10.5, fontWeight: 700, borderRadius: 99, flexShrink: 0, maxWidth: '50%', color: card.color, bgcolor: alpha(card.color, isDark ? 0.18 : 0.1) }}
                    />
                  </Stack>
                </Paper>
              ))}
            </Box>
          </Box>
        )}

        {/* Doctor Settlement Cards / Table (When in Fees tab) */}
        {tab === 'fees' && (data?.fees.byDoctor.length ?? 0) > 0 ? (
          <Paper elevation={0} sx={{ ...cardSx, overflow: 'hidden' }}>
            <Box
              sx={{
                px: { xs: 2, md: 2.5 },
                py: 1.75,
                borderBottom: '1px solid',
                borderColor: 'divider',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1.5,
              }}
            >
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                <Box
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: '12px',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    color: 'common.white',
                    background: `linear-gradient(135deg, ${theme.palette.primary.dark} 0%, ${theme.palette.primary.main} 100%)`,
                    boxShadow: `0 6px 16px ${alpha(theme.palette.primary.main, 0.3)}`,
                  }}
                >
                  <AccountBalanceWalletOutlinedIcon sx={{ fontSize: 20 }} />
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontWeight={800} fontSize={15} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    Doctor Settlement Summary
                    <Chip label={`${data?.fees.byDoctor.length} Doctors`} size="small" color="primary" sx={{ fontWeight: 700, height: 20, fontSize: 10.5, borderRadius: 99 }} />
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Per-doctor consultation fee breakdown, discounts, waivers & net payable amount.
                  </Typography>
                </Box>
              </Stack>
              <Button
                size="small"
                variant="outlined"
                startIcon={<PrintOutlinedIcon />}
                onClick={() => handlePrint('fees')}
                sx={{ borderRadius: 999, fontWeight: 700, px: 2, textTransform: 'none' }}
              >
                Print Doctor Fees
              </Button>
            </Box>
            <Box sx={{ p: 2, overflowX: 'auto' }}>
              <Table sx={{ borderCollapse: 'separate', borderSpacing: '0 6px' }}>
                <TableHead sx={tableSx.head}>
                  <TableRow>
                    <TableCell sx={{ whiteSpace: 'nowrap', pl: 2 }}>Doctor</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Tokens</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Paid</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Discounted</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Half (50%)</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Free</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Billed</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Refunded</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Net Payable</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Received</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap', pr: 2 }}>Action</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data?.fees.byDoctor.map((row) => {
                    const docRows = feeRows.filter((r) => r.doctorId === row.doctorId);
                    const pCount = row.paidCount !== undefined ? row.paidCount : docRows.filter((r) => r.feeType === 'PAID').length;
                    const dCount = row.discountedCount !== undefined ? row.discountedCount : docRows.filter((r) => r.feeType === 'DISCOUNTED').length;
                    const hCount = row.halfCount !== undefined ? row.halfCount : docRows.filter((r) => r.feeType === 'HALF').length;
                    const fCount = row.freeCount !== undefined ? row.freeCount : docRows.filter((r) => r.feeType === 'FREE').length;
                    const isSelected = doctorId === row.doctorId;

                    return (
                      <TableRow
                        key={row.doctorId}
                        sx={{
                          ...tableSx.row,
                          '& td': { py: 1.5 },
                          bgcolor: isSelected ? (th) => alpha(th.palette.primary.main, 0.08) : undefined,
                        }}
                      >
                        <TableCell sx={{ whiteSpace: 'nowrap', pl: 2 }}>
                          <DoctorCell name={row.doctorName} avatar={doctorById.get(row.doctorId)?.avatar} />
                        </TableCell>
                        <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                          {/* Round mix ring around the token count: paid / discounted / half / free share */}
                          {(() => {
                            const segs = [
                              { n: pCount, c: theme.palette.primary.main },
                              { n: dCount, c: theme.palette.info.main },
                              { n: hCount, c: theme.palette.warning.main },
                              { n: fCount, c: theme.palette.success.main },
                            ];
                            const total = segs.reduce((s, x) => s + x.n, 0);
                            let acc = 0;
                            const ring =
                              total > 0
                                ? `conic-gradient(${segs
                                    .filter((x) => x.n > 0)
                                    .map((x) => {
                                      const from = (acc / total) * 360;
                                      acc += x.n;
                                      return `${x.c} ${from}deg ${(acc / total) * 360}deg`;
                                    })
                                    .join(', ')})`
                                : donutTrack;
                            return (
                              <Box sx={{ mx: 'auto', width: 38, height: 38, borderRadius: '50%', background: ring, display: 'grid', placeItems: 'center' }}>
                                <Box sx={{ width: 30, height: 30, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center' }}>
                                  <Typography fontWeight={800} fontSize={14} sx={{ fontVariantNumeric: 'tabular-nums' }}>{row.tokens}</Typography>
                                </Box>
                              </Box>
                            );
                          })()}
                        </TableCell>
                        {[
                          { n: pCount, c: theme.palette.primary.main },
                          { n: dCount, c: theme.palette.info.main },
                          { n: hCount, c: theme.palette.warning.main },
                          { n: fCount, c: theme.palette.success.main },
                        ].map((cnt, i) => (
                          <TableCell key={i} align="center" sx={{ whiteSpace: 'nowrap' }}>
                            <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
                              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: cnt.n > 0 ? cnt.c : donutTrack }} />
                              <Typography fontSize={14} fontWeight={cnt.n > 0 ? 800 : 500} color={cnt.n > 0 ? 'text.primary' : 'text.disabled'} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                {cnt.n}
                              </Typography>
                            </Box>
                          </TableCell>
                        ))}
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{money(row.collected)}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: row.refunded > 0 ? 'error.main' : 'text.disabled', fontWeight: row.refunded > 0 ? 700 : 400 }}>
                          {money(row.refunded)}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          <Typography fontWeight={900} color="success.main" fontSize={14.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(row.net)}</Typography>
                          {(row.unpaid ?? 0) > 0 && (
                            <Typography fontSize={11.5} fontWeight={700} color="error.main" sx={{ mt: 0.25 }}>
                              Unpaid {money(row.unpaid ?? 0)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>
                          {money(row.received ?? row.net)}
                        </TableCell>
                        <TableCell align="center" sx={{ whiteSpace: 'nowrap', pr: 2 }}>
                          <Button
                            size="small"
                            variant={isSelected ? 'contained' : 'outlined'}
                            onClick={() => setDoctorId(isSelected ? '' : row.doctorId)}
                            sx={{ borderRadius: 999, fontSize: 11.5, py: 0.4, px: 1.5, textTransform: 'none' }}
                          >
                            {isSelected ? 'Clear Filter' : 'Filter Doctor'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Box>
          </Paper>
        ) : null}

        {tab === 'tests' && tests && tests.byTest.length > 0 ? (
          <TestsByNameCard byTest={tests.byTest} sx={{ ...cardSx, overflow: 'hidden' }} />
        ) : null}

        {/* Main List & Table Paper */}
        <Paper
          elevation={0}
          sx={{
            ...cardSx,
            overflow: 'hidden',
            position: 'relative',
          }}
        >
          <FetchingBar show={(report.isFetching && !report.isLoading) || (tab === 'tests' && testsQuery.isFetching && !testsQuery.isLoading) || isPageChanging} />

          {/* Table Header Controls */}
          <Box
            sx={{
              px: { xs: 2, md: 2.5 },
              py: 1.75,
              borderBottom: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 2,
              flexWrap: 'wrap',
            }}
          >
            {/* Table title (section is chosen in the switcher above) */}
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
              <Box
                sx={{
                  width: 36,
                  height: 36,
                  borderRadius: '12px',
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                  color: 'primary.main',
                  bgcolor: alpha(theme.palette.primary.main, isDark ? 0.16 : 0.1),
                }}
              >
                {view.icon}
              </Box>
              <Typography fontWeight={800} fontSize={15} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                {view.title}
                <Chip
                  label={String(view.count)}
                  size="small"
                  color="primary"
                  sx={{ fontWeight: 700, height: 20, fontSize: 11, borderRadius: 99 }}
                />
              </Typography>
            </Stack>

            {/* Filters & Actions */}
            <Stack direction="row" alignItems="center" spacing={1.25} flexWrap="wrap" sx={{ ml: 'auto' }}>
              {tab === 'fees' && (
                <FormControl size="small" sx={{ minWidth: 140 }}>
                  <InputLabel id="fee-type-filter-label" sx={{ fontSize: 13 }}>Fee Type</InputLabel>
                  <Select
                    labelId="fee-type-filter-label"
                    label="Fee Type"
                    value={feeTypeFilter}
                    onChange={(e) => {
                      setFeeTypeFilter(String(e.target.value));
                      setPage(0);
                    }}
                    sx={{ borderRadius: '12px', fontSize: 13 }}
                    MenuProps={selectMenuProps}
                  >
                    <MenuItem value="ALL">All Fee Types</MenuItem>
                    <MenuItem value="PAID">Paid Visit</MenuItem>
                    <MenuItem value="DISCOUNTED">Discounted</MenuItem>
                    <MenuItem value="HALF">50% Discount</MenuItem>
                    <MenuItem value="FREE">Free Checkup</MenuItem>
                  </Select>
                </FormControl>
              )}

              <FormControl size="small" sx={{ minWidth: 130 }}>
                <InputLabel id="status-filter-label" sx={{ fontSize: 13 }}>Status</InputLabel>
                <Select
                  labelId="status-filter-label"
                  label="Status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(String(e.target.value));
                    setPage(0);
                  }}
                  sx={{ borderRadius: '12px', fontSize: 13 }}
                  MenuProps={selectMenuProps}
                >
                  <MenuItem value="ALL">All Status</MenuItem>
                  {tab === 'fees'
                    ? [
                      <MenuItem key="DONE" value="DONE">Done</MenuItem>,
                      <MenuItem key="WAITING" value="WAITING">Waiting</MenuItem>,
                      <MenuItem key="IN_PROGRESS" value="IN_PROGRESS">In Progress</MenuItem>,
                      <MenuItem key="SKIPPED" value="SKIPPED">Skipped</MenuItem>,
                    ]
                    : tab === 'tests'
                    ? [
                      <MenuItem key="PAID" value="PAID">Paid</MenuItem>,
                      <MenuItem key="REFUNDED" value="REFUNDED">Refunded</MenuItem>,
                      <MenuItem key="CANCELLED" value="CANCELLED">Cancelled</MenuItem>,
                    ]
                    : [
                      <MenuItem key="PAID" value="PAID">Paid</MenuItem>,
                      <MenuItem key="PARTIALLY_PAID" value="PARTIALLY_PAID">Partial</MenuItem>,
                      <MenuItem key="ISSUED" value="ISSUED">Issued</MenuItem>,
                      <MenuItem key="REFUNDED" value="REFUNDED">Refunded</MenuItem>,
                      <MenuItem key="VOID" value="VOID">Void</MenuItem>,
                    ]}
                </Select>
              </FormControl>

              <SearchField
                value={search}
                onChange={setSearch}
                placeholder={view.search}
                sx={{ width: { xs: '100%', sm: 240 }, '& .MuiOutlinedInput-root': { borderRadius: 99 } }}
              />

              {hasActiveFilters && (
                <Tooltip title="Reset all filters">
                  <IconButton size="small" onClick={handleResetFilters} sx={{ color: 'text.secondary', border: '1px solid', borderColor: 'divider' }}>
                    <RestartAltOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              <Button
                variant="contained"
                disabled={!view.ready || view.count === 0}
                startIcon={<PrintOutlinedIcon />}
                onClick={() => handlePrint(tab)}
                sx={{
                  borderRadius: 999,
                  fontWeight: 800,
                  px: 2.75,
                  height: 38,
                  flexShrink: 0,
                  textTransform: 'none',
                  boxShadow: (th) => `0 4px 14px ${alpha(th.palette.primary.main, 0.4)}`,
                }}
              >
                {view.print}
              </Button>
            </Stack>
          </Box>

          {report.isError ? (
            <Alert severity="error" sx={{ m: 2, borderRadius: '14px' }}>
              Unable to load OPD report. Please check your connection and retry.
            </Alert>
          ) : null}

          {testsQuery.error && withTests ? (
            <Alert severity="error" sx={{ m: 2, borderRadius: '14px' }}>The tests were not loaded: {testsQuery.error.message}</Alert>
          ) : null}

          {/* Table Container */}
          <Box sx={{ px: 2, py: 1.5, maxHeight: 'calc(100vh - 300px)', overflow: 'auto' }}>
            {tab === 'tests' ? (
              <TestsReportTable rows={paginatedTestRows} loading={testsQuery.isLoading} withDate={isRange} />
            ) : tab === 'invoices' ? (
              <Table stickyHeader sx={{ borderCollapse: 'separate', borderSpacing: '0 6px' }}>
                <TableHead sx={tableSx.head}>
                  <TableRow>
                    {isRange ? <TableCell sx={{ whiteSpace: 'nowrap' }}>Date</TableCell> : null}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Invoice #</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Patient</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Doctor</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Status</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Total</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Paid</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Due</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Action</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {report.isLoading ? (
                    <TableRowsSkeleton cols={isRange ? 9 : 8} />
                  ) : invoiceRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={isRange ? 9 : 8} sx={{ py: 8, textAlign: 'center' }}>
                        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                          <ReceiptLongOutlinedIcon sx={{ fontSize: 44, color: 'text.secondary', opacity: 0.5 }} />
                          <Typography fontWeight={700} fontSize={15} color="text.primary">
                            No invoices found for this period
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Try selecting "Today" or adjusting search & status filters.
                          </Typography>
                          {hasActiveFilters && (
                            <Button size="small" variant="outlined" onClick={handleResetFilters} sx={{ mt: 1, borderRadius: 999, px: 2, textTransform: 'none' }}>
                              Reset Filters
                            </Button>
                          )}
                        </Box>
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedInvoiceRows.map((row) => {
                      const cfg = invoiceStatusConfig[row.status] ?? { label: row.status, color: 'default' as const };
                      const hasDue = Number(row.outstanding) > 0;

                      return (
                        <TableRow
                          key={row.id}
                          hover
                          sx={{ ...tableSx.row, cursor: 'pointer' }}
                          onClick={() => navigate(`/opd-reports/invoices/${row.id}`, { state: { from: detailFrom } })}
                        >
                          {isRange ? (
                            <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>
                              {formatInvoiceWhen(row.createdAt)}
                            </TableCell>
                          ) : null}
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Typography fontSize={13} fontWeight={700} sx={{ fontFamily: 'monospace' }}>
                              {row.invoiceNumber}
                            </Typography>
                            {row.pharmacy ? <Typography fontSize={11.5} color="text.secondary">Pharmacy</Typography> : null}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                              <Avatar sx={{ width: 26, height: 26, fontSize: 12, bgcolor: alpha(theme.palette.primary.main, 0.2), color: 'primary.main', fontWeight: 700 }}>
                                {row.patientName?.charAt(0) || 'P'}
                              </Avatar>
                              <Typography fontSize={13.5} fontWeight={600}>
                                {row.patientName}
                              </Typography>
                            </Box>
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {row.doctors === '—' ? (
                              <Typography fontSize={13} color="text.secondary">—</Typography>
                            ) : (
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                                {row.doctors.split(', ').map((name) => (
                                  <DoctorCell key={name} name={name} avatar={doctorByName.get(name)?.avatar} size={26} />
                                ))}
                              </Box>
                            )}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Chip size="small" label={cfg.label} color={cfg.color} sx={{ ...chipSx, fontSize: 11 }} />
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                            {money(row.total)}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: 'success.main', fontWeight: 700 }}>
                            {money(row.amountPaid)}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <Typography
                              fontSize={13}
                              fontWeight={hasDue ? 800 : 500}
                              color={hasDue ? 'warning.main' : 'text.secondary'}
                            >
                              {money(row.outstanding)}
                            </Typography>
                          </TableCell>
                          <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                            <Tooltip title="View Invoice Details">
                              <IconButton size="small" sx={{ color: 'primary.main' }}>
                                <VisibilityOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            ) : (
              <Table stickyHeader sx={{ borderCollapse: 'separate', borderSpacing: '0 6px' }}>
                <TableHead sx={tableSx.head}>
                  <TableRow>
                    {isRange ? <TableCell sx={{ whiteSpace: 'nowrap' }}>Date</TableCell> : null}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Token #</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Patient & MR</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Doctor</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Fee Type</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>Status</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Consultation Fee</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Discount</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Refunded</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Net Payable</TableCell>
                    <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>Action</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {report.isLoading ? (
                    <TableRowsSkeleton cols={isRange ? 11 : 10} />
                  ) : feeRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={isRange ? 11 : 10} sx={{ py: 8, textAlign: 'center' }}>
                        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                          <LocalHospitalOutlinedIcon sx={{ fontSize: 44, color: 'text.secondary', opacity: 0.5 }} />
                          <Typography fontWeight={700} fontSize={15} color="text.primary">
                            No doctor fee records found for this period
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Try selecting "Today" or adjusting search & fee type filters.
                          </Typography>
                          {hasActiveFilters && (
                            <Button size="small" variant="outlined" onClick={handleResetFilters} sx={{ mt: 1, borderRadius: 999, px: 2, textTransform: 'none' }}>
                              Reset Filters
                            </Button>
                          )}
                        </Box>
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedFeeRows.map((row) => {
                      const cfg = feeStatusConfig[row.status] ?? { label: row.status, color: 'default' as const };

                      return (
                        <TableRow
                          key={row.id}
                          hover
                          sx={{ ...tableSx.row, cursor: 'pointer' }}
                          onClick={() => navigate(`/opd-reports/fees/${row.id}`, { state: { from: detailFrom } })}
                        >
                          {isRange ? (
                            <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>
                              {formatShortYmd(row.date)}
                            </TableCell>
                          ) : null}
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Chip
                              label={`#${String(row.tokenNumber).padStart(3, '0')}`}
                              size="small"
                              color="primary"
                              variant="filled"
                              sx={{ fontWeight: 800, fontFamily: 'monospace', fontSize: 12, borderRadius: '8px' }}
                            />
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                              <Typography fontSize={13.5} fontWeight={600}>
                                {row.patientName}
                              </Typography>
                              {row.mrNumber && (
                                <Typography fontSize={11} color="text.secondary" sx={{ fontFamily: 'monospace', letterSpacing: '0.04em' }}>
                                  MR #{row.mrNumber}
                                </Typography>
                              )}
                            </Box>
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <DoctorCell name={row.doctorName} avatar={doctorById.get(row.doctorId)?.avatar} />
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {row.feeType === 'FREE' ? (
                              <Chip label="Free Checkup" size="small" color="success" variant="filled" sx={{ fontWeight: 700, fontSize: 11 }} />
                            ) : row.feeType === 'HALF' ? (
                              <Chip label="50% Off" size="small" color="warning" variant="filled" sx={{ fontWeight: 700, fontSize: 11 }} />
                            ) : (row.feeType === 'DISCOUNTED' || (row.feeDiscount > 0 && row.feeDiscount < row.consultationFee)) && row.feeDiscount > 0 ? (
                              <Chip label={`Discount (${money(row.feeDiscount)})`} size="small" color="info" variant="filled" sx={{ fontWeight: 700, fontSize: 11 }} />
                            ) : (
                              <Chip label="Paid Visit" size="small" color="primary" variant="outlined" sx={{ fontWeight: 600, fontSize: 11 }} />
                            )}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Chip size="small" label={cfg.label} color={cfg.color} sx={{ ...chipSx, fontSize: 11 }} />
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(row.consultationFee)}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: row.feeDiscount > 0 ? 'warning.main' : 'text.secondary' }}>
                            {money(row.feeDiscount)}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: row.feeRefunded > 0 ? 'error.main' : 'text.secondary' }}>
                            {money(row.feeRefunded)}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <Typography fontWeight={800} color="success.main" fontSize={13.5}>
                              {money(row.net)}
                            </Typography>
                            {(row.unpaid ?? 0) > 0 && (
                              <Typography fontSize={11.5} fontWeight={700} color="error.main">
                                Unpaid {money(row.unpaid ?? 0)}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                            <Tooltip title="View Consultation Fee Details">
                              <IconButton size="small" sx={{ color: 'primary.main' }}>
                                <VisibilityOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            )}
          </Box>

          {/* Dynamic Table Footer Summary Bar */}
          {(view.count > 0) && (
            <Box
              sx={{
                px: 2.5,
                py: 1.5,
                borderTop: '1px solid',
                borderColor: 'divider',
                bgcolor: alpha(theme.palette.primary.main, isDark ? 0.06 : 0.035),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 2,
              }}
            >
              <Typography variant="caption" fontWeight={700} color="text.secondary">
                Filtered Total: {view.count} {view.countLabel}
              </Typography>

              {tab === 'tests' ? (
                <Stack direction="row" spacing={3} alignItems="center" flexWrap="wrap">
                  <Typography fontSize={13} color="text.secondary">
                    Fees: <strong style={{ color: theme.palette.text.primary }}>{money(testTotals.billed)}</strong>
                  </Typography>
                  <Typography fontSize={13} color="warning.main">
                    Discount & Refunds: <strong>{money(testTotals.discount + testTotals.refunded)}</strong>
                  </Typography>
                  <Typography fontSize={13} color="success.main">
                    Received: <strong>{money(testTotals.received)}</strong>
                  </Typography>
                </Stack>
              ) : tab === 'invoices' ? (
                <Stack direction="row" spacing={3} alignItems="center" flexWrap="wrap">
                  <Typography fontSize={13} color="text.secondary">
                    Total Billed: <strong style={{ color: theme.palette.text.primary }}>{money(invoiceTotals.total)}</strong>
                  </Typography>
                  <Typography fontSize={13} color="success.main">
                    Total Collected: <strong>{money(invoiceTotals.paid)}</strong>
                  </Typography>
                  <Typography fontSize={13} color={invoiceTotals.due > 0 ? 'warning.main' : 'text.secondary'}>
                    Total Due: <strong>{money(invoiceTotals.due)}</strong>
                  </Typography>
                </Stack>
              ) : (
                <Stack direction="row" spacing={3} alignItems="center" flexWrap="wrap">
                  <Typography fontSize={13} color="text.secondary">
                    Gross Fee: <strong style={{ color: theme.palette.text.primary }}>{money(feeTotals.fee)}</strong>
                  </Typography>
                  <Typography fontSize={13} color="warning.main">
                    Total Relief: <strong>{money(feeTotals.discount)}</strong>
                  </Typography>
                  <Typography fontSize={13} color="success.main">
                    Total Net: <strong>{money(feeTotals.net)}</strong>
                  </Typography>
                  {feeTotals.unpaid > 0 && (
                    <Typography fontSize={13} color="error.main">
                      Unpaid: <strong>{money(feeTotals.unpaid)}</strong>
                    </Typography>
                  )}
                </Stack>
              )}
            </Box>
          )}

          {/* Pagination */}
          {view.count > rowsPerPage ? (
            <Box sx={{ borderTop: '1px solid', borderColor: 'divider' }}>
              <TablePager
                page={page}
                rowsPerPage={rowsPerPage}
                total={view.count}
                onPageChange={handlePageChange}
              />
            </Box>
          ) : null}
        </Paper>
      </Stack>

      {/* Report Print Modal */}
      {preview ? (
        <OpdReportPrint
          report={preview.report}
          tests={preview.tests}
          section={preview.section}
          onClose={() => setPreview(null)}
        />
      ) : null}
    </>
  );
}
