import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, MenuItem, Stack,
  TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import PlaylistAddOutlinedIcon from '@mui/icons-material/PlaylistAddOutlined';
import SearchOffOutlinedIcon from '@mui/icons-material/SearchOffOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { SearchField, TablePageShell, tableSx } from '@/components/TableUI';
import { categoryKey } from '@shared/pharmacy';
import { CategoryDialog } from './CategoryDialog';
import { CategoryMedicinesDialog } from './CategoryMedicinesDialog';
import { NO_CATEGORY, pharmacyCall, useCategories, usePharmacyQuery } from './pharmacyApi';
import { NameCell, RowAction } from './PharmacyTable';

type Open = { what: 'name' | 'medicines' | 'delete'; category?: string };
const counted = (n: number, surgical?: boolean): string => `${n} ${surgical ? 'item' : 'medicine'}${n === 1 ? '' : 's'}`;

export function CategoriesPage(): React.JSX.Element {
  const navigate = useNavigate();
  const { data: products = [], isLoading, isFetching, error } = usePharmacyQuery('products.list', undefined);
  const saved = usePharmacyQuery('categories.list', undefined);
  const categories = useCategories();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Open | null>(null);
  const close = (): void => setOpen(null);
  const opened = categories.find((c) => c.name === open?.category);
  const problem = error ?? saved.error;

  const inCategory = (name: string) => products.filter((p) => categoryKey(p.category) === categoryKey(name));
  // The Products page opens with the active medicines, so those are counted.
  const count = (name: string): number => inCategory(name).filter((p) => p.isActive).length;
  const without = count('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => c.name.toLowerCase().includes(q) || c.units.some((u) => u.toLowerCase().includes(q)));
  }, [categories, search]);

  const openProducts = (value: string): void => {
    void navigate(`/pharmacy/products?${new URLSearchParams({ category: value }).toString()}`);
  };

  const renderRow = (name: string, value: string, units: string[], medCount: number, surgical?: boolean, actions?: React.ReactNode): React.JSX.Element => (
    <TableRow
      key={value}
      hover
      onClick={() => openProducts(value)}
      sx={{ ...tableSx.row, cursor: 'pointer' }}
    >
      <TableCell>
        <NameCell
          name={name}
          sub={surgical && 'Surgical / general items'}
          icon={<CategoryOutlinedIcon />}
          tone={value === NO_CATEGORY ? 'warning' : 'primary'}
        />
      </TableCell>
      <TableCell>
        {units.length > 0 ? (
          <Stack direction="row" flexWrap="wrap" gap={0.75}>
            {units.map((u) => (
              <Chip
                key={u}
                size="small"
                variant="outlined"
                color="primary"
                label={u}
                sx={{ borderRadius: '8px', fontSize: 12, fontWeight: 600 }}
              />
            ))}
          </Stack>
        ) : (
          <Typography fontSize={13} color="text.secondary">—</Typography>
        )}
      </TableCell>
      <TableCell>
        <Typography fontSize={13.5} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {counted(medCount, surgical)}
        </Typography>
      </TableCell>
      <TableCell align="right" onClick={(e) => e.stopPropagation()}>
        <Stack direction="row" justifyContent="flex-end" gap={0.5}>
          {actions}
        </Stack>
      </TableCell>
    </TableRow>
  );

  return (
    <>
      <TablePageShell
        title="Categories"
        subtitle="Click a category to see its products."
        action={
          <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setOpen({ what: 'name' })}>
            New category
          </Button>
        }
        toolbar={
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search category or unit"
            sx={{ flex: 1, maxWidth: 340 }}
          />
        }
        error={problem && <Alert severity="error" sx={{ m: 2 }}>{problem.message}</Alert>}
        fetching={(isFetching || saved.isFetching) && !isLoading}
      >
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Category</TableCell>
            <TableCell>Units</TableCell>
            <TableCell>Products</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading || saved.isLoading ? (
            <TableRowsSkeleton cols={4} />
          ) : filtered.length === 0 && without === 0 && !problem ? (
            <TableRow>
              <TableCell colSpan={4} sx={{ py: 5, textAlign: 'center', borderBottom: 0 }}>
                <Box
                  sx={{
                    width: 44,
                    height: 44,
                    mx: 'auto',
                    mb: 1.25,
                    borderRadius: '12px',
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.1),
                    color: 'primary.main',
                  }}
                >
                  {search ? <SearchOffOutlinedIcon sx={{ fontSize: 22 }} /> : <CategoryOutlinedIcon sx={{ fontSize: 22 }} />}
                </Box>
                <Typography fontSize={14} fontWeight={600} color="text.primary">
                  {search ? 'No categories found.' : 'No categories yet.'}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                  {search ? 'Try a different search.' : 'Add one, for example Antibiotic. Then choose it in each product.'}
                </Typography>
              </TableCell>
            </TableRow>
          ) : (
            <>
              {filtered.map(({ name: c, units, surgical }) =>
                renderRow(c, c, units, count(c), surgical, (
                  <>
                    <RowAction label={surgical ? 'Add items' : 'Add medicines'} icon={<PlaylistAddOutlinedIcon />} onClick={() => setOpen({ what: 'medicines', category: c })} />
                    <RowAction label="Edit" icon={<EditOutlinedIcon />} onClick={() => setOpen({ what: 'name', category: c })} />
                    <RowAction label="Delete" danger icon={<DeleteOutlineIcon />} onClick={() => setOpen({ what: 'delete', category: c })} />
                  </>
                )),
              )}
              {!search && without > 0 && renderRow('No category', NO_CATEGORY, [], without)}
            </>
          )}
        </TableBody>
      </TablePageShell>
      {open?.what === 'name' && (
        <CategoryDialog category={open.category} count={open.category ? inCategory(open.category).length : 0} onClose={close} />
      )}
      {open?.what === 'medicines' && open.category && (
        <CategoryMedicinesDialog category={open.category} surgical={opened?.surgical} products={products} onClose={close} />
      )}
      {open?.what === 'delete' && open.category && (
        <DeleteCategoryDialog
          category={open.category}
          surgical={opened?.surgical}
          count={inCategory(open.category).length}
          others={categories.map((c) => c.name).filter((c) => c !== open.category)}
          onClose={close}
        />
      )}
    </>
  );
}

/** A category with medicines is deleted only after choosing where they go. */
function DeleteCategoryDialog({
  category, surgical, count, others, onClose,
}: { category: string; surgical?: boolean; count: number; others: string[]; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [target, setTarget] = useState('');
  const mutation = useMutation({
    mutationFn: () => pharmacyCall('categories.remove', { name: category, moveTo: target && target !== NO_CATEGORY ? target : null }),
    onSuccess: async () => {
      // Doctors are offered medicines only, which depends on the category.
      await Promise.all(['pharmacy', 'medicines'].map((key) => qc.invalidateQueries({ queryKey: [key] })));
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
            {count === 0 ? `It has no ${surgical ? 'items' : 'medicines'}.` : `It has ${counted(count, surgical)}. Nothing in it is deleted, only moved.`}
          </Typography>
          {count > 0 && (
            <TextField select required fullWidth label={surgical ? 'Move items to' : 'Move medicines to'} value={target} onChange={(e) => setTarget(e.target.value)}>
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
