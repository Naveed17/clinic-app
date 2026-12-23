import { useMemo, useState } from 'react';
import { Alert, Button, Chip, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, actionBtnSx, chipSx, tableSx,
} from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { baseUnitOf, formatStock, isLowStock, type PharmacyProduct } from '@shared/pharmacy';
import { money, usePharmacyQuery } from './pharmacyApi';
import { ProductDialog } from './ProductDialog';
import { ProductImportDialog } from './ProductImportDialog';

const PER_PAGE = 25;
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
  const [editing, setEditing] = useState<PharmacyProduct | 'new' | null>(null);
  const [importing, setImporting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (show === 'inactive' ? p.isActive : !p.isActive) return false;
      if (show === 'low' && !isLowStock(p)) return false;
      return [formatMedicineDisplayName(p.name, p.mg), p.genericName, p.company, p.category, p.rack].some((v) =>
        v?.toLowerCase().includes(q),
      );
    });
  }, [products, search, show]);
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
              sx={{ flex: 1, maxWidth: 380 }}
            />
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
            <TableCell>Company</TableCell>
            <TableCell>Pack</TableCell>
            <TableCell align="right">Sale price</TableCell>
            <TableCell>Stock</TableCell>
            <TableCell>Rack</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading ? (
            <TableRowsSkeleton cols={7} />
          ) : filtered.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>
                {products.length === 0 ? 'No products yet. Add one, or import your list from Excel.' : 'No products found.'}
              </TableCell>
            </TableRow>
          ) : (
            filtered.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((p) => {
              const base = baseUnitOf(p.type);
              const top = p.packs.at(-1);
              return (
                <TableRow key={p.id} sx={tableSx.row}>
                  <TableCell>
                    <Typography fontSize={13.5} fontWeight={600}>{formatMedicineDisplayName(p.name, p.mg)}</Typography>
                    <Typography fontSize={12} color="text.secondary">{[p.type, p.genericName].filter(Boolean).join(' · ')}</Typography>
                  </TableCell>
                  <TableCell>{p.company ?? '—'}</TableCell>
                  <TableCell>{top ? `${top.unit} of ${top.size}` : base}</TableCell>
                  <TableCell align="right">
                    <Typography fontSize={13.5} fontWeight={600}>{money(p.salePrice)} / {base}</Typography>
                    {top && <Typography fontSize={12} color="text.secondary">{money(p.salePrice * top.size)} / {top.unit}</Typography>}
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <span>{formatStock(p.stock, p.packs, base)}</span>
                      <StockChip product={p} />
                    </Stack>
                  </TableCell>
                  <TableCell>{p.rack ?? '—'}</TableCell>
                  <TableCell align="right">
                    <Tooltip title="Edit">
                      <IconButton aria-label="Edit" sx={actionBtnSx} onClick={() => setEditing(p)}>
                        <EditOutlinedIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </TablePageShell>
      {editing && <ProductDialog product={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {importing && <ProductImportDialog onClose={() => setImporting(false)} />}
    </>
  );
}
