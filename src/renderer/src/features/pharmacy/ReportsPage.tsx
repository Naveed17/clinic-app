import { useState } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Tab, TableBody, TableCell, TableHead, TableRow, Tabs, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AssignmentReturnOutlinedIcon from '@mui/icons-material/AssignmentReturnOutlined';
import BiotechOutlinedIcon from '@mui/icons-material/BiotechOutlined';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import PointOfSaleOutlinedIcon from '@mui/icons-material/PointOfSaleOutlined';
import TrendingUpOutlinedIcon from '@mui/icons-material/TrendingUpOutlined';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { DateRangePickerField } from '@/components/DateRangePickerField';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { TablePager, softCardSx, tableSx } from '@/components/TableUI';
import { PAYMENT_METHODS, roundMoney, type ReportDay, type SalesReport } from '@shared/pharmacy';
import { ColorTile } from './ColorTile';
import { billCount, formatDay, money, saveCsv, todayYmd, usePharmacyQuery } from './pharmacyApi';
import { CardTable, EmptyRow, Figure, IconText, MedicineCell } from './PharmacyTable';
import { SalesBars } from './SalesBars';
import { SalesDonut } from './SalesDonut';

const PER_PAGE = 25;
/** Days of the small bars in a coloured card. */
const TILE_DAYS = 6;

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** The periods asked for most, up to today. */
function periods(): Array<{ label: string; from: string; to: string }> {
  const now = new Date();
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const to = todayYmd();
  return [
    { label: 'Today', from: to, to },
    { label: 'Last 7 days', from: ymd(new Date(y, m, d - 6)), to },
    { label: 'This month', from: ymd(new Date(y, m, 1)), to },
    { label: 'Last month', from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) },
  ];
}

/** A bar for each day, or for each month when there would be too many. */
function chartDays(days: ReportDay[], key: 'net' | 'profit'): Array<{ date: string; net: number }> {
  if (days.length <= 62) return days.map((d) => ({ date: d.date, net: d[key] }));
  const months = new Map<string, number>();
  for (const d of days) months.set(d.date.slice(0, 7), (months.get(d.date.slice(0, 7)) ?? 0) + d[key]);
  return [...months].map(([date, net]) => ({ date, net: roundMoney(net) }));
}

/** `text` is shown, `csv` goes to the file: plain numbers there, so Excel can add them up. */
interface Column<Row> {
  label: string;
  right?: boolean;
  csv: (row: Row) => string | number;
  text?: (row: Row) => string;
  /** Added up in the last row. */
  sum?: boolean;
}
interface View {
  key: string;
  label: string;
  empty: string;
  columns: Array<Pick<Column<never>, 'label' | 'right'>>;
  cells: string[][];
  totals: string[];
  csv: Array<Array<string | number>>;
}

function view<Row>(key: string, label: string, empty: string, rows: Row[], columns: Column<Row>[]): View {
  return {
    key, label, empty, columns,
    cells: rows.map((r) => columns.map((c) => c.text?.(r) ?? String(c.csv(r)))),
    totals: columns.map((c, i) => {
      if (i === 0) return 'Total';
      if (!c.sum) return '';
      const total = roundMoney(rows.reduce((n, r) => n + Number(c.csv(r)), 0));
      return c.text ? money(total) : String(total);
    }),
    csv: rows.map((r) => columns.map((c) => c.csv(r))),
  };
}
const amount = <Row,>(label: string, get: (row: Row) => number): Column<Row> => ({
  label, right: true, sum: true, csv: get, text: (r) => money(get(r)),
});
const when = (iso: string): string =>
  new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const views = (r: SalesReport): View[] => [
  view('days', 'By day', 'No sales in this period.', r.days.filter((d) => d.bills || d.returns || d.services || d.losses).reverse(), [
    { label: 'Date', csv: (d) => d.date, text: (d) => formatDay(d.date) },
    { label: 'Bills', right: true, sum: true, csv: (d) => d.bills },
    amount('Sales', (d) => d.sales),
    amount('Returns', (d) => d.returns),
    amount('Net sales', (d) => d.net),
    amount('Cost', (d) => d.cost),
    amount('Profit', (d) => d.profit),
    amount('Services and lab', (d) => d.services),
  ]),
  view('medicines', 'By medicine', 'No medicines sold in this period.', r.medicines, [
    { label: 'Medicine', csv: (m) => m.name },
    { label: 'Quantity', right: true, csv: (m) => m.quantity, text: (m) => `${m.quantity} ${m.unit}` },
    amount('Net sales', (m) => m.net),
    amount('Cost', (m) => m.cost),
    amount('Profit', (m) => m.profit),
  ]),
  view('returns', 'Returns', 'No returns in this period.', r.returns, [
    { label: 'Time', csv: (x) => x.at, text: (x) => when(x.at) },
    { label: 'Bill', csv: (x) => x.invoiceNumber },
    { label: 'Patient', csv: (x) => x.patientName },
    { label: 'Items', csv: (x) => x.items },
    { label: 'Reason', csv: (x) => x.reason },
    { label: 'By', csv: (x) => x.by ?? '' },
    amount('Given back', (x) => x.amount),
  ]),
  view('adjustments', 'Stock corrections', 'The stock was not corrected in this period.', r.adjustments, [
    { label: 'Time', csv: (x) => x.at, text: (x) => when(x.at) },
    { label: 'Medicine', csv: (x) => x.name },
    { label: 'Batch', csv: (x) => x.batchNumber },
    { label: 'Change', right: true, csv: (x) => x.quantity, text: (x) => `${x.quantity > 0 ? '+' : ''}${x.quantity} ${x.unit}` },
    amount('Value at cost', (x) => x.value),
    { label: 'Reason', csv: (x) => x.reason },
    { label: 'By', csv: (x) => x.by ?? '' },
  ]),
];

