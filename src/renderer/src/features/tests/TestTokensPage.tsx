import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import { Alert, Button, Chip, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { testFeeHeld, testTokenNumber, type DueTests, type TestTokenRow } from '@shared/clinicTests';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { SearchField, TableBody, TableCell, TableHead, TablePageShell, TableRow, chipSx, tableSx } from '@/components/TableUI';
import { DateField } from '@/features/pharmacy/DateFields';
import { money, todayYmd } from '@/features/pharmacy/pharmacyApi';
import { EmptyRow, Figure, RowAction } from '@/features/pharmacy/PharmacyTable';
import { printTestTokenSlip } from '@/utils/printTestTokenSlip';
import { DueTestsCard } from './DueTestsCard';
import { GiveBackDialog } from './GiveBackDialog';
import { IssueTestTokenDialog } from './IssueTestTokenDialog';
import { useTestsQuery } from './testsApi';

const COLUMNS = 7;

function StatusChip({ token }: { token: TestTokenRow }): React.JSX.Element {
  if (token.status === 'CANCELLED') return <Chip size="small" label="CANCELLED" sx={chipSx} />;
  if (token.refunded > 0) return <Chip size="small" color="warning" label={testFeeHeld(token) > 0 ? 'PART REFUNDED' : 'REFUNDED'} sx={chipSx} />;
  return <Chip size="small" color="success" label="PAID" sx={chipSx} />;
}

/** The desk's test tokens of a day: patients who come for an ECG or an ultrasound, with or without a doctor here. */
export function TestTokensPage(): React.JSX.Element {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayYmd());
  const [search, setSearch] = useState('');
  const [issuing, setIssuing] = useState<DueTests | 'new' | null>(null);
  const [giveBack, setGiveBack] = useState<{ token: TestTokenRow; cancel: boolean } | null>(null);
  const { data: tokens, error, isFetching } = useTestsQuery('tokens.list', { date: date || todayYmd() });
  const print = useMutation({
    mutationFn: printTestTokenSlip,
    meta: { errorToast: 'The slip was not printed. Check the printer and press Print again.' },
  });

  const q = search.trim().toLowerCase();
  const shown = (tokens ?? []).filter(
    (t) => !q || [t.patient.name, t.patient.mrNumber, t.patient.phone ?? '', testTokenNumber(t.tokenNumber)].some((v) => v.toLowerCase().includes(q)),
  );
  const held = (tokens ?? []).reduce((sum, t) => sum + testFeeHeld(t), 0);
  const count = (tokens ?? []).filter((t) => t.status === 'ACTIVE').length;

  return (
    <>
      <TablePageShell
        title="Test Tokens"
        subtitle="Tests done in the clinic, for outside patients and those sent by a doctor here."
        fetching={isFetching}
        action={
          <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setIssuing('new')} sx={{ borderRadius: 2, fontWeight: 700, px: 2.25, py: 1 }}>
            Issue Test Token
          </Button>
        }
        summary={<DueTestsCard onTakeFee={setIssuing} />}
        toolbar={
          <>
            <SearchField value={search} onChange={setSearch} placeholder="Name, phone, MR# or token" />
            <DateField label="Date" value={date} onChange={setDate} disableFuture />
            <Typography fontSize={13} color="text.secondary" sx={{ ml: 'auto' }}>
              {count} {count === 1 ? 'token' : 'tokens'} · <b>{money(held)}</b> received
            </Typography>
          </>
        }
        error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
      >
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Token</TableCell>
            <TableCell>Patient</TableCell>
            <TableCell>Tests</TableCell>
            <TableCell>Asked by</TableCell>
            <TableCell align="right">Fee</TableCell>
            <TableCell>Status</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {!tokens && !error && <TableRowsSkeleton cols={COLUMNS} rows={4} />}
          {tokens && shown.length === 0 && <EmptyRow cols={COLUMNS}>{q ? 'Nothing found.' : 'No test tokens on this day.'}</EmptyRow>}
          {shown.map((t) => (
            <TableRow key={t.id} sx={tableSx.row}>
              <TableCell>
                <Figure
                  value={testTokenNumber(t.tokenNumber)}
                  sub={new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                />
              </TableCell>
              <TableCell><Figure value={t.patient.name} sub={[t.patient.mrNumber, t.patient.phone].filter(Boolean).join(' · ')} /></TableCell>
              <TableCell>{t.items.map((i) => i.name).join(' + ')}</TableCell>
              <TableCell><Figure value={t.doctorName ?? 'Outside'} sub={t.source === 'OUTSIDE' && t.doctorName ? 'Outside' : undefined} /></TableCell>
              <TableCell align="right">
                <Figure
                  value={money(t.total)}
                  sub={t.refunded > 0 ? `${money(t.refunded)} given back` : t.discount > 0 ? `${money(t.discount)} discount` : undefined}
                />
              </TableCell>
              <TableCell><StatusChip token={t} /></TableCell>
              <TableCell align="right">
                <Stack direction="row" spacing={0.75} justifyContent="flex-end">
                  <RowAction label="Print" icon={<PrintOutlinedIcon />} disabled={print.isPending} onClick={() => print.mutate(t)} />
                  <RowAction
                    label="Refund"
                    icon={<UndoOutlinedIcon />}
                    disabled={t.status === 'CANCELLED' || testFeeHeld(t) === 0}
                    onClick={() => setGiveBack({ token: t, cancel: false })}
                  />
                  <RowAction
                    label="Cancel token"
                    danger
                    icon={<BlockOutlinedIcon />}
                    disabled={t.status === 'CANCELLED'}
                    onClick={() => setGiveBack({ token: t, cancel: true })}
                  />
                </Stack>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TablePageShell>
      {issuing && (
        <IssueTestTokenDialog
          due={issuing === 'new' ? undefined : issuing}
          onClose={() => setIssuing(null)}
          onIssued={(token) => {
            setDate(token.date);
            void qc.invalidateQueries({ queryKey: ['tests'] });
            print.mutate(token);
          }}
        />
      )}
      {giveBack && <GiveBackDialog token={giveBack.token} cancel={giveBack.cancel} onClose={() => setGiveBack(null)} />}
    </>
  );
}
