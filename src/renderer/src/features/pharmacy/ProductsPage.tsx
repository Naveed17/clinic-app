import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Chip, MenuItem, Stack, TextField } from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, chipSx, tableSx,
} from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { MEDICINE_TYPES } from '@shared/medicineTypes';
import { categoryKey, formatStock, isLowStock, type PharmacyProduct } from '@shared/pharmacy';
import { NO_CATEGORY, money, typeLabel, useCategoryNames, usePharmacyQuery } from './pharmacyApi';
import { EmptyRow, Figure, IconText, MedicineCell, RowAction } from './PharmacyTable';
import { ProductForm } from './ProductForm';
import { ProductImportDialog } from './ProductImportDialog';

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
  const type = params.get('type') ?? '';
  const category = params.get('category') ?? '';
  function choose(key: 'type' | 'category', value: string): void {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(0);
  }
  const categories = useCategoryNames();
  const [editing, setEditing] = useState<PharmacyProduct | 'new' | null>(null);
  const [importing, setImporting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (show === 'inactive' ? p.isActive : !p.isActive) return false;
      if (show === 'low' && !isLowStock(p)) return false;
      if (type && p.type !== type) return false;
      if (category && categoryKey(p.category) !== (category === NO_CATEGORY ? '' : categoryKey(category))) return false;
      return [formatMedicineDisplayName(p.name, p.mg), p.genericName, p.company, p.category, p.rack].some((v) =>
        v?.toLowerCase().includes(q),
      );
    });
  }, [products, search, show, type, category]);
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
              placeholder="Search name, generic, company or rack"
              sx={{ flex: 1, maxWidth: 340 }}
            />
            <TextField select size="small" label="Type" value={type} sx={{ minWidth: 130 }} slotProps={allShown}
              onChange={(e) => choose('type', e.target.value)}>
              <MenuItem value="">All types</MenuItem>
              {MEDICINE_TYPES.map((t) => <MenuItem key={t} value={t}>{typeLabel(t)}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Category" sx={{ minWidth: 160 }} slotProps={allShown}
              value={category === NO_CATEGORY ? category : (categories.find((c) => categoryKey(c) === categoryKey(category)) ?? '')}
              onChange={(e) => choose('category', e.target.value)}>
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
            <TableCell>Type</TableCell>
            <TableCell>Category</TableCell>
            <TableCell>Company</TableCell>
            <TableCell>Pack</TableCell>
            <TableCell align="right">Sale price</TableCell>
            <TableCell>Stock</TableCell>
            <TableCell>Rack</TableCell>
            <TableCell align="right" sx={{ width: 64, pr: 2 }}>Actions</TableCell>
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
              const top = p.packs.at(-1);
              return (
                <TableRow key={p.id} sx={tableSx.row}>
                  <TableCell>
                    <MedicineCell name={formatMedicineDisplayName(p.name, p.mg)} sub={p.genericName} />
                  </TableCell>
                  <TableCell><Chip size="small" color="primary" variant="outlined" label={typeLabel(p.type)} sx={{ fontWeight: 600, fontSize: 11 }} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{p.category ?? '—'}</TableCell>
                  <TableCell>{p.company ?? '—'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{top ? `${top.unit} of ${top.size}` : base}</TableCell>
                  <TableCell align="right">
                    <Figure value={`${money(p.salePrice)} / ${base}`} sub={top && `${money(p.salePrice * top.size)} / ${top.unit}`} />
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ whiteSpace: 'nowrap' }}>
                      <span>{formatStock(p.stock, p.packs, base)}</span>
                      <StockChip product={p} />
                    </Stack>
                  </TableCell>
                  <TableCell>{p.rack ? <IconText tone="secondary" icon={<GridViewOutlinedIcon />}>{p.rack}</IconText> : '—'}</TableCell>
                  <TableCell align="right">
                    <RowAction label="Edit" icon={<EditOutlinedIcon />} onClick={() => setEditing(p)} />
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </TablePageShell>
      {importing && <ProductImportDialog onClose={() => setImporting(false)} />}
    </>
  );
}
