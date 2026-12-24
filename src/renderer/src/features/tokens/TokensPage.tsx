import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import SkipNextOutlinedIcon from '@mui/icons-material/SkipNextOutlined';
import ConfirmationNumberOutlinedIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import HourglassEmptyOutlinedIcon from '@mui/icons-material/HourglassEmptyOutlined';
import DoneAllOutlinedIcon from '@mui/icons-material/DoneAllOutlined';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import {
  Alert,
  Autocomplete,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  Divider,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { LocalizationProvider, DatePicker } from '@mui/x-date-pickers';
import { alpha, darken, useTheme } from '@mui/material/styles';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useEffect, useState, useRef, useCallback } from 'react';
import { Document, Page, Text, View, StyleSheet, Font, Image } from '@react-pdf/renderer';
import { DEFAULT_CLINIC_LOGO, useClinicBrandLogo } from '@/utils/clinicBrandLogo';
import type { Token, TokenInput, TokenPerson, TokenStatus, PrescriptionInput, PrescriptionMedicine } from '@/types/token';
import { useAuth } from '@/features/auth/AuthContext';
import { showAppToast } from '@/components/AppToast';
import { FetchingBar, ListCardsSkeleton, StatCardsSkeleton } from '@/components/LoadingUI';
import { useLicense } from '@/features/auth/LicenseModulesContext';
import { appointmentsService } from '@/services/appointments.service';
import { doctorOfflineReason, slotSearchFrom } from '@/utils/appointmentSlot';
import { playNotificationSound } from '@/utils/sound';
import { useDebounce } from '@/hooks/useDebounce';
import { MedicineAutocomplete } from '@/components/MedicineAutocomplete';
import { PatientAutocomplete } from '@/components/PatientAutocomplete';
import {
  ConfirmDialog, FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx,
  dialogPaperProps, telInputDialogProps,
} from '@/components/DialogUI';
import { PdfBlobPreview } from '@/utils/PdfBlobPreview';
import { printTokenSlip } from '@/utils/printTokenSlip';
import { POS_PAPER, POS_RECEIPT, resolveTokenSlipShade } from '@shared/invoicePaper';
import { labResultPreview } from '@/features/lab/labReportPayload';
import { DoctorAvatar } from '@/components/DoctorAvatar';
import { TokenFeeFields } from '@/features/tokens/TokenFeeFields';
import { tokenFeeStatus, tokenNetFee } from '@shared/tokenFee';

const statusConfig: Record<string, { label: string; color: 'warning' | 'primary' | 'success' | 'default' | 'info' }> = {
  WAITING: { label: 'Waiting', color: 'warning' },
  IN_PROGRESS: { label: 'In Progress', color: 'primary' },
  DONE: { label: 'Done', color: 'success' },
  CALLED: { label: 'Called', color: 'primary' },
  CANCELLED: { label: 'Cancelled', color: 'default' },
  SKIPPED: { label: 'Skipped', color: 'default' },
};

const rupees = (n: number): string => `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(n)}`;

/** Fee still to be received; a cancelled token owes nothing. */
function tokenDue(token: Token): number {
  return token.status === 'CANCELLED' ? 0 : tokenFeeStatus(token).due;
}

function todayStr(): string {
  return new Date().toLocaleDateString('en-CA');
}

export function IssueTokenDialog({ open, onClose, date, defaultPatientId, defaultDoctorId, onSuccess }: {
  open: boolean;
  onClose: () => void;
  date: string;
  defaultPatientId?: string;
  defaultDoctorId?: string;
  onSuccess?: (token: Token) => void;
}) {
  const qc = useQueryClient();
  const { can } = useLicense();
  const showLabReason = can('labDashboard');
  const [patientId, setPatientId] = useState(defaultPatientId ?? '');
  const [doctorId, setDoctorId] = useState(defaultDoctorId ?? '');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [consultationFee, setConsultationFee] = useState('');
  const [feeDiscount, setFeeDiscount] = useState('');
  const [payLater, setPayLater] = useState(false);

  useEffect(() => {
    if (open) {
      setPatientId(defaultPatientId ?? '');
      setDoctorId(defaultDoctorId ?? '');
      setNotes('');
      setReason('');
      setConsultationFee('');
      setFeeDiscount('');
      setPayLater(false);
    }
  }, [open, defaultPatientId, defaultDoctorId]);

  const { data: doctors = [] } = useQuery<TokenPerson[]>({
    queryKey: ['token-doctors'],
    queryFn: () => window.clinic.tokens.doctors(),
    enabled: open,
    staleTime: 60_000,
  });

  const selectedDoctor = useMemo(
    () => doctors.find((d) => d.id === doctorId) ?? null,
    [doctors, doctorId],
  );

  useEffect(() => {
    if (!open || !selectedDoctor) return;
    if (reason === 'Free') {
      setConsultationFee('0');
      setFeeDiscount('');
      return;
    }
    setConsultationFee(String(Number(selectedDoctor.consultationFee ?? 0)));
    setFeeDiscount('');
  }, [open, selectedDoctor, reason]);
  const { data: weekVisits } = useQuery({
    queryKey: ['token-week-visits', patientId, doctorId, date],
    queryFn: () =>
      window.clinic.tokens.weekVisits(patientId, doctorId, date).catch(() => ({ count: 0 })),
    enabled: open && Boolean(patientId && doctorId && date),
  });
  const { data: tokenSchedule = [], isFetched: tokenScheduleFetched } = useQuery({
    queryKey: ['schedule', doctorId],
    queryFn: () => window.clinic.schedule.get(doctorId),
    enabled: open && Boolean(doctorId),
  });
  const offlineReason = doctorId && date && tokenScheduleFetched
    ? doctorOfflineReason(tokenSchedule, date)
    : null;

  const mutation = useMutation({
    mutationFn: async () => {
      const startsAt = slotSearchFrom(date);
      const endsAt = new Date(startsAt.getTime() + 15 * 60000);
      const fee = parseFloat(consultationFee) || 0;
      const discount = parseFloat(feeDiscount) || 0;
      const isHalf = fee > 0 && discount > 0 && Math.abs(discount - fee / 2) <= 1;
      const feeType = fee === 0 || discount >= fee ? 'FREE' : isHalf ? 'HALF' : discount > 0 ? 'DISCOUNTED' : 'PAID';
      await appointmentsService.ensureSameDay({
        patientId,
        providerId: doctorId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        reason: reason || null,
        notes: notes || null,
        recurrenceRule: null,
        feeType,
      });
      return window.clinic.tokens.create({
        patientId,
        doctorId,
        date,
        notes,
        reason,
        consultationFee: parseFloat(consultationFee) || 0,
        feeDiscount: parseFloat(feeDiscount) || 0,
        ...(payLater ? { feePaid: 0 } : {}),
      }) as Promise<Token>;
    },
    onSuccess: async (token: Token) => {
      playNotificationSound();
      await qc.invalidateQueries({ queryKey: ['tokens'] });
      await qc.invalidateQueries({ queryKey: ['appointments'] });
      setPatientId(''); setDoctorId(''); setNotes(''); setReason(''); setConsultationFee(''); setFeeDiscount(''); setPayLater(false);
      onClose();
      onSuccess?.(token);
    },
    onError: (err: any) => {
      showAppToast({
        type: 'error',
        message: err?.message || 'Failed to issue token. Please check doctor schedule or try again.',
      });
    },
    meta: { silent: true },
  });

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaperProps} {...telInputDialogProps}>
      <FormDialogTitle icon={<ConfirmationNumberOutlinedIcon />} title="Issue Token" subtitle="Create a queue token for a patient visit." />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {mutation.isError && (
            <Alert severity="error">
              {(mutation.error as Error)?.message || 'Failed to issue token.'}
            </Alert>
          )}
          {offlineReason && (
            <Alert severity="warning">{offlineReason}</Alert>
          )}
          <PatientAutocomplete
            value={patientId}
            onChange={(id) => setPatientId(id)}
            label="Patient"
          />
          <Autocomplete
            options={doctors}
            getOptionLabel={(d) => `Dr. ${d.firstName} ${d.lastName}`}
            value={selectedDoctor}
            onChange={(_, v) => setDoctorId(v?.id ?? '')}
            isOptionEqualToValue={(o, v) => o.id === v.id}
            renderOption={(props, option) => (
              <Box component="li" {...props} key={option.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <DoctorAvatar src={option.avatar} name={`Dr. ${option.firstName} ${option.lastName}`} size={32} />
                <Typography fontSize={13.5} fontWeight={600} sx={{ flex: 1 }} noWrap>
                  Dr. {option.firstName} {option.lastName}
                </Typography>
                <Typography fontSize={13} fontWeight={700} color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                  Rs. {new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(option.consultationFee) || 0)}
                </Typography>
              </Box>
            )}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Doctor"
                fullWidth
                InputProps={{
                  ...params.InputProps,
                  startAdornment: selectedDoctor ? (
                    <>
                      <DoctorAvatar
                        src={selectedDoctor.avatar}
                        name={`Dr. ${selectedDoctor.firstName} ${selectedDoctor.lastName}`}
                        size={24}
                        sx={{ ml: 0.5, mr: 0.5 }}
                      />
                      {params.InputProps.startAdornment}
                    </>
                  ) : params.InputProps.startAdornment,
                }}
              />
            )}
          />
          <Divider />
          <TokenFeeFields
            consultationFee={consultationFee}
            feeDiscount={feeDiscount}
            onFeeChange={setConsultationFee}
            onDiscountChange={setFeeDiscount}
            defaultDoctorFee={selectedDoctor?.consultationFee}
            priorVisitsThisWeek={weekVisits?.count ?? 0}
            disabled={!doctorId}
            payLater={payLater}
            onPayLaterChange={setPayLater}
          />
          <Divider />
          <FormControl fullWidth>
            <InputLabel>Reason (optional)</InputLabel>
            <Select
              label="Reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            >
              <MenuItem value="">— None —</MenuItem>
              <MenuItem value="Checkup">Checkup</MenuItem>
              <MenuItem value="Follow-up">Follow-up</MenuItem>
              <MenuItem value="Urgent">Urgent</MenuItem>
              <MenuItem value="Consultation">Consultation</MenuItem>
              {showLabReason && <MenuItem value="Lab Results">Lab Results</MenuItem>}
              <MenuItem value="Vaccination">Vaccination</MenuItem>
            </Select>
          </FormControl>
          <TextField
            label="Notes (optional)"
            fullWidth
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton
          disabled={!patientId || !doctorId || Boolean(offlineReason)}
          loading={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          Issue Token
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}

