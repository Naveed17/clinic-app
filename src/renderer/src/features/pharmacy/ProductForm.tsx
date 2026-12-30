import { useState } from 'react';
import { useController, type Control } from 'react-hook-form';
import {
  Alert, Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Paper, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { SubmitButton } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { findCatalogDuplicate, formatMedicineDisplayName } from '@shared/medicineCatalog';
import { medicineTypeUsesMg } from '@shared/medicineTypes';
import { categoryKey, cleanBarcode, formatStock, packPrice, unitPriceOf, type OpeningStockInput, type PharmacyCategory, type PharmacyProduct } from '@shared/pharmacy';
import {
  PACK_UNITS, UNITS, expiryError, expiryValue, money, num, pharmacyCall, priceText, unitOptions, useCategories, usePharmacyQuery,
} from './pharmacyApi';
import { CategoryDialog } from './CategoryDialog';
import { FormExpiry, FormNumber, FormText } from './FormFields';
import { NumberField } from './PharmacyFields';
import { MedicineCell, RowAction } from './PharmacyTable';
import { newRow, packsOf, rowIssues, rowsOf, withoutRow } from './packRows';
import { amountText, isCount, numberText, onSubmit, requiredText, setFields, useZodForm } from './zodForm';
import { useScanner } from './useScanner';

const columns = (md: string) => ({ display: 'grid', gap: 1.5, alignItems: 'start', gridTemplateColumns: { xs: '1fr', md } });

const inputBoxSx = {
  borderRadius: '16px',
  border: '1.5px dashed',
  borderColor: (t: Theme) => alpha(t.palette.primary.main, 0.32),
  bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.015),
  p: 2,
  '& .MuiOutlinedInput-root': {
    height: 40,
    minHeight: 40,
    borderRadius: '10px',
    bgcolor: 'background.paper',
    fontSize: 13.5,
    transition: 'box-shadow 150ms ease',
    '& input': { py: 0 },
    '&.Mui-focused': {
      boxShadow: (t: Theme) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.14)}`,
    },
  },
  '& .MuiFormHelperText-root': {
    mx: 0.25,
    mt: 0.4,
    fontSize: 11,
    lineHeight: 1.2,
  },
} as const;

const subSectionSx = {
  p: 2,
  borderRadius: '16px',
  border: '1.5px dashed',
  borderColor: 'divider',
  bgcolor: 'background.paper',
  '& .MuiOutlinedInput-root': {
    height: 40,
    minHeight: 40,
    borderRadius: '10px',
    bgcolor: 'background.paper',
    fontSize: 13.5,
    transition: 'box-shadow 150ms ease',
    '& input': { py: 0 },
    '&.Mui-focused': {
      boxShadow: (t: Theme) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.14)}`,
    },
  },
} as const;

function FieldLabel({ children }: { children: string }): React.JSX.Element {
  return (
    <Typography
      fontSize={10.5}
      fontWeight={800}
      color="text.secondary"
      sx={{ textTransform: 'uppercase', letterSpacing: '0.07em', mb: 0.5, pl: 0.25 }}
    >
      {children}
    </Typography>
  );
}
const fields = z.object({
  name: requiredText('Enter the name.'),
  mg: amountText(),
  genericName: z.string(),
  company: z.string(),
  category: requiredText('Choose the category.'),
  rack: z.string(),
  barcode: z.string(),
  minStock: numberText((n) => Number.isInteger(n) && n >= 0, 'Enter a whole number.'),
  /** Empty: the first unit of the category. */
  base: z.string(),
  /** Pack levels, smallest first. */
  rows: z.array(z.object({ key: z.string(), unit: z.string(), count: z.string(), price: amountText() })),
  /** Of one `base`. The packs follow from it. */
  price: amountText(),
  isActive: z.boolean(),
  controlled: z.boolean(),
  withStock: z.boolean(),
  opening: z.object({ batchNumber: z.string(), expiry: z.string(), quantity: z.string(), cost: z.string(), unit: z.string() }),
});
type Values = z.infer<typeof fields>;

/** Prescriptions and the simple Medicines screen still go by a type. Here it follows from the unit. */
const TYPE_OF_UNIT: Record<string, string> = {
  Capsule: 'Capsule', Bottle: 'Syrup', Injection: 'Injection', Vial: 'Injection', Ampoule: 'Injection',
};
const typeOf = (base: string, product?: PharmacyProduct): string =>
  product && base === product.baseUnit ? product.type : (TYPE_OF_UNIT[base] ?? 'Tab');
