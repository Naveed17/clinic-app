import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, FormHelperText, MenuItem, Stack, ToggleButton,
  ToggleButtonGroup, Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import type { DueTests, TestTokenRow } from '@shared/clinicTests';
import { PAYMENT_METHODS, roundMoney } from '@shared/pharmacy';
import { AmountSummary } from '@/components/AmountSummary';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps, telInputDialogProps,
} from '@/components/DialogUI';
import { PatientAutocomplete } from '@/components/PatientAutocomplete';
import { FormNumber, FormText } from '@/features/pharmacy/FormFields';
import { money, num } from '@/features/pharmacy/pharmacyApi';
import { amountText, onSubmit, requiredText, useZodForm } from '@/features/pharmacy/zodForm';
import type { TokenPerson } from '@/types/token';
import { testsCall, useTestsQuery } from './testsApi';

/** With `due` it starts from what a doctor asked for. */
export function IssueTestTokenDialog({
  due, onClose, onIssued,
}: { due?: DueTests; onClose: () => void; onIssued: (token: TestTokenRow) => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [tokenId] = useState(() => crypto.randomUUID());
  const { data: list, error: listError } = useTestsQuery('list.get', undefined);
  const tests = (list ?? []).filter((t) => t.isActive);
  const { data: doctors = [] } = useQuery<TokenPerson[]>({
    queryKey: ['token-doctors'],
    queryFn: () => window.clinic.tokens.doctors(),
    staleTime: 60_000,
  });

  const feeOf = (ids: string[]): number => roundMoney(tests.filter((t) => ids.includes(t.id)).reduce((sum, t) => sum + t.price, 0));
  const schema = z.object({
    patientId: requiredText('Choose the patient.'),
    testIds: z.array(z.string()).min(1, 'Choose at least one test.'),
    source: z.enum(['OUTSIDE', 'CLINIC']),
    doctorId: z.string(),
    outsideDoctor: z.string().trim().max(80, 'Too long.'),
    discount: amountText(),
    method: z.string(),
  }).superRefine((v, ctx) => {
    if (v.source === 'CLINIC' && !v.doctorId) ctx.addIssue({ code: 'custom', path: ['doctorId'], message: 'Choose the doctor.' });
    if (num(v.discount) > feeOf(v.testIds)) ctx.addIssue({ code: 'custom', path: ['discount'], message: 'More than the fee.' });
  });
  const form = useZodForm<z.infer<typeof schema>>(schema, {
    patientId: due?.patient.id ?? '',
    testIds: due?.items.filter((i) => i.price !== null).map((i) => i.testId) ?? [],
    source: due ? 'CLINIC' : 'OUTSIDE',
    doctorId: due?.doctorId ?? '',
    outsideDoctor: '',
    discount: '',
    method: 'CASH',
  });
  const { patientId, testIds, source, discount } = form.watch();
  const { errors } = form.formState;
  const fee = feeOf(testIds);
  const off = num(discount) || 0;
  const total = roundMoney(Math.max(0, fee - off));

  const mutation = useMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      testsCall('tokens.create', {
        id: tokenId, patientId: v.patientId, testIds: v.testIds, source: v.source, doctorId: v.doctorId || null,
        outsideDoctor: v.outsideDoctor, discount: num(v.discount), total, method: v.method,
      }),
    onSuccess: (token) => {
      onIssued(token);
      onClose();
    },
    // Such as a changed price: show the new one behind the message.
    onError: () => qc.invalidateQueries({ queryKey: ['tests', 'list.get'] }),
    meta: { toast: 'Test token issued', errorToast: false },
  });
  const problem = listError ?? mutation.error;

  return (
    <Dialog open onClose={() => !mutation.isPending && onClose()} fullWidth maxWidth="sm" PaperProps={dialogPaperProps} {...telInputDialogProps}>
      <FormDialogTitle icon={<MonitorHeartOutlinedIcon />} title="Issue Test Token" subtitle="Take the fee and print a token for the test." />
      <Box component="form" noValidate onSubmit={onSubmit(form, (v) => mutation.mutate(v))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {problem && <Alert severity="error">{problem.message}</Alert>}
            {list && tests.length === 0 && <Alert severity="info">No tests to choose yet. The admin adds them in Settings, Tests.</Alert>}
            <PatientAutocomplete
              value={patientId}
              onChange={(id) => form.setValue('patientId', id)}
              label="Patient"
              error={Boolean(errors.patientId)}
              helperText={errors.patientId?.message}
            />
            <Box>
              <Typography variant="body2" fontWeight={700} sx={{ mb: 0.5 }}>Tests</Typography>
              {tests.map((t) => (
                <Box key={t.id} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <FormControlLabel
                    label={t.name}
                    control={
                      <Checkbox
                        checked={testIds.includes(t.id)}
                        onChange={(_, on) => form.setValue('testIds', on ? [...testIds, t.id] : testIds.filter((id) => id !== t.id))}
                      />
                    }
                  />
                  <Typography fontSize={13.5} fontWeight={700} color="text.secondary">{money(t.price)}</Typography>
                </Box>
              ))}
              {errors.testIds && <FormHelperText error>{errors.testIds.message}</FormHelperText>}
            </Box>
            <Box>
              <Typography variant="body2" fontWeight={700} sx={{ mb: 1 }}>Who asked for the test?</Typography>
              <ToggleButtonGroup exclusive fullWidth size="small" color="primary" value={source} onChange={(_, v) => v && form.setValue('source', v)}>
                <ToggleButton value="OUTSIDE" sx={{ textTransform: 'none', fontWeight: 700 }}>From outside</ToggleButton>
                <ToggleButton value="CLINIC" sx={{ textTransform: 'none', fontWeight: 700 }}>Doctor of this clinic</ToggleButton>
              </ToggleButtonGroup>
            </Box>
            {source === 'CLINIC' ? (
              <FormText control={form.control} name="doctorId" select label="Doctor" fullWidth>
                {doctors.map((d) => <MenuItem key={d.id} value={d.id}>Dr. {d.firstName} {d.lastName}</MenuItem>)}
              </FormText>
            ) : (
              <FormText control={form.control} name="outsideDoctor" label="Outside doctor (optional)" fullWidth />
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <FormNumber control={form.control} name="discount" label="Discount (optional)" money fullWidth />
              <FormText control={form.control} name="method" select label="Paid by" fullWidth>
                {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
              </FormText>
            </Stack>
            <AmountSummary rows={off > 0 ? [['Fee', fee], ['Discount', off]] : []} total={['To receive', total]} />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending} disabled={tests.length === 0}>Receive fee and print</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
