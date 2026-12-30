import { useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material';
import StraightenOutlinedIcon from '@mui/icons-material/StraightenOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { UNITS, sameUnit } from '@shared/pharmacy';
import { pharmacyCall, useCategories, usePharmacyQuery } from './pharmacyApi';

const some = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Corrects or deletes a unit the clinic added itself, everywhere it is used. `onDone` gets its new name, or null. */
export function UnitDialog({
  unit, onClose, onDone,
}: { unit: string; onClose: () => void; onDone: (name: string | null) => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [name, setName] = useState(unit);
  const categories = useCategories().filter((c) => c.units.some((u) => sameUnit(u, unit))).length;
  const { data: list = [] } = usePharmacyQuery('products.list', undefined);
  const products = list.filter((p) => [p.baseUnit, ...p.packs.map((k) => k.unit)].some((u) => sameUnit(u, unit))).length;
  const typed = name.trim();
  const to = UNITS.find((u) => sameUnit(u, typed)) ?? typed;

  const mutation = useMutation<unknown, Error, 'save' | 'delete'>({
    mutationFn: (what) => (what === 'save' ? pharmacyCall('units.rename', { from: unit, to }) : pharmacyCall('units.remove', { name: unit })),
    onSuccess: async (_, what) => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onDone(what === 'save' ? to : null);
      onClose();
    },
    meta: { toast: 'Unit saved', errorToast: false },
  });
  const save = (): void => {
    if (to && to !== unit) mutation.mutate('save');
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        icon={<StraightenOutlinedIcon />} title={`Edit unit ${unit}`}
        subtitle={`Used in ${some(categories, 'category', 'categories')} and ${some(products, 'product', 'products')}.`}
      />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={1.5} sx={{ pt: 0.5 }}>
          {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
          <TextField
            label="Unit name" fullWidth autoFocus value={name} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
            slotProps={{ htmlInput: { maxLength: 20 } }}
          />
          <Typography fontSize={12.5} color="text.secondary">
            {products > 0
              ? 'The new name is used in all of them. Stock and prices do not change. To delete the unit, first choose another one in its products.'
              : 'The new name is used in all its categories.'}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button color="error" disabled={products > 0 || mutation.isPending} onClick={() => mutation.mutate('delete')}>Delete unit</Button>
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} disabled={!to || to === unit} onClick={save}>Save</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