/** The fee amounts a refund or payment is based on. */
function FeeSummary({ rows, total }: { rows: [string, number][]; total: [string, number] }): React.JSX.Element {
  return (
    <Stack
      spacing={0.75}
      sx={{ px: 2, py: 1.5, borderRadius: 1, border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}
    >
      {rows.map(([label, value]) => (
        <Stack key={label} direction="row" justifyContent="space-between">
          <Typography fontSize={13.5} color="text.secondary">{label}</Typography>
          <Typography fontSize={13.5} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{rupees(value)}</Typography>
        </Stack>
      ))}
      <Stack direction="row" alignItems="baseline" justifyContent="space-between">
        <Typography fontSize={13.5} fontWeight={700}>{total[0]}</Typography>
        <Typography fontSize={20} fontWeight={800} color="primary.main" sx={{ lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>
          {rupees(total[1])}
        </Typography>
      </Stack>
    </Stack>
  );
}

function FeeRefundDialog({ token, onClose }: { token: Token; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { paid: remaining, due } = tokenFeeStatus(token);
  const [amount, setAmount] = useState(String(remaining));
  const [reason, setReason] = useState('');
  const value = parseFloat(amount);
  const refunded = Number(token.feeRefunded ?? 0);
  const discount = Number(token.feeDiscount ?? 0);
  const mutation = useMutation({
    mutationFn: () => window.clinic.tokens.refundFee(token.id, value, reason.trim()),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['tokens'] });
      onClose();
    },
    meta: { toast: 'Consultation fee refunded', errorToast: 'Failed to refund fee.' },
  });
  return (
    <Dialog open onClose={() => !mutation.isPending && onClose()} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        icon={<UndoOutlinedIcon />}
        title={`Refund fee — Token #${String(token.tokenNumber).padStart(3, '0')}`}
        subtitle={`Return consultation fee for ${[token.patient.firstName, token.patient.lastName].filter(Boolean).join(' ')}.`}
      />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {mutation.isError && (
            <Alert severity="error">{(mutation.error as Error)?.message || 'Failed to refund fee.'}</Alert>
          )}
          <FeeSummary
            rows={[
              ...(discount > 0 ? [['Discount', discount] as [string, number]] : []),
              ...(due > 0 ? [['Unpaid', due] as [string, number]] : []),
              ['Received', remaining + refunded],
              ...(refunded > 0 ? [['Already refunded', refunded] as [string, number]] : []),
            ]}
            total={['Can be refunded', remaining]}
          />
          <TextField
            label="Refund amount"
            type="number"
            fullWidth
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={!(value > 0 && value <= remaining)}
            helperText={value > remaining ? `Only ${rupees(remaining)} can be refunded.` : !(value > 0) ? 'Enter an amount above 0.' : undefined}
            slotProps={{
              htmlInput: { min: 0, max: remaining, step: 'any' },
              input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> },
            }}
          />
          <TextField
            label="Reason for refund (optional)"
            fullWidth
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton
          loading={mutation.isPending}
          disabled={!(value > 0 && value <= remaining)}
          onClick={() => mutation.mutate()}
        >
          Refund Fee
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}



/** Take an unpaid (pay later) consultation fee, in full or in part. */
function CollectFeeDialog({ token, onClose }: { token: Token; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { due, paid } = tokenFeeStatus(token);
  const [amount, setAmount] = useState(String(due));
  const value = parseFloat(amount);
  const valid = value > 0 && value <= due;
  const mutation = useMutation({
    mutationFn: () => window.clinic.tokens.collectFee(token.id, value),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['tokens'] }),
        qc.invalidateQueries({ queryKey: ['patient-ledger'] }),
      ]);
      onClose();
    },
    meta: { toast: 'Consultation fee received', errorToast: 'Could not record the payment.' },
  });
  return (
    <Dialog open onClose={() => !mutation.isPending && onClose()} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        icon={<PaymentsOutlinedIcon />}
        title={`Collect fee — Token #${String(token.tokenNumber).padStart(3, '0')}`}
        subtitle={`Receive the unpaid consultation fee from ${[token.patient.firstName, token.patient.lastName].filter(Boolean).join(' ')}.`}
      />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {mutation.isError && (
            <Alert severity="error">{(mutation.error as Error)?.message || 'Could not record the payment.'}</Alert>
          )}
          <FeeSummary rows={paid > 0 ? [['Already received', paid]] : []} total={['Unpaid', due]} />
          <TextField
            label="Amount received"
            type="number"
            fullWidth
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={!valid}
            helperText={value > due ? `Only ${rupees(due)} is due.` : !valid ? 'Enter an amount above 0.' : undefined}
            slotProps={{
              htmlInput: { min: 0, max: due, step: 'any' },
              input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> },
            }}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} disabled={!valid} onClick={() => mutation.mutate()}>
          Record payment
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}

