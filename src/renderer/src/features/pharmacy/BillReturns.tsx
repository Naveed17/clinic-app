import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { softCardSx } from '@/components/TableUI';
import { PAYMENT_METHODS, returnShare, roundMoney, type BillDetail } from '@shared/pharmacy';
import { money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { NumberField } from './PharmacyFields';

/** Everything that shows a bill, its money or the stock it moved. */
const AFTER_RETURN = ['pharmacy', 'medicines', 'invoices', 'invoice', 'invoice-payments', 'patient-ledger', 'tokens'];

export function ReturnDialog({
  invoice, onClose,
}: { invoice: { id: string; invoiceNumber: string }; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { data: bill, error } = usePharmacyQuery('bills.get', { id: invoice.id });
  const [returnId] = useState(() => crypto.randomUUID());
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('CASH');

  const lines = (bill?.lines ?? []).map((l) => ({ ...l, left: l.sold - l.returned, quantity: num(quantities[l.id] ?? '') }));
  const chosen = lines.filter((l) => l.quantity !== 0);
  const invalid = chosen.some((l) => !(Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= l.left));
  const refund = invalid ? 0 : roundMoney(chosen.reduce((sum, l) => sum + returnShare(l, l.quantity).net, 0));

  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('bills.return', {
        id: returnId,
        saleId: invoice.id,
        reason,
        method,
        lines: chosen.map((l) => ({ lineId: l.id, quantity: l.quantity, restock: !damaged[l.id] })),
      }),
    onSuccess: async () => {
      await Promise.all(AFTER_RETURN.map((key) => qc.invalidateQueries({ queryKey: [key] })));
      onClose();
    },
    meta: { toast: 'Return saved', errorToast: false },
  });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={`Return — ${invoice.invoiceNumber}`} subtitle="Enter what the patient brought back, in single units." />
      <DialogContent sx={dialogContentSx}>
        {(error ?? mutation.error) && <Alert severity="error" sx={{ mb: 2 }}>{(error ?? mutation.error)?.message}</Alert>}
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Item</TableCell>
              <TableCell>Sold</TableCell>
              <TableCell align="right">Paid</TableCell>
              <TableCell>Return</TableCell>
              <TableCell>Condition</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {!bill && !error && <TableRowsSkeleton cols={5} rows={3} />}
            {lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>
                  <Typography fontSize={13.5} fontWeight={600}>{l.name}</Typography>
                  {l.batchNumber && <Typography fontSize={12} color="text.secondary">Batch {l.batchNumber}</Typography>}
                </TableCell>
                <TableCell>
                  {l.sold} {l.unit}
                  {l.returned > 0 && <Typography fontSize={12} color="warning.main">{l.returned} already returned</Typography>}
                </TableCell>
                <TableCell align="right">{money(l.lineTotal - l.discount)}</TableCell>
                <TableCell sx={{ width: 150 }}>
                  <NumberField
                    value={quantities[l.id] ?? ''}
                    disabled={l.left === 0}
                    error={l.quantity > l.left}
                    helperText={l.left > 0 ? `Up to ${l.left}` : 'All returned'}
                    slotProps={{ htmlInput: { min: 0, step: 1, 'aria-label': `Return ${l.name}` } }}
                    onChange={(e) => setQuantities({ ...quantities, [l.id]: e.target.value })}
                  />
                </TableCell>
                <TableCell>
                  {l.type === 'MEDICINE' && l.left > 0 && (
                    <FormControlLabel
                      label={<Typography fontSize={13}>Damaged, do not sell again</Typography>}
                      control={
                        <Checkbox size="small" checked={damaged[l.id] ?? false} onChange={(e) => setDamaged({ ...damaged, [l.id]: e.target.checked })} />
                      }
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mt: 2.5 }}>
          <TextField size="small" label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} sx={{ flex: 1 }} />
          <TextField select size="small" label="Money given back by" value={method} onChange={(e) => setMethod(e.target.value)} sx={{ minWidth: 190 }}>
            {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
          </TextField>
          <Typography fontWeight={800}>Give back: {money(refund)}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} disabled={invalid || chosen.length === 0 || !reason.trim()} onClick={() => mutation.mutate()}>
          Save return
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}

/** Who took what back, when and why. Shown under a bill that has returns. */
export function ReturnHistory({ bill }: { bill: BillDetail }): React.JSX.Element | null {
  if (bill.returns.length === 0) return null;
  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
      <Typography fontWeight={800} sx={{ mb: 1.5 }}>Returns</Typography>
      <Stack spacing={1.5}>
        {bill.returns.map((r) => (
          <Stack key={r.at} direction="row" justifyContent="space-between" spacing={2}>
            <Box sx={{ minWidth: 0 }}>
              <Typography fontSize={13.5} fontWeight={600}>{r.items.join(', ')}</Typography>
              <Typography fontSize={12.5} color="text.secondary">
                {r.reason} · {r.by ?? 'Unknown user'} · {new Date(r.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </Typography>
            </Box>
            <Typography fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{money(r.amount)} given back</Typography>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
