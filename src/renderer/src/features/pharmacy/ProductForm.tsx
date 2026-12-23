import { useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Divider, FormControlLabel, IconButton, MenuItem, Paper, Stack, Switch, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SubmitButton } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { findCatalogDuplicate, formatMedicineDisplayName } from '@shared/medicineCatalog';
import { DEFAULT_MEDICINE_TYPE, MEDICINE_TYPES, medicineTypeUsesMg } from '@shared/medicineTypes';
import { baseUnitOf, categoryKey, formatStock, packPrice, type OpeningStockInput, type PharmacyProduct } from '@shared/pharmacy';
import {
  PACK_UNITS, UNITS, expiryError, expiryValue, money, num, pharmacyCall, priceText, typeLabel, unitOptions, useCategories, usePharmacyQuery,
} from './pharmacyApi';
import { CategoryDialog } from './CategoryDialog';
import { ExpiryField, NumberField } from './PharmacyFields';
import { MedicineCell, RowAction } from './PharmacyTable';
import { newRow, packsOf, rowsOf, rowsProblem, withoutRow } from './packRows';

const columns = (md: string) => ({ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md } });
const boxSx = { p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'action.hover' } as const;
const newOpening = { batchNumber: '', expiry: '', quantity: '', cost: '', unit: '' };

