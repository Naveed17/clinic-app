import type { ReactNode } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, InputAdornment, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import type { Supplier } from '@shared/pharmacy';
import { num, pharmacyCall } from './pharmacyApi';
import { FormNumber, FormText } from './FormFields';
import { amountText, onSubmit, requiredText, useZodForm } from './zodForm';

const schema = z.object({
  name: requiredText('Enter the supplier name.'),
  contactPerson: z.string(),
  phone: z.string(),
  address: z.string(),
  notes: z.string(),
  opening: amountText(),
});
type Values = z.infer<typeof schema>;

/** Slots of a text field that starts with an icon. */
const withIcon = (icon: ReactNode, htmlInput = {}) => ({
  input: { startAdornment: <InputAdornment position="start" sx={{ '& svg': { fontSize: 20, color: 'text.secondary' } }}>{icon}</InputAdornment> },
  htmlInput,
});

export function SupplierDialog({
  supplier,
  onClose,
  onSaved,
}: {
  supplier?: Supplier;
  onClose: () => void;
  onSaved?: (id: string) => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const form = useZodForm<Values>(schema, {
    name: supplier?.name ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    notes: supplier?.notes ?? '',
    opening: '',
  });
  const { control } = form;
  const mutation = useMutation({
    mutationFn: ({ opening, ...input }: Values) =>
      pharmacyCall('suppliers.save', {
        id: supplier?.id,
        input: {
          ...input,
          ...(supplier ? {} : { openingBalance: num(opening) }),
        },
      }),
    onSuccess: async ({ id }) => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onSaved?.(id);
      onClose();
    },
    meta: { toast: supplier ? 'Supplier updated' : 'Supplier added', errorToast: false },
  });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        icon={<LocalShippingOutlinedIcon />}
        title={supplier ? 'Edit supplier' : 'Add supplier'}
        subtitle={supplier ? supplier.name : 'The company or person you buy medicines from.'}
      />
      <Box component="form" noValidate onSubmit={onSubmit(form, (values) => mutation.mutate(values))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <FormText control={control} name="name" label="Supplier name" required autoFocus fullWidth slotProps={withIcon(<StorefrontOutlinedIcon />)} />
            <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <FormText control={control} name="contactPerson" label="Contact person" slotProps={withIcon(<PersonOutlinedIcon />)} />
              <FormText control={control} name="phone" label="Phone" slotProps={withIcon(<PhoneOutlinedIcon />, { inputMode: 'tel' })} />
            </Box>
            <FormText control={control} name="address" label="Address" fullWidth slotProps={withIcon(<PlaceOutlinedIcon />)} />
            <FormText control={control} name="notes" label="Notes" fullWidth multiline minRows={2} />
            {!supplier && (
              <Stack
                direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}
                sx={{ p: 2, borderRadius: 1, border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}
              >
                <Box sx={{ flex: 1 }}>
                  <Typography fontSize={14} fontWeight={700}>Old balance</Typography>
                  <Typography fontSize={12.5} color="text.secondary">
                    What the clinic owed them before using this app. Leave empty if nothing.
                  </Typography>
                </Box>
                <FormNumber control={control} name="opening" money label="Amount owed" sx={{ width: { sm: 200 }, flexShrink: 0 }} />
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton loading={mutation.isPending} type="submit">{supplier ? 'Save changes' : 'Save supplier'}</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