const ts = StyleSheet.create({
  page: {
    backgroundColor: '#fff',
    color: POS_RECEIPT.ink,
    paddingTop: POS_PAPER.pdfPaddingTop,
    paddingBottom: POS_PAPER.pdfPaddingBottom,
    paddingLeft: POS_PAPER.pdfPaddingLeft,
    paddingRight: POS_PAPER.pdfPaddingRight,
    fontFamily: POS_PAPER.pdfFontFamily,
  },
  logo: { width: 36, height: 36, alignSelf: 'center', marginBottom: 6 },
  shopName: { fontSize: 14, fontWeight: 'bold', textAlign: 'center', marginBottom: 2, color: '#000' },
  shopSub: { fontSize: 10, textAlign: 'center', marginBottom: 1 },
  stars: { fontSize: 9, textAlign: 'center', color: '#000', marginVertical: 5 },
  title: { fontSize: 11, fontWeight: 'bold', textAlign: 'center', marginVertical: 2, letterSpacing: 1, color: '#000' },
  tokenBox: { borderWidth: 2, borderColor: '#000', marginVertical: 8, paddingVertical: 8, alignItems: 'center' },
  tokenLabel: { fontSize: 9, letterSpacing: 2, color: '#000', fontWeight: 'bold' },
  tokenNum: { fontSize: 48, fontWeight: 'bold', lineHeight: 1, letterSpacing: 3, color: '#000' },
  row: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  lbl: { fontSize: 10, color: '#000', fontWeight: 'bold', flexShrink: 0 },
  val: { fontSize: 10, textAlign: 'right', flex: 1, marginLeft: 8 },
  valDark: { fontSize: 10, color: '#000000', fontWeight: 'bold', textAlign: 'right', flex: 1, marginLeft: 8 },
  footer: { fontSize: 9, textAlign: 'center', marginTop: 10 },
  brand: { fontSize: 8, color: '#000', textAlign: 'center', marginTop: 8, fontWeight: 'bold', letterSpacing: 0.5 },
});

export function TokenSlipDocument({
  token,
  clinicName,
  clinicAddress,
  clinicPhone,
  logoSrc = DEFAULT_CLINIC_LOGO,
  contrast,
  tokenSlipContrast,
}: {
  token: Token;
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  logoSrc?: string;
  contrast?: string;
  tokenSlipContrast?: string;
}) {
  const storedContrast = typeof window !== 'undefined' ? localStorage.getItem('careflow_token_slip_contrast') : null;
  const shade = resolveTokenSlipShade(storedContrast || tokenSlipContrast || contrast || 'gray-900');
  const valStyle = {
    fontSize: 10,
    color: shade.hex,
    fontWeight: shade.pdfWeight,
    textAlign: 'right' as const,
    flex: 1,
    marginLeft: 8,
  };
  const subStyle = {
    fontSize: 10,
    textAlign: 'center' as const,
    color: shade.hex,
    fontWeight: shade.pdfWeight,
    marginBottom: 1,
  };
  const footerStyle = {
    fontSize: 9,
    color: shade.hex,
    fontWeight: shade.pdfWeight,
    textAlign: 'center' as const,
    marginTop: 2,
    marginBottom: 2,
  };
  const date = new Date(token.createdAt).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
  const time = new Date(token.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <Document>
      <Page size={[POS_PAPER.pdfPageWidth, POS_PAPER.pdfPageHeightToken]} style={ts.page} wrap={false}>
        <Image src={logoSrc} style={ts.logo} />
        <Text style={ts.shopName}>{clinicName || POS_RECEIPT.clinicFallback}</Text>
        {clinicAddress ? <Text style={subStyle}>{clinicAddress}</Text> : null}
        {clinicPhone ? <Text style={subStyle}>Tel: {clinicPhone}</Text> : null}
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        <Text style={ts.title}>PATIENT TOKEN SLIP</Text>
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        <View style={ts.tokenBox}>
          <Text style={ts.tokenLabel}>TOKEN NO.</Text>
          <Text style={ts.tokenNum}>{String(token.tokenNumber).padStart(3, '0')}</Text>
        </View>
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        {token.patient.mrNumber ? <View style={ts.row}><Text style={ts.lbl}>MR #</Text><Text style={valStyle}>{token.patient.mrNumber}</Text></View> : null}
        <View style={ts.row}><Text style={ts.lbl}>Patient</Text><Text style={valStyle}>{[token.patient.firstName, token.patient.lastName].filter(Boolean).join(' ')}</Text></View>
        {token.patient.age != null ? <View style={ts.row}><Text style={ts.lbl}>Age</Text><Text style={valStyle}>{String(token.patient.age)}</Text></View> : null}
        {token.patient.gender ? <View style={ts.row}><Text style={ts.lbl}>Gender</Text><Text style={valStyle}>{token.patient.gender}</Text></View> : null}
        {token.patient.weight != null && Number(token.patient.weight) > 0 ? (
          <View style={ts.row}><Text style={ts.lbl}>Weight</Text><Text style={valStyle}>{String(token.patient.weight)} kg</Text></View>
        ) : null}
        {token.patient.address ? (
          <View style={ts.row}><Text style={ts.lbl}>Address</Text><Text style={valStyle}>{token.patient.address}</Text></View>
        ) : null}
        <View style={ts.row}><Text style={ts.lbl}>Doctor</Text><Text style={valStyle}>Dr. {token.doctor.firstName} {token.doctor.lastName}</Text></View>
        {Number(token.consultationFee ?? 0) > 0 ? (
          <>
            <View style={ts.row}>
              <Text style={ts.lbl}>Fee</Text>
              <Text style={valStyle}>
                Rs. {new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(token.consultationFee))}
              </Text>
            </View>
            {Number(token.feeDiscount ?? 0) > 0 ? (
              <View style={ts.row}>
                <Text style={ts.lbl}>Discount</Text>
                <Text style={valStyle}>
                  - Rs. {new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(token.feeDiscount))}
                </Text>
              </View>
            ) : null}
            {Number(token.feeDiscount ?? 0) > 0 || Number(token.feeRefunded ?? 0) > 0 ? (
              <View style={ts.row}>
                <Text style={ts.lbl}>Payable</Text>
                <Text style={valStyle}>
                  Rs. {new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(tokenNetFee(token.consultationFee, token.feeDiscount, token.feeRefunded))}
                  {Number(token.feeRefunded ?? 0) > 0 ? ' (refunded)' : ''}
                </Text>
              </View>
            ) : null}
            {tokenDue(token) > 0 ? (
              <View style={ts.row}>
                <Text style={ts.lbl}>UNPAID</Text>
                <Text style={{ ...valStyle, fontWeight: 'bold' }}>{rupees(tokenDue(token))}</Text>
              </View>
            ) : null}
          </>
        ) : null}
        <View style={ts.row}><Text style={ts.lbl}>Date</Text><Text style={valStyle}>{date}</Text></View>
        <View style={ts.row}><Text style={ts.lbl}>Time</Text><Text style={valStyle}>{time}</Text></View>
        {token.notes ? <View style={ts.row}><Text style={ts.lbl}>Note</Text><Text style={valStyle}>{token.notes}</Text></View> : null}
        {token.reason ? <View style={ts.row}><Text style={ts.lbl}>Reason</Text><Text style={valStyle}>{token.reason}</Text></View> : null}
        <Text style={ts.stars}>{POS_RECEIPT.starLine}</Text>
        <View style={{ marginTop: 8, marginBottom: 2, alignItems: 'center' }}>
          <Text style={footerStyle}>Please wait for your token to be called.</Text>
          <Text style={footerStyle}>{POS_RECEIPT.thankYou}</Text>
        </View>
        <Text style={ts.brand}>{POS_RECEIPT.poweredBy}</Text>
      </Page>
    </Document>
  );
}

