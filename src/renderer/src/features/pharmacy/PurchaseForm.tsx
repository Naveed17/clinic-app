import { useRef, useState, type ReactNode } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, Divider, IconButton, MenuItem, Paper, Stack, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { SubmitButton } from '@/components/DialogUI';
import { chipSx, softCardSx, tableSx } from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { PAYMENT_METHODS, categoryKey, formatStock, purchaseTotals, unitPriceOf, type PharmacyProduct } from '@shared/pharmacy';
import {
  NO_CATEGORY, NO_EXPIRY_TEXT, expiryError, expiryValue, money, num, pharmacyCall, priceText, todayYmd, unitOptions,
  useCategoryNames, usePharmacyQuery,
} from './pharmacyApi';
import { FormDate, FormExpiry, FormNumber, FormText } from './FormFields';
import { CardTable, MedicineCell, RowAction } from './PharmacyTable';
import { ProductForm } from './ProductForm';
import { StockChip } from './ProductsPage';
import { SupplierDialog } from './SupplierDialog';
import { amountText, setFields, useZodForm } from './zodForm';
import { useScanner } from './useScanner';

const lineFields = z.object({
  key: z.string(),
  medicineId: z.string(),
  batchNumber: z.string(),
  expiry: z.string(),
  size: z.number(),
  quantity: z.string(),
  free: z.string(),
  cost: z.string(),
  /** Percent off the cost. */
  discount: z.string(),
  price: z.string(),
});
type Line = z.infer<typeof lineFields>;
const newLine = (): Line => ({
  key: crypto.randomUUID(), medicineId: '', batchNumber: '', expiry: '', size: 1, quantity: '', free: '', cost: '', discount: '', price: '',
});
const salePriceText = (product: PharmacyProduct | null | undefined, size: number): string =>
  product ? priceText(unitPriceOf(product, size), 1) : '';
const isEmpty = (l: Line): boolean => !l.medicineId && !l.batchNumber && !l.quantity && !l.cost;
/** Per unit, after the discount of the line. */
const netCost = (l: Line): number => (num(l.cost) || 0) * (1 - (num(l.discount) || 0) / 100);
const lineTotal = (l: Line): number => (num(l.quantity) || 0) * netCost(l);
const billOf = (lines: Line[], discount: string, tax: string): { subtotal: number; total: number } =>
  purchaseTotals(
    lines.filter((l) => !isEmpty(l)).map((l) => ({ quantity: num(l.quantity) || 0, unitCost: netCost(l) })),
    num(discount) || 0,
    num(tax) || 0,
  );

const schema = z.object({
  supplierId: z.string().min(1, 'Choose the supplier.'),
  billNumber: z.string(),
  date: z.string().min(1, 'Enter the bill date.').refine((d) => d <= todayYmd(), 'The date is in the future.'),
  discount: amountText(),
  tax: amountText(),
  payment: z.string(),
  paid: z.string(),
  method: z.string(),
  notes: z.string(),
  lines: z.array(lineFields),
}).superRefine((v, ctx) => {
  const none = v.lines.every(isEmpty);
  for (const [i, l] of v.lines.entries()) {
    // An empty line is left out of the bill, but a bill needs one that is filled in.
    if (isEmpty(l) && !(none && i === 0)) continue;
    const issue = (field: keyof Line, message: string): void => ctx.addIssue({ code: 'custom', path: ['lines', i, field], message });
    const [quantity, free] = [num(l.quantity), num(l.free)];
    if (!l.medicineId) issue('medicineId', 'Choose the medicine.');
    if (!(quantity >= 0 && Number.isInteger(quantity))) issue('quantity', 'Enter a whole number.');
    else if (quantity === 0 && !(free > 0)) issue('quantity', 'Enter the quantity.');
    if (!(free >= 0 && Number.isInteger(free))) issue('free', 'Enter a whole number.');
    if (!(num(l.cost) > 0) && !(quantity === 0 && free > 0)) issue('cost', 'Enter the cost.');
    if (!(num(l.discount) >= 0 && num(l.discount) < 100)) issue('discount', 'Enter less than 100.');
    if (!(num(l.price) >= 0)) issue('price', 'Enter 0 or more.');
    const expiry = expiryError(l.expiry);
    if (expiry) issue('expiry', expiry);
  }
  const { total } = billOf(v.lines, v.discount, v.tax);
  if (total < 0) ctx.addIssue({ code: 'custom', path: ['discount'], message: 'More than the bill.' });
  if (v.payment === 'part' && !(num(v.paid) > 0)) ctx.addIssue({ code: 'custom', path: ['paid'], message: 'Enter the amount paid now.' });
  else if (v.payment === 'part' && num(v.paid) > total) ctx.addIssue({ code: 'custom', path: ['paid'], message: 'More than the bill.' });
});
type Values = z.infer<typeof schema>;

