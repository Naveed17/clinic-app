import { useState } from 'react';
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';
import EventBusyOutlinedIcon from '@mui/icons-material/EventBusyOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import PointOfSaleOutlinedIcon from '@mui/icons-material/PointOfSaleOutlined';
import TrendingUpOutlinedIcon from '@mui/icons-material/TrendingUpOutlined';
import { useNavigate } from 'react-router-dom';
import { chipSx, softCardSx, tableSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { formatStock } from '@shared/pharmacy';
import { ColorTile } from './ColorTile';
import { billCount, formatExpiry, money, typeLabel, usePharmacyQuery } from './pharmacyApi';
import { CardTable, EmptyRow, Figure, IconText, MedicineCell, NameCell } from './PharmacyTable';
import { SalesBars } from './SalesBars';
import { SalesDonut } from './SalesDonut';

/** Days of the small bars in a coloured card. */
const TILE_DAYS = 6;

function ListCard({
  title, more, empty, onOpen, children,
}: { title: string; more: number; empty: string; onOpen?: () => void; children: React.ReactNode[] }): React.JSX.Element {
  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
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
const theme = useTheme();
const navigate = useNavigate();
const { user } = useAuth();
const { data, isLoading, error } = usePharmacyQuery('overview', undefined);
// The admin only looks: the pages behind the figures belong to the pharmacist.
const open = (path: string): (() => void) | undefined => (user?.role === 'pharmacist' ? () => navigate(path) : undefined);
const [period, setPeriod] = useState<'today' | 'month'>('month');
const sales = data?.[period];
const lastDays = data?.trend.slice(-TILE_DAYS) ?? [];
const { palette } = theme;

return (
  <Stack spacing={2.5}>
    <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={2}>
      <Box>
        <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>
          {user?.role === 'pharmacist' ? `Welcome ${user.name}!` : 'Pharmacy'}
        </Typography>
        <Typography variant="body2" color="text.secondary">Sales, stock and what needs attention.</Typography>
      </Box>
      {open('/pharmacy/pos') && <Button variant="contained" startIcon={<PointOfSaleOutlinedIcon />} onClick={open('/pharmacy/pos')}>New bill</Button>}
    </Stack>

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

    <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography fontWeight={800} fontSize={17}>Pharmacy results</Typography>
        <TextField select size="small" value={period} onChange={(e) => setPeriod(e.target.value as 'today' | 'month')} slotProps={{ htmlInput: { 'aria-label': 'Period of sales and profit' } }} sx={{ minWidth: 140 }}>
          <MenuItem value="today">Today</MenuItem>
          <MenuItem value="month">This month</MenuItem>
        </TextField>
      </Stack>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' } }}>
        <ColorTile loading={isLoading} color={palette.primary.main} icon={<PointOfSaleOutlinedIcon />} label="Medicine sales"
          value={sales && money(sales.net)} note={sales && billCount(sales.bills)} bars={lastDays.map((d) => d.net)} />
        <ColorTile loading={isLoading} color={palette.info.main} icon={<TrendingUpOutlinedIcon />} label="Profit"
          value={sales && money(sales.profit)} note="Medicines only" bars={lastDays.map((d) => d.profit)} />
        <ColorTile loading={isLoading} color={palette.warning.main} icon={<Inventory2OutlinedIcon />} label="Low stock"
          value={data?.lowStock} note={data && `${data.outOfStock} out of stock`} />
        <ColorTile loading={isLoading} color={palette.error.main} icon={<EventBusyOutlinedIcon />} label="Expired or expiring in 90 days"
          value={data?.expiring} note={data && `${data.expired} already expired`} />
      </Box>
      {data && (
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={3} sx={{ mt: 2, px: 0.5 }}>
          {([
            ['Stock value at cost', data.stockValue],
            ['Owed to suppliers', data.supplierDues],
            ['Returned today', data.today.returns],
            ['Services and lab today', data.today.services],
          ] as const).map(([label, value]) => (
            <Typography key={label} variant="body2" color="text.secondary">
              {label} <Box component="span" sx={{ fontWeight: 800, color: 'text.primary' }}>{money(value)}</Box>
            </Typography>
          ))}
        </Stack>
      )}
    </Paper>

    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 2fr)' } }}>
      <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
        <Typography fontWeight={800} fontSize={17} sx={{ mb: 1 }}>Best sellers this month</Typography>
        {data && <SalesDonut total={data.month.net} top={data.topMedicines} />}
      </Paper>
      <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
        <Typography fontWeight={800} fontSize={17} sx={{ mb: 1 }}>Medicine sales, last 14 days</Typography>
        <SalesBars days={data?.trend ?? []} height={320} />
      </Paper>
    </Box>

    <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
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
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, alignItems: 'start' }}>
          <ListCard title="Low stock" more={data.lowStock - data.lowStockItems.length} empty="Nothing is running low." onOpen={open('/pharmacy/products')}>
            {data.lowStockItems.map((p) => (
              <TableRow key={p.id} sx={tableSx.row}>
                <TableCell><MedicineCell name={p.name} sub={typeLabel(p.type)} /></TableCell>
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
    </Stack>
  );
}
