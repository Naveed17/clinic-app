import type { ReactNode } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, InputAdornment, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined';
import LabelOutlinedIcon from '@mui/icons-material/LabelOutlined';
import StraightenOutlinedIcon from '@mui/icons-material/StraightenOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { categoryKey } from '@shared/pharmacy';
import { UNITS, pharmacyCall, useCategories } from './pharmacyApi';
import { FormText } from './FormFields';
import { onSubmit, requiredText, useZodForm } from './zodForm';

const withIcon = (icon: ReactNode, htmlInput = {}) => ({
  input: { startAdornment: <InputAdornment position="start" sx={{ '& svg': { fontSize: 20, color: 'text.secondary' } }}>{icon}</InputAdornment> },
  htmlInput,
});

/** Name and units of a category. `category` is left out for a new one. */
export function CategoryDialog({
  category, count = 0, onClose, onSaved,
}: { category?: string; count?: number; onClose: () => void; onSaved?: (name: string) => void }): React.JSX.Element {
  const qc = useQueryClient();
  const categories = useCategories();
  const schema = z.object({
    name: requiredText('Enter the category name.').refine(
      (n) => categoryKey(n) === categoryKey(category) || !categories.some((c) => categoryKey(c.name) === categoryKey(n)),
      'This category already exists.',
    ),
    units: z.array(z.string()),
    ownUnit: z.string(),
  }).refine((v) => v.units.length > 0 || v.ownUnit.trim(), { path: ['units'], message: 'Choose at least one unit.' });
  const form = useZodForm<z.infer<typeof schema>>(schema, {
    name: category ?? '',
    units: categories.find((c) => categoryKey(c.name) === categoryKey(category))?.units ?? [],
    ownUnit: '',
  });
  const { units, ownUnit, ...typedName } = form.watch();
  const name = typedName.name.trim();
  const unitsError = form.formState.errors.units?.message;

  const offered = [...UNITS, ...units.filter((u) => !UNITS.includes(u))];
  function choose(next: string[]): void {
    form.setValue('units', [...UNITS.filter((u) => next.includes(u)), ...next.filter((u) => !UNITS.includes(u))]);
  }
  const typed = ownUnit.trim();
  const typedUnit = offered.find((u) => u.toLowerCase() === typed.toLowerCase()) ?? typed;
  const withTyped = typed && !units.includes(typedUnit) ? [...units, typedUnit] : units;
  function addOwnUnit(): void {
    choose(withTyped);
    form.setValue('ownUnit', '');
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

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        icon={<CategoryOutlinedIcon />}
        title={category === undefined ? 'Add category' : 'Edit category'}
        subtitle={category ?? 'Organize medicines and choose which units they use.'}
      />
      <Box component="form" noValidate onSubmit={onSubmit(form, () => mutation.mutate())} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <FormText
              control={form.control} name="name" label="Category name" required autoFocus fullWidth
              slotProps={withIcon(<LabelOutlinedIcon />)}
              helperText={
                category !== undefined && count > 0 && name !== category
                  ? `Its ${count} ${count === 1 ? 'medicine moves' : 'medicines move'} to the new name.`
                  : undefined
              }
            />
            <Box
              sx={{
                p: 2,
                borderRadius: 1,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: (t) => alpha(t.palette.primary.main, 0.05),
              }}
            >
              <Typography fontSize={14} fontWeight={700}>Units{units.length > 0 ? ` (${units.length} chosen)` : ''}</Typography>
              <Typography fontSize={12.5} color="text.secondary" sx={{ mb: 1.5 }}>Medicines of this category will show only these units.</Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {offered.map((u) => {
                  const on = units.includes(u);
                  return (
                    <Chip
                      key={u} label={u} aria-pressed={on} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                      icon={on ? <CheckOutlinedIcon /> : undefined}
                      onClick={() => choose(on ? units.filter((x) => x !== u) : [...units, u])}
                      sx={!on ? { bgcolor: 'background.paper' } : undefined}
                    />
                  );
                })}
              </Box>
              {unitsError && <Typography fontSize={12} color="error.main" sx={{ mt: 1 }}>{unitsError}</Typography>}
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 2 }}>
                <FormText
                  control={form.control} name="ownUnit" size="small" fullWidth label="Another unit"
                  // Enter adds the unit here, it does not save yet.
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOwnUnit(); } }}
                  slotProps={withIcon(<StraightenOutlinedIcon />, { maxLength: 20 })}
                  sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'background.paper' } }}
                />
                <Button variant="outlined" disabled={!typed} onClick={addOwnUnit} sx={{ whiteSpace: 'nowrap', flexShrink: 0, bgcolor: 'background.paper' }}>Add unit</Button>
              </Stack>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton loading={mutation.isPending} type="submit">{category === undefined ? 'Save category' : 'Save changes'}</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
