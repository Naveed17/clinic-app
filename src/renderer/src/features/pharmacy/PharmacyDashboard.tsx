import { useState } from 'react';
import { Alert, Box, Button, Chip, Paper, Skeleton, Stack, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';
import AddShoppingCartOutlinedIcon from '@mui/icons-material/AddShoppingCartOutlined';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import EventBusyOutlinedIcon from '@mui/icons-material/EventBusyOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import PointOfSaleOutlinedIcon from '@mui/icons-material/PointOfSaleOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import TrendingUpOutlinedIcon from '@mui/icons-material/TrendingUpOutlined';
import { useNavigate } from 'react-router-dom';
import medicinesImg from '@/assets/dashboard/pharmacy-medicines.svg';
import { LiveClock } from '@/components/LiveClock';
import { MiniCalendar } from '@/components/MiniCalendar';
import { chipSx, softCardSx, tableSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { formatStock, roundMoney, type PharmacyOverview } from '@shared/pharmacy';
import { billCount, formatExpiry, money, thisMonth, usePharmacyQuery } from './pharmacyApi';
import { CardTable, EmptyRow, Figure, IconText, MedicineCell, NameCell } from './PharmacyTable';
import { PeriodPicker } from './PeriodPicker';
import { SalesBars } from './SalesBars';
import { SalesDonut } from './SalesDonut';
import { TaxReport } from './TaxReport';

/** The same cards and columns as the admin dashboard. */
const cardSx = { borderRadius: '24px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' } as const;
const sideGridSx = { display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' } } as const;

function StatCard({
  color, icon, label, value, note, loading,
}: { color: string; icon: React.ReactNode; label: string; value: string | number | undefined; note?: string; loading: boolean }): React.JSX.Element {
  return (
    <Paper elevation={0} sx={{ ...cardSx, p: 3, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap sx={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.1 }}>
          {loading ? <Skeleton width={110} /> : (value ?? '—')}
        </Typography>
        <Typography noWrap fontWeight={800} sx={{ mt: 0.75, fontSize: '0.9rem' }}>{label}</Typography>
        <Typography noWrap variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25, fontWeight: 500, minHeight: 20 }}>{note}</Typography>
      </Box>
      <Box sx={{ width: 58, height: 58, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(color, 0.14), color }}>
        {icon}
      </Box>
    </Paper>
  );
}

/** Same size and place for the picture and its shadow. It is taller than the card, so it reaches out at the top. */
const pictureSx = { position: 'absolute', right: { sm: 16, xl: 48 }, bottom: 4, height: 'calc(100% + 40px)', width: 'auto', maxWidth: 380, objectFit: 'contain', objectPosition: 'bottom' } as const;

/** The big green card on top: what the counter sold today. */
function TodayBanner({
  data, onNewBill, onStockIn,
}: { data: PharmacyOverview | undefined; onNewBill?: () => void; onStockIn?: () => void }): React.JSX.Element {
  const { palette } = useTheme();
  const { white } = palette.common;
  const ring = { position: 'absolute', borderRadius: '50%', pointerEvents: 'none' } as const;
  const today = data?.today;
  const yesterday = data?.trend.at(-2)?.net ?? 0;
  const more = roundMoney((today?.net ?? 0) - yesterday);
  const facts = [
    { label: 'Bills', value: today?.bills, icon: <ReceiptLongOutlinedIcon /> },
    { label: 'Profit', value: today && money(today.profit), icon: <TrendingUpOutlinedIcon /> },
    { label: 'Top this month', value: data && (data.topMedicines[0]?.name ?? 'None yet'), icon: <MedicationOutlinedIcon /> },
  ];
  return (
    <Paper
      elevation={0}
      sx={{
        p: { xs: 3, md: 4 }, borderRadius: 1, position: 'relative', overflow: 'visible', minHeight: 350, display: 'flex', alignItems: 'center',
        // The theme's border would show the gradient starting over, as a light line on the left edge.
        border: 'none',
        // Deep enough for white text in both themes.
        background: 'linear-gradient(120deg, #064e3b 0%, #0b6b45 42%, #15803d 68%, #2fb563 100%)',
        color: white, boxShadow: '0 14px 34px rgba(6, 78, 59, 0.32)',
      }}
    >
      <Box sx={{ ...ring, right: 45, bottom: 14, width: 280, height: 280, border: `2px solid ${alpha(white, 0.16)}` }} />
      <Box sx={{ ...ring, right: 120, bottom: 7, width: 340, height: 340, border: `2px solid ${alpha(white, 0.1)}` }} />
      <Box sx={{ zIndex: 1, minWidth: 0, width: '100%', maxWidth: { xs: '100%', sm: 'calc(100% - 370px)' } }}>
        <Typography fontSize={13} fontWeight={600} sx={{ color: alpha(white, 0.78) }}>
          {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
        </Typography>
        <Typography fontSize={17} fontWeight={700} sx={{ mt: 1.5 }}>Medicine sales today</Typography>
        <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap columnGap={2} rowGap={0.5}>
          <Typography component="p" sx={{ fontSize: 54, fontWeight: 900, letterSpacing: '-0.035em', lineHeight: 1.2 }}>
            {today ? money(today.net) : <Skeleton width={200} sx={{ bgcolor: alpha(white, 0.2) }} />}
          </Typography>
          {data && (
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1.25, py: 0.5, borderRadius: 99, bgcolor: alpha(white, 0.16), '& svg': { fontSize: 16 } }}>
              {more > 0 ? <ArrowUpwardIcon /> : more < 0 ? <ArrowDownwardIcon /> : null}
              <Typography fontSize={13} fontWeight={700}>
                {more === 0 ? 'Same as yesterday' : `${money(Math.abs(more))} ${more > 0 ? 'more' : 'less'} than yesterday`}
              </Typography>
            </Stack>
          )}
        </Stack>
        <Stack direction="row" flexWrap="wrap" useFlexGap columnGap={3.5} rowGap={1.5} sx={{ mt: 2 }}>
          {facts.map((f) => (
            <Stack key={f.label} direction="row" alignItems="center" spacing={1.25} sx={{ minWidth: 0 }}>
              <Box sx={{ width: 38, height: 38, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: alpha(white, 0.14), '& svg': { fontSize: 20 } }}>
                {f.icon}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontSize={12} fontWeight={500} sx={{ color: alpha(white, 0.78) }}>{f.label}</Typography>
                <Typography fontSize={15} fontWeight={800} noWrap sx={{ maxWidth: 190, lineHeight: 1.3 }}>{f.value ?? '—'}</Typography>
              </Box>
            </Stack>
          ))}
        </Stack>
        {onNewBill && (
          <Stack direction="row" spacing={1.25} sx={{ mt: 3 }}>
            <Button
              variant="contained" size="large" startIcon={<PointOfSaleOutlinedIcon />} onClick={onNewBill}
              sx={{ bgcolor: white, color: '#065f46', fontWeight: 800, boxShadow: '0 6px 16px rgba(0, 0, 0, 0.18)', '&:hover': { bgcolor: '#ecfdf5' } }}
            >
              New bill
            </Button>
            <Button
              size="large" startIcon={<AddShoppingCartOutlinedIcon />} onClick={onStockIn}
              sx={{ color: white, fontWeight: 700, px: 2.25, bgcolor: alpha(white, 0.14), '&:hover': { bgcolor: alpha(white, 0.24) } }}
            >
              Stock In
            </Button>
          </Stack>
        )}
      </Box>
      <Box sx={{ display: { xs: 'none', sm: 'block' }, pointerEvents: 'none' }}>
        {/* The shadow falls on the card behind the picture, so it ends where the card ends. */}
        <Box aria-hidden sx={{ position: 'absolute', inset: 0, overflow: 'hidden', borderRadius: 1 }}>
          <Box component="img" src={medicinesImg} alt="" sx={{ ...pictureSx, filter: 'brightness(0) blur(16px)', opacity: 0.4, transform: 'translate(30px, 12px)' }} />
        </Box>
        <Box component="img" src={medicinesImg} alt="" sx={pictureSx} />
      </Box>
    </Paper>
  );
}

function ListCard({
  title, more, empty, onOpen, children,
}: { title: string; more: number; empty: string; onOpen?: () => void; children: React.ReactNode[] }): React.JSX.Element {
  return (
    <Paper elevation={0} sx={{ ...cardSx, p: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1, minHeight: 32 }}>
        <Typography fontWeight={800}>{title}</Typography>
        {onOpen && <Button size="small" onClick={onOpen}>Open</Button>}
      </Stack>
      {children.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>{empty}</Typography>
      ) : (
        <CardTable><TableBody>{children}</TableBody></CardTable>
    )}
    {more > 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>and {more} more</Typography>}
  </Paper>
);
}

