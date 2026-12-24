import { useState } from 'react';
import { Alert, Box, Button, Chip, Stack, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { TablePager, chipSx, tableSx } from '@/components/TableUI';
import { money, saveCsv, usePharmacyQuery, type Period } from './pharmacyApi';
import { CardTable, EmptyRow, Figure, IconText } from './PharmacyTable';

const PER_PAGE = 25;
const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const rateText = (rate: number | null): string => (rate === null ? '—' : `${rate}%`);

/** The sales tax of a period, bill by bill. Tax given back with a return is a line of its own, with a minus. */
export function TaxReport({ range }: { range: Period }): React.JSX.Element {
  const { data, isLoading, error } = usePharmacyQuery('reports.tax', range);
  // The page belongs to the period: another period starts at its first page.
  const [at, setAt] = useState({ range, page: 0 });
  const page = at.range.from === range.from && at.range.to === range.to ? at.page : 0;
  const rows = data?.rows ?? [];
  const last = page >= Math.ceil(rows.length / PER_PAGE) - 1;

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
    <>
      {error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
      <Stack direction="row" flexWrap="wrap" alignItems="center" useFlexGap spacing={4} sx={{ px: 2.5, py: 2 }}>
        {([
          ['Tax collected', data?.collected, undefined],
          ['Given back on returns', data?.givenBack, undefined],
          ['Tax to pay on', data?.due, 'primary.main'],
        ] as const).map(([label, value, color]) => (
          <Box key={label}>
            <Typography fontSize={13} color="text.secondary">{label}</Typography>
            <Typography fontSize={20} fontWeight={800} color={color} sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {value === undefined ? '—' : money(value)}
            </Typography>
          </Box>
        ))}
        <Button startIcon={<FileDownloadOutlinedIcon />} disabled={rows.length === 0} onClick={download} sx={{ ml: 'auto' }}>
          Export CSV
        </Button>
      </Stack>
      <CardTable sx={{ px: 2, pb: 1.5 }}>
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
          {rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map((r) => (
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
      </CardTable>
      {rows.length > PER_PAGE && (
        <TablePager page={page} rowsPerPage={PER_PAGE} total={rows.length} onPageChange={(p: number) => setAt({ range, page: p })} />
      )}
    </>
  );
}
