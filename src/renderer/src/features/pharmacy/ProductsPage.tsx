import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Chip, Divider, MenuItem, Stack, TextField } from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog } from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, chipSx, tableSx,
} from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { categoryKey, formatStock, isLowStock, type PharmacyProduct } from '@shared/pharmacy';
import { NO_CATEGORY, money, pharmacyCall, useCategoryNames, usePharmacyQuery } from './pharmacyApi';
import { EmptyRow, Figure, IconText, MedicineCell, RowAction } from './PharmacyTable';
import { ProductForm } from './ProductForm';
import { ProductImportDialog } from './ProductImportDialog';
import { useScanner } from './useScanner';

const PER_PAGE = 25;
/** A choice of "All" has an empty value, and is still written in the field. */
const allShown = { select: { displayEmpty: true }, inputLabel: { shrink: true } };
type Show = 'active' | 'low' | 'inactive';

export function StockChip({ product }: { product: PharmacyProduct }): React.JSX.Element | null {
  if (!product.isActive) return <Chip size="small" label="Inactive" sx={chipSx} />;
  if (product.stock <= 0) return <Chip size="small" color="error" label="Out of stock" sx={chipSx} />;
  if (isLowStock(product)) return <Chip size="small" color="warning" label="Low stock" sx={chipSx} />;
  return null;
}

