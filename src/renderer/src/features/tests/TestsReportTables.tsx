import { Box, Paper, Typography, type SxProps, type Theme } from '@mui/material';
import { testFeeHeld, testTokenNumber, type TestsReport, type TestTokenRow } from '@shared/clinicTests';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { Table, TableBody, TableCell, TableHead, TableRow, tableSx } from '@/components/TableUI';
import { money } from '@/features/pharmacy/pharmacyApi';
import { EmptyRow, Figure } from '@/features/pharmacy/PharmacyTable';
import { TestStatusChip } from './TestStatusChip';

const listSx = { borderCollapse: 'separate', borderSpacing: '0 6px' } as const;

/** How many ECGs, how many ultrasounds, and for how much. */
export function TestsByNameCard({ byTest, sx }: { byTest: TestsReport['byTest']; sx?: SxProps<Theme> }): React.JSX.Element {
  return (
    <Paper elevation={0} sx={sx}>
      <Box sx={{ px: { xs: 2, md: 2.5 }, py: 1.75, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Typography fontWeight={800} fontSize={15}>Test by test</Typography>
        <Typography variant="caption" color="text.secondary">Fees before discount and refunds, without cancelled tokens.</Typography>
      </Box>
      <Box sx={{ px: 2, py: 1, overflowX: 'auto' }}>
        <Table sx={listSx}>
          <TableHead sx={tableSx.head}>
            <TableRow>
              <TableCell>Test</TableCell>
              <TableCell align="right">Done</TableCell>
              <TableCell align="right">Billed</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {byTest.map((t) => (
              <TableRow key={t.name} sx={tableSx.row}>
                <TableCell>{t.name}</TableCell>
                <TableCell align="right"><Figure value={t.count} /></TableCell>
                <TableCell align="right"><Figure value={money(t.billed)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Paper>
  );
}

const whenText = (t: TestTokenRow, withDate: boolean): string => {
  const at = new Date(t.createdAt);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return withDate ? `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}` : time;
};

export function TestsReportTable({ rows, loading, withDate }: { rows: TestTokenRow[]; loading: boolean; withDate: boolean }): React.JSX.Element {
  return (
    <Table stickyHeader sx={listSx}>
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Token</TableCell>
          <TableCell>Patient</TableCell>
          <TableCell>Tests</TableCell>
          <TableCell>Asked by</TableCell>
          <TableCell>Status</TableCell>
          <TableCell align="right">Fee</TableCell>
          <TableCell align="right">Discount</TableCell>
          <TableCell align="right">Refunded</TableCell>
          <TableCell align="right">Received</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {loading && <TableRowsSkeleton cols={9} />}
        {!loading && rows.length === 0 && <EmptyRow cols={9}>No test tokens found for this period</EmptyRow>}
        {!loading && rows.map((t) => (
          <TableRow key={t.id} sx={tableSx.row}>
            <TableCell><Figure value={testTokenNumber(t.tokenNumber)} sub={whenText(t, withDate)} /></TableCell>
            <TableCell><Figure value={t.patient.name} sub={t.patient.mrNumber} /></TableCell>
            <TableCell>{t.items.map((i) => i.name).join(' + ')}</TableCell>
            <TableCell><Figure value={t.doctorName ?? 'Outside'} sub={t.source === 'OUTSIDE' && t.doctorName ? 'Outside' : undefined} /></TableCell>
            <TableCell><TestStatusChip token={t} /></TableCell>
            <TableCell align="right"><Figure value={money(t.subtotal)} /></TableCell>
            <TableCell align="right"><Figure value={money(t.discount)} color={t.discount > 0 ? 'warning.main' : 'text.secondary'} /></TableCell>
            <TableCell align="right"><Figure value={money(t.refunded)} color={t.refunded > 0 ? 'error.main' : 'text.secondary'} /></TableCell>
            <TableCell align="right"><Figure value={money(testFeeHeld(t))} color="success.main" /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