const row = { display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(4, 1fr)' } } as const;
const boxSx = { p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'action.hover' } as const;

function Card({ icon, title, action, children }: { icon: ReactNode; title: string; action?: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
      <Stack spacing={2.25}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ minHeight: 32, '& > svg': { fontSize: 20, color: 'primary.main' } }}>
          {icon}
          <Typography fontSize={15} fontWeight={700} sx={{ flex: 1 }}>{title}</Typography>
          {action}
        </Stack>
        {children}
      </Stack>
    </Paper>
  );
}

function Amount({ label, value }: { label: string; value: number }): React.JSX.Element {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2}>
      <Typography fontSize={13.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={13.5} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(value)}</Typography>
    </Stack>
  );
}

function Fact({ label, value, sub, color }: { label: string; value: ReactNode; sub?: ReactNode; color?: string }): React.JSX.Element {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography fontSize={12} color="text.secondary">{label}</Typography>
      <Typography fontSize={15} fontWeight={700} color={color}>{value}</Typography>
      {sub && <Typography fontSize={12} color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

export function PurchaseForm({ onDone }: { onDone: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { data: products = [] } = usePharmacyQuery('products.list', undefined);
  const { data: suppliers = [] } = usePharmacyQuery('suppliers.list', undefined);
  // One id per form: pressing Save again after a lost reply does not receive the goods twice.
  const [id] = useState(() => crypto.randomUUID());
  const [firstLine] = useState(newLine);
  const form = useZodForm<Values>(schema, {
    supplierId: '', billNumber: '', date: todayYmd(), discount: '', tax: '', payment: 'credit', paid: '', method: 'CASH', notes: '',
    lines: [firstLine],
  });
  const { control } = form;
  const { errors } = form.formState;
  const { lines, ...head } = form.watch();
  /** The medicine of the bill that is in the fields now. */
  const [openKey, setOpenKey] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  function openLine(key: string): void {
    setOpenKey(key);
    // The fields are at the top, the list of the bill below them.
    scroller.current?.scrollTo({ top: 0 });
  }
  const [category, setCategory] = useState('');
  const categories = useCategoryNames();
  const [addingProduct, setAddingProduct] = useState<{ key: string; barcode: string } | null>(null);
  const [addingSupplier, setAddingSupplier] = useState(false);

  const byId = new Map(products.map((p) => [p.id, p]));
  const sellable = products.filter(
    (p) => p.isActive && (!category || categoryKey(p.category) === (category === NO_CATEGORY ? '' : categoryKey(category))),
  );
  function patch(key: string, change: Partial<Line>): void {
    const i = form.getValues('lines').findIndex((l) => l.key === key);
    if (i < 0) return;
    for (const [field, value] of Object.entries(change)) form.setValue(`lines.${i}.${field as keyof Line}`, value);
  }

  function choose(key: string, product: PharmacyProduct | null): void {
    const top = product?.packs.at(-1)?.size ?? 1;
    patch(key, { medicineId: product?.id ?? '', size: top, price: salePriceText(product, top) });
  }

  const filled = lines.filter((l) => !isEmpty(l));
  const { subtotal, total } = billOf(lines, head.discount, head.tax);
  const paid = head.payment === 'credit' ? 0 : head.payment === 'full' ? total : num(head.paid) || 0;

  /** The open line. */
  const at = Math.max(0, lines.findIndex((l) => l.key === openKey));
  const line = lines[at]!;
  const product = byId.get(line.medicineId) ?? null;
  const base = product?.baseUnit ?? 'unit';
  const units = unitOptions(product?.baseUnit ?? 'Piece', product?.packs ?? []);
  const unit = units.find((u) => u.size === line.size)?.unit ?? base;
  const adding = Math.round(((num(line.quantity) || 0) + (num(line.free) || 0)) * line.size);
  const inStock = (n: number): string => (product ? formatStock(n, product.packs, product.baseUnit) : '');
  /** Free goods bring the cost of each one down. */
  const baseCost = adding > 0 ? lineTotal(line) / adding : netCost(line) / line.size;
  const basePrice = (num(line.price) || 0) / line.size;
  const { data: last } = usePharmacyQuery('purchases.last', { medicineId: line.medicineId }, Boolean(line.medicineId));
  const others = filled.length > 1 || (filled.length === 1 && filled[0] !== line);

  /** The line for the next medicine, or null while the open one still has mistakes. */
  async function nextLine(): Promise<string | null> {
    if (isEmpty(line)) return line.key;
    // Only this line has to be right for now.
    if (!(await form.trigger(`lines.${at}`))) return null;
    const next = newLine();
    form.setValue('lines', [...filled, next]);
    openLine(next.key);
    return next.key;
  }
  async function addAnother(): Promise<void> {
    if ((await nextLine()) === line.key) form.setError(`lines.${at}.medicineId`, { message: 'Choose the medicine.' });
  }
  const [unknown, setUnknown] = useState('');
  async function scanned(code: string): Promise<void> {
    if (document.querySelector('.MuiDialog-root')) return;
    const found = products.find((p) => p.isActive && p.barcode === code);
    setUnknown(found ? '' : code);
    if (!found) return;
    const here = lines.find((l) => l.medicineId === found.id);
    if (here) {
      openLine(here.key);
      return;
    }
    const key = line.medicineId ? await nextLine() : line.key;
    if (!key) return;
    setCategory('');
    choose(key, found);
  }
  useScanner(addingProduct ? null : (code) => void scanned(code));
  function save(): void {
    void form.handleSubmit(
      () => mutation.mutate(),
      (found) => {
        // Errors in a line that is not in the fields now: bring it there.
        const wrong = lines.find((_, i) => found.lines?.[i]);
        if (wrong && !found.lines?.[at]) openLine(wrong.key);
      },
    )();
  }

  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('purchases.save', {
        id,
        supplierId: head.supplierId,
        supplierBillNumber: head.billNumber,
        purchasedOn: head.date,
        discount: num(head.discount),
        tax: num(head.tax),
        paid,
        method: head.method,
        notes: head.notes,
        lines: filled.map((l) => ({
          medicineId: l.medicineId,
          batchNumber: l.batchNumber,
          expiry: expiryValue(l.expiry),
          unitSize: l.size,
          quantity: num(l.quantity),
          freeQuantity: num(l.free),
          unitCost: netCost(l),
          // An unchanged price is not sent, so it cannot shift by rounding.
          salePrice: l.price === salePriceText(byId.get(l.medicineId), l.size) ? 0 : num(l.price),
        })),
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['pharmacy'] }),
        qc.invalidateQueries({ queryKey: ['medicines'] }),
      ]);
      onDone();
    },
    meta: { toast: 'Stock saved', errorToast: false },
  });

  return (
    <Stack spacing={2} sx={{ flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5}>
        <IconButton aria-label="Back" onClick={onDone}><ArrowBackIcon /></IconButton>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>New stock in</Typography>
          <Typography variant="body2" color="text.secondary">Goods received from a supplier, from the supplier&apos;s bill.</Typography>
        </Box>
        <Button onClick={onDone} disabled={mutation.isPending}>Cancel</Button>
        <SubmitButton loading={mutation.isPending} onClick={save}>
          {filled.length > 1 ? `Save stock in (${filled.length})` : 'Save stock in'}
        </SubmitButton>
      </Stack>
      {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
      {unknown && (
        <Alert
          severity="warning"
          action={
            <Button
              color="inherit"
              onClick={async () => {
                const key = line.medicineId ? await nextLine() : line.key;
                if (!key) return;
                setAddingProduct({ key, barcode: unknown });
                setUnknown('');
              }}
            >
              New product
            </Button>
          }
        >
          No medicine has the barcode {unknown}.
        </Alert>
      )}

      <Box ref={scroller} sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' }, alignItems: 'start' }}>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
            <Card
              icon={<LocalShippingOutlinedIcon />} title="Supplier's bill"
              action={<Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setAddingSupplier(true)}>New supplier</Button>}
            >
              <Box sx={row}>
                <Autocomplete
                  options={suppliers}
                  getOptionLabel={(s) => s.name}
                  value={suppliers.find((s) => s.id === head.supplierId) ?? null}
                  onChange={(_, s) => form.setValue('supplierId', s?.id ?? '')}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(params) => <TextField {...params} label="Supplier" required error={Boolean(errors.supplierId)} helperText={errors.supplierId?.message} />}
                />
                <FormText control={control} name="billNumber" label="Bill number" />
                <FormDate control={control} name="date" label="Bill date" disableFuture />
                <FormText control={control} name="notes" label="Notes" />
              </Box>
            </Card>

            <Card
              icon={<MedicationOutlinedIcon />} title="Medicine"
              action={<Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setAddingProduct({ key: line.key, barcode: '' })}>New product</Button>}
            >
              <Box sx={{ ...row, gridTemplateColumns: { xs: '1fr', md: '1fr 3fr' } }}>
                <TextField
                  select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}
                  slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                >
                  <MenuItem value="">All categories</MenuItem>
                  {categories.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                  <MenuItem value={NO_CATEGORY}>No category</MenuItem>
                </TextField>
                <Autocomplete
                  key={line.key}
                  options={sellable}
                  value={product}
                  getOptionLabel={(p) => formatMedicineDisplayName(p.name, p.mg)}
                  getOptionKey={(p) => p.id}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  filterOptions={(options, { inputValue }) => {
                    const q = inputValue.trim().toLowerCase();
                    return options
                      .filter((p) => `${formatMedicineDisplayName(p.name, p.mg)} ${p.genericName ?? ''} ${p.barcode ?? ''}`.toLowerCase().includes(q))
                      .slice(0, 50);
                  }}
                  onChange={(_, p) => choose(line.key, p)}
                  noOptionsText="Not in the list. Use New product above."
                  renderInput={(params) => (
                    <TextField
                      {...params} label="Medicine" required
                      error={Boolean(errors.lines?.[at]?.medicineId)} helperText={errors.lines?.[at]?.medicineId?.message}
                    />
                  )}
                />
              </Box>

              {product && (
                <Stack direction="row" flexWrap="wrap" alignItems="center" columnGap={3} rowGap={1} sx={{ ...boxSx, py: 1.25 }}>
                  <MedicineCell
                    wrap name={formatMedicineDisplayName(product.name, product.mg)}
                    sub={[product.genericName, product.category, product.company].filter(Boolean).join(' · ')}
                  />
                  <Fact label="Stock now" value={inStock(product.stock)} />
                  <Fact label="Coming in" value={`+ ${inStock(adding)}`} color="info.main" />
                  <Fact label="New stock" value={inStock(product.stock + adding)} color="success.main" />
                  <Fact label="Cost" value={netCost(line) > 0 ? `${money(netCost(line))} / ${unit}` : '—'} />
                  <Fact label="Sale price" value={num(line.price) > 0 ? `${money(num(line.price))} / ${unit}` : '—'} />
                  <Box sx={{ ml: 'auto' }}>
                    {StockChip({ product }) ?? <Chip size="small" color="success" label="In stock" sx={chipSx} />}
                  </Box>
                </Stack>
              )}

              <Box key={line.key} sx={row}>
                <TextField
                  select label="Receive in" value={line.size} disabled={!product}
                  onChange={(e) => {
                    const size = Number(e.target.value);
                    patch(line.key, { size, price: salePriceText(product, size) });
                  }}
                >
                  {units.map((u) => (
                    <MenuItem key={u.size} value={u.size}>{u.size > 1 ? `${u.unit} (1 = ${u.size} ${base})` : u.unit}</MenuItem>
                  ))}
                </TextField>
                <FormNumber control={control} name={`lines.${at}.quantity`} label={`Quantity (${unit})`} required />
                <FormNumber control={control} name={`lines.${at}.free`} label={`Free (${unit})`} />
                <FormNumber
                  control={control} name={`lines.${at}.cost`} money label={`Cost of 1 ${unit}`} required
                  helperText={last ? `Last time ${money(last.unitCost)} / ${last.unit}${last.supplierName && `, ${last.supplierName}`}` : undefined}
                />
                <FormNumber control={control} name={`lines.${at}.discount`} label="Discount %" slotProps={{ htmlInput: { min: 0, max: 99, step: 'any' } }} />
                <FormNumber
                  control={control} name={`lines.${at}.price`} money label={`Sale price of 1 ${unit}`}
                  color={basePrice > 0 && baseCost > basePrice ? 'warning' : undefined}
                  helperText={basePrice > 0 && baseCost > basePrice ? 'Less than the cost' : undefined}
                />
                <FormText control={control} name={`lines.${at}.batchNumber`} label="Batch number" />
                <FormExpiry control={control} name={`lines.${at}.expiry`} label="Expiry" required />
              </Box>

              <Stack direction="row" flexWrap="wrap" alignItems="center" gap={4} sx={boxSx}>
                <Fact label="Line total" value={money(lineTotal(line))} color="success.main" />
                <Fact label="Into stock" value={`${adding} ${base}`} />
                <Fact label={`Cost of 1 ${base}`} value={baseCost > 0 ? money(baseCost) : '—'} />
                <Fact
                  label="Margin" color={basePrice > 0 && baseCost > basePrice ? 'error.main' : 'success.main'}
                  value={basePrice > 0 && baseCost > 0 ? `${(((basePrice - baseCost) / basePrice) * 100).toFixed(1)}%` : '—'}
                />
                <Button variant="outlined" startIcon={<AddOutlinedIcon />} onClick={() => void addAnother()} sx={{ ml: 'auto' }}>
                  Add another medicine
                </Button>
              </Stack>
            </Card>

            {others && (
              <Card icon={<ReceiptLongOutlinedIcon />} title={`Medicines in this bill (${filled.length})`}>
                <CardTable minWidth={760} compact>
                  <TableHead sx={tableSx.head}>
                    <TableRow>
                      <TableCell>Medicine</TableCell>
                      <TableCell>Batch</TableCell>
                      <TableCell>Expiry</TableCell>
                      <TableCell>Quantity</TableCell>
                      <TableCell align="right">Total</TableCell>
                      <TableCell align="right">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filled.map((l) => {
                      const p = byId.get(l.medicineId);
                      const name = p?.packs.find((x) => x.size === l.size)?.unit ?? p?.baseUnit ?? '';
                      return (
                        <TableRow key={l.key} sx={tableSx.row} selected={l === line}>
                          <TableCell>
                            <MedicineCell name={p ? formatMedicineDisplayName(p.name, p.mg) : 'No medicine chosen'} sub={l === line ? 'In the fields above' : undefined} />
                          </TableCell>
                          <TableCell>{l.batchNumber || '—'}</TableCell>
                          <TableCell>{l.expiry === NO_EXPIRY_TEXT ? 'No expiry' : l.expiry || '—'}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{num(l.quantity) || 0} {name}{num(l.free) > 0 && ` + ${num(l.free)} free`}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{money(lineTotal(l))}</TableCell>
                          <TableCell align="right">
                            <Stack direction="row" justifyContent="flex-end" spacing={0.75}>
                              <RowAction label="Edit line" icon={<EditOutlinedIcon />} onClick={() => openLine(l.key)} />
                              <RowAction
                                label="Remove line" danger icon={<DeleteOutlineIcon />}
                                onClick={() => {
                                  const rest = lines.filter((x) => x.key !== l.key);
                                  form.setValue('lines', rest.length > 0 ? rest : [newLine()]);
                                  if (l !== line) setOpenKey(line.key);
                                }}
                              />
                            </Stack>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </CardTable>
              </Card>
            )}
          </Stack>

          <Box sx={{ position: { lg: 'sticky' }, top: 0 }}>
            <Card icon={<PaymentsOutlinedIcon />} title="Payment">
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: '1fr 1fr' }}>
                <FormNumber control={control} name="discount" money label="Discount" />
                <FormNumber control={control} name="tax" money label="Tax, charges" />
              </Box>
              <FormText control={control} name="payment" select label="Payment">
                <MenuItem value="credit">On credit (supplier balance)</MenuItem>
                <MenuItem value="full">Paid in full</MenuItem>
                <MenuItem value="part">Part paid</MenuItem>
              </FormText>
              {head.payment !== 'credit' && (
                <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: head.payment === 'part' ? '1fr 1fr' : '1fr' }}>
                  {head.payment === 'part' && <FormNumber control={control} name="paid" money required label="Paid now" />}
                  <FormText control={control} name="method" select label="Paid by">
                    {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                  </FormText>
                </Box>
              )}
              <Divider />
              <Stack spacing={1}>
                {total !== subtotal && <Amount label="Subtotal" value={subtotal} />}
                {num(head.discount) > 0 && <Amount label="Discount" value={-num(head.discount)} />}
                {num(head.tax) > 0 && <Amount label="Tax, charges" value={num(head.tax)} />}
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2}>
                  <Typography fontSize={15} fontWeight={700}>Bill total</Typography>
                  <Typography fontSize={24} fontWeight={800} color="primary.main" sx={{ lineHeight: 1.25, fontVariantNumeric: 'tabular-nums' }}>{money(total)}</Typography>
                </Stack>
                <Amount label="Paid now" value={paid} />
                <Amount label="Added to supplier balance" value={total - paid} />
              </Stack>
            </Card>
          </Box>
        </Box>
      </Box>

      {addingSupplier && (
        <SupplierDialog onClose={() => setAddingSupplier(false)} onSaved={(supplierId) => setFields(form, { supplierId })} />
      )}
      {addingProduct && (
        // Over the page, so the bill typed so far stays.
        <Dialog open fullScreen onClose={() => setAddingProduct(null)}>
          <Box sx={{ p: 3, height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
            <ProductForm
              initialBarcode={addingProduct.barcode}
              onClose={() => setAddingProduct(null)}
              onSaved={(productId) => {
                const list = qc.getQueryData<PharmacyProduct[]>(['pharmacy', 'products.list', null]);
                choose(addingProduct.key, list?.find((p) => p.id === productId) ?? null);
              }}
            />
          </Box>
        </Dialog>
      )}
    </Stack>
  );
}
