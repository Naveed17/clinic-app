import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, Divider, FormControlLabel, MenuItem,
  Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { findCatalogDuplicate, formatMedicineDisplayName } from '@shared/medicineCatalog';
import { DEFAULT_MEDICINE_TYPE, MEDICINE_TYPES, medicineTypeUsesMg } from '@shared/medicineTypes';
import { baseUnitOf, buildPacks, formatStock, packSizes, type OpeningStockInput, type PharmacyProduct } from '@shared/pharmacy';
import { expiryError, expiryValue, num, pharmacyCall, priceText, unitOptions, usePharmacyQuery } from './pharmacyApi';
import { ExpiryField, NumberField } from './PharmacyFields';

const grid = { display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } };

export function ProductDialog({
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
  const { data: products = [] } = usePharmacyQuery('products.list', undefined);
  const sizes = packSizes(product?.packs ?? []);
  const [f, setF] = useState({
    name: product?.name ?? initialName,
    type: product?.type ?? DEFAULT_MEDICINE_TYPE,
    mg: product?.mg ? String(product.mg) : '',
    genericName: product?.genericName ?? '',
    company: product?.company ?? '',
    category: product?.category ?? '',
    rack: product?.rack ?? '',
    minStock: String(product?.minStock ?? 10),
    perStrip: String(sizes.perStrip),
    stripsPerBox: String(sizes.stripsPerBox),
    price: priceText(product?.salePrice ?? 0, 1),
    isActive: product?.isActive ?? true,
  });
  const [priceUnit, setPriceUnit] = useState('');
  const [withStock, setWithStock] = useState(false);
  const [o, setO] = useState({ batchNumber: '', expiry: '', quantity: '', cost: '', unit: '' });
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof f>): void => setF({ ...f, ...patch });

  const usesMg = medicineTypeUsesMg(f.type);
  const mg = usesMg && f.mg ? num(f.mg) : null;
  const duplicate = findCatalogDuplicate(products, f.name, mg, product?.id);
  const packs = buildPacks(num(f.perStrip), num(f.stripsPerBox));
  const units = unitOptions(f.type, packs);
  // Falls back to the single unit when the chosen pack no longer exists.
  const unitOf = (name: string) => units.find((u) => u.unit === name) ?? { unit: baseUnitOf(f.type), size: 1 };
  const priceIn = unitOf(priceUnit);
  const stockIn = unitOf(o.unit);
  const canOpen = !product?.hasTrade;
  const suggestions = (key: 'company' | 'category'): string[] =>
    [...new Set(products.map((p) => p[key]).filter((v): v is string => Boolean(v)))].sort();

  const problem = !f.name.trim()
    ? 'Enter the medicine name.'
    : duplicate
      ? `${formatMedicineDisplayName(duplicate.name, duplicate.mg)} already exists.`
      : withStock && expiryError(o.expiry)
        ? 'Enter the expiry of the opening stock.'
        : withStock && !(num(o.quantity) > 0)
          ? 'Enter the quantity of the opening stock.'
          : withStock && !(num(o.cost) > 0)
            ? 'Enter the cost of the opening stock.'
            : '';

  const mutation = useMutation({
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
          perStrip: num(f.perStrip),
          stripsPerBox: num(f.stripsPerBox),
          salePrice: samePrice ? product.salePrice : num(f.price) / priceIn.size,
          isActive: f.isActive,
        },
        opening,
      });
    },
    onSuccess: async ({ id }) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['pharmacy'] }),
        qc.invalidateQueries({ queryKey: ['medicines'] }),
      ]);
      onSaved?.(id);
      onClose();
    },
    onError: (err) => setError(err.message),
    meta: { toast: product ? 'Product updated' : 'Product added', errorToast: false },
  });

  const unitSelect = (value: string, onChange: (v: string) => void) => (
    <TextField select size="small" label="Unit" value={value} onChange={(e) => onChange(e.target.value)}>
      {units.map((u) => <MenuItem key={u.unit} value={u.unit}>{u.unit}</MenuItem>)}
    </TextField>
  );

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        title={product ? 'Edit product' : 'Add product'}
        subtitle={product ? `In stock: ${formatStock(product.stock, product.packs, baseUnitOf(product.type))}` : undefined}
      />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {(error || (tried && problem)) && <Alert severity="error">{error || problem}</Alert>}
          <Box sx={grid}>
            <TextField size="small" label="Medicine name" required autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} />
            <TextField select size="small" label="Type" value={f.type} onChange={(e) => set({ type: e.target.value })}>
              {MEDICINE_TYPES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <NumberField label="Strength (mg)" disabled={!usesMg} value={usesMg ? f.mg : ''} onChange={(e) => set({ mg: e.target.value })} />
            <TextField size="small" label="Generic name" value={f.genericName} onChange={(e) => set({ genericName: e.target.value })} />
            <TextField size="small" label="Company" value={f.company} onChange={(e) => set({ company: e.target.value })} slotProps={{ htmlInput: { list: 'pharmacy-companies' } }} />
            <TextField size="small" label="Category" value={f.category} onChange={(e) => set({ category: e.target.value })} slotProps={{ htmlInput: { list: 'pharmacy-categories' } }} />
          </Box>
          <datalist id="pharmacy-companies">{suggestions('company').map((v) => <option key={v} value={v} />)}</datalist>
          <datalist id="pharmacy-categories">{suggestions('category').map((v) => <option key={v} value={v} />)}</datalist>

          <Divider />
          <Box sx={grid}>
            <NumberField label={`${baseUnitOf(f.type)}s in a strip`} value={f.perStrip} onChange={(e) => set({ perStrip: e.target.value })} helperText="1 if it has no strips" />
            <NumberField label="Strips in a box" value={f.stripsPerBox} onChange={(e) => set({ stripsPerBox: e.target.value })} helperText="1 if it has no box" />
            <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>
              {packs.length > 0
                ? packs.map((p) => `1 ${p.unit} = ${p.size} ${baseUnitOf(f.type)}`).join(', ')
                : `Sold and counted by ${baseUnitOf(f.type)}`}
            </Typography>
            <NumberField money label="Sale price" value={f.price} onChange={(e) => set({ price: e.target.value })} />
            {unitSelect(priceIn.unit, setPriceUnit)}
            <NumberField label={`Low stock limit (${baseUnitOf(f.type)})`} value={f.minStock} onChange={(e) => set({ minStock: e.target.value })} />
            <TextField size="small" label="Rack" value={f.rack} onChange={(e) => set({ rack: e.target.value })} />
            <FormControlLabel
              control={<Switch checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} />}
              label="Active (can be sold)"
            />
          </Box>

          {canOpen && (
            <>
              <Divider />
              <FormControlLabel
                control={<Checkbox checked={withStock} onChange={(e) => setWithStock(e.target.checked)} />}
                label={product?.stock ? 'Add one more batch of opening stock' : 'Add opening stock (already on the shelf)'}
              />
              {withStock && (
                <Box sx={grid}>
                  <TextField size="small" label="Batch number" value={o.batchNumber} onChange={(e) => setO({ ...o, batchNumber: e.target.value })} />
                  <ExpiryField label="Expiry" value={o.expiry} showError={tried} onChange={(expiry) => setO({ ...o, expiry })} />
                  {unitSelect(stockIn.unit, (unit) => setO({ ...o, unit }))}
                  <NumberField label={`Quantity (${stockIn.unit})`} value={o.quantity} onChange={(e) => setO({ ...o, quantity: e.target.value })} />
                  <NumberField money label={`Cost of 1 ${stockIn.unit}`} value={o.cost} onChange={(e) => setO({ ...o, cost: e.target.value })} />
                </Box>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton
          loading={mutation.isPending}
          onClick={() => {
            setTried(true);
            setError('');
            if (!problem) mutation.mutate();
          }}
        >
          Save
        </SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