export function ProductsPage(): React.JSX.Element {
  const { data: products = [], isLoading, isFetching, error } = usePharmacyQuery('products.list', undefined);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('active');
  const [page, setPage] = useState(0);
  // In the address, so the Categories page can open one group.
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? '';
  function chooseCategory(value: string): void {
    const next = new URLSearchParams(params);
    if (value) next.set('category', value);
    else next.delete('category');
    setParams(next, { replace: true });
    setPage(0);
  }
  const qc = useQueryClient();
  const categories = useCategoryNames();
  const [editing, setEditing] = useState<PharmacyProduct | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<PharmacyProduct | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => pharmacyCall('products.remove', { id }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      setRemoving(null);
    },
    meta: { toast: 'Product moved to Recycle Bin', errorToast: false },
  });

  useScanner(editing || importing || removing ? null : (code) => { setSearch(code); setPage(0); });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (show === 'inactive' ? p.isActive : !p.isActive) return false;
      if (show === 'low' && !isLowStock(p)) return false;
      if (category && categoryKey(p.category) !== (category === NO_CATEGORY ? '' : categoryKey(category))) return false;
      return [formatMedicineDisplayName(p.name, p.mg), p.genericName, p.company, p.category, p.rack, p.barcode].some((v) =>
        v?.toLowerCase().includes(q),
      );
    });
  }, [products, search, show, category]);
  if (editing) return <ProductForm product={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />;
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / PER_PAGE) - 1));

  return (
    <>
      <TablePageShell
        title="Products"
        subtitle="Medicines with their packs, prices and stock."
        action={
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<UploadFileOutlinedIcon />} onClick={() => setImporting(true)}>
              Import
            </Button>
            <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setEditing('new')}>
              Add product
            </Button>
          </Stack>
        }
        toolbar={
          <>
            <SearchField
              value={search}
              onChange={(v) => { setSearch(v); setPage(0); }}
              placeholder="Search name, generic, company, rack or barcode"
              sx={{ flex: 1, maxWidth: 340 }}
            />
            <TextField select size="small" label="Category" sx={{ minWidth: 160 }} slotProps={allShown}
              value={category === NO_CATEGORY ? category : (categories.find((c) => categoryKey(c) === categoryKey(category)) ?? '')}
              onChange={(e) => chooseCategory(e.target.value)}>
              <MenuItem value="">All categories</MenuItem>
              {categories.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
              <MenuItem value={NO_CATEGORY}>No category</MenuItem>
            </TextField>
            <TextField select size="small" label="Show" value={show} sx={{ minWidth: 170 }}
              onChange={(e) => { setShow(e.target.value as Show); setPage(0); }}>
              <MenuItem value="active">Active</MenuItem>
              <MenuItem value="low">Low or out of stock</MenuItem>
              <MenuItem value="inactive">Inactive</MenuItem>
            </TextField>
          </>
        }
        error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
        fetching={isFetching && !isLoading}
        pager={
          filtered.length > PER_PAGE
            ? <TablePager page={current} rowsPerPage={PER_PAGE} total={filtered.length} onPageChange={setPage} />
            : undefined
        }
      >
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Medicine</TableCell>
            <TableCell>Category</TableCell>
            <TableCell>Unit</TableCell>
            <TableCell>Company</TableCell>
            <TableCell>Pack</TableCell>
            <TableCell align="right">Sale price</TableCell>
            <TableCell>Stock</TableCell>
            <TableCell>Rack</TableCell>
            <TableCell align="right" sx={{ pr: 2 }}>Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading ? (
            <TableRowsSkeleton cols={9} />
          ) : filtered.length === 0 ? (
            <EmptyRow cols={9}>
              {products.length === 0 ? 'No products yet. Add one, or import your list from Excel.' : 'No products found.'}
            </EmptyRow>
          ) : (
            filtered.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((p) => {
              const base = p.baseUnit;
              return (
                <TableRow key={p.id} sx={tableSx.row}>
                  <TableCell>
                    <MedicineCell name={formatMedicineDisplayName(p.name, p.mg)} sub={[p.genericName, p.controlled && 'Controlled'].filter(Boolean).join(' · ')} />
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{p.category ?? '—'}</TableCell>
                  <TableCell><Chip size="small" color="primary" variant="outlined" label={base} sx={{ fontWeight: 600, fontSize: 11 }} /></TableCell>
                  <TableCell>{p.company ?? '—'}</TableCell>
                  <TableCell>
                    {p.packs.length === 0 ? '—' : (
                      <Stack direction="row" spacing={1.5} divider={<Divider orientation="vertical" flexItem />}>
                        {p.packs.map((pack) => <Figure key={pack.size} value={pack.unit} sub={`${pack.size} ${base}`} />)}
                      </Stack>
                    )}
                  </TableCell>
                  <TableCell align="right">
                    <Figure value={money(p.salePrice)} />
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ whiteSpace: 'nowrap' }}>
                      <span>{formatStock(p.stock, p.packs, base)}</span>
                      <StockChip product={p} />
                    </Stack>
                  </TableCell>
                  <TableCell>{p.rack ? <IconText tone="secondary" icon={<GridViewOutlinedIcon />}>{p.rack}</IconText> : '—'}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" gap={0.5} justifyContent="flex-end">
                      <RowAction label="Edit" icon={<EditOutlinedIcon />} onClick={() => setEditing(p)} />
                      <RowAction
                        label={p.hasHistory ? 'Cannot delete: has stock, purchase, or sales history (make inactive instead)' : 'Delete'}
                        danger
                        disabled={Boolean(p.hasHistory)}
                        icon={<DeleteOutlineIcon />}
                        onClick={() => {
                          remove.reset();
                          setRemoving(p);
                        }}
                      />
                    </Stack>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </TablePageShell>
      {importing && <ProductImportDialog onClose={() => setImporting(false)} />}
      <ConfirmDialog
        open={Boolean(removing)}
        title="Delete product?"
        message={
          removing
            ? `${formatMedicineDisplayName(removing.name, removing.mg)} will be moved to the Recycle Bin. Only products without stock, purchase, or sales history can be deleted.`
            : ''
        }
        confirmLabel="Delete"
        loading={remove.isPending}
        error={remove.error ? <Alert severity="error" sx={{ mt: 2 }}>{remove.error.message}</Alert> : undefined}
        onConfirm={() => removing && remove.mutate(removing.id)}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}
