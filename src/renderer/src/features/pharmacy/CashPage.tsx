import { useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, Stack, Typography } from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { TableBody, TableCell, TableHead, TablePageShell, TableRow, chipSx, tableSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { roundMoney, type CashPerson } from '@shared/pharmacy';
import { DateField } from './DateFields';
import { FormNumber, FormText } from './FormFields';
import { expiryText, money, num, pharmacyCall, todayYmd, usePharmacyQuery } from './pharmacyApi';
import { EmptyRow, Figure, NameCell, RowAction } from './PharmacyTable';
import { amountText, numberText, onSubmit, useZodForm } from './zodForm';

const timeOf = (iso: string): string => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "Bills Rs. 500 · Fees Rs. 200", without what is zero. */
const parts = (list: Array<[string, number]>): string =>
  list.filter(([, amount]) => amount !== 0).map(([label, amount]) => `${label} ${money(amount)}`).join(' · ');

function DifferenceChip({ amount }: { amount: number }): React.JSX.Element {
  if (amount === 0) return <Chip size="small" color="success" label="Matches" sx={chipSx} />;
  return <Chip size="small" color={amount < 0 ? 'error' : 'warning'} label={`${money(Math.abs(amount))} ${amount < 0 ? 'short' : 'extra'}`} sx={chipSx} />;
}

const schema = z.object({
  opening: amountText(),
  counted: numberText((n) => n >= 0, 'Enter 0 or more.').min(1, 'Enter the counted cash.'),
  note: z.string(),
});

function CountDialog({ date, person, onClose }: { date: string; person: CashPerson; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const form = useZodForm<z.infer<typeof schema>>(schema, {
    opening: person.opening ? String(person.opening) : '',
    counted: person.counted === null ? '' : String(person.counted),
    note: person.note,
  });
  const { control } = form;
  const { opening, counted } = form.watch();
  const expected = roundMoney(person.expected - person.opening + (num(opening) || 0));
  const mutation = useMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      pharmacyCall('cash.save', { date, userId: person.userId, opening: num(v.opening), counted: num(v.counted), note: v.note }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onClose();
    },
    meta: { toast: 'Cash saved', errorToast: false },
  });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<PaymentsOutlinedIcon />} title="Count cash" subtitle={`${person.name} · ${expiryText(date)}`} />
      <Box component="form" noValidate onSubmit={onSubmit(form, (values) => mutation.mutate(values))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <FormNumber control={control} name="opening" money label="Cash at the start of the day" fullWidth />
            <FormNumber control={control} name="counted" money label="Cash counted now" required autoFocus fullWidth />
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Box>
                <Typography fontSize={13} color="text.secondary">Should be</Typography>
                <Typography fontSize={20} fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(expected)}</Typography>
              </Box>
              {counted.trim() && num(counted) >= 0 && <DifferenceChip amount={roundMoney(num(counted) - expected)} />}
            </Stack>
            <FormText control={control} name="note" label="Note" fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton loading={mutation.isPending} type="submit">Save cash</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** Who should have how much cash at the end of the day, and how much was there. */
export function CashPage(): React.JSX.Element {
  const { user } = useAuth();
  const today = todayYmd();
  const [date, setDate] = useState(today);
  const [counting, setCounting] = useState<CashPerson | null>(null);
  const { data, isLoading, isFetching, error } = usePharmacyQuery('cash.day', { date });
  const people = data?.people ?? [];
  const own = user?.role === 'receptionist';
  const mayCount = (p: CashPerson): boolean => p.userId !== '' && (!own || date === today);

  return (
    <TablePageShell
      title="Daily Cash"
      subtitle={own ? 'The cash you should have, and what you counted.' : 'The cash each person should have at the end of the day.'}
      action={<DateField label="Day" size="small" value={date} disableFuture onChange={(d) => d && d <= today && setDate(d)} sx={{ width: 180 }} />}
      error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
      fetching={isFetching && !isLoading}
    >
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Person</TableCell>
          <TableCell align="right">At the start</TableCell>
          <TableCell align="right">Cash in</TableCell>
          <TableCell align="right">Cash out</TableCell>
          <TableCell align="right">Should be</TableCell>
          <TableCell align="right">Counted</TableCell>
          <TableCell>Result</TableCell>
          <TableCell />
        </TableRow>
      </TableHead>
      <TableBody>
        {isLoading && <TableRowsSkeleton cols={8} rows={3} />}
        {data && people.length === 0 && <EmptyRow cols={8}>No cash was taken or paid on this day.</EmptyRow>}
        {people.map((p) => (
          <TableRow key={p.userId} sx={tableSx.row}>
            <TableCell>
              <NameCell name={p.name} sub={p.notCash !== 0 && `Card and bank ${money(p.notCash)}, not in the cash`} />
            </TableCell>
            <TableCell align="right"><Figure value={money(p.opening)} /></TableCell>
            <TableCell align="right"><Figure value={money(p.sales + p.fees + p.tests)} sub={parts([['Bills', p.sales], ['Fees', p.fees], ['Tests', p.tests]])} /></TableCell>
            <TableCell align="right"><Figure value={money(p.returns + p.suppliers)} sub={parts([['Returns', p.returns], ['Suppliers', p.suppliers]])} /></TableCell>
            <TableCell align="right"><Figure value={money(p.expected)} color="primary.main" /></TableCell>
            <TableCell align="right">
              {p.counted === null ? '—' : (
                <Figure value={money(p.counted)} sub={p.countedAt && `${timeOf(p.countedAt)}${p.countedBy && p.countedBy !== p.name ? ` by ${p.countedBy}` : ''}`} />
              )}
            </TableCell>
            <TableCell>
              {p.counted === null ? <Chip size="small" label="Not counted" sx={chipSx} /> : <DifferenceChip amount={roundMoney(p.counted - p.expected)} />}
              {p.note && <Typography fontSize={11.5} color="text.secondary" sx={{ mt: 0.5 }}>{p.note}</Typography>}
            </TableCell>
            <TableCell align="right">
              {mayCount(p) && (p.counted === null
                ? <Button size="small" variant="outlined" onClick={() => setCounting(p)} sx={{ whiteSpace: 'nowrap' }}>Count cash</Button>
                : <RowAction label="Change count" icon={<EditOutlinedIcon />} onClick={() => setCounting(p)} />)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      {counting && <CountDialog date={date} person={counting} onClose={() => setCounting(null)} />}
    </TablePageShell>
  );
}
