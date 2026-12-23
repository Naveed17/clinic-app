import { useState } from 'react';
import {
  Alert, Box, Button, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Typography,
} from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { DateRangePickerField } from '@/components/DateRangePickerField';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { TablePager, softCardSx } from '@/components/TableUI';
import { PAYMENT_METHODS, type SalesReport } from '@shared/pharmacy';
import { billCount, formatDay, money, saveCsv, todayYmd, usePharmacyQuery } from './pharmacyApi';
import { SalesBars } from './SalesBars';
import { StatTile } from './StatTile';

const PER_PAGE = 25;

/** `text` is shown, `csv` goes to the file: plain numbers there, so Excel can add them up. */
interface Column<Row> {
  label: string;
  right?: boolean;
  csv: (row: Row) => string | number;
  text?: (row: Row) => string;
}
interface View {
  key: string;
  label: string;
  empty: string;
  columns: Array<Pick<Column<never>, 'label' | 'right'>>;
  cells: string[][];
  csv: Array<Array<string | number>>;
}

function view<Row>(key: string, label: string, empty: string, rows: Row[], columns: Column<Row>[]): View {
  return {
    key, label, empty, columns,
    cells: rows.map((r) => columns.map((c) => c.text?.(r) ?? String(c.csv(r)))),
    csv: rows.map((r) => columns.map((c) => c.csv(r))),
  };
}
const amount = <Row,>(label: string, get: (row: Row) => number): Column<Row> => ({
  label, right: true, csv: get, text: (r) => money(get(r)),
});
const when = (iso: string): string =>
  new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const views = (r: SalesReport): View[] => [
  view('days', 'By day', 'No sales in this period.', r.days.filter((d) => d.bills || d.returns || d.services || d.losses).reverse(), [
    { label: 'Date', csv: (d) => d.date, text: (d) => formatDay(d.date) },
    { label: 'Bills', right: true, csv: (d) => d.bills },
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
  const { data, isLoading, error } = usePharmacyQuery('reports.sales', range);
  const { data: overview } = usePharmacyQuery('overview', undefined);
  const t = data?.totals;
  const all = data ? views(data) : [];
  const shown = all.find((v) => v.key === tab);
  const rows = shown?.cells ?? [];

  return (
    <Stack spacing={2.5}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={2}>
        <Box>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>Pharmacy Reports</Typography>
          <Typography variant="body2" color="text.secondary">Returns count on the day they came back.</Typography>
        </Box>
        <DateRangePickerField
          dateFrom={range.from}
          dateTo={range.to}
          onChange={(from, to) => { setRange({ from, to }); setPage(0); }}
        />
      </Stack>
      {error && <Alert severity="error">{error.message}</Alert>}
      {t && t.noCost > 0 && (
        <Alert severity="info">
          {t.noCost} sold {t.noCost === 1 ? 'line has' : 'lines have'} no cost, because the medicine was sold before its stock was entered. The real profit is lower.
        </Alert>
      )}

      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' } }}>
        <StatTile loading={isLoading} label="Net sales" value={t && money(t.net)} note={t && `${billCount(t.bills)} · ${money(t.returns)} returned`} />
        <StatTile loading={isLoading} label="Profit" value={t && money(t.profit)} note={t && `Cost ${money(t.cost)}`} />
        <StatTile loading={isLoading} label="Services and lab" value={t && money(t.services)} note="Not in the profit" />
        <StatTile loading={isLoading} label="Stock lost or damaged" value={t && money(t.losses)} note="At cost, not taken off the profit" />
        {data?.payments.map((p) => (
          <StatTile
            key={p.method}
            label={`Received: ${PAYMENT_METHODS.find((m) => m.value === p.method)?.label ?? p.method}`}
            value={money(p.amount)}
            note="Less money given back"
          />
        ))}
        <StatTile label="Stock value now" value={overview && money(overview.stockValue)} note="At cost" />
        <StatTile label="Owed to suppliers now" value={overview && money(overview.supplierDues)} />
      </Box>

      {data && data.days.length > 1 && data.days.length <= 62 && (
        <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
          <Typography fontWeight={800} sx={{ mb: 1 }}>Net medicine sales by day</Typography>
          <SalesBars days={data.days} />
        </Paper>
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
        <TableContainer sx={{ px: 1 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {shown?.columns.map((c) => <TableCell key={c.label} align={c.right ? 'right' : 'left'}>{c.label}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {isLoading && <TableRowsSkeleton cols={6} rows={5} />}
              {shown && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={shown.columns.length} sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>{shown.empty}</TableCell>
                </TableRow>
              )}
              {rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map((cells, i) => (
                <TableRow key={i}>
                  {cells.map((c, n) => <TableCell key={n} align={shown?.columns[n]?.right ? 'right' : 'left'}>{c}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {rows.length > PER_PAGE && <TablePager page={page} rowsPerPage={PER_PAGE} total={rows.length} onPageChange={setPage} />}
      </Paper>
    </Stack>
  );
}
