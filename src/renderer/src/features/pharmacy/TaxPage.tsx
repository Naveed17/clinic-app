import { useState } from 'react';
import { Alert, Box, Button, Chip, Stack, TableBody, TableCell, TableHead, TableRow } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AccountBalanceOutlinedIcon from '@mui/icons-material/AccountBalanceOutlined';
import AssignmentReturnOutlinedIcon from '@mui/icons-material/AssignmentReturnOutlined';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import PercentOutlinedIcon from '@mui/icons-material/PercentOutlined';
import PointOfSaleOutlinedIcon from '@mui/icons-material/PointOfSaleOutlined';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { TablePager, TablePageShell, chipSx, tableSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { ColorTile } from './ColorTile';
import { PeriodPicker } from './PeriodPicker';
import { billCount, money, saveCsv, thisMonth, usePharmacyQuery } from './pharmacyApi';
import { EmptyRow, Figure, IconText } from './PharmacyTable';

const PER_PAGE = 25;
const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const rateText = (rate: number | null): string => (rate === null ? '—' : `${rate}%`);

/** The sales tax of a period, bill by bill. Tax given back with a return is a line of its own, with a minus. */
export function TaxPage(): React.JSX.Element {
  const { palette } = useTheme();
  const { user } = useAuth();
  const [range, setRange] = useState(thisMonth);
  const [page, setPage] = useState(0);
  const { data, isLoading, isFetching, error } = usePharmacyQuery('reports.tax', range);
  const { data: rateNow } = usePharmacyQuery('tax.get', undefined);
  const rows = data?.rows ?? [];
  // The table can get shorter behind the page that is open.
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / PER_PAGE) - 1));
  const last = current >= Math.ceil(rows.length / PER_PAGE) - 1;
  const returns = rows.filter((r) => r.returned).length;

  function download(): void {
    if (!data) return;
    saveCsv(
      `Pharmacy_tax_${range.from}_${range.to}`,
      ['Date', 'Bill', 'Patient', 'Type', 'Amount before tax', 'Tax %', 'Tax'],
      [
        ...rows.map((r) => [new Date(r.at).toLocaleDateString('en-CA'), r.invoiceNumber, r.patientName, r.returned ? 'Return' : 'Bill', r.net, r.rate ?? '', r.tax]),
        ['Total', '', '', '', data.net, '', data.due],
      ],
    );
  }

  return (
    <Stack spacing={2.5} sx={{ pb: 9 }}>
      {rateNow === 0 && (
        <Alert severity="info">
          No tax is added to new bills now. {user?.role === 'admin' ? 'You can set it in Settings, Pharmacy.' : 'The admin can set it in Settings, Pharmacy.'}
        </Alert>
      )}
      <TablePageShell
        title="Sales Tax"
        subtitle={`Tax on the pharmacy bills${rateNow ? `, now ${rateNow}%` : ''}. A return counts on the day it came back.`}
        action={<PeriodPicker value={range} onChange={(from, to) => { setRange({ from, to }); setPage(0); }} />}
        summary={
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' } }}>
            <ColorTile loading={isLoading} color={palette.primary.main} icon={<AccountBalanceOutlinedIcon />} label="Tax to pay on"
              value={data && money(data.due)} note="Collected, less given back" />
            <ColorTile loading={isLoading} color={palette.info.main} icon={<PercentOutlinedIcon />} label="Tax collected"
              value={data && money(data.collected)} note={data && `${billCount(rows.length - returns)} with tax`} />
            <ColorTile loading={isLoading} color={palette.warning.main} icon={<AssignmentReturnOutlinedIcon />} label="Given back on returns"
              value={data && money(data.givenBack)} note={data && `${returns} ${returns === 1 ? 'return' : 'returns'}`} />
            <ColorTile loading={isLoading} color={palette.secondary.main} icon={<PointOfSaleOutlinedIcon />} label="Sales with tax"
              value={data && money(data.net)} note="Before tax, after returns" />
          </Box>
        }
        toolbar={
          <Button startIcon={<FileDownloadOutlinedIcon />} disabled={rows.length === 0} onClick={download} sx={{ ml: 'auto' }}>Export CSV</Button>
        }
        error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
        fetching={isFetching && !isLoading}
        pager={rows.length > PER_PAGE ? <TablePager page={current} rowsPerPage={PER_PAGE} total={rows.length} onPageChange={setPage} /> : undefined}
      >
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Date</TableCell>
            <TableCell>Bill</TableCell>
            <TableCell>Patient</TableCell>
            <TableCell align="right">Amount before tax</TableCell>
            <TableCell align="right">Rate</TableCell>
            <TableCell align="right">Tax</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading && <TableRowsSkeleton cols={6} rows={5} />}
          {data && rows.length === 0 && <EmptyRow cols={6}>No tax was collected in this period.</EmptyRow>}
          {rows.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((r) => (
            <TableRow key={r.id} sx={tableSx.row}>
              <TableCell><IconText>{when(r.at)}</IconText></TableCell>
              <TableCell>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ whiteSpace: 'nowrap' }}>
                  <span>{r.invoiceNumber || '—'}</span>
                  {r.returned && <Chip size="small" color="warning" label="Return" sx={chipSx} />}
                </Stack>
              </TableCell>
              <TableCell>{r.patientName || '—'}</TableCell>
              <TableCell align="right"><Figure value={money(r.net)} /></TableCell>
              <TableCell align="right">{rateText(r.rate)}</TableCell>
              <TableCell align="right"><Figure value={money(r.tax)} color={r.returned ? 'warning.main' : undefined} /></TableCell>
            </TableRow>
          ))}
          {data && rows.length > 1 && last && (
            <TableRow sx={{ '& td': { fontWeight: 800, borderTop: '1px solid', borderColor: 'divider', whiteSpace: 'nowrap' } }}>
              <TableCell colSpan={3}>Total</TableCell>
              <TableCell align="right">{money(data.net)}</TableCell>
              <TableCell />
              <TableCell align="right">{money(data.due)}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </TablePageShell>
    </Stack>
  );
}
