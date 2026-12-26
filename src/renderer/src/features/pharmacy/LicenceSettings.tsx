import { useEffect } from 'react';
import { Alert, Paper, Skeleton, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { SubmitButton } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { FormText } from './FormFields';
import { pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { onSubmit, useZodForm } from './zodForm';

const schema = z.object({ number: z.string().trim().max(60, 'Too long.') });

/** The Pharmacy tab of the admin's settings: what the law wants to see on a bill. */
export function LicenceSettings(): React.JSX.Element {
  const qc = useQueryClient();
  const { data: saved, error } = usePharmacyQuery('licence.get', undefined);
  const form = useZodForm<z.infer<typeof schema>>(schema, { number: '' });
  const { reset } = form;
  useEffect(() => reset({ number: saved ?? '' }), [saved, reset]);

  const mutation = useMutation({
    mutationFn: (v: z.infer<typeof schema>) => pharmacyCall('licence.save', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pharmacy'] }),
    meta: { toast: 'Licence number saved', errorToast: false },
  });
  const problem = error ?? mutation.error;

  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5, maxWidth: 520 }}>
      <Typography fontWeight={700}>Drug licence</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Printed at the top of every pharmacy bill.
      </Typography>
      {problem && <Alert severity="error" sx={{ mb: 2 }}>{problem.message}</Alert>}
      {saved === undefined && !error ? (
        <Skeleton variant="rounded" height={40} />
      ) : (
        <Stack component="form" noValidate onSubmit={onSubmit(form, (values) => mutation.mutate(values))} direction="row" spacing={1.5} alignItems="flex-start">
          <FormText control={form.control} name="number" size="small" label="Licence number" sx={{ flex: 1, maxWidth: 280 }} />
          <SubmitButton loading={mutation.isPending} type="submit">Save number</SubmitButton>
        </Stack>
      )}
    </Paper>
  );
}
