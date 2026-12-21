import ArrowBackOutlinedIcon from '@mui/icons-material/ArrowBackOutlined';
import ConfirmationNumberOutlinedIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import LocalHospitalOutlinedIcon from '@mui/icons-material/LocalHospitalOutlined';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import NotesOutlinedIcon from '@mui/icons-material/NotesOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  Paper,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { DoctorAvatar } from '@/components/DoctorAvatar';
import { StatCardsSkeleton } from '@/components/LoadingUI';
import { chipSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { canAccess } from '@/app/access';
import type { Token } from '@/types/token';
import { tokenFeeStatus } from '@shared/tokenFee';

const statusConfig: Record<string, { label: string; color: 'default' | 'warning' | 'info' | 'success' }> = {
  WAITING: { label: 'Waiting', color: 'warning' },
  IN_PROGRESS: { label: 'In progress', color: 'info' },
  DONE: { label: 'Done', color: 'success' },
  SKIPPED: { label: 'Skipped', color: 'default' },
};

function money(value: number): string {
  return `Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value) || 0)}`;
}

function feeNet(token: Token): number {
  const fee = Number(token.consultationFee ?? 0);
  const discount = Number(token.feeDiscount ?? 0);
  const refunded = Number(token.feeRefunded ?? 0);
  return Math.max(0, fee - discount - refunded);
}

export function OpdFeeDetailPage(): React.JSX.Element {
  const theme = useTheme();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const canOpenPatient = user?.role ? canAccess(user.role, '/patients/:id') : false;

  const isDark = theme.palette.mode === 'dark';
  const softCard = {
    borderRadius: '24px',
    border: '1px solid',
    borderColor: 'divider',
    bgcolor: 'background.paper',
    boxShadow: isDark ? 'none' : `0 4px 20px ${alpha(theme.palette.common.black, 0.03)}`,
  } as const;
  const sectionIconSx = {
    width: 40,
    height: 40,
    borderRadius: '12px',
    display: 'grid',
    placeItems: 'center',
    flexShrink: 0,
    color: 'common.white',
    background: `linear-gradient(135deg, ${theme.palette.primary.dark} 0%, ${theme.palette.primary.main} 100%)`,
    boxShadow: `0 6px 16px ${alpha(theme.palette.primary.main, 0.3)}`,
  } as const;

  function goBack(): void {
    const from = (location.state as { from?: string } | null)?.from;
    if (from) {
      navigate(from);
      return;
    }
    if (typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate('/opd-reports');
  }

  const query = useQuery({
    queryKey: ['token', id],
    queryFn: () => window.clinic.tokens.getById(id!) as Promise<Token | null>,
    enabled: Boolean(id),
  });

  const token = query.data ?? null;

  if (query.isLoading) {
    return (
      <Stack spacing={2} sx={{ p: 1 }}>
        <Skeleton variant="rounded" height={88} sx={{ borderRadius: 3 }} />
        <StatCardsSkeleton count={4} />
        <Skeleton variant="rounded" height={220} sx={{ borderRadius: 3 }} />
      </Stack>
    );
  }

  if (!token) {
    return (
      <Box sx={{ p: 4 }}>
        <Alert severity="error" sx={{ borderRadius: 2 }}>
          Doctor fee record not found.
        </Alert>
        <Button
          sx={{ mt: 2, borderRadius: 2, fontWeight: 700 }}
          startIcon={<ArrowBackOutlinedIcon />}
          onClick={() => goBack()}
        >
          Back to OPD Reports
        </Button>
      </Box>
    );
  }

  const status = statusConfig[token.status] ?? { label: token.status, color: 'default' as const };
  const patientLabel = [token.patient.firstName, token.patient.lastName].filter(Boolean).join(' ').trim();
  const doctorLabel = ['Dr.', token.doctor.firstName, token.doctor.lastName].filter(Boolean).join(' ').trim();
  const fee = Number(token.consultationFee ?? 0);
  const discount = Number(token.feeDiscount ?? 0);
  const refunded = Number(token.feeRefunded ?? 0);
  const net = feeNet(token);
  const { paid, due } = tokenFeeStatus(token);

  const summaryCards = [
    {
      label: 'Consultation fee',
      value: money(fee),
      note: 'Charged',
      icon: <LocalHospitalOutlinedIcon fontSize="small" />,
      color: theme.palette.primary.main,
    },
    {
      label: 'Discount',
      value: money(discount),
      note: discount > 0 ? 'Applied' : 'None',
      icon: <PaymentsOutlinedIcon fontSize="small" />,
      color: theme.palette.warning.main,
    },
    {
      label: 'Refunded',
      value: money(refunded),
      note: refunded > 0 ? 'Returned' : 'None',
      icon: <UndoOutlinedIcon fontSize="small" />,
      color: theme.palette.error.main,
    },
    {
      label: 'Net fees',
      value: money(net),
      note: due > 0 ? `${money(paid)} received · ${money(due)} unpaid` : 'Collected',
      icon: <AccountBalanceWalletOutlinedIcon fontSize="small" />,
      color: theme.palette.success.main,
    },
  ];

  const isFree = fee === 0 || (fee > 0 && discount >= fee);
  const isHalf = fee > 0 && discount > 0 && Math.abs(discount - fee / 2) <= 1;
  const isDiscounted = fee > 0 && discount > 0 && !isHalf && !isFree;

  const detailRows = [
    {
      icon: <ConfirmationNumberOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Token',
      value: String(token.tokenNumber).padStart(3, '0'),
    },
    {
      icon: <CalendarMonthOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Date',
      value: new Date(`${token.date}T12:00:00`).toLocaleDateString([], {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }),
    },
    {
      icon: <PersonOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Patient',
      value: patientLabel,
      hint: token.patient.mrNumber ? `MR ${token.patient.mrNumber}` : undefined,
    },
    {
      icon: <LocalHospitalOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Doctor',
      value: doctorLabel,
    },
    {
      icon: <PaymentsOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Fee Type',
      value: isFree ? (
        <Chip label="Free Checkup" size="small" color="success" sx={{ fontWeight: 700, height: 22, fontSize: 11 }} />
      ) : isHalf ? (
        <Chip label="50% Discount (Half Fee)" size="small" color="warning" sx={{ fontWeight: 700, height: 22, fontSize: 11 }} />
      ) : isDiscounted ? (
        <Chip label={`Discount (${money(discount)})`} size="small" color="info" sx={{ fontWeight: 700, height: 22, fontSize: 11 }} />
      ) : (
        <Chip label="Paid Visit" size="small" color="primary" variant="outlined" sx={{ fontWeight: 600, height: 22, fontSize: 11 }} />
      ),
      hint: isDiscounted ? `Net payable: ${money(net)}` : undefined,
    },
    {
      icon: <NotesOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Reason',
      value: token.reason?.trim() || '—',
    },
    {
      icon: <NotesOutlinedIcon sx={{ fontSize: 18, color: 'text.disabled' }} />,
      label: 'Notes',
      value: token.notes?.trim() || '—',
    },
  ];

  return (
    <Stack spacing={2.5} sx={{ pb: 2 }}>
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
        <Box sx={{ position: 'absolute', left: -70, bottom: -120, width: 220, height: 220, borderRadius: '50%', border: `2px solid ${alpha(theme.palette.common.white, 0.14)}`, pointerEvents: 'none' }} />
        <Box sx={{ position: 'absolute', right: -50, top: -110, width: 280, height: 280, borderRadius: '50%', border: `2px solid ${alpha(theme.palette.common.white, 0.18)}`, pointerEvents: 'none' }} />
        <Box sx={{ position: 'absolute', right: 70, top: -170, width: 360, height: 360, borderRadius: '50%', border: `2px solid ${alpha(theme.palette.common.white, 0.1)}`, pointerEvents: 'none' }} />
        <Box sx={{ position: 'absolute', right: '38%', bottom: -60, width: 120, height: 120, borderRadius: '50%', bgcolor: alpha(theme.palette.common.white, 0.06), pointerEvents: 'none' }} />
        <Box
          sx={{
            position: 'relative',
            zIndex: 1,
            display: 'flex',
            alignItems: { sm: 'center' },
            flexDirection: { xs: 'column', sm: 'row' },
            gap: 2,
            justifyContent: 'space-between',
          }}
        >
          <Stack direction="row" alignItems="center" spacing={1.75}>
            <Tooltip title="Back">
              <IconButton
                onClick={() => goBack()}
                size="small"
                sx={{
                  color: 'common.white',
                  bgcolor: alpha(theme.palette.common.white, 0.18),
                  border: `1px solid ${alpha(theme.palette.common.white, 0.28)}`,
                  '&:hover': { bgcolor: alpha(theme.palette.common.white, 0.28) },
                }}
              >
                <ArrowBackOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <DoctorAvatar src={token.doctor.avatar} name={doctorLabel} size={52} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9 }}>
                Doctor fee details
              </Typography>
              <Stack direction="row" alignItems="center" gap={1.25} flexWrap="wrap">
                <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em', lineHeight: 1.15 }}>
                  Token #{String(token.tokenNumber).padStart(3, '0')}
                </Typography>
                <Chip
                  color={status.color}
                  label={status.label}
                  size="small"
                  sx={{ ...chipSx, borderRadius: 99, boxShadow: `0 2px 8px ${alpha(theme.palette.common.black, 0.15)}` }}
                />
              </Stack>
              <Typography variant="body2" sx={{ mt: 0.25, opacity: 0.9 }} fontWeight={500}>
                {patientLabel} · {doctorLabel}
              </Typography>
            </Box>
          </Stack>

          <Stack direction="row" gap={1} flexWrap="wrap">
            {canOpenPatient && (
              <Button
                variant="outlined"
                sx={{
                  borderRadius: 99,
                  fontWeight: 700,
                  px: 2,
                  textTransform: 'none',
                  color: 'common.white',
                  borderColor: alpha(theme.palette.common.white, 0.6),
                  '&:hover': { borderColor: 'common.white', bgcolor: alpha(theme.palette.common.white, 0.12) },
                }}
                onClick={() => navigate(`/patients/${token.patientId}`, { state: { from: location.pathname } })}
              >
                Open patient
              </Button>
            )}
            <Button
              variant="contained"
              sx={{
                borderRadius: 99,
                fontWeight: 800,
                px: 2.25,
                textTransform: 'none',
                bgcolor: 'common.white',
                color: 'primary.dark',
                boxShadow: `0 6px 16px ${alpha(theme.palette.common.black, 0.15)}`,
                '&:hover': { bgcolor: alpha(theme.palette.common.white, 0.9) },
              }}
              onClick={() => goBack()}
            >
              Back to reports
            </Button>
          </Stack>
        </Box>
      </Paper>

      {/* KPI cards — same style as OPD Reports (colored 4px left border, round icon) */}
      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' },
        }}
      >
        {summaryCards.map((c) => (
          <Paper
            key={c.label}
            elevation={0}
            sx={{
              ...softCard,
              p: 1.75,
              borderLeft: '4px solid',
              borderLeftColor: c.color,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              transition: 'transform 0.2s, box-shadow 0.2s',
              '&:hover': {
                transform: 'translateY(-2px)',
                boxShadow: isDark ? 'none' : `0 8px 24px ${alpha(theme.palette.common.black, 0.06)}`,
              },
            }}
          >
            <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={800} fontSize={13.5} noWrap>{c.label}</Typography>
                <Typography fontSize={11.5} color="text.secondary" noWrap>{c.note}</Typography>
              </Box>
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  flexShrink: 0,
                  display: 'grid',
                  placeItems: 'center',
                  color: c.color,
                  bgcolor: alpha(c.color, isDark ? 0.18 : 0.1),
                  '& svg': { fontSize: 18 },
                }}
              >
                {c.icon}
              </Box>
            </Stack>
            <Typography
              fontWeight={900}
              sx={{ mt: 'auto', pt: 1.25, fontSize: 22, lineHeight: 1.1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {c.value}
            </Typography>
          </Paper>
        ))}
      </Box>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.6fr) minmax(260px, 0.8fr)' } }}>
        {/* Visit details */}
        <Paper elevation={0} sx={{ ...softCard, overflow: 'hidden' }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 2.5, py: 1.75, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Box sx={sectionIconSx}>
              <ConfirmationNumberOutlinedIcon sx={{ fontSize: 20 }} />
            </Box>
            <Box>
              <Typography fontWeight={800} fontSize={15}>Visit details</Typography>
              <Typography variant="caption" color="text.secondary">Token, patient, doctor and fee type for this visit.</Typography>
            </Box>
          </Stack>
          <Box sx={{ p: 2, display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {detailRows.map((row) => (
              <Stack
                key={row.label}
                direction="row"
                spacing={1.25}
                alignItems="flex-start"
                sx={{
                  p: 1.5,
                  minWidth: 0,
                  borderRadius: '16px',
                  bgcolor: alpha(theme.palette.primary.main, isDark ? 0.06 : 0.03),
                  border: '1px solid',
                  borderColor: 'divider',
                  gridColumn: row.label === 'Reason' || row.label === 'Notes' ? { sm: '1 / -1' } : 'auto',
                }}
              >
                <Box
                  sx={{
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    flexShrink: 0,
                    display: 'grid',
                    placeItems: 'center',
                    color: 'primary.main',
                    bgcolor: alpha(theme.palette.primary.main, isDark ? 0.16 : 0.1),
                    '& svg': { fontSize: '17px !important', color: 'inherit !important' },
                  }}
                >
                  {row.icon}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography fontSize={11} color="text.secondary" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {row.label}
                  </Typography>
                  {typeof row.value === 'string' ? (
                    <Typography fontWeight={700} fontSize={14} sx={{ wordBreak: 'break-word' }}>
                      {row.value}
                    </Typography>
                  ) : (
                    <Box sx={{ mt: 0.25 }}>{row.value}</Box>
                  )}
                  {row.hint ? (
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      {row.hint}
                    </Typography>
                  ) : null}
                </Box>
              </Stack>
            ))}
          </Box>
        </Paper>

        {/* Doctor card — same style as the OPD Reports doctor card */}
        <Paper elevation={0} sx={{ ...softCard, p: 2, display: 'flex', flexDirection: 'column' }}>
          <Box>
            <Typography fontWeight={800} fontSize={15}>Doctor</Typography>
            <Typography fontSize={11.5} color="text.secondary">Consulted on this token</Typography>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', py: 2 }}>
            <Box sx={{ p: '4px', borderRadius: '50%', border: '3px solid', borderColor: alpha(theme.palette.primary.main, 0.35) }}>
              <DoctorAvatar src={token.doctor.avatar} name={doctorLabel} size={88} />
            </Box>
            <Typography fontWeight={800} fontSize={16} sx={{ mt: 1.5, maxWidth: '100%' }} noWrap>
              {doctorLabel}
            </Typography>
            <Chip
              label={`Consultation ${money(fee)}`}
              size="small"
              sx={{ mt: 0.75, height: 22, fontSize: 11.5, fontWeight: 700, borderRadius: 99, color: 'primary.main', bgcolor: alpha(theme.palette.primary.main, isDark ? 0.16 : 0.1) }}
            />
          </Box>
          {token.prescription ? (
            <Box sx={{ mt: 'auto', p: 1.5, borderRadius: '16px', bgcolor: alpha(theme.palette.primary.main, isDark ? 0.1 : 0.06), border: '1px solid', borderColor: alpha(theme.palette.primary.main, 0.16) }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>
                Prescription
              </Typography>
              <Typography fontWeight={700} fontSize={13.5} sx={{ mt: 0.25 }}>
                {token.prescription.diagnosis || 'On file'}
              </Typography>
              <Typography variant="caption" color="text.secondary" fontWeight={600}>
                {token.prescription.medicines.length} medicine
                {token.prescription.medicines.length === 1 ? '' : 's'}
                {token.prescription.pharmacyStatus
                  ? ` · ${token.prescription.pharmacyStatus.toLowerCase()}`
                  : ''}
              </Typography>
            </Box>
          ) : (
            <Box sx={{ mt: 'auto', p: 1.5, borderRadius: '16px', border: '1px dashed', borderColor: 'divider', textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary" fontWeight={600}>
                No prescription linked to this token.
              </Typography>
            </Box>
          )}
        </Paper>
      </Box>
    </Stack>
  );
}
