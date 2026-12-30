import { useState } from 'react';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, List, ListItemButton, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { SearchField } from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { categoryKey, type PharmacyProduct } from '@shared/pharmacy';
import { pharmacyCall } from './pharmacyApi';

/** Rows drawn at once; the search finds the rest. */
const SHOWN = 100;

/** Puts many medicines in a category at once, instead of opening each product. */
export function CategoryMedicinesDialog({
  category, surgical, products, onClose,
}: { category: string; surgical?: boolean; products: PharmacyProduct[]; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [before] = useState(() => new Set(products.filter((p) => categoryKey(p.category) === categoryKey(category)).map((p) => p.id)));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(before);

  const q = search.trim().toLowerCase();
  const found = products.filter((p) =>
    [formatMedicineDisplayName(p.name, p.mg), p.genericName, p.company, p.baseUnit, p.category].some((v) => v?.toLowerCase().includes(q)),
  );
  // Those already in the category first. By how it was opened, so a tick does not move the row away.
  const rows = [...found.filter((p) => before.has(p.id)), ...found.filter((p) => !before.has(p.id))];

  function toggle(id: string): void {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }
  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('categories.assign', {
        name: category,
        add: [...chosen].filter((id) => !before.has(id)),
        remove: [...before].filter((id) => !chosen.has(id)),
      }),
    onSuccess: async () => {
      // Doctors are offered medicines only, which depends on the category.
      await Promise.all(['pharmacy', 'medicines'].map((key) => qc.invalidateQueries({ queryKey: [key] })));
      onClose();
    },
    meta: { toast: surgical ? 'Items saved' : 'Medicines saved', errorToast: false },
  });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={`${surgical ? 'Items' : 'Medicines'} in ${category}`} subtitle={`Tick the ${surgical ? 'items' : 'medicines'} that belong here.`} />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
          <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
            <SearchField value={search} onChange={setSearch} placeholder={surgical ? 'Search item' : 'Search medicine'} sx={{ flex: 1 }} />
            <Typography fontSize={13} fontWeight={600} color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{chosen.size} chosen</Typography>
          </Stack>
          <List dense disablePadding sx={{ maxHeight: 360, overflowY: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
            {rows.slice(0, SHOWN).map((p) => {
              const other = p.category && categoryKey(p.category) !== categoryKey(category) ? p.category : '';
              return (
                <ListItemButton key={p.id} onClick={() => toggle(p.id)} sx={{ gap: 1, py: 0.5 }}>
                  <Checkbox
                    size="small" edge="start" tabIndex={-1} disableRipple checked={chosen.has(p.id)}
                    slotProps={{ input: { 'aria-label': formatMedicineDisplayName(p.name, p.mg) } }}
                  />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontSize={13.5} fontWeight={500} lineHeight={1.3}>{formatMedicineDisplayName(p.name, p.mg)}</Typography>
                    <Typography fontSize={11.5} color="text.secondary">
                      {[p.baseUnit, p.genericName, other && `Now in ${other}`].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                </ListItemButton>
              );
            })}
            {rows.length === 0 && <Typography fontSize={13} color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>No medicines found.</Typography>}
            {rows.length > SHOWN && (
              <Typography fontSize={12} color="text.secondary" sx={{ p: 1.5 }}>Showing {SHOWN} of {rows.length}. Search for the others.</Typography>
            )}
          </List>
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} onClick={() => mutation.mutate()}>Save</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