export function PrescriptionDialog({ token, onClose }: { token: Token; onClose: () => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { can } = useLicense();
  const showLab = can('labDashboard');
  const canOrderLab = showLab && user?.role !== 'receptionist';
  const emptyMed = (): PrescriptionMedicine => ({ name: '', dosage: '', duration: '', instructions: '' });
  const [diagnosis, setDiagnosis] = useState(token.prescription?.diagnosis ?? '');
  const [medicines, setMedicines] = useState<PrescriptionMedicine[]>(
    token.prescription?.medicines.length ? token.prescription.medicines : [emptyMed()]
  );
  const [tests, setTests] = useState<string[]>(token.prescription?.tests ?? []);
  const [testInput, setTestInput] = useState('');
  const [advice, setAdvice] = useState(token.prescription?.advice ?? '');
  const [labTest, setLabTest] = useState('');

  const { data: labOrders = [], refetch: refetchLabOrders } = useQuery<import('@/types/lab').LabOrder[]>({
    queryKey: ['lab-orders-token', token.id],
    queryFn: () => window.clinic.lab.listByToken(token.id),
    enabled: showLab,
  });

  const createLabOrderMutation = useMutation({
    mutationFn: (test: string) =>
      window.clinic.lab.create({ patientId: token.patientId, orderedById: token.doctorId, tokenId: token.id, test }),
    onSuccess: () => { void refetchLabOrders(); setLabTest(''); },
    meta: { toast: 'Lab order created' },
  });

  const mutation = useMutation({
    mutationFn: () => window.clinic.tokens.upsertPrescription(token.id, { diagnosis, medicines, tests, advice } as PrescriptionInput),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['tokens'] }); onClose(); },
    meta: { silent: true },
  });

  const updateMed = (i: number, field: keyof PrescriptionMedicine, val: string) =>
    setMedicines((prev) => prev.map((m, idx) => idx === i ? { ...m, [field]: val } : m));

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="md" fullWidth PaperProps={dialogPaperProps}>
        <FormDialogTitle
          title={`Prescription — Token #${String(token.tokenNumber).padStart(3, '0')}`}
          subtitle={`${[token.patient.firstName, token.patient.lastName].filter(Boolean).join(' ')} · Dr. ${[token.doctor.firstName, token.doctor.lastName].filter(Boolean).join(' ')}`}
        />
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <TextField label="Diagnosis" fullWidth value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />

            <Box>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Medicines</Typography>
              <Stack spacing={1.5}>
                {medicines.map((m, i) => (
                  <Paper key={i} variant="outlined" sx={{ p: 1.5 }}>
                    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr auto', gap: 1 }}>
                      <MedicineAutocomplete
                        value={m.name}
                        onChange={(name) => updateMed(i, 'name', name)}
                        size="small"
                      />
                      <TextField size="small" label="Dosage" value={m.dosage} onChange={(e) => updateMed(i, 'dosage', e.target.value)} />
                      <TextField size="small" label="Duration" value={m.duration} onChange={(e) => updateMed(i, 'duration', e.target.value)} />
                      <TextField size="small" label="Instructions" value={m.instructions} onChange={(e) => updateMed(i, 'instructions', e.target.value)} />
                      <IconButton size="small" color="error" onClick={() => setMedicines((p) => p.filter((_, idx) => idx !== i))} disabled={medicines.length === 1}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </Paper>
                ))}
                <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setMedicines((p) => [...p, emptyMed()])} sx={{ alignSelf: 'flex-start' }}>
                  Add Medicine
                </Button>
              </Stack>
            </Box>

            {showLab && (
            <Box>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Lab Orders</Typography>
              {canOrderLab && (
              <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
                <TextField
                  size="small"
                  label="Test name"
                  value={labTest}
                  onChange={(e) => setLabTest(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && labTest.trim()) createLabOrderMutation.mutate(labTest.trim()); }}
                  sx={{ flex: 1 }}
                />
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!labTest.trim()}
                  loading={createLabOrderMutation.isPending}
                  onClick={() => createLabOrderMutation.mutate(labTest.trim())}
                >
                  Order
                </Button>
              </Stack>
              )}
              {labOrders.length > 0 && (
                <Stack spacing={0.5}>
                  {labOrders.map((o) => (
                    <Box key={o.id} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Chip
                        label={o.test}
                        size="small"
                        color={o.status === 'COMPLETED' ? 'success' : o.status === 'CANCELLED' ? 'error' : 'warning'}
                        variant="outlined"
                      />
                      <Typography variant="caption" color="text.secondary">{o.status.replace('_', ' ')}</Typography>
                      {o.result && (
                        <Typography variant="caption" color="text.secondary">
                          — {labResultPreview(o.result)}
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>
            )}

            <Box>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Notes / Tests (text)</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mb: 1 }}>
                {tests.map((t, i) => (
                  <Chip key={i} label={t} onDelete={() => setTests((p) => p.filter((_, idx) => idx !== i))} size="small" />
                ))}
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="Add note" value={testInput} onChange={(e) => setTestInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && testInput.trim()) { setTests((p) => [...p, testInput.trim()]); setTestInput(''); } }}
                />
                <Button size="small" onClick={() => { if (testInput.trim()) { setTests((p) => [...p, testInput.trim()]); setTestInput(''); } }}>Add</Button>
              </Stack>
            </Box>

            <TextField label="Advice / Notes" fullWidth multiline rows={2} value={advice} onChange={(e) => setAdvice(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton loading={mutation.isPending} onClick={() => mutation.mutate()}>Save Prescription</SubmitButton>
        </DialogActions>
      </Dialog>
    </>
  );
}


export function TokenPrintPreview({
  token,
  onClose,
  autoPrint = false,
}: {
  token: Token;
  onClose: () => void;
  /** Walk-in: open preview and silently print to the POS printer */
  autoPrint?: boolean;
}) {
  const brandLogo = useClinicBrandLogo();
  const [clinic, setClinic] = useState<{ clinicName: string; clinicAddress: string; clinicPhone: string; tokenSlipContrast?: string } | null>(null);
  const [freshToken, setFreshToken] = useState<Token>(token);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const autoPrintDone = useRef(false);

  useEffect(() => {
    const refreshClinic = () => {
      const cached = typeof window !== 'undefined' ? localStorage.getItem('careflow_token_slip_contrast') : null;
      void window.clinic?.settings.get().then((s) => setClinic({
        clinicName: s.clinicName ?? '',
        clinicAddress: s.clinicAddress ?? '',
        clinicPhone: s.clinicPhone ?? '',
        tokenSlipContrast: cached || s.tokenSlipContrast || 'gray-900',
      }));
    };
    refreshClinic();
    window.addEventListener('careflow-settings-changed', refreshClinic);
    window.addEventListener('storage', refreshClinic);
    return () => {
      window.removeEventListener('careflow-settings-changed', refreshClinic);
      window.removeEventListener('storage', refreshClinic);
    };
  }, []);

  useEffect(() => {
    // Always fetch fresh token data from DB so prescription is always included
    void window.clinic?.tokens?.getById?.(token.id).then((fresh) => {
      if (fresh) setFreshToken(fresh as Token);
    });
  }, [token.id]);

  const activeContrast = (typeof window !== 'undefined' ? localStorage.getItem('careflow_token_slip_contrast') : null) || clinic?.tokenSlipContrast || 'gray-900';

  const documentKey = [
    freshToken.id,
    freshToken.tokenNumber,
    freshToken.patient.age ?? '',
    freshToken.patient.gender ?? '',
    freshToken.patient.weight ?? '',
    freshToken.patient.address ?? '',
    clinic?.clinicName ?? '',
    clinic?.clinicAddress ?? '',
    clinic?.clinicPhone ?? '',
    activeContrast,
    brandLogo,
  ].join('|');

  const pdfDocument = useMemo(() => {
    if (!clinic) return null;
    return <TokenSlipDocument token={freshToken} logoSrc={brandLogo} contrast={activeContrast} {...clinic} />;
  }, [clinic, freshToken, brandLogo, activeContrast]);

  async function handlePrint(): Promise<void> {
    setPrinting(true);
    setPrintError(null);
    try {
      await printTokenSlip(freshToken, { silent: true });
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : 'Print failed');
    } finally {
      setPrinting(false);
    }
  }

  useEffect(() => {
    if (!autoPrint || autoPrintDone.current) return;
    autoPrintDone.current = true;
    void handlePrint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrint]);

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="xs"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: 1,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '90vh',
        },
      }}
    >
      <Box
        sx={{
          px: 2.5,
          py: 1.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid',
          borderColor: 'divider',
          flexShrink: 0,
        }}
      >
        <Typography fontWeight={700} fontSize={15}>
          Token Slip PDF
        </Typography>
        <Tooltip title="Close">
          <IconButton size="small" onClick={onClose} aria-label="Close">
            <CloseOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
      <DialogContent sx={{ p: 0, flex: '1 1 auto', minHeight: 0, overflow: 'auto', bgcolor: '#f1f5f9' }}>
        {pdfDocument ? (
          <PdfBlobPreview documentKey={documentKey} pdfDocument={pdfDocument} height={560} />
        ) : (
          <Box sx={{ height: 560, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Typography color="text.secondary">Loading...</Typography>
          </Box>
        )}
      </DialogContent>
      <Box sx={{ px: 2, py: 1, display: 'flex', flexDirection: 'column', gap: 1, borderTop: '1px solid', borderColor: 'divider' }}>
        {printError && <Alert severity="error">{printError}</Alert>}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.5 }}>
          <Tooltip title="Close">
            <IconButton onClick={onClose} aria-label="Close" size="small">
              <CloseOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={printing ? 'Printing...' : 'Print'}>
            <span>
              <IconButton
                color="primary"
                disabled={printing || !pdfDocument}
                onClick={() => void handlePrint()}
                aria-label="Print"
                size="small"
              >
                {printing ? <CircularProgress size={18} /> : <PrintOutlinedIcon fontSize="small" />}
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>
    </Dialog>
  );
}

