import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, MenuItem, Stack } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { testFeeHeld, testTokenNumber, type TestTokenRow } from '@shared/clinicTests';
import { PAYMENT_METHODS } from '@shared/pharmacy';
import { AmountSummary } from '@/components/AmountSummary';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { FormNumber, FormText } from '@/features/pharmacy/FormFields';
import { money, num } from '@/features/pharmacy/pharmacyApi';
import { onSubmit, requiredText, useZodForm } from '@/features/pharmacy/zodForm';
import { testsCall } from './testsApi';

/** Gives a part of the fee back, or cancels the token and gives back all that is left. */
export function GiveBackDialog({ token, cancel, onClose }: { token: TestTokenRow; cancel: boolean; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const held = testFeeHeld(token);
  const schema = z.object({ amount: z.string(), reason: requiredText('Write the reason.'), method: z.string() }).superRefine((v, ctx) => {
    if (cancel) return;
    const amount = num(v.amount);
    if (!(amount > 0 && amount <= held)) ctx.addIssue({ code: 'custom', path: ['amount'], message: amount > held ? `Only ${money(held)} can be given back.` : 'Enter an amount above 0.' });
  });
  const form = useZodForm<z.infer<typeof schema>>(schema, { amount: String(held), reason: '', method: token.method });
  const mutation = useMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      cancel
        ? testsCall('tokens.cancel', { id: token.id, reason: v.reason, method: v.method })
        : testsCall('tokens.refund', { id: token.id, amount: num(v.amount), reason: v.reason, method: v.method }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['tests'] });
      onClose();
    },
    meta: { toast: cancel ? 'Test token cancelled' : 'Refund saved', errorToast: false },
  });
  return (
    <Dialog open onClose={() => !mutation.isPending && onClose()} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        icon={<UndoOutlinedIcon />}
        title={`${cancel ? 'Cancel token' : 'Refund'} — ${testTokenNumber(token.tokenNumber)}`}
        subtitle={`${token.patient.name} · ${token.items.map((i) => i.name).join(' + ')}`}
      />
      <Box component="form" noValidate onSubmit={onSubmit(form, (v) => mutation.mutate(v))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <AmountSummary
              rows={token.refunded > 0 ? [['Paid', token.total], ['Already given back', token.refunded]] : []}
              total={[cancel ? 'Give back to the patient' : 'Can be given back', held]}
            />
            {!cancel && <FormNumber control={form.control} name="amount" label="Refund amount" money autoFocus fullWidth />}
            <FormText control={form.control} name="reason" label="Reason" autoFocus={cancel} fullWidth />
            {held > 0 && (
              <FormText control={form.control} name="method" select label="Money given back by" fullWidth>
                {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
              </FormText>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Back</Button>
          <SubmitButton type="submit" loading={mutation.isPending}>{cancel ? 'Cancel token' : 'Give back'}</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