/** Pharmacist's home, and the view-only pharmacy page of the admin. */
export function PharmacyDashboard(): React.JSX.Element {
const { palette } = useTheme();
const navigate = useNavigate();
const { user } = useAuth();
const { data, isLoading, error } = usePharmacyQuery('overview', undefined);
// The admin only looks: the pages behind the figures belong to the pharmacist.
const own = user?.role === 'pharmacist';
const open = (path: string): (() => void) | undefined => (own ? () => navigate(path) : undefined);
const [taxRange, setTaxRange] = useState(thisMonth);
const [view, setView] = useState<'overview' | 'tax'>('overview');
const month = data?.month;

return (
  <Stack spacing={3} sx={{ pb: 9 }}>
    <Stack direction="row" justifyContent="space-between" alignItems="flex-end" sx={{ gap: 2 }}>
      {/* The switch stays on the left: the picture of the banner reaches up on the right. */}
      <Stack direction="row" alignItems="flex-end" flexWrap="wrap" useFlexGap spacing={3} sx={{ minWidth: 0 }}>
      <Box>
        <Typography variant="body2" color="text.secondary" fontWeight={600}>
          {own ? `Hi ${user.name},` : 'Sales, stock and what needs attention'}
        </Typography>
        <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em', mt: 0.25 }}>
          {own ? 'Welcome Back!' : 'Pharmacy'}
        </Typography>
      </Box>
        {user?.role === 'admin' && (
          <ToggleButtonGroup exclusive size="small" color="primary" value={view} aria-label="Part of the page" onChange={(_, v: 'overview' | 'tax' | null) => v && setView(v)}>
            <ToggleButton value="overview" sx={{ px: 2 }}>Overview</ToggleButton>
            <ToggleButton value="tax" sx={{ px: 2, whiteSpace: 'nowrap' }}>Sales tax</ToggleButton>
          </ToggleButtonGroup>
        )}
      </Stack>
      <LiveClock />
    </Stack>

    {view === 'tax' ? (
      <Paper elevation={0} sx={softCardSx}>
        <Box sx={{ px: 2.5, py: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
          <PeriodPicker value={taxRange} onChange={(from, to) => setTaxRange({ from, to })} />
        </Box>
        <TaxReport range={taxRange} />
      </Paper>
    ) : (<>
    {error && <Alert severity="error">{error.message}</Alert>}
    {data && data.billsWhileOff > 0 && (
      <Alert
        severity="warning"
        action={open('/pharmacy/stock') && <Button color="inherit" onClick={open('/pharmacy/stock')}>Count stock</Button>}
      >
        {billCount(data.billsWhileOff)} {data.billsWhileOff === 1 ? 'was' : 'were'} made while the Pharmacy module was off. Nothing
        was taken from the stock for {data.billsWhileOff === 1 ? 'it' : 'them'}, so please count the stock.
      </Alert>
    )}

    <Box sx={sideGridSx}>
      <TodayBanner data={data} onNewBill={open('/pharmacy/pos')} onStockIn={open('/pharmacy/stock-in')} />
      <MiniCalendar />
    </Box>

    <Box sx={sideGridSx}>
      <Stack spacing={2.5} sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
          <StatCard loading={isLoading} color={palette.success.main} icon={<PointOfSaleOutlinedIcon />} label="Medicine sales"
            value={month && money(month.net)} note={month && `${billCount(month.bills)} this month`} />
          <StatCard loading={isLoading} color={palette.info.main} icon={<TrendingUpOutlinedIcon />} label="Profit"
            value={month && money(month.profit)} note="Medicines only, this month" />
          <StatCard loading={isLoading} color={palette.warning.main} icon={<Inventory2OutlinedIcon />} label="Low stock"
            value={data?.lowStock} note={data && `${data.outOfStock} out of stock`} />
          <StatCard loading={isLoading} color={palette.error.main} icon={<EventBusyOutlinedIcon />} label="Expired or expiring"
            value={data?.expiring} note={data && `In 90 days, ${data.expired} already expired`} />
        </Box>

        <Paper elevation={0} sx={{ ...cardSx, p: 3 }}>
          <Typography variant="h6" fontWeight={800} fontSize="1.1rem">Medicine sales</Typography>
          <Typography variant="caption" color="text.secondary">Last 14 days, after returns</Typography>
          <Box sx={{ mt: 2 }}><SalesBars days={data?.trend ?? []} height={300} /></Box>
        </Paper>
      </Stack>

      <Stack spacing={2.5} sx={{ minWidth: 0 }}>
        <Paper elevation={0} sx={{ ...cardSx, p: 3 }}>
          <Typography variant="h6" fontWeight={800} fontSize="1.05rem" sx={{ mb: 1.5 }}>Best sellers this month</Typography>
          {data && <SalesDonut total={data.month.net} top={data.topMedicines} />}
        </Paper>
        <Paper elevation={0} sx={{ ...cardSx, p: 3, flex: 1 }}>
          <Typography variant="h6" fontWeight={800} fontSize="1.05rem" sx={{ mb: 1.5 }}>Money and stock</Typography>
          <Stack spacing={1.25}>
            {data && ([
              ['Stock value at cost', data.stockValue, palette.primary.main],
              ['Owed to suppliers', data.supplierDues, palette.warning.main],
              ['Returned today', data.today.returns, palette.error.main],
              ['Services and lab today', data.today.services, palette.info.main],
            ] as const).map(([label, value, color]) => (
              <Stack
                key={label} direction="row" justifyContent="space-between" alignItems="center" spacing={1}
                sx={{ px: 1.75, py: 1.25, borderRadius: '16px', bgcolor: alpha(color, 0.08), border: `1px solid ${alpha(color, 0.16)}` }}
              >
                <Typography fontSize={13} color="text.secondary" fontWeight={600} noWrap>{label}</Typography>
                <Typography fontSize={14} fontWeight={800} noWrap sx={{ flexShrink: 0 }}>{money(value)}</Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
      </Stack>
    </Box>

    <Paper elevation={0} sx={{ ...cardSx, p: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1, minHeight: 32 }}>
        <Typography fontWeight={800} fontSize={17}>Recent sales</Typography>
        {open('/pharmacy/bills') && <Button size="small" onClick={open('/pharmacy/bills')}>Open</Button>}
      </Stack>
        <CardTable>
          <TableHead sx={tableSx.head}>
            <TableRow>
              <TableCell>Patient</TableCell>
              <TableCell>Items</TableCell>
              <TableCell>Time</TableCell>
              <TableCell align="right">Total</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data?.recentSales.length === 0 && (
              <EmptyRow cols={4}>No bills yet.</EmptyRow>
            )}
            {data?.recentSales.map((s) => (
              <TableRow key={s.id} onClick={open(`/pharmacy/bills/${s.id}`)} sx={{ ...tableSx.row, cursor: open('') ? 'pointer' : 'default' }}>
                <TableCell><NameCell name={s.patientName} sub={s.invoiceNumber} /></TableCell>
                <TableCell sx={{ maxWidth: 340 }}><Typography fontSize={13} noWrap>{s.items}</Typography></TableCell>
                <TableCell>
                  <IconText tone="warning" icon={<AccessTimeOutlinedIcon />}>
                    {new Date(s.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </IconText>
                </TableCell>
                <TableCell align="right">
                  {s.status === 'REFUNDED' ? <Chip size="small" color="warning" label="Returned" sx={chipSx} /> : <Figure value={money(s.total)} />}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </CardTable>
      </Paper>

      {data && (
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
          <ListCard title="Low stock" more={data.lowStock - data.lowStockItems.length} empty="Nothing is running low." onOpen={open('/pharmacy/products')}>
            {data.lowStockItems.map((p) => (
              <TableRow key={p.id} sx={tableSx.row}>
                <TableCell><MedicineCell name={p.name} sub={p.baseUnit} /></TableCell>
                <TableCell align="right">
                  <Chip size="small" sx={chipSx} color={p.stock > 0 ? 'warning' : 'error'} label={p.stock > 0 ? `${formatStock(p.stock, p.packs, p.baseUnit)} left` : 'Out of stock'} />
                </TableCell>
              </TableRow>
            ))}
          </ListCard>
          <ListCard title="Expired or expiring soon" more={data.expiring - data.expiringItems.length} empty="Nothing expires in the next 90 days." onOpen={open('/pharmacy/stock')}>
            {data.expiringItems.map((b) => (
              <TableRow key={b.id} sx={tableSx.row}>
                <TableCell><MedicineCell name={b.name} sub={`Batch ${b.batchNumber}`} /></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatStock(b.quantity, b.packs, b.baseUnit)}</TableCell>
                <TableCell align="right">
                  <Chip size="small" sx={chipSx} color={b.expired ? 'error' : 'warning'} label={`${b.expired ? 'Expired' : 'Expires'} ${formatExpiry(b.expiryDate)}`} />
                </TableCell>
              </TableRow>
            ))}
          </ListCard>
        </Box>
      )}
    </>)}
    </Stack>
  );
}
