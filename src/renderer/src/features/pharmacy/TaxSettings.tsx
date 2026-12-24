import { useEffect } from 'react';
import { Alert, Box, InputAdornment, Paper, Skeleton, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { SubmitButton } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { saleTotals } from '@shared/pharmacy';
import { FormNumber } from './FormFields';
import { money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { numberText, onSubmit, useZodForm } from './zodForm';

const schema = z.object({ rate: numberText((n) => n >= 0 && n <= 100, 'Enter 0 to 100.') });

const EXAMPLE = 1000;

/** The Pharmacy tab of the admin's settings. */
export function TaxSettings(): React.JSX.Element {
  const qc = useQueryClient();
  const { data: saved, error } = usePharmacyQuery('tax.get', undefined);
  const form = useZodForm<z.infer<typeof schema>>(schema, { rate: '' });
  const { reset } = form;
  useEffect(() => reset({ rate: saved ? String(saved) : '' }), [saved, reset]);
  const rate = num(form.watch('rate'));
  const valid = rate >= 0 && rate <= 100;
  const { tax, total } = saleTotals([{ quantity: 1, unitPrice: EXAMPLE }], 0, valid ? rate : 0);

  const mutation = useMutation({
    mutationFn: (v: z.infer<typeof schema>) => pharmacyCall('tax.save', { rate: num(v.rate) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pharmacy'] }),
    meta: { toast: 'Tax saved', errorToast: false },
  });
  const problem = error ?? mutation.error;

  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5, maxWidth: 520 }}>
      <Typography fontWeight={700}>Sales tax</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Added to every new Pharmacy POS bill, after the discount. Leave it empty for no tax. Bills already saved do not change.
      </Typography>
      {problem && <Alert severity="error" sx={{ mb: 2 }}>{problem.message}</Alert>}
      {saved === undefined && !error ? (
        <Skeleton variant="rounded" height={40} />
      ) : (
        <Stack component="form" noValidate onSubmit={onSubmit(form, (values) => mutation.mutate(values))} direction="row" spacing={1.5} alignItems="flex-start">
          <FormNumber
            control={form.control} name="rate" size="small" label="Tax" placeholder="0" sx={{ width: 160 }}
            slotProps={{
              htmlInput: { min: 0, max: 100, step: 'any' },
              input: { endAdornment: <InputAdornment position="end">%</InputAdornment> },
            }}
          />
          <SubmitButton loading={mutation.isPending} type="submit">Save tax</SubmitButton>
        </Stack>
      )}
      <Box sx={{ mt: 2 }}>
        <Typography fontSize={13} color="text.secondary">
          {tax > 0 ? `A bill of ${money(EXAMPLE)} becomes ${money(total)}: ${money(tax)} is tax.` : 'No tax is added to bills.'}
        </Typography>
      </Box>
    </Paper>
  );
}
