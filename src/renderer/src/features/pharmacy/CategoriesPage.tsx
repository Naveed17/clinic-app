import { useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, MenuItem, Paper, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import PlaylistAddOutlinedIcon from '@mui/icons-material/PlaylistAddOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { categoryKey } from '@shared/pharmacy';
import { CategoryDialog } from './CategoryDialog';
import { CategoryMedicinesDialog } from './CategoryMedicinesDialog';
import { NO_CATEGORY, pharmacyCall, useCategories, usePharmacyQuery } from './pharmacyApi';
import { NameCell, RowAction } from './PharmacyTable';

type Open = { what: 'name' | 'medicines' | 'delete'; category?: string };
const gridSx = { display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' };
const medicines = (n: number): string => `${n} ${n === 1 ? 'medicine' : 'medicines'}`;

export function CategoriesPage(): React.JSX.Element {
  const navigate = useNavigate();
  const { data: products = [], isLoading, error } = usePharmacyQuery('products.list', undefined);
  const saved = usePharmacyQuery('categories.list', undefined);
  const categories = useCategories();
  const [open, setOpen] = useState<Open | null>(null);
  const close = (): void => setOpen(null);
  const problem = error ?? saved.error;

  const inCategory = (name: string) => products.filter((p) => categoryKey(p.category) === categoryKey(name));
  // The Products page opens with the active medicines, so those are counted.
  const count = (name: string): number => inCategory(name).filter((p) => p.isActive).length;
  const without = count('');

  const card = (name: string, value: string, sub: string, actions?: React.ReactNode): React.JSX.Element => (
    <Paper
      key={value}
      elevation={0}
      sx={{ ...softCardSx, display: 'flex', alignItems: 'center', bgcolor: 'background.paper', pr: 1.5, '&:hover': { borderColor: 'primary.main' } }}
    >
      <Box
        component="button"
        type="button"
        aria-label={`Show the medicines: ${name}`}
        onClick={() => void navigate(`/pharmacy/products?${new URLSearchParams({ category: value }).toString()}`)}
        sx={{ flex: 1, minWidth: 0, p: 2, border: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}
      >
        <NameCell wrap name={name} sub={sub} icon={<CategoryOutlinedIcon />} tone={value === NO_CATEGORY ? 'warning' : 'primary'} />
      </Box>
      <Stack direction="row" gap={0.5}>{actions}</Stack>
    </Paper>
  );

  return (
    <Stack spacing={2.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'flex-end' }}>
        <Box>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>Categories</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Click a category to see its medicines.</Typography>
        </Box>
        <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setOpen({ what: 'name' })}>New category</Button>
      </Stack>
      {problem && <Alert severity="error">{problem.message}</Alert>}
      {isLoading || saved.isLoading ? (
        <Box sx={gridSx}>{[1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} variant="rounded" height={72} />)}</Box>
      ) : (
        <>
          {categories.length === 0 && !problem && (
            <Paper elevation={0} sx={{ ...softCardSx, p: 5, textAlign: 'center' }}>
              <Typography fontWeight={600}>No categories yet</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
                Add one, for example Antibiotic. Then choose it in each product.
              </Typography>
              <Button variant="outlined" startIcon={<AddOutlinedIcon />} onClick={() => setOpen({ what: 'name' })}>New category</Button>
            </Paper>
          )}
          <Box sx={gridSx}>
            {categories.map(({ name: c, units }) =>
              card(c, c, [medicines(count(c)), units.join(', ')].filter(Boolean).join(' · '), (
                <>
                  <RowAction label="Add medicines" icon={<PlaylistAddOutlinedIcon />} onClick={() => setOpen({ what: 'medicines', category: c })} />
                  <RowAction label="Edit" icon={<EditOutlinedIcon />} onClick={() => setOpen({ what: 'name', category: c })} />
                  <RowAction label="Delete" danger icon={<DeleteOutlineIcon />} onClick={() => setOpen({ what: 'delete', category: c })} />
                </>
              )),
            )}
            {without > 0 && card('No category', NO_CATEGORY, medicines(without))}
          </Box>
        </>
      )}
      {open?.what === 'name' && (
        <CategoryDialog category={open.category} count={open.category ? inCategory(open.category).length : 0} onClose={close} />
      )}
      {open?.what === 'medicines' && open.category && (
        <CategoryMedicinesDialog category={open.category} products={products} onClose={close} />
      )}
      {open?.what === 'delete' && open.category && (
        <DeleteCategoryDialog
          category={open.category}
          count={inCategory(open.category).length}
          others={categories.map((c) => c.name).filter((c) => c !== open.category)}
          onClose={close}
        />
      )}
    </Stack>
  );
}

/** A category with medicines is deleted only after choosing where they go. */
function DeleteCategoryDialog({
  category, count, others, onClose,
}: { category: string; count: number; others: string[]; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [target, setTarget] = useState('');
  const mutation = useMutation({
    mutationFn: () => pharmacyCall('categories.remove', { name: category, moveTo: target && target !== NO_CATEGORY ? target : null }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onClose();
    },
    meta: { toast: 'Category deleted', errorToast: false },
  });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={`Delete ${category}?`} />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
          <Typography variant="body2">
            {count === 0 ? 'It has no medicines.' : `It has ${medicines(count)}. Nothing in it is deleted, only moved.`}
          </Typography>
          {count > 0 && (
            <TextField select required fullWidth label="Move medicines to" value={target} onChange={(e) => setTarget(e.target.value)}>
              <MenuItem value={NO_CATEGORY}>No category</MenuItem>
              {others.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} disabled={count > 0 && !target} onClick={() => mutation.mutate()}>
          {count > 0 ? 'Move and delete' : 'Delete'}
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
