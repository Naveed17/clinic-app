import { useState, type ReactNode } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, FormControl, FormControlLabel, FormLabel, InputAdornment, Radio, RadioGroup, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import LabelOutlinedIcon from '@mui/icons-material/LabelOutlined';
import StraightenOutlinedIcon from '@mui/icons-material/StraightenOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { categoryKey, sameUnit } from '@shared/pharmacy';
import { UNITS, pharmacyCall, useCategories } from './pharmacyApi';
import { FormText } from './FormFields';
import { UnitDialog } from './UnitDialog';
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
    kind: z.enum(['MEDICINE', 'SURGICAL']),
    units: z.array(z.string()),
    ownUnit: z.string(),
  }).refine((v) => v.units.length > 0 || v.ownUnit.trim(), { path: ['units'], message: 'Choose at least one unit.' });
  const saved = categories.find((c) => categoryKey(c.name) === categoryKey(category));
  const form = useZodForm<z.infer<typeof schema>>(schema, {
    name: category ?? '',
    kind: saved?.surgical ? 'SURGICAL' : 'MEDICINE',
    units: saved?.units ?? [],
    ownUnit: '',
  });
  const { units, ownUnit, kind, ...typedName } = form.watch();
  const name = typedName.name.trim();
  const surgical = kind === 'SURGICAL';
  const unitsError = form.formState.errors.units?.message;

  // Units the clinic added itself are offered in every category.
  const own = [...new Set(categories.flatMap((c) => c.units))].filter((u) => !UNITS.includes(u)).sort((a, b) => a.localeCompare(b));
  const offered = [...UNITS, ...own, ...units.filter((u) => !UNITS.includes(u) && !own.includes(u))];
  const [editing, setEditing] = useState<string | null>(null);
  function unitChanged(name: string | null): void {
    const next = units.flatMap((u) => (u === editing ? (name ? [name] : []) : [u]));
    choose([...new Set(next)]);
  }
  function choose(next: string[]): void {
    form.setValue('units', [...UNITS.filter((u) => next.includes(u)), ...next.filter((u) => !UNITS.includes(u))]);
  }
  const typed = ownUnit.trim();
  const typedUnit = offered.find((u) => sameUnit(u, typed)) ?? typed;
  const withTyped = typed && !units.includes(typedUnit) ? [...units, typedUnit] : units;
  function addOwnUnit(): void {
    choose(withTyped);
    form.setValue('ownUnit', '');
  }

  // A unit still in the field counts too: nobody has to press "Add unit" first.
  const mutation = useMutation<unknown, Error>({
    mutationFn: () =>
      category === undefined
        ? pharmacyCall('categories.add', { name, units: withTyped, surgical })
        : pharmacyCall('categories.update', { from: category, name, units: withTyped, surgical }),
    onSuccess: async () => {
      // Doctors are offered medicines only, which depends on the category.
      await Promise.all(['pharmacy', 'medicines'].map((key) => qc.invalidateQueries({ queryKey: [key] })));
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
        subtitle={category ?? 'Organize products and choose which units they use.'}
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
                  ? `Its ${count} ${count === 1 ? 'product moves' : 'products move'} to the new name.`
                  : undefined
              }
            />
            <FormControl>
              <FormLabel id="category-kind" sx={{ fontSize: 13.5, fontWeight: 600, color: 'text.secondary', mb: 0.5 }}>What is in it?</FormLabel>
              <RadioGroup
                row aria-labelledby="category-kind" value={kind} sx={{ gap: { xs: 0, sm: 1 } }}
                onChange={(e) => form.setValue('kind', e.target.value === 'SURGICAL' ? 'SURGICAL' : 'MEDICINE')}
              >
                {[['MEDICINE', 'Medicines'], ['SURGICAL', 'Surgical / general items']].map(([value, label]) => (
                  <FormControlLabel
                    key={value} value={value} control={<Radio size="small" />} label={label}
                    sx={{ '& .MuiFormControlLabel-label': { fontSize: 13.5 } }}
                  />
                ))}
              </RadioGroup>
              <Typography fontSize={12.5} color="text.secondary">
                {surgical ? 'Gloves, syringes, bandages. Doctors do not see them when they write a prescription.' : 'Doctors can choose them when they write a prescription.'}
              </Typography>
            </FormControl>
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
              <Typography fontSize={12.5} color="text.secondary" sx={{ mb: 1.5 }}>Products of this category will show only these units.</Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {offered.map((u) => {
                  const on = units.includes(u);
                  return (
                    <Chip
                      key={u} label={u} aria-pressed={on} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                      icon={on ? <CheckOutlinedIcon /> : undefined}
                      onClick={() => choose(on ? units.filter((x) => x !== u) : [...units, u])}
                      {...(own.includes(u) ? { onDelete: () => setEditing(u), deleteIcon: <EditOutlinedIcon aria-label={`Edit unit ${u}`} titleAccess={`Edit or delete ${u}`} /> } : {})}
                      sx={{
                        ...(on ? {} : { bgcolor: 'background.paper' }),
                        '& .MuiChip-deleteIcon': { fontSize: 14, ml: -0.5, mr: 1, color: 'inherit', opacity: 0.55, '&:hover': { color: 'inherit', opacity: 1 } },
                      }}
                    />
                  );
                })}
              </Box>
              {unitsError && <Typography fontSize={12} color="error.main" sx={{ mt: 1 }}>{unitsError}</Typography>}
              <Stack direction="row" spacing={1.5} alignItems="stretch" sx={{ mt: 2 }}>
                <FormText
                  control={form.control} name="ownUnit" fullWidth label="Another unit"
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
      {editing && <UnitDialog unit={editing} onClose={() => setEditing(null)} onDone={unitChanged} />}
    </Dialog>
  );
}