const categoryOf = (categories: PharmacyCategory[], name: string): PharmacyCategory | undefined =>
  categories.find((c) => categoryKey(c.name) === categoryKey(name));
const unitsOfCategory = (categories: PharmacyCategory[], name: string): string[] => categoryOf(categories, name)?.units ?? [];
/** Only medicines have a strength. */
const mgOf = (f: Values, type: string, categories: PharmacyCategory[]): number | null =>
  medicineTypeUsesMg(type) && !categoryOf(categories, f.category)?.surgical && f.mg ? num(f.mg) : null;
const baseOf = (f: Values, categories: PharmacyCategory[]): string => f.base || (unitsOfCategory(categories, f.category)[0] ?? '');

/** The rules that look at more than one field, or at the other products. */
const schemaOf = (products: PharmacyProduct[], categories: PharmacyCategory[], product?: PharmacyProduct) =>
  fields.superRefine((f, ctx) => {
    const issue = (path: Array<string | number>, message: string): void => ctx.addIssue({ code: 'custom', path, message });
    const base = baseOf(f, categories);
    const same = f.name && findCatalogDuplicate(products, f.name, mgOf(f, typeOf(base, product), categories), product?.id);
    if (same) issue(['name'], `${formatMedicineDisplayName(same.name, same.mg)} already exists.`);
    const code = cleanBarcode(f.barcode);
    const coded = code && products.find((p) => p.id !== product?.id && p.barcode === code);
    if (coded) issue(['barcode'], `Belongs to ${formatMedicineDisplayName(coded.name, coded.mg)}.`);
    for (const { index, field, message } of rowIssues(f.rows, base)) issue(['rows', index, field], message);
    if (f.category && !base) issue(['category'], 'This category has no units. Add them first.');
    if (!f.withStock) return;
    const expiry = expiryError(f.opening.expiry);
    if (expiry) issue(['opening', 'expiry'], expiry);
    if (!isCount(num(f.opening.quantity))) issue(['opening', 'quantity'], 'Enter the quantity.');
    if (!(num(f.opening.cost) > 0)) issue(['opening', 'cost'], 'Enter the cost.');
  });

const newOpening = { batchNumber: '', expiry: '', quantity: '', cost: '', unit: '' };