function Heading({ title, sub }: { title: string; sub?: string }): React.JSX.Element {
  return (
    <Box>
      <Typography fontSize={15} fontWeight={700}>{title}</Typography>
      {sub && <Typography fontSize={12.5} color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

/** Adding and editing a product, on a page of its own. The parent is a column that gives it its height. */
export function ProductForm({
  product,
  initialName = '',
  onClose,
  onSaved,
}: {
  product?: PharmacyProduct;
  initialName?: string;
  onClose: () => void;
  onSaved?: (id: string) => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const categories = useCategories();
  const { data: products = [] } = usePharmacyQuery('products.list', undefined);
  const [f, setF] = useState({
    name: product?.name ?? initialName,
    type: product?.type ?? DEFAULT_MEDICINE_TYPE,
    mg: product?.mg ? String(product.mg) : '',
    genericName: product?.genericName ?? '',
    company: product?.company ?? '',
    category: product?.category ?? '',
    rack: product?.rack ?? '',
    minStock: String(product?.minStock ?? 10),
    /** Empty: chosen from the category and type. */
    base: product?.baseUnit ?? '',
    /** Pack levels, smallest first. */
    rows: rowsOf(product?.packs ?? []),
    price: priceText(product?.salePrice ?? 0, 1),
    isActive: product?.isActive ?? true,
  });
  const [priceUnit, setPriceUnit] = useState('');
  const [withStock, setWithStock] = useState(false);
  const [o, setO] = useState(newOpening);
  const nameRef = useRef<HTMLInputElement>(null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof f>): void => setF({ ...f, ...patch });

  const usesMg = medicineTypeUsesMg(f.type);
  const mg = usesMg && f.mg ? num(f.mg) : null;
  const duplicate = findCatalogDuplicate(products, f.name, mg, product?.id);
  const categoryUnits = categories.find((c) => categoryKey(c.name) === categoryKey(f.category))?.units ?? [];
  const typeUnit = baseUnitOf(f.type);
  const base = f.base || (categoryUnits.includes(typeUnit) ? typeUnit : (categoryUnits[0] ?? typeUnit));
  // Units the product already has are always offered, so that none is lost unseen.
  const allUnits = [...new Set([
    ...(categoryUnits.length > 0 ? categoryUnits : UNITS), base, ...(product ? [product.baseUnit] : []), ...f.rows.map((r) => r.unit),
  ])].filter(Boolean);
  const packs = packsOf(f.rows).filter((p) => p.unit && p.size > 1);
  const packProblem = rowsProblem(f.rows, base);
  const largest = f.rows.at(-1)?.unit ?? base;
  function addPack(): void {
    const free = (categoryUnits.length > 0 ? categoryUnits : ['Strip', 'Box', 'Carton']).filter(
      (u) => u !== base && !f.rows.some((r) => r.unit === u),
    );
    const larger = free.filter((u) => PACK_UNITS.includes(u) && UNITS.indexOf(u) > UNITS.indexOf(largest));
    set({ rows: [...f.rows, newRow(larger[0] ?? '')] });
  }
  const units = unitOptions(base, packs);
  // Falls back to the single unit when the chosen pack no longer exists.
  const unitOf = (name: string) => units.find((u) => u.unit === name) ?? { unit: base, size: 1 };
  const priceIn = unitOf(priceUnit);
  const stockIn = unitOf(o.unit);
  const canOpen = !product?.hasTrade;
  const companies = [...new Set(products.map((p) => p.company).filter((v): v is string => Boolean(v)))].sort();
  const [addingCategory, setAddingCategory] = useState(false);

  const problem = !f.name.trim()
    ? 'Enter the medicine name.'
    : duplicate
      ? `${formatMedicineDisplayName(duplicate.name, duplicate.mg)} already exists.`
      : packProblem
        ? packProblem
        : withStock && expiryError(o.expiry)
          ? 'Enter the expiry of the opening stock.'
          : withStock && !(num(o.quantity) > 0)
            ? 'Enter the quantity of the opening stock.'
            : withStock && !(num(o.cost) > 0)
              ? 'Enter the cost of the opening stock.'
              : '';

  const mutation = useMutation<{ id: string }, Error, boolean>({
    mutationFn: () => {
      const opening: OpeningStockInput | null = withStock
        ? {
            batchNumber: o.batchNumber,
            expiry: expiryValue(o.expiry),
            quantity: num(o.quantity) * stockIn.size,
            unitCost: num(o.cost) / stockIn.size,
          }
        : null;
      // An untouched price is sent back as it was, so rounding on the screen cannot change it.
      const samePrice = product && f.price === priceText(product.salePrice, 1) && priceIn.size === 1;
      return pharmacyCall('products.save', {
        id: product?.id,
        input: {
          name: f.name,
          type: f.type,
          mg,
          genericName: f.genericName,
          company: f.company,
          category: f.category,
          rack: f.rack,
          minStock: num(f.minStock),
          perStrip: 1,
          stripsPerBox: 1,
          baseUnit: base,
          packs,
          salePrice: samePrice ? product.salePrice : num(f.price) / priceIn.size,
          isActive: f.isActive,
        },
        opening,
      });
    },
    onSuccess: async ({ id }, another) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['pharmacy'] }),
        qc.invalidateQueries({ queryKey: ['medicines'] }),
      ]);
      if (another) {
        // The next one is often of the same kind.
        setF({ ...f, name: '', mg: '', genericName: '', price: '', isActive: true });
        setPriceUnit('');
        setWithStock(false);
        setO(newOpening);
        setTried(false);
        nameRef.current?.focus();
        return;
      }
      onSaved?.(id);
      onClose();
    },
    onError: (err) => setError(err.message),
    meta: { toast: product ? 'Product updated' : 'Product added', errorToast: false },
  });

  function save(another: boolean): void {
    setTried(true);
    setError('');
    if (!problem) mutation.mutate(another);
  }
  const unitSelect = (label: string, value: string, onChange: (v: string) => void) => (
    <TextField select label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {units.map((u) => <MenuItem key={u.unit} value={u.unit}>{u.size > 1 ? `${u.unit} (${u.size} ${base})` : u.unit}</MenuItem>)}
    </TextField>
  );
  const perBase = num(f.price) / priceIn.size;

  return (
    <Stack spacing={2} sx={{ flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5}>
        <IconButton aria-label="Back" onClick={onClose}><ArrowBackIcon /></IconButton>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>{product ? 'Edit product' : 'Add product'}</Typography>
          <Typography variant="body2" color="text.secondary">
            {product ? formatMedicineDisplayName(product.name, product.mg) : 'A medicine with its packs and price.'}
          </Typography>
        </Box>
        <Button onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
        {!product && !onSaved && (
          <Button variant="outlined" disabled={mutation.isPending} onClick={() => save(true)}>Save and add another</Button>
        )}
        <SubmitButton loading={mutation.isPending} onClick={() => save(false)}>Save product</SubmitButton>
      </Stack>
      {(error || (tried && problem)) && <Alert severity="error">{error || problem}</Alert>}

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <Box sx={{ ...columns('minmax(0, 1fr) 300px'), alignItems: 'start' }}>
          <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
            <Stack spacing={2}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Heading title="Medicine" />
                <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setAddingCategory(true)}>New category</Button>
              </Stack>
              <Box sx={columns('1fr 1fr')}>
                <TextField
                  select label="Category"
                  value={f.category && (categories.find((c) => categoryKey(c.name) === categoryKey(f.category))?.name ?? f.category)}
                  onChange={(e) => set({ category: e.target.value })}
                >
                  <MenuItem value="">No category</MenuItem>
                  {f.category && !categories.some((c) => categoryKey(c.name) === categoryKey(f.category)) && (
                    <MenuItem value={f.category}>{f.category}</MenuItem>
                  )}
                  {categories.map((c) => <MenuItem key={c.name} value={c.name}>{c.name}</MenuItem>)}
                </TextField>
                <TextField
                  select label="Type" value={f.type}
                  onChange={(e) => set({ type: e.target.value, base: f.base === typeUnit ? baseUnitOf(e.target.value) : f.base })}
                >
                  {MEDICINE_TYPES.map((t) => <MenuItem key={t} value={t}>{typeLabel(t)}</MenuItem>)}
                </TextField>
              </Box>
              <Box sx={columns('minmax(0, 1fr) 180px')}>
                <TextField label="Medicine name" required autoFocus inputRef={nameRef} value={f.name} onChange={(e) => set({ name: e.target.value })} />
                <NumberField label="Strength (mg)" disabled={!usesMg} value={usesMg ? f.mg : ''} onChange={(e) => set({ mg: e.target.value })} />
              </Box>
              <TextField label="Generic name (salt)" value={f.genericName} onChange={(e) => set({ genericName: e.target.value })} />
              <TextField label="Company" value={f.company} onChange={(e) => set({ company: e.target.value })} slotProps={{ htmlInput: { list: 'pharmacy-companies' } }} />
              <datalist id="pharmacy-companies">{companies.map((v) => <option key={v} value={v} />)}</datalist>

              <Divider />
              <Heading title="Price and stock" />
              <Box sx={columns('repeat(3, 1fr)')}>
                <NumberField money label="Sale price" value={f.price} onChange={(e) => set({ price: e.target.value })} />
                {unitSelect('Price is for 1', priceIn.unit, setPriceUnit)}
                <NumberField label={`Low stock limit (${base})`} value={f.minStock} onChange={(e) => set({ minStock: e.target.value })} />
                <TextField
                  select label="Smallest unit" value={base}
                  onChange={(e) => set({ base: e.target.value, rows: f.rows.some((r) => r.unit === e.target.value) ? withoutRow(f.rows, f.rows.findIndex((r) => r.unit === e.target.value)) : f.rows })}
                  helperText={product && product.stock !== 0 && base !== product.baseUnit ? `The ${product.stock} in stock will count as ${base}.` : 'Stock is counted in this'}
                >
                  {allUnits.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                </TextField>
                <TextField label="Rack" value={f.rack} onChange={(e) => set({ rack: e.target.value })} />
                <FormControlLabel
                  sx={{ alignSelf: 'start', minHeight: 50 }}
                  control={<Switch checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} />}
                  label="Active (can be sold)"
                />
              </Box>

              <Stack spacing={1.5} sx={boxSx}>
                <Heading title="Pack sizes" sub={`Add each pack it comes in, smallest first. It can then be bought and sold by ${base} or by pack.`} />
                {f.rows.map((r, i) => {
                  const smaller = f.rows[i - 1]?.unit || base;
                  const size = packsOf(f.rows)[i]?.size ?? 0;
                  const change = (patch: Partial<typeof r>): void => set({ rows: f.rows.map((x) => (x.key === r.key ? { ...x, ...patch } : x)) });
                  return (
                    <Box
                      key={r.key}
                      sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(110px, 1fr) auto minmax(90px, 130px) minmax(120px, 1fr) auto', gap: 1.5, alignItems: 'center' }}
                    >
                      <Typography>1</Typography>
                      <TextField select label="Pack" value={r.unit} onChange={(e) => change({ unit: e.target.value })} error={tried && !r.unit}>
                        {allUnits
                          .filter((u) => u === r.unit || (u !== base && !f.rows.some((x) => x.unit === u)))
                          .map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                      </TextField>
                      <Typography>=</Typography>
                      <NumberField
                        value={r.count} error={tried && !(num(r.count) > 1)} onChange={(e) => change({ count: e.target.value })}
                        slotProps={{ htmlInput: { min: 2, step: 1, 'aria-label': `${smaller} in 1 ${r.unit || 'pack'}` } }}
                      />
                      <Box>
                        <Typography fontSize={14} fontWeight={600}>{smaller}</Typography>
                        <Typography fontSize={12} color="text.secondary">
                          {[i > 0 && size > 1 && `= ${size} ${base}`, size > 1 && perBase > 0 && money(packPrice(perBase, size))].filter(Boolean).join(' · ')}
                        </Typography>
                      </Box>
                      <RowAction label={`Remove ${r.unit || 'this pack'}`} danger icon={<DeleteOutlineIcon />} onClick={() => set({ rows: withoutRow(f.rows, i) })} />
                    </Box>
                  );
                })}
                <Button variant="outlined" startIcon={<AddOutlinedIcon />} onClick={addPack} sx={{ alignSelf: 'flex-start' }}>
                  {f.rows.length > 0 ? 'Add larger pack' : 'Add pack'}
                </Button>
              </Stack>

              {canOpen && (
                <Stack spacing={1.5} sx={boxSx}>
                  <FormControlLabel
                    control={<Checkbox checked={withStock} onChange={(e) => setWithStock(e.target.checked)} />}
                    label={product?.stock ? 'Add one more batch of opening stock' : 'Add opening stock (already on the shelf)'}
                  />
                  {withStock && (
                    <Box sx={columns('repeat(3, 1fr)')}>
                      <TextField label="Batch number" value={o.batchNumber} onChange={(e) => setO({ ...o, batchNumber: e.target.value })} />
                      <ExpiryField label="Expiry" value={o.expiry} showError={tried} onChange={(expiry) => setO({ ...o, expiry })} />
                      {unitSelect('Unit', stockIn.unit, (unit) => setO({ ...o, unit }))}
                      <NumberField label={`Quantity (${stockIn.unit})`} value={o.quantity} onChange={(e) => setO({ ...o, quantity: e.target.value })} />
                      <NumberField money label={`Cost of 1 ${stockIn.unit}`} value={o.cost} onChange={(e) => setO({ ...o, cost: e.target.value })} />
                    </Box>
                  )}
                </Stack>
              )}
            </Stack>
          </Paper>

          <Paper elevation={0} sx={{ ...softCardSx, p: 2.5, position: { md: 'sticky' }, top: 0 }}>
            <Stack spacing={2}>
              <Heading title="In the POS" sub="How the counter will see it." />
              <MedicineCell
                wrap
                name={f.name.trim() ? formatMedicineDisplayName(f.name.trim(), mg) : 'Medicine name'}
                sub={[typeLabel(f.type), f.category, f.genericName, f.company].filter(Boolean).join(' · ')}
              />
              <Divider />
              {units.map((u) => (
                <Stack key={u.unit} direction="row" justifyContent="space-between" spacing={2}>
                  <Typography fontSize={13.5}>1 {u.unit}{u.size > 1 && ` (${u.size} ${base})`}</Typography>
                  <Typography fontSize={13.5} fontWeight={700} color={perBase > 0 ? 'primary.main' : 'text.secondary'}>
                    {perBase > 0 ? money(packPrice(perBase, u.size)) : 'No price'}
                  </Typography>
                </Stack>
              ))}
              <Divider />
              <Box>
                <Stack direction="row" justifyContent="space-between" spacing={2}>
                  <Typography fontSize={13.5}>In stock</Typography>
                  <Typography fontSize={13.5} fontWeight={700}>
                    {formatStock((product?.stock ?? 0) + (withStock ? Math.round(num(o.quantity) * stockIn.size) : 0), packs, base)}
                  </Typography>
                </Stack>
                <Typography fontSize={12} color="text.secondary" sx={{ mt: 0.5 }}>New stock is added in Stock In.</Typography>
              </Box>
            </Stack>
          </Paper>
        </Box>
      </Box>
      {addingCategory && <CategoryDialog onClose={() => setAddingCategory(false)} onSaved={(category) => set({ category })} />}
    </Stack>
  );
}