export function ReportsPage(): React.JSX.Element {
  const [range, setRange] = useState(() => ({ from: `${todayYmd().slice(0, 8)}01`, to: todayYmd() }));
  const [tab, setTab] = useState('days');
  const [page, setPage] = useState(0);
  const [chart, setChart] = useState<'net' | 'profit'>('net');
  const { palette } = useTheme();
  const { data, isLoading, error } = usePharmacyQuery('reports.sales', range);
  const { data: overview } = usePharmacyQuery('overview', undefined);
  const t = data?.totals;
  const all = data ? views(data) : [];
  const shown = all.find((v) => v.key === tab);
  const rows = shown?.cells ?? [];
  const pages = Math.ceil(rows.length / PER_PAGE);
  const lastDays = data && data.days.length > 1 ? data.days.slice(-TILE_DAYS) : [];
  const manyDays = (data?.days.length ?? 0) > 1;
  const choose = (from: string, to: string): void => {
    setRange({ from, to });
    setPage(0);
  };
  const facts: Array<[string, number | undefined, string]> = [
    ...(data?.payments ?? []).map((p): [string, number, string] => [
      `Received: ${PAYMENT_METHODS.find((m) => m.value === p.method)?.label ?? p.method}`, p.amount, 'Less money given back',
    ]),
    ['Stock lost or damaged', t?.losses, 'At cost, not taken off the profit'],
    ['Stock value now', overview?.stockValue, 'At cost'],
    ['Owed to suppliers now', overview?.supplierDues, 'All suppliers together'],
  ];

  return (
    // Room below, so the chat button does not cover the last row.
    <Stack spacing={2.5} sx={{ pb: 9 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={2}>
        <Box>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>Pharmacy Reports</Typography>
          <Typography variant="body2" color="text.secondary">Returns count on the day they came back.</Typography>
        </Box>
        <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap spacing={1}>
          {periods().map((p) => {
            const on = p.from === range.from && p.to === range.to;
            return (
              <Chip
                key={p.label} label={p.label} onClick={() => choose(p.from, p.to)}
                color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} sx={{ fontWeight: 600 }}
              />
            );
          })}
          <LocalizationProvider dateAdapter={AdapterDateFns}>
            <DateRangePickerField dateFrom={range.from} dateTo={range.to} onChange={choose} />
          </LocalizationProvider>
        </Stack>
      </Stack>
      {error && <Alert severity="error">{error.message}</Alert>}
      {t && t.noCost > 0 && (
        <Alert severity="info">
          {t.noCost} sold {t.noCost === 1 ? 'line has' : 'lines have'} no cost, because the medicine was sold before its stock was entered. The real profit is lower.
        </Alert>
      )}

      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' } }}>
        <ColorTile loading={isLoading} color={palette.primary.main} icon={<PointOfSaleOutlinedIcon />} label="Medicine sales"
          value={t && money(t.net)} note={t && `${billCount(t.bills)}, after returns`} bars={lastDays.map((d) => d.net)} />
        <ColorTile loading={isLoading} color={palette.info.main} icon={<TrendingUpOutlinedIcon />} label="Profit"
          value={t && money(t.profit)} note={t && `${t.net > 0 ? `${((t.profit / t.net) * 100).toFixed(1)}% of sales · ` : ''}Cost ${money(t.cost)}`}
          bars={lastDays.map((d) => d.profit)} />
        <ColorTile loading={isLoading} color={palette.warning.main} icon={<AssignmentReturnOutlinedIcon />} label="Returned by patients"
          value={t && money(t.returns)} note={data && `${data.returns.length} ${data.returns.length === 1 ? 'return' : 'returns'}`} />
        <ColorTile loading={isLoading} color={palette.secondary.main} icon={<BiotechOutlinedIcon />} label="Services and lab"
          value={t && money(t.services)} note="Not in the profit" />
      </Box>

      {data && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: manyDays ? 'minmax(0, 2fr) minmax(0, 1fr)' : '1fr 1fr' } }}>
          {manyDays && (
            <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography fontWeight={800} fontSize={17}>
                  {chart === 'net' ? 'Medicine sales' : 'Profit'} by {data.days.length > 62 ? 'month' : 'day'}
                </Typography>
                <ToggleButtonGroup
                  exclusive size="small" color="primary" value={chart} aria-label="Figure in the chart"
                  onChange={(_, v: 'net' | 'profit' | null) => v && setChart(v)}
                >
                  <ToggleButton value="net" sx={{ px: 2 }}>Sales</ToggleButton>
                  <ToggleButton value="profit" sx={{ px: 2 }}>Profit</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
              <SalesBars days={chartDays(data.days, chart)} height={310} color={chart === 'net' ? undefined : palette.info.main} />
            </Paper>
          )}
          <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
            <Typography fontWeight={800} fontSize={17} sx={{ mb: 1 }}>Best sellers</Typography>
            <SalesDonut total={data.totals.net} top={data.medicines.filter((m) => m.net > 0).slice(0, 3)} empty="No medicines sold in this period." />
          </Paper>
          <Paper elevation={0} sx={{ ...softCardSx, p: 2, gridColumn: manyDays ? { lg: 'span 2' } : undefined }}>
            <Typography fontWeight={800} fontSize={17} sx={{ mb: 1.5 }}>Money and stock</Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: `repeat(auto-fit, minmax(${manyDays ? 180 : 220}px, 1fr))` }}>
              {facts.map(([label, value, note]) => (
                <Box key={label} sx={{ pl: 1.5, borderLeft: '3px solid', borderColor: 'divider' }}>
                  <Typography fontSize={13} color="text.secondary">{label}</Typography>
                  <Typography fontSize={19} fontWeight={800}>{value === undefined ? '—' : money(value)}</Typography>
                  <Typography fontSize={12} color="text.secondary">{note}</Typography>
                </Box>
              ))}
            </Box>
          </Paper>
        </Box>
      )}

      <Paper elevation={0} sx={softCardSx}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Tabs value={tab} onChange={(_, v: string) => { setTab(v); setPage(0); }} variant="scrollable">
            {['By day', 'By medicine', 'Returns', 'Stock corrections'].map((label, i) => (
              <Tab key={label} label={label} value={['days', 'medicines', 'returns', 'adjustments'][i]} />
            ))}
          </Tabs>
          <Button
            startIcon={<FileDownloadOutlinedIcon />}
            disabled={rows.length === 0}
            onClick={() => shown && saveCsv(`Pharmacy_${shown.key}_${range.from}_${range.to}`, shown.columns.map((c) => c.label), shown.csv)}
          >
            Export CSV
          </Button>
        </Stack>
        <CardTable sx={{ px: 2, py: 1.5 }}>
          <TableHead sx={tableSx.head}>
            <TableRow>
              {shown?.columns.map((c) => <TableCell key={c.label} align={c.right ? 'right' : 'left'}>{c.label}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading && <TableRowsSkeleton cols={6} rows={5} />}
            {shown && rows.length === 0 && (
              <EmptyRow cols={shown.columns.length}>{shown.empty}</EmptyRow>
            )}
            {rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map((cells, i) => (
              <TableRow key={i} sx={tableSx.row}>
                {cells.map((c, n) => {
                  const { label, right } = shown?.columns[n] ?? {};
                  return (
                    <TableCell key={n} align={right ? 'right' : 'left'}>
                      {label === 'Date' || label === 'Time' ? <IconText>{c}</IconText>
                        : label === 'Medicine' ? <MedicineCell name={c} />
                        : right ? <Figure value={c} />
                        : c || '—'}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {shown && rows.length > 1 && page === pages - 1 && (
              <TableRow sx={{ '& td': { fontWeight: 800, borderTop: '1px solid', borderColor: 'divider', whiteSpace: 'nowrap' } }}>
                {shown.totals.map((c, n) => <TableCell key={n} align={shown.columns[n]?.right ? 'right' : 'left'}>{c}</TableCell>)}
              </TableRow>
            )}
          </TableBody>
        </CardTable>
        {rows.length > PER_PAGE && <TablePager page={page} rowsPerPage={PER_PAGE} total={rows.length} onPageChange={setPage} />}
      </Paper>
    </Stack>
  );
}
