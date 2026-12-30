import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, MenuItem, Paper, Stack, TableBody,
  TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { softCardSx, tableSx } from '@/components/TableUI';
import { PAYMENT_METHODS, returnShare, returnTax, returnedTaxShare, roundMoney, type BillDetail } from '@shared/pharmacy';
import { money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { NumberField } from './PharmacyFields';
import { FormText } from './FormFields';
import { CardTable, Figure, MedicineCell } from './PharmacyTable';
import { isCount, onSubmit, requiredText, useZodForm } from './zodForm';

/** Everything that shows a bill, its money or the stock it moved. */
const AFTER_RETURN = ['pharmacy', 'medicines', 'invoices', 'invoice', 'invoice-payments', 'patient-ledger', 'tokens'];

export function ReturnDialog({
  invoice, onClose,
}: { invoice: { id: string; invoiceNumber: string }; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { data: bill, error } = usePharmacyQuery('bills.get', { id: invoice.id });
  const [returnId] = useState(() => crypto.randomUUID());
  const schema = z.object({
    /** By line of the bill. */
    quantities: z.record(z.string(), z.string()),
    damaged: z.record(z.string(), z.boolean()),
    reason: requiredText('Write the reason.'),
    method: z.string(),
  }).superRefine((v, ctx) => {
    const open = (bill?.lines ?? []).filter((l) => l.returned < l.sold);
    const none = open.every((l) => num(v.quantities[l.id] ?? '') === 0);
    for (const [i, l] of open.entries()) {
      const quantity = num(v.quantities[l.id] ?? '');
      const left = l.sold - l.returned;
      const message = none
        ? i === 0 && 'Enter a quantity.'
        : quantity !== 0 && !(isCount(quantity) && quantity <= left) && `Enter 1 to ${left}.`;
      if (message) ctx.addIssue({ code: 'custom', path: ['quantities', l.id], message });
    }
  });
  const form = useZodForm<z.infer<typeof schema>>(schema, { quantities: {}, damaged: {}, reason: '', method: 'CASH' });
  const { quantities, damaged, reason, method } = form.watch();
  const { errors } = form.formState;

  const lines = (bill?.lines ?? []).map((l) => ({ ...l, left: l.sold - l.returned, quantity: num(quantities[l.id] ?? '') }));
  const chosen = lines.filter((l) => l.quantity !== 0);
  const invalid = chosen.some((l) => !(Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= l.left));
  const items = invalid ? 0 : roundMoney(chosen.reduce((sum, l) => sum + returnShare(l, l.quantity).net, 0));
  const taxShare = returnedTaxShare(lines.map((l) => ({ ...l, returned: l.returned + l.quantity })));
  const { tax, paid } = bill && !invalid ? returnTax(bill.tax, items, taxShare) : { tax: 0, paid: 0 };
  const refund = roundMoney(items + paid);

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
      <Box component="form" noValidate onSubmit={onSubmit(form, () => mutation.mutate())} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          {(error ?? mutation.error) && <Alert severity="error" sx={{ mb: 2 }}>{(error ?? mutation.error)?.message}</Alert>}
          <CardTable>
            <TableHead sx={tableSx.head}>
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
                <TableRow key={l.id} sx={tableSx.row}>
                  <TableCell>
                    <MedicineCell wrap name={l.name} sub={l.batchNumber && `Batch ${l.batchNumber}`} />
                  </TableCell>
                  <TableCell>
                    {l.sold} {l.unit}
                    {l.returned > 0 && <Typography fontSize={11.5} color="warning.main">{l.returned} already returned</Typography>}
                  </TableCell>
                  <TableCell align="right"><Figure value={money(l.lineTotal - l.discount)} /></TableCell>
                  <TableCell sx={{ width: 150 }}>
                    <NumberField
                      size="small"
                      value={quantities[l.id] ?? ''}
                      disabled={l.left === 0}
                      error={Boolean(errors.quantities?.[l.id])}
                      max={l.left}
                      helperText={errors.quantities?.[l.id]?.message}
                      slotProps={{ htmlInput: { min: 0, step: 1, 'aria-label': `Return ${l.name}, up to ${l.left}` } }}
                      onChange={(e) => form.setValue('quantities', { ...quantities, [l.id]: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    {l.type === 'MEDICINE' && l.left > 0 && (
                      <FormControlLabel
                        label={<Typography fontSize={13}>Damaged, do not sell again</Typography>}
                        control={
                          <Checkbox size="small" checked={damaged[l.id] ?? false} onChange={(e) => form.setValue('damaged', { ...damaged, [l.id]: e.target.checked })} />
                        }
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </CardTable>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }} sx={{ mt: 2.5 }}>
            <FormText control={form.control} name="reason" label="Reason" required sx={{ flex: 1 }} />
            <FormText control={form.control} name="method" select label="Money given back by" sx={{ minWidth: 190 }}>
              {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
            </FormText>
            <Box sx={{ pt: 1.6 }}>
              <Typography fontWeight={800}>Give back: {money(refund)}</Typography>
              {tax > 0 && <Typography fontSize={12} color="text.secondary">With {money(tax)} tax</Typography>}
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton loading={mutation.isPending} disabled={!bill} type="submit">
            Save return
          </SubmitButton>
        </DialogActions>
      </Box>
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
