import { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, Stack, TextField } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import type { Supplier } from '@shared/pharmacy';
import { num, pharmacyCall } from './pharmacyApi';
import { NumberField } from './PharmacyFields';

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
  const [f, setF] = useState({
    name: supplier?.name ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    notes: supplier?.notes ?? '',
    opening: '',
  });
  const text = (key: Exclude<keyof typeof f, 'opening'>, label: string, more: object = {}) => (
    <TextField size="small" label={label} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...more} />
  );
  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('suppliers.save', {
        id: supplier?.id,
        input: {
          name: f.name,
          contactPerson: f.contactPerson,
          phone: f.phone,
          address: f.address,
          notes: f.notes,
          ...(supplier ? {} : { openingBalance: num(f.opening) }),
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
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={supplier ? 'Edit supplier' : 'Add supplier'} />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
          {text('name', 'Supplier name', { required: true, autoFocus: true })}
          {text('contactPerson', 'Contact person')}
          {text('phone', 'Phone')}
          {text('address', 'Address')}
          {text('notes', 'Notes', { multiline: true, minRows: 2 })}
          {!supplier && (
            <NumberField
              money
              label="Already owed to this supplier"
              value={f.opening}
              onChange={(e) => setF({ ...f, opening: e.target.value })}
              helperText="Old balance from before using this app. Leave empty if there is none."
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} disabled={!f.name.trim()} onClick={() => mutation.mutate()}>Save</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