function Heading({ title, sub }: { title: string; sub?: string }): React.JSX.Element {
  return (
    <Box>
      <Typography fontSize={15} fontWeight={700}>{title}</Typography>
      {sub && <Typography fontSize={12.5} color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

/** Filled with the price that follows from one unit. Another price typed here is kept for this pack. */
function PackPriceField({ control, index, unit, follows }: {
  control: Control<Values>; index: number; unit: string; follows: string;
}): React.JSX.Element {
  const { field, fieldState: { error } } = useController({ control, name: `rows.${index}.price` });
  // While it is being typed in, so that it can also be emptied. Left empty, it is filled again.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <NumberField
      money name={field.name} inputRef={field.ref} label={unit ? `Price of 1 ${unit}` : 'Price'}
      value={typed ?? (field.value || follows)}
      onFocus={() => setTyped(field.value || follows)}
      onChange={(e) => {
        setTyped(e.target.value);
        field.onChange(e.target.value === follows ? '' : e.target.value);
      }}
      onBlur={() => { setTyped(null); field.onBlur(); }}
      error={Boolean(error)} helperText={error?.message}
    />
  );
}

/** Adding and editing a product, on a page of its own. The parent is a column that gives it its height. */
export function ProductForm({
  product,
  initialName = '',
  initialBarcode = '',
  onClose,
  onSaved,
}: {
  product?: PharmacyProduct;
  initialName?: string;
  initialBarcode?: string;
  onClose: () => void;
  onSaved?: (id: string) => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const categories = useCategories();
  const { data: products = [] } = usePharmacyQuery('products.list', undefined);
  const form = useZodForm<Values>(schemaOf(products, categories, product), {
    name: product?.name ?? initialName,
    mg: product?.mg ? String(product.mg) : '',
    genericName: product?.genericName ?? '',
    company: product?.company ?? '',
    category: product?.category ?? '',
    rack: product?.rack ?? '',
    barcode: product?.barcode ?? initialBarcode,
    minStock: String(product?.minStock ?? 10),
    base: product?.baseUnit ?? '',
    rows: rowsOf(product?.packs ?? []),
    price: priceText(product?.salePrice ?? 0, 1),
    isActive: product?.isActive ?? true,
    controlled: product?.controlled ?? false,
    withStock: false,
    opening: newOpening,
  });
  const { control } = form;
  const f = form.watch();
  const { withStock, opening: o } = f;
  const set = (patch: Partial<Values>): void => setFields(form, patch);

  useScanner((barcode) => set({ barcode }));

  const categoryUnits = unitsOfCategory(categories, f.category);
  const base = baseOf(f, categories);
  const type = typeOf(base, product);
  const usesMg = medicineTypeUsesMg(type);
  const mg = mgOf(f, type, categories);
  const surgical = Boolean(categoryOf(categories, f.category)?.surgical);
  // All units come from the category, so nothing about them can be chosen before it.
  const noUnits = !f.category || !base;
  const { field: categoryField, fieldState: { error: categoryError } } = useController({ control, name: 'category' });
  function chooseCategory(category: string): void {
    // A new product starts over with the units of its category. A saved one keeps those its stock is counted in.
    set(product ? { category } : { category, base: '', rows: [], opening: { ...o, unit: '' } });
  }
  // Units the product already has are always offered, so that none is lost unseen.
  const allUnits = [...new Set([
    ...categoryUnits, base, ...(product ? [product.baseUnit] : []), ...f.rows.map((r) => r.unit),
  ])].filter(Boolean);
  const packs = packsOf(f.rows).filter((p) => p.unit && p.size > 1);
  const perBase = num(f.price);
  const largest = f.rows.at(-1)?.unit ?? base;
  function addPack(): void {
    const free = categoryUnits.filter(
      (u) => u !== base && !f.rows.some((r) => r.unit === u),
    );
    const larger = free.filter((u) => PACK_UNITS.includes(u) && UNITS.indexOf(u) > UNITS.indexOf(largest));
    set({ rows: [...f.rows, newRow(larger[0] ?? '')] });
  }
  const units = unitOptions(base, packs);
  // Falls back to the single unit when the chosen pack no longer exists.
  const unitOf = (name: string) => units.find((u) => u.unit === name) ?? { unit: base, size: 1 };
  const stockIn = unitOf(o.unit);
  const canOpen = !product?.hasTrade;
  const companies = [...new Set(products.map((p) => p.company).filter((v): v is string => Boolean(v)))].sort();
  const [categoryDialog, setCategoryDialog] = useState<'new' | 'units' | null>(null);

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
      const samePrice = product && f.price === priceText(product.salePrice, 1);
      return pharmacyCall('products.save', {
        id: product?.id,
        input: {
          name: f.name,
          type,
          mg,
          genericName: surgical ? '' : f.genericName,
          company: f.company,
          category: f.category,
          rack: f.rack,
          barcode: f.barcode,
          minStock: num(f.minStock),
          perStrip: 1,
          stripsPerBox: 1,
          baseUnit: base,
          // A price that is the same as the one that follows is not kept, so it goes on following.
          packs: packs.map(({ price, ...p }) => (price && price !== packPrice(perBase, p.size) ? { ...p, price } : p)),
          salePrice: samePrice ? product.salePrice : num(f.price),
          isActive: f.isActive,
          controlled: f.controlled,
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
        form.reset({
          ...f, name: '', mg: '', genericName: '', barcode: '', price: '', isActive: true, controlled: false, withStock: false, opening: newOpening,
        });
        // Its fields are bound again with the next render.
        setTimeout(() => form.setFocus('name'));
        return;
      }
      onSaved?.(id);
      onClose();
    },
    meta: { toast: product ? 'Product updated' : 'Product added', errorToast: false },
  });


  return (
    <Stack component="form" noValidate onSubmit={onSubmit(form, () => mutation.mutate(false))} spacing={2} sx={{ flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5}>
        <IconButton aria-label="Back" onClick={onClose}><ArrowBackIcon /></IconButton>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>{product ? 'Edit product' : 'Add product'}</Typography>
          <Typography variant="body2" color="text.secondary">
            {product ? formatMedicineDisplayName(product.name, product.mg) : 'A medicine or surgical item with its packs and price.'}
          </Typography>
        </Box>
        <Button onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
        {!product && !onSaved && (
          <Button variant="outlined" disabled={mutation.isPending} onClick={() => void form.handleSubmit(() => mutation.mutate(true))()}>
            Save and add another
          </Button>
        )}
        <SubmitButton type="submit" loading={mutation.isPending}>Save product</SubmitButton>
      </Stack>
      {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <Box sx={{ ...columns('minmax(0, 1fr) 310px'), gap: 2, alignItems: 'start' }}>
          <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
            <Stack spacing={2.25}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Heading title={surgical ? 'Surgical / general item' : 'Medicine'} />
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<AddOutlinedIcon />}
                  onClick={() => setCategoryDialog('new')}
                  sx={{
                    borderRadius: '10px',
                    fontWeight: 700,
                    px: 1.5,
                    borderColor: (t: Theme) => alpha(t.palette.primary.main, 0.38),
                    color: 'primary.dark',
                    '&:hover': {
                      borderColor: 'primary.main',
                      bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.06),
                    },
                  }}
                >
                  New category
                </Button>
              </Stack>

              <Box sx={inputBoxSx}>
                <Stack spacing={1.75}>
                  <Box>
                    <FieldLabel>Category *</FieldLabel>
                    <Stack direction="row" spacing={1.5} alignItems="flex-start">
                      <TextField
                        select size="small" fullWidth required inputRef={categoryField.ref} onBlur={categoryField.onBlur}
                        error={Boolean(categoryError)} helperText={categoryError?.message ?? (f.category ? undefined : 'The units come from the category.')}
                        value={f.category && (categories.find((c) => categoryKey(c.name) === categoryKey(f.category))?.name ?? f.category)}
                        onChange={(e) => chooseCategory(e.target.value)}
                        slotProps={{ select: { displayEmpty: true } }}
                      >
                        <MenuItem value="" disabled>Select category...</MenuItem>
                        {f.category && !categories.some((c) => categoryKey(c.name) === categoryKey(f.category)) && (
                          <MenuItem value={f.category}>{f.category}</MenuItem>
                        )}
                        {categories.map((c) => <MenuItem key={c.name} value={c.name}>{c.name}</MenuItem>)}
                      </TextField>
                      {f.category && categoryUnits.length === 0 && (
                        <Button variant="outlined" onClick={() => setCategoryDialog('units')} sx={{ height: 40, flexShrink: 0, borderRadius: '10px' }}>Add its units</Button>
                      )}
                    </Stack>
                  </Box>

                  <Box sx={columns(surgical ? '1fr' : 'minmax(0, 1fr) 180px')}>
                    <Box>
                      <FieldLabel>{surgical ? 'Item name *' : 'Medicine name *'}</FieldLabel>
                      <FormText control={control} name="name" size="small" fullWidth placeholder={surgical ? 'e.g. Surgical Gloves' : 'e.g. Panadol'} required autoFocus />
                    </Box>
                    {!surgical && (
                      <Box>
                        <FieldLabel>Strength (mg)</FieldLabel>
                        {usesMg
                          ? <FormNumber control={control} name="mg" size="small" fullWidth placeholder="500" slotProps={{ htmlInput: { min: 0, step: 'any' } }} />
                          : <TextField size="small" fullWidth disabled value="" placeholder="N/A" />}
                      </Box>
                    )}
                  </Box>

                  <Box sx={columns(surgical ? '1fr' : '1fr 1fr')}>
                    {!surgical && (
                      <Box>
                        <FieldLabel>Generic name (salt)</FieldLabel>
                        <FormText control={control} name="genericName" size="small" fullWidth placeholder="e.g. Paracetamol" />
                      </Box>
                    )}
                    <Box>
                      <FieldLabel>Company</FieldLabel>
                      <FormText control={control} name="company" size="small" fullWidth placeholder="e.g. GSK" slotProps={{ htmlInput: { list: 'pharmacy-companies' } }} />
                    </Box>
                  </Box>
                  <datalist id="pharmacy-companies">{companies.map((v) => <option key={v} value={v} />)}</datalist>
                </Stack>
              </Box>

              <Heading title="Price and stock" />
              <Box sx={inputBoxSx}>
                <Stack spacing={1.75}>
                  <Box sx={columns('repeat(3, 1fr)')}>
                    <Box>
                      <FieldLabel>Unit</FieldLabel>
                      <TextField
                        select size="small" fullWidth value={base} disabled={noUnits}
                        onChange={(e) => set({ base: e.target.value, rows: f.rows.some((r) => r.unit === e.target.value) ? withoutRow(f.rows, f.rows.findIndex((r) => r.unit === e.target.value)) : f.rows })}
                        helperText={product && product.stock !== 0 && base !== product.baseUnit ? `The ${product.stock} in stock will count as ${base}.` : noUnits ? 'Choose the category first' : 'Price and stock are for this unit'}
                      >
                        {allUnits.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                      </TextField>
                    </Box>
                    <Box>
                      <FieldLabel>Sale price</FieldLabel>
                      <FormNumber control={control} name="price" money size="small" fullWidth placeholder="0.00" />
                    </Box>
                    <Box>
                      <FieldLabel>Low stock limit</FieldLabel>
                      <FormNumber control={control} name="minStock" size="small" fullWidth placeholder="10" />
                    </Box>
                  </Box>

                  <Box sx={columns('1fr 1fr')}>
                    <Box>
                      <FieldLabel>Rack</FieldLabel>
                      <FormText control={control} name="rack" size="small" fullWidth placeholder="e.g. A-12" />
                    </Box>
                    <Box>
                      <FieldLabel>Barcode</FieldLabel>
                      <FormText
                        control={control} name="barcode" size="small" fullWidth placeholder="Scan or type barcode..."
                        // A slow scanner ends with Enter too: that must not save the form.
                        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                      />
                    </Box>
                  </Box>

                  <Stack direction="row" flexWrap="wrap" gap={1.5}>
                    <Box sx={{ px: 1.5, py: 0.4, borderRadius: '10px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
                      <FormControlLabel
                        sx={{ m: 0 }}
                        control={<Switch size="small" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} />}
                        label={<Typography fontSize={13} fontWeight={600}>Active (can be sold)</Typography>}
                      />
                    </Box>
                    {(!surgical || f.controlled) && (
                      <Box sx={{ px: 1.5, py: 0.4, borderRadius: '10px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
                        <FormControlLabel
                          sx={{ m: 0 }}
                          control={<Switch size="small" checked={f.controlled} onChange={(e) => set({ controlled: e.target.checked })} />}
                          label={<Typography fontSize={13} fontWeight={600}>Controlled medicine (register)</Typography>}
                        />
                      </Box>
                    )}
                  </Stack>
                </Stack>
              </Box>

              <Stack spacing={1.5} sx={subSectionSx}>
                <Heading title="Pack sizes" sub={noUnits ? 'Choose the category first: its units are offered here.' : `Add each pack it comes in, smallest first. It can then be bought and sold by ${base} or by pack.`} />
                {f.rows.map((r, i) => {
                  const smaller = f.rows[i - 1]?.unit || base;
                  const size = packsOf(f.rows)[i]?.size ?? 0;
                  return (
                    <Box
                      key={i}
                      sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(110px, 1fr) auto minmax(80px, 120px) minmax(90px, 0.6fr) minmax(120px, 0.8fr) auto', gap: 1.5, alignItems: 'center' }}
                    >
                      <Typography fontWeight={700}>1</Typography>
                      <FormText control={control} name={`rows.${i}.unit`} select size="small" label="Pack">
                        {allUnits
                          .filter((u) => u === r.unit || (u !== base && !f.rows.some((x) => x.unit === u)))
                          .map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                      </FormText>
                      <Typography fontWeight={700}>=</Typography>
                      <FormNumber
                        control={control} name={`rows.${i}.count`} size="small"
                        slotProps={{ htmlInput: { min: 2, step: 1, 'aria-label': `${smaller} in 1 ${r.unit || 'pack'}` } }}
                      />
                      <Box>
                        <Typography fontSize={13.5} fontWeight={600}>{smaller}</Typography>
                        <Typography fontSize={11.5} color="text.secondary">
                          {i > 0 && size > 1 && `= ${size} ${base}`}
                        </Typography>
                      </Box>
                      <PackPriceField
                        control={control} index={i} unit={r.unit}
                        follows={size > 1 && perBase > 0 ? String(packPrice(perBase, size)) : ''}
                      />
                      <RowAction label={`Remove ${r.unit || 'this pack'}`} danger icon={<DeleteOutlineIcon />} onClick={() => set({ rows: withoutRow(f.rows, i) })} />
                    </Box>
                  );
                })}
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<AddOutlinedIcon />}
                  disabled={noUnits}
                  onClick={addPack}
                  sx={{ alignSelf: 'flex-start', borderRadius: '10px', fontWeight: 700 }}
                >
                  {f.rows.length > 0 ? 'Add larger pack' : 'Add pack'}
                </Button>
              </Stack>

              {canOpen && (
                <Stack spacing={1.5} sx={subSectionSx}>
                  <FormControlLabel
                    sx={{ m: 0 }}
                    control={<Checkbox size="small" checked={withStock} onChange={(e) => set({ withStock: e.target.checked })} />}
                    label={<Typography fontSize={13.5} fontWeight={600}>{product?.stock ? 'Add one more batch of opening stock' : 'Add opening stock (already on the shelf)'}</Typography>}
                  />
                  {withStock && (
                    <Box sx={columns('repeat(3, 1fr)')}>
                      <Box>
                        <FieldLabel>Batch number</FieldLabel>
                        <FormText control={control} name="opening.batchNumber" size="small" fullWidth placeholder="Batch #" />
                      </Box>
                      <Box>
                        <FieldLabel>Expiry *</FieldLabel>
                        <FormExpiry control={control} name="opening.expiry" size="small" fullWidth required />
                      </Box>
                      <Box>
                        <FieldLabel>Counted in</FieldLabel>
                        <TextField select size="small" fullWidth value={stockIn.unit} disabled={noUnits} onChange={(e) => form.setValue('opening.unit', e.target.value)}>
                          {units.map((u) => <MenuItem key={u.unit} value={u.unit}>{u.size > 1 ? `${u.unit} (${u.size} ${base})` : u.unit}</MenuItem>)}
                        </TextField>
                      </Box>
                      <Box>
                        <FieldLabel>{stockIn.unit ? `Quantity (${stockIn.unit}) *` : 'Quantity *'}</FieldLabel>
                        <FormNumber control={control} name="opening.quantity" size="small" fullWidth required />
                      </Box>
                      <Box>
                        <FieldLabel>{stockIn.unit ? `Cost of 1 ${stockIn.unit} *` : 'Cost *'}</FieldLabel>
                        <FormNumber control={control} name="opening.cost" money size="small" fullWidth required />
                      </Box>
                    </Box>
                  )}
                </Stack>
              )}
            </Stack>
          </Paper>

          <Paper
            elevation={0}
            sx={{
              ...softCardSx,
              p: 2.5,
              position: { md: 'sticky' },
              top: 0,
              borderRadius: '18px',
              border: '1.5px dashed',
              borderColor: (t: Theme) => alpha(t.palette.primary.main, 0.35),
              background: (t: Theme) =>
                `linear-gradient(160deg, ${alpha(t.palette.primary.main, 0.05)} 0%, ${alpha(t.palette.background.paper, 0.96)} 100%)`,
            }}
          >
            <Stack spacing={1.75}>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography fontSize={11} fontWeight={800} color="primary.dark" sx={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  In the POS
                </Typography>
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main' }} />
              </Stack>

              <Box sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
                <MedicineCell
                  wrap
                  name={f.name.trim() ? formatMedicineDisplayName(f.name.trim(), mg) : surgical ? 'Item name' : 'Medicine name'}
                  sub={[base, f.category, surgical ? '' : f.genericName, f.company].filter(Boolean).join(' · ') || 'How the counter will see it'}
                />
              </Box>

              {base && (
                <Stack spacing={0.75}>
                  {units.map((u) => ({ ...u, price: unitPriceOf({ salePrice: perBase, packs }, u.size) })).map((u) => (
                    <Stack
                      key={u.unit}
                      direction="row"
                      justifyContent="space-between"
                      alignItems="center"
                      spacing={2}
                      sx={{ px: 1.25, py: 0.75, borderRadius: '10px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}
                    >
                      <Typography fontSize={13} fontWeight={500}>1 {u.unit}{u.size > 1 && ` (${u.size} ${base})`}</Typography>
                      <Typography fontSize={13} fontWeight={800} color={u.price > 0 ? 'primary.main' : 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {u.price > 0 ? money(u.price) : 'No price'}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}

              <Box sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
                  <Typography fontSize={12.5} fontWeight={700} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    In stock
                  </Typography>
                  <Typography fontSize={16} fontWeight={900} color="primary.main" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {formatStock((product?.stock ?? 0) + (withStock ? Math.round(num(o.quantity) * stockIn.size) : 0), packs, base)}
                  </Typography>
                </Stack>
                <Typography fontSize={11.5} color="text.secondary" sx={{ mt: 0.5 }}>
                  New stock is added in Stock In.
                </Typography>
              </Box>
            </Stack>
          </Paper>
        </Box>
      </Box>
      {categoryDialog && (
        <CategoryDialog
          category={categoryDialog === 'units' ? f.category : undefined}
          onClose={() => setCategoryDialog(null)} onSaved={chooseCategory}
        />
      )}
    </Stack>
  );
}