const doctorTabSx = {
  position: 'relative',
  zIndex: 1,
  minHeight: 0,
  minWidth: 'max-content',
  flexShrink: 0,
  px: 2.2,
  py: 0.85,
  borderRadius: 999,
  fontSize: 14,
  fontWeight: 500,
  textTransform: 'none',
  whiteSpace: 'nowrap',
  color: 'text.secondary',
  '&.Mui-selected': { fontWeight: 700, color: 'text.primary' },
} as const;

function DoctorFilterTabs({
  doctors,
  value,
  onChange,
}: {
  doctors: TokenPerson[];
  value: string;
  onChange: (id: string) => void;
}): React.JSX.Element {
  const theme = useTheme();
  const tabsWrapRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const [hoverEdge, setHoverEdge] = useState<'left' | 'right' | null>(null);

  const updateOverflow = useCallback(() => {
    const scroller = tabsWrapRef.current?.querySelector('.MuiTabs-scroller') as HTMLElement | null;
    if (!scroller) {
      setCanLeft(false);
      setCanRight(false);
      return;
    }
    const { scrollLeft, clientWidth, scrollWidth } = scroller;
    setCanLeft(scrollLeft > 2);
    setCanRight(scrollLeft + clientWidth < scrollWidth - 2);
  }, []);

  useEffect(() => {
    const rafId = requestAnimationFrame(updateOverflow);
    const scroller = tabsWrapRef.current?.querySelector('.MuiTabs-scroller') as HTMLElement | null;
    if (!scroller) return () => cancelAnimationFrame(rafId);
    scroller.addEventListener('scroll', updateOverflow, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => updateOverflow()) : null;
    ro?.observe(scroller);
    window.addEventListener('resize', updateOverflow);
    return () => {
      cancelAnimationFrame(rafId);
      scroller.removeEventListener('scroll', updateOverflow);
      ro?.disconnect();
      window.removeEventListener('resize', updateOverflow);
    };
  }, [doctors.length, updateOverflow]);

  function scrollByDir(dir: -1 | 1): void {
    const scroller = tabsWrapRef.current?.querySelector('.MuiTabs-scroller') as HTMLElement | null;
    scroller?.scrollBy({ left: dir * 180, behavior: 'smooth' });
  }

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>): void {
    if (!canLeft && !canRight) {
      setHoverEdge(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const zone = 56;
    if (canLeft && x <= zone) setHoverEdge('left');
    else if (canRight && x >= rect.width - zone) setHoverEdge('right');
    else setHoverEdge(null);
  }

  const showLeft = canLeft && hoverEdge === 'left';
  const showRight = canRight && hoverEdge === 'right';

  return (
    <Box
      ref={tabsWrapRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverEdge(null)}
      sx={{
        position: 'relative',
        flex: 1,
        minWidth: 0,
      }}
    >
      <Tabs
        value={value}
        onChange={(_e, next: string) => onChange(next)}
        variant="scrollable"
        scrollButtons={false}
        sx={{
          minHeight: 0,
          bgcolor: alpha(theme.palette.text.primary, 0.05),
          borderRadius: 999,
          p: '4px',
          '& .MuiTabs-scroller': {
            borderRadius: 999,
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
          },
          '& .MuiTabs-indicator': {
            height: '100%',
            borderRadius: 999,
            bgcolor: 'background.paper',
            boxShadow: theme.shadows[2],
            zIndex: 0,
          },
          '& .MuiTabs-flexContainer': { flexWrap: 'nowrap' },
        }}
      >
        <Tab disableRipple value="ALL" label="All Doctors" sx={doctorTabSx} />
        {doctors.map((d) => (
          <Tab
            key={d.id}
            disableRipple
            value={d.id}
            label={`Dr. ${d.firstName} ${d.lastName}`}
            sx={doctorTabSx}
          />
        ))}
      </Tabs>

      <IconButton
        size="small"
        aria-label="Scroll doctors left"
        onClick={() => scrollByDir(-1)}
        sx={{
          position: 'absolute',
          left: 4,
          top: '50%',
          transform: 'translateY(-50%)',
          zIndex: 2,
          width: 28,
          height: 28,
          bgcolor: 'background.paper',
          boxShadow: theme.shadows[2],
          opacity: showLeft ? 1 : 0,
          pointerEvents: showLeft ? 'auto' : 'none',
          transition: 'opacity 0.15s ease',
          '&:hover': { bgcolor: 'background.paper' },
        }}
      >
        <ChevronLeftIcon sx={{ fontSize: 18 }} />
      </IconButton>

      <IconButton
        size="small"
        aria-label="Scroll doctors right"
        onClick={() => scrollByDir(1)}
        sx={{
          position: 'absolute',
          right: 4,
          top: '50%',
          transform: 'translateY(-50%)',
          zIndex: 2,
          width: 28,
          height: 28,
          bgcolor: 'background.paper',
          boxShadow: theme.shadows[2],
          opacity: showRight ? 1 : 0,
          pointerEvents: showRight ? 'auto' : 'none',
          transition: 'opacity 0.15s ease',
          '&:hover': { bgcolor: 'background.paper' },
        }}
      >
        <ChevronRightIcon sx={{ fontSize: 18 }} />
      </IconButton>
    </Box>
  );
}

export function TokensPage(): React.JSX.Element {
  const theme = useTheme();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isDoctor = user?.role === 'doctor';
  const isAdmin = user?.role === 'admin';
  const [date, setDate] = useState(todayStr());
  const [filterDoctor, setFilterDoctor] = useState('ALL');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [printToken, setPrintToken] = useState<Token | null>(null);
  const [deleteToken, setDeleteToken] = useState<Token | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [refundToken, setRefundToken] = useState<Token | null>(null);
  const [collectToken, setCollectToken] = useState<Token | null>(null);
  const canCollectFee = isAdmin || user?.role === 'receptionist';

  const { data: tokens = [], isLoading, isFetching, isError } = useQuery<Token[]>({
    queryKey: ['tokens', date],
    queryFn: () => window.clinic.tokens.list(date),
    staleTime: 60_000,
  });

  const { data: doctors = [] } = useQuery<TokenPerson[]>({
    queryKey: ['token-doctors'],
    queryFn: () => window.clinic.tokens.doctors(),
    staleTime: 60_000,
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TokenStatus }) =>
      window.clinic.tokens.updateStatus(id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
    meta: { silent: true },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => window.clinic.tokens.delete(id, reason),
    onSuccess: (res) => {
      const refunded = Number((res as { refunded?: number } | undefined)?.refunded ?? 0);
      if (refunded > 0) showAppToast({ type: 'success', message: `Token cancelled. Rs. ${refunded.toLocaleString('en-PK')} refunded — return it to the patient.` });
    },
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['tokens'] });
      setDeleteToken(null);
    },
    meta: { silent: true },
  });

  const [displayLimit, setDisplayLimit] = useState(20);

  useEffect(() => {
    setDisplayLimit(20);
  }, [date, filterDoctor]);

  const roleFiltered = isDoctor ? tokens.filter((t) => t.doctorId === user?.id) : tokens;
  const filtered = filterDoctor === 'ALL' ? roleFiltered : roleFiltered.filter((t) => t.doctorId === filterDoctor);

  const displayedTokens = useMemo(() => filtered.slice(0, displayLimit), [filtered, displayLimit]);

  const handleQueueScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < 150) {
      setDisplayLimit((prev) => {
        if (prev < filtered.length) {
          return Math.min(prev + 20, filtered.length);
        }
        return prev;
      });
    }
  }, [filtered.length]);

  const waiting = tokens.filter((t) => t.status === 'WAITING' || t.status === 'CALLED').length;
  const done = tokens.filter((t) => t.status === 'DONE').length;
  const skipped = tokens.filter((t) => t.status === 'SKIPPED' || t.status === 'CANCELLED').length;

  const currentToken = filtered.find((t) => t.status === 'WAITING' || t.status === 'CALLED' || t.status === 'IN_PROGRESS');

  const softCard = {
    borderRadius: '20px',
    border: '1px solid',
    borderColor: 'divider',
    boxShadow: `0 4px 18px ${alpha(theme.palette.common.black, 0.04)}`,
  } as const;

  const summaryCards = [
    {
      label: 'Total Tokens',
      value: tokens.length,
      icon: <ConfirmationNumberOutlinedIcon />,
      bg: alpha(theme.palette.primary.main, 0.1),
      color: theme.palette.primary.main,
    },
    {
      label: 'Waiting',
      value: waiting,
      icon: <HourglassEmptyOutlinedIcon />,
      bg: alpha(theme.palette.warning.main, 0.12),
      color: theme.palette.warning.dark,
    },
    {
      label: 'Completed',
      value: done,
      icon: <DoneAllOutlinedIcon />,
      bg: alpha(theme.palette.success.main, 0.12),
      color: theme.palette.success.dark,
    },
    {
      label: 'Skipped',
      value: skipped,
      icon: <SkipNextOutlinedIcon />,
      bg: alpha(theme.palette.grey[500], 0.12),
      color: theme.palette.text.secondary,
    },
  ];

  return (
    <>
      <Stack spacing={2.5} sx={{ pb: 2 }}>
        {/* Header */}
        <Box sx={{ display: 'flex', alignItems: { sm: 'flex-end' }, flexDirection: { xs: 'column', sm: 'row' }, gap: 2, justifyContent: 'space-between' }}>
          <Box>
            <Typography variant="body2" color="text.secondary" fontWeight={600}>
              Live OPD queue
            </Typography>
            <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em', mt: 0.25 }}>
              Token Queue
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Issue, track, and complete patient tokens for the day.
            </Typography>
          </Box>
          <Stack direction="row" gap={1.5} alignItems="center" flexWrap="wrap">
            <LocalizationProvider dateAdapter={AdapterDateFns}>
              <DatePicker
                value={date ? new Date(date) : null}
                onChange={(v) => setDate(v ? v.toLocaleDateString('en-CA') : todayStr())}
                slotProps={{
                  textField: {
                    size: 'small',
                    sx: { width: 168 },
                  },
                }}
              />
            </LocalizationProvider>
            {!isAdmin && (
              <Button
                variant="contained"
                startIcon={<AddOutlinedIcon />}
                sx={{ borderRadius: 2, fontWeight: 700, px: 2.25, py: 1 }}
                onClick={() => setDialogOpen(true)}
              >
                Issue Token
              </Button>
            )}
          </Stack>
        </Box>

        {/* Summary metrics */}
        {isLoading ? (
          <StatCardsSkeleton count={4} />
        ) : (
        <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          {summaryCards.map((c) => (
            <Paper
              key={c.label}
              elevation={0}
              sx={{
                p: 2.25,
                ...softCard,
                bgcolor: c.bg,
                border: 'none',
              }}
            >
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <Box>
                  <Typography sx={{ fontSize: 28, fontWeight: 800, color: c.color, lineHeight: 1 }}>{c.value}</Typography>
                  <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ mt: 0.75, display: 'block' }}>
                    {c.label}
                  </Typography>
                </Box>
                <Box
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: 2,
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: alpha(c.color, 0.15),
                    color: c.color,
                  }}
                >
                  {c.icon}
                </Box>
              </Stack>
            </Paper>
          ))}
        </Box>
        )}

        {/* Now serving + queue */}
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', lg: currentToken ? 'minmax(0, 1fr) 300px' : '1fr' }, alignItems: 'start' }}>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
            {!isDoctor && (
              <Paper
                elevation={0}
                sx={{
                  p: '4px',
                  pl: '16px',
                  borderRadius: 999,
                  border: '1px solid',
                  borderColor: 'divider',
                  bgcolor: 'background.paper',
                  boxShadow: `0 4px 18px ${alpha(theme.palette.common.black, 0.04)}`,
                  overflow: 'hidden',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    fontWeight={700}
                    sx={{ flexShrink: 0, textTransform: 'uppercase', letterSpacing: '0.04em' }}
                  >
                    Doctor
                  </Typography>
                  <DoctorFilterTabs
                    doctors={doctors}
                    value={filterDoctor}
                    onChange={setFilterDoctor}
                  />
                </Box>
              </Paper>
            )}

            {isError && <Alert severity="error">Failed to load tokens.</Alert>}

            <Paper elevation={0} sx={{ p: 2.25, ...softCard, position: 'relative' }}>
              <FetchingBar show={isFetching && !isLoading} />
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.75 }}>
                <Box>
                  <Typography fontWeight={800} fontSize={16}>Queue</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(date).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
                    {' · '}
                    {filtered.length} token{filtered.length === 1 ? '' : 's'}
                  </Typography>
                </Box>
              </Stack>

              {isLoading && filtered.length === 0 ? (
                <ListCardsSkeleton count={6} />
              ) : filtered.length === 0 ? (
                <Box sx={{ py: 5, textAlign: 'center' }}>
                  <Box
                    sx={{
                      width: 64,
                      height: 64,
                      borderRadius: '18px',
                      mx: 'auto',
                      mb: 1.5,
                      display: 'grid',
                      placeItems: 'center',
                      bgcolor: alpha(theme.palette.primary.main, 0.08),
                      color: 'primary.main',
                    }}
                  >
                    <ConfirmationNumberOutlinedIcon sx={{ fontSize: 30 }} />
                  </Box>
                  <Typography fontWeight={700} sx={{ mb: 0.5 }}>No tokens yet</Typography>
                  <Typography variant="body2" color="text.secondary">
                    No tokens for this date{!isAdmin ? ' — issue one to start the queue.' : '.'}
                  </Typography>
                  {!isAdmin && (
                    <Button
                      variant="contained"
                      startIcon={<AddOutlinedIcon />}
                      sx={{ mt: 2, borderRadius: 2, fontWeight: 700 }}
                      onClick={() => setDialogOpen(true)}
                    >
                      Issue Token
                    </Button>
                  )}
                </Box>
              ) : (
                <Stack
                  spacing={1}
                  onScroll={handleQueueScroll}
                  sx={{
                    maxHeight: { lg: 520 },
                    overflowY: 'auto',
                    pr: 0.5,
                    '&::-webkit-scrollbar': { width: 4 },
                    '&::-webkit-scrollbar-thumb': { bgcolor: 'divider', borderRadius: 2 },
                  }}
                >
                  {displayedTokens.map((token) => {
                    const cfg = statusConfig[token.status] ?? { label: token.status, color: 'default' as const };
                    const isDone = token.status === 'DONE' || token.status === 'SKIPPED';
                    const isCurrent = currentToken?.id === token.id;
                    return (
                      <Box
                        key={token.id}
                        sx={{
                          p: 1.5,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 1.75,
                          borderRadius: 1,
                          opacity: isDone ? 0.62 : 1,
                          bgcolor: isCurrent
                            ? alpha(theme.palette.primary.main, 0.07)
                            : alpha(theme.palette.primary.main, 0.03),
                          border: '1px solid',
                          borderColor: isCurrent
                            ? alpha(theme.palette.primary.main, 0.28)
                            : theme.palette.divider,
                          borderLeft: '4px solid',
                          borderLeftColor:
                            token.status === 'WAITING'
                              ? 'warning.main'
                              : token.status === 'DONE'
                                ? 'success.main'
                                : 'divider',
                        }}
                      >
                        <Avatar
                          sx={{
                            width: 44,
                            height: 44,
                            borderRadius: 1,
                            bgcolor: alpha(
                              cfg.color === 'default' ? theme.palette.action.active : theme.palette[cfg.color].main,
                              0.12,
                            ),
                            color: cfg.color === 'default' ? 'text.secondary' : `${cfg.color}.main`,
                            fontWeight: 900,
                            fontSize: 14,
                          }}
                        >
                          {String(token.tokenNumber).padStart(3, '0')}
                        </Avatar>

                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction="row" alignItems="center" gap={1}>
                            <Typography fontWeight={700} fontSize={14} noWrap>
                              {token.patient.firstName} {token.patient.lastName}
                            </Typography>
                            {isCurrent && (
                              <Chip
                                label="Now"
                                size="small"
                                color="primary"
                                sx={{ height: 18, fontSize: 10, fontWeight: 800, borderRadius: 1 }}
                              />
                            )}
                            {tokenDue(token) > 0 && (
                              <Chip
                                label={`Unpaid ${rupees(tokenDue(token))}`}
                                size="small"
                                color="error"
                                sx={{ height: 18, fontSize: 10, fontWeight: 800, borderRadius: 1, flexShrink: 0 }}
                              />
                            )}
                          </Stack>
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                            Dr. {token.doctor.firstName} {token.doctor.lastName}
                            {Number(token.consultationFee ?? 0) > 0
                              ? ` · Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(tokenNetFee(token.consultationFee, token.feeDiscount, token.feeRefunded))}${Number(token.feeDiscount ?? 0) > 0 ? ' after discount' : ''}${Number(token.feeRefunded ?? 0) > 0 ? ' refunded' : ''}`
                              : ''}
                            {token.reason ? ` · ${token.reason}` : ''}
                            {token.notes ? ` · ${token.notes}` : ''}
                          </Typography>
                        </Box>

                        <Chip
                          label={cfg.label}
                          color={cfg.color}
                          size="small"
                          sx={{ fontWeight: 700, minWidth: 78, borderRadius: 1, display: { xs: 'none', sm: 'inline-flex' } }}
                        />

                        <Stack direction="row" gap={0.25}>
                          <Tooltip title="Print Token">
                            <IconButton size="small" onClick={() => setPrintToken(token)} sx={{ borderRadius: 1 }}>
                              <PrintOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          {canCollectFee && tokenDue(token) > 0 && (
                            <Tooltip title="Collect unpaid fee">
                              <IconButton size="small" color="primary" onClick={() => setCollectToken(token)} sx={{ borderRadius: 1 }}>
                                <PaymentsOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {!isAdmin && tokenFeeStatus(token).paid > 0 && (
                            <Tooltip title="Refund consultation fee">
                              <IconButton size="small" onClick={() => setRefundToken(token)} sx={{ borderRadius: 1 }}>
                                <UndoOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {!isAdmin && token.status === 'WAITING' && (
                            <Tooltip title="Mark Done">
                              <IconButton
                                size="small"
                                color="success"
                                disabled={statusMutation.isPending}
                                onClick={() => statusMutation.mutate({ id: token.id, status: 'DONE' })}
                                sx={{ borderRadius: 1 }}
                              >
                                <CheckCircleOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {!isAdmin && token.status === 'WAITING' && (
                            <Tooltip title="Skip">
                              <IconButton
                                size="small"
                                disabled={statusMutation.isPending}
                                onClick={() => statusMutation.mutate({ id: token.id, status: 'SKIPPED' })}
                                sx={{ borderRadius: 1 }}
                              >
                                <SkipNextOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {!isAdmin && token.status === 'WAITING' && (
                            <Tooltip title="Delete">
                              <IconButton
                                size="small"
                                color="error"
                                onClick={() => { setDeleteReason(''); setDeleteToken(token); }}
                                sx={{ borderRadius: 1 }}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                        </Stack>
                      </Box>
                    );
                  })}
                  {displayLimit < filtered.length && (
                    <Box sx={{ py: 1.5, textAlign: 'center' }}>
                      <Typography variant="caption" color="text.secondary" fontWeight={700}>
                        Showing {displayedTokens.length} of {filtered.length} tokens — Scroll down to load more...
                      </Typography>
                    </Box>
                  )}
                </Stack>
              )}
            </Paper>
          </Stack>

          {/* Now serving sidebar */}
          {currentToken && (
            <Stack spacing={2} sx={{ minWidth: 0 }}>
              <Paper
                elevation={0}
                sx={{
                  p: 2.75,
                  borderRadius: '24px',
                  border: 'none',
                  background: theme.palette.mode === 'dark'
                    ? `linear-gradient(160deg, ${theme.palette.background.paper} 0%, ${alpha(theme.palette.primary.dark, 0.7)} 100%)`
                    : `linear-gradient(160deg, ${theme.palette.primary.dark} 0%, ${darken(theme.palette.primary.main, 0.42)} 100%)`,
                  color: theme.palette.common.white,
                  boxShadow: `0 12px 28px ${alpha(theme.palette.primary.main, 0.28)}`,
                  position: 'relative',
                  overflow: 'hidden',
                }}
              >
                <Box sx={{ position: 'absolute', right: -30, top: -30, width: 120, height: 120, borderRadius: '50%', border: `2px solid ${alpha('#fff', 0.12)}` }} />
                <Box sx={{ position: 'absolute', right: 20, bottom: -40, width: 100, height: 100, borderRadius: '50%', bgcolor: alpha('#fff', 0.08) }} />
                <Typography variant="caption" sx={{ opacity: 0.8, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                  Now Serving
                </Typography>
                <Typography sx={{ fontSize: 64, fontWeight: 900, lineHeight: 1, mt: 1, letterSpacing: '-0.03em' }}>
                  {String(currentToken.tokenNumber).padStart(3, '0')}
                </Typography>
                <Typography fontWeight={800} fontSize={18} sx={{ mt: 1.5 }}>
                  {currentToken.patient.firstName} {currentToken.patient.lastName}
                </Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.35 }}>
                  Dr. {currentToken.doctor.firstName} {currentToken.doctor.lastName}
                </Typography>
                {(currentToken.reason || currentToken.notes) && (
                  <Typography variant="caption" sx={{ opacity: 0.75, display: 'block', mt: 1 }}>
                    {[currentToken.reason, currentToken.notes].filter(Boolean).join(' · ')}
                  </Typography>
                )}
                <Stack direction="row" spacing={1} sx={{ mt: 2.5 }}>
                  <Chip
                    label={statusConfig[currentToken.status]?.label ?? currentToken.status}
                    size="small"
                    sx={{
                      fontWeight: 800,
                      bgcolor: alpha('#fff', 0.18),
                      color: '#fff',
                      borderRadius: 1,
                    }}
                  />
                  <Tooltip title="Print Token">
                    <IconButton
                      size="small"
                      onClick={() => setPrintToken(currentToken)}
                      sx={{ color: '#fff', bgcolor: alpha('#fff', 0.12), borderRadius: 1, '&:hover': { bgcolor: alpha('#fff', 0.22) } }}
                    >
                      <PrintOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
                {!isAdmin && (
                  <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                    <Button
                      fullWidth
                      variant="contained"
                      startIcon={<CheckCircleOutlinedIcon />}
                      loading={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ id: currentToken.id, status: 'DONE' })}
                      sx={{
                        borderRadius: 2,
                        fontWeight: 800,
                        bgcolor: 'common.white',
                        color: 'primary.dark',
                        boxShadow: 'none',
                        '&:hover': { bgcolor: alpha(theme.palette.common.white, 0.9), boxShadow: 'none' },
                      }}
                    >
                      Done
                    </Button>
                    <Button
                      fullWidth
                      variant="outlined"
                      startIcon={<SkipNextOutlinedIcon />}
                      loading={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ id: currentToken.id, status: 'SKIPPED' })}
                      sx={{
                        borderRadius: 2,
                        fontWeight: 700,
                        borderColor: alpha('#fff', 0.45),
                        color: '#fff',
                        '&:hover': { borderColor: '#fff', bgcolor: alpha('#fff', 0.08) },
                      }}
                    >
                      Skip
                    </Button>
                  </Stack>
                )}
              </Paper>
            </Stack>
          )}
        </Box>
      </Stack>

      {dialogOpen && (
        <IssueTokenDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          date={date}
          onSuccess={(token) => setPrintToken(token)}
        />
      )}
      {printToken && <TokenPrintPreview token={printToken} onClose={() => setPrintToken(null)} />}
      {collectToken && <CollectFeeDialog token={collectToken} onClose={() => setCollectToken(null)} />}
      {refundToken && <FeeRefundDialog token={refundToken} onClose={() => setRefundToken(null)} />}
      {deleteToken && (
        <Dialog open onClose={() => setDeleteToken(null)} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
          <FormDialogTitle
            title={`Cancel token #${String(deleteToken.tokenNumber).padStart(3, '0')}?`}
            subtitle={`${[deleteToken.patient.firstName, deleteToken.patient.lastName].filter(Boolean).join(' ')}. The token stays in the list as Cancelled, with who and why. Any fee collected for it is refunded.`}
          />
          <DialogContent sx={dialogContentSx}>
            <TextField
              sx={{ mt: 1 }}
              label="Reason"
              fullWidth
              required
              autoFocus
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
            />
          </DialogContent>
          <DialogActions sx={dialogActionsSx}>
            <Button onClick={() => setDeleteToken(null)} disabled={deleteMutation.isPending} sx={dialogCancelBtnSx}>
              Back
            </Button>
            <SubmitButton
              color="error"
              loading={deleteMutation.isPending}
              disabled={deleteReason.trim().length < 3}
              onClick={() => deleteMutation.mutate({ id: deleteToken.id, reason: deleteReason.trim() })}
            >
              Cancel token
            </SubmitButton>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
