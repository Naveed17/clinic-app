import { useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material';
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { categoryKey } from '@shared/pharmacy';
import { UNITS, pharmacyCall, useCategories } from './pharmacyApi';

/** Name and units of a category. `category` is left out for a new one. */
export function CategoryDialog({
  category, count = 0, onClose, onSaved,
}: { category?: string; count?: number; onClose: () => void; onSaved?: (name: string) => void }): React.JSX.Element {
  const qc = useQueryClient();
  const categories = useCategories();
  const [units, setUnits] = useState<string[]>(() => categories.find((c) => categoryKey(c.name) === categoryKey(category))?.units ?? []);
  const [ownUnit, setOwnUnit] = useState('');
  const [text, setText] = useState(category ?? '');
  const name = text.trim();
  const taken = categoryKey(name) !== categoryKey(category) && categories.some((c) => categoryKey(c.name) === categoryKey(name));

  const offered = [...UNITS, ...units.filter((u) => !UNITS.includes(u))];
  function choose(next: string[]): void {
    setUnits([...UNITS.filter((u) => next.includes(u)), ...next.filter((u) => !UNITS.includes(u))]);
  }
  const typed = ownUnit.trim();
  const typedUnit = offered.find((u) => u.toLowerCase() === typed.toLowerCase()) ?? typed;
  const withTyped = typed && !units.includes(typedUnit) ? [...units, typedUnit] : units;
  function addOwnUnit(): void {
    choose(withTyped);
    setOwnUnit('');
  }

  // A unit still in the field counts too: nobody has to press "Add unit" first.
  const mutation = useMutation<unknown, Error>({
    mutationFn: () =>
      category === undefined ? pharmacyCall('categories.add', { name, units: withTyped }) : pharmacyCall('categories.update', { from: category, name, units: withTyped }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onSaved?.(name);
      onClose();
    },
    meta: { toast: category === undefined ? 'Category added' : 'Category updated', errorToast: false },
  });
  const ready = Boolean(name) && !taken && !mutation.isPending;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={category === undefined ? 'New category' : 'Edit category'} />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
          <TextField
            label="Category name" required autoFocus fullWidth value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && ready) mutation.mutate(); }}
            error={Boolean(name) && taken}
            helperText={
              name && taken
                ? 'This category already exists.'
                : category !== undefined && count > 0 && name !== category
                  ? `Its ${count} ${count === 1 ? 'medicine moves' : 'medicines move'} to the new name.`
                  : undefined
            }
          />
          <Box>
            <Typography fontSize={14} fontWeight={600}>Units{units.length > 0 ? ` (${units.length} chosen)` : ''}</Typography>
            <Typography fontSize={12.5} color="text.secondary" sx={{ mb: 1.25 }}>Medicines of this category will show only these units.</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {offered.map((u) => {
                const on = units.includes(u);
                return (
                  <Chip
                    key={u} label={u} aria-pressed={on} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                    icon={on ? <CheckOutlinedIcon /> : undefined}
                    onClick={() => choose(on ? units.filter((x) => x !== u) : [...units, u])}
                  />
                );
              })}
            </Box>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 2 }}>
              <TextField
                size="small" fullWidth label="Another unit" value={ownUnit} onChange={(e) => setOwnUnit(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') addOwnUnit(); }}
                slotProps={{ htmlInput: { maxLength: 20 } }}
              />
              <Button variant="outlined" disabled={!typed} onClick={addOwnUnit} sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>Add unit</Button>
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} disabled={!ready} onClick={() => mutation.mutate()}>Save</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
