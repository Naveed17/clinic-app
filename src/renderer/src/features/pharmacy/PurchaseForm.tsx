import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Dialog, FormControlLabel, IconButton, MenuItem, Paper, Stack, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import PauseOutlinedIcon from '@mui/icons-material/PauseOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SubmitButton } from '@/components/DialogUI';
import { softCardSx, tableSx } from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { PAYMENT_METHODS, categoryKey, formatStock, type PharmacyProduct } from '@shared/pharmacy';
import {
  NO_CATEGORY, expiryValue, money, num, pharmacyCall, useCategoryNames, usePharmacyQuery,
} from './pharmacyApi';
import { FormDate, FormNumber, FormText } from './FormFields';
import { CardTable, MedicineCell } from './PharmacyTable';
import { ProductForm } from './ProductForm';
import { printPurchase } from './printPurchase';
import {
  billOf, isEmpty, netCost, newLine, newPurchase, salePriceText, schema, unitFigures, type HeldPurchase, type Line, type Values,
} from './purchaseDraft';
import { PurchaseRow } from './PurchaseRow';
import { SupplierDialog } from './SupplierDialog';
import { setFields, useZodForm } from './zodForm';
import { useScanner } from './useScanner';

const NONE: PharmacyProduct[] = [];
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

interface RowActions {
  choose: (key: string, product: PharmacyProduct | null) => void;
  size: (key: string, size: number) => void;
  next: (key: string) => void;
  remove: (key: string) => void;
}

/** Remembered on this PC. */
const PRINT_KEY = 'clinic-pharmacy-print-purchase';

/** `held`: a delivery that was on hold. `onDone` gets its id once it is saved. */
export function PurchaseForm({ held, onHold, onDone }: {
  held?: HeldPurchase;
  onHold: (purchase: HeldPurchase) => void;
  onDone: (savedId?: string) => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const { data: products = NONE } = usePharmacyQuery('products.list', undefined);
  const { data: suppliers = [] } = usePharmacyQuery('suppliers.list', undefined);
  // One id per form: pressing Save again after a lost reply does not receive the goods twice.
  const [id] = useState(() => held?.id ?? crypto.randomUUID());
  const [first] = useState(() => held?.values ?? newPurchase());
  const form = useZodForm<Values>(schema, first);
  const { control } = form;
  const { errors } = form.formState;
  const { lines, ...head } = form.watch();
  /** The medicine whose figures are shown under the table. */
  const [openKey, setOpenKey] = useState('');
  /** Once the row is drawn. */
  function focusOn(key: string, label: string): void {
    setOpenKey(key);
    window.setTimeout(() => {
      const field = document.querySelector<HTMLInputElement>(`[data-line="${key}"] input[aria-label="${label}"]`);
      field?.focus();
      field?.scrollIntoView({ block: 'nearest' });
    });
  }
  const [category, setCategory] = useState('');
  const categories = useCategoryNames();
  const [addingProduct, setAddingProduct] = useState<{ key: string; barcode: string } | null>(null);
  const [addingSupplier, setAddingSupplier] = useState(false);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const sellable = useMemo(
    () => products.filter(
      (p) => p.isActive && (!category || categoryKey(p.category) === (category === NO_CATEGORY ? '' : categoryKey(category))),
    ),
    [products, category],
  );
  // A price that nobody changed was put aside empty: another bill may have changed it since.
  useEffect(() => {
    if (!held || products.length === 0) return;
    for (const l of form.getValues('lines')) {
      if (l.medicineId && !l.price) patch(l.key, { price: salePriceText(byId.get(l.medicineId), l.size) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products.length > 0]);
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
  const { adding, baseCost, basePrice } = unitFigures(line);
  const inStock = (n: number): string => (product ? formatStock(n, product.packs, product.baseUnit) : '');
  const { data: last } = usePharmacyQuery('purchases.last', { medicineId: line.medicineId }, Boolean(line.medicineId));

  /** The line for the next medicine, or null while the open one still has mistakes. */
  async function nextLine(): Promise<string | null> {
    const spare = lines.find((l) => isEmpty(l));
    // Only this line has to be right for now.
    if (!isEmpty(line) && !(await form.trigger(`lines.${at}`))) return null;
    if (spare) return spare.key;
    const next = newLine();
    form.setValue('lines', [...form.getValues('lines'), next]);
    return next.key;
  }
  async function addAnother(): Promise<void> {
    const key = await nextLine();
    if (key) focusOn(key, 'Medicine');
  }
  const [unknown, setUnknown] = useState('');
  async function scanned(code: string): Promise<void> {
    if (document.querySelector('.MuiDialog-root')) return;
    const found = products.find((p) => p.isActive && p.barcode === code);
    setUnknown(found ? '' : code);
    if (!found) return;
    const here = lines.find((l) => l.medicineId === found.id);
    if (here) {
      focusOn(here.key, 'Quantity');
      return;
    }
    const key = line.medicineId ? await nextLine() : line.key;
    if (!key) return;
    setCategory('');
    choose(key, found);
    focusOn(key, 'Quantity');
  }
  useScanner(addingProduct ? null : (code) => void scanned(code));
  function save(): void {
    void form.handleSubmit(
      () => mutation.mutate(),
      (found) => {
        const wrong = lines.find((_, i) => found.lines?.[i]);
        if (wrong) setOpenKey(wrong.key);
      },
    )();
  }

  const [printing, setPrinting] = useState(() => window.localStorage.getItem(PRINT_KEY) === '1');
  // Not part of saving: the goods are received also when the printer is off.
  const print = useMutation({ mutationFn: printPurchase });

  const canHold = Boolean(head.supplierId) || filled.length > 0;
  function hold(): void {
    if (!canHold || mutation.isPending || document.querySelector('.MuiDialog-root')) return;
    const values = form.getValues();
    onHold({
      id,
      at: new Date().toISOString(),
      supplierName: suppliers.find((s) => s.id === values.supplierId)?.name ?? '',
      values: {
        ...values,
        lines: (filled.length > 0 ? filled : [newLine()]).map((l) => ({ ...l, price: l.price === salePriceText(byId.get(l.medicineId), l.size) ? '' : l.price })),
      },
    });
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'F4' || e.altKey || e.ctrlKey) return;
      e.preventDefault();
      if (!e.repeat) hold();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // The rows are drawn again only when they change, so what they call has to stay the same.
  const latest = useRef<RowActions>(null!);
  latest.current = {
    choose: (key, p) => { choose(key, p); if (p) focusOn(key, 'Quantity'); },
    size: (key, size) => patch(key, { size, price: salePriceText(byId.get(lines.find((l) => l.key === key)?.medicineId ?? ''), size) }),
    next: (key) => {
      const following = lines[lines.findIndex((l) => l.key === key) + 1];
      if (following) focusOn(following.key, 'Medicine');
      else void addAnother();
    },
    remove: (key) => {
      const rest = lines.filter((l) => l.key !== key);
      form.setValue('lines', rest.length > 0 ? rest : [newLine()]);
      form.clearErrors('lines');
    },
  };
  const [actions] = useState<RowActions>(() => ({
    choose: (...a) => latest.current.choose(...a),
    size: (...a) => latest.current.size(...a),
    next: (...a) => latest.current.next(...a),
    remove: (...a) => latest.current.remove(...a),
  }));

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
    onSuccess: async (saved) => {
      if (printing) print.mutate(saved.id);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['pharmacy'] }),
        qc.invalidateQueries({ queryKey: ['medicines'] }),
      ]);
      onDone(id);
    },
    meta: { toast: 'Stock saved', errorToast: false },
  });

  return (
    <Stack spacing={2} sx={{ flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5}>
        <IconButton aria-label="Back" onClick={() => onDone()}><ArrowBackIcon /></IconButton>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>New stock in</Typography>
          <Typography variant="body2" color="text.secondary">Goods received from a supplier, from the supplier&apos;s bill.</Typography>
        </Box>
        <Button onClick={() => onDone()} disabled={mutation.isPending}>Cancel</Button>
        <Button variant="outlined" startIcon={<PauseOutlinedIcon />} title="Hold bill (F4)" onClick={hold} disabled={!canHold || mutation.isPending}>Hold bill</Button>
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

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <Stack spacing={2}>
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
              icon={<MedicationOutlinedIcon />} title={filled.length > 0 ? `Medicines (${filled.length})` : 'Medicines'}
              action={
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <TextField
                    select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 160 }}
                    slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                  >
                    <MenuItem value="">All categories</MenuItem>
                    {categories.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                    <MenuItem value={NO_CATEGORY}>No category</MenuItem>
                  </TextField>
                  <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setAddingProduct({ key: line.key, barcode: '' })}>New product</Button>
                </Stack>
              }
            >
              <CardTable minWidth={1130} compact>
                <TableHead sx={tableSx.head}>
                  <TableRow>
                    <TableCell>Medicine</TableCell>
                    <TableCell>Unit</TableCell>
                    <TableCell>Quantity</TableCell>
                    <TableCell>Free</TableCell>
                    <TableCell>Cost (Rs.)</TableCell>
                    <TableCell>Disc %</TableCell>
                    <TableCell>Sale (Rs.)</TableCell>
                    <TableCell>Batch</TableCell>
                    <TableCell>Expiry</TableCell>
                    <TableCell align="right">Total</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lines.map((l, i) => (
                    <PurchaseRow
                      // The names of the fields hold the place of the line, which changes when one above it goes.
                      key={`${l.key}-${i}`}
                      control={control} at={i} line={{ ...l }} product={byId.get(l.medicineId) ?? null} products={sellable} active={l === line}
                      onActive={setOpenKey} onChoose={actions.choose} onSize={actions.size} onNext={actions.next} onRemove={actions.remove}
                    />
                  ))}
                </TableBody>
              </CardTable>

              <Stack direction="row" flexWrap="wrap" alignItems="center" columnGap={3.5} rowGap={1} sx={{ ...boxSx, py: 1.25 }}>
                {product ? (
                  <>
                    <MedicineCell
                      wrap name={formatMedicineDisplayName(product.name, product.mg)}
                      sub={[product.genericName, product.category, product.company].filter(Boolean).join(' · ')}
                    />
                    <Fact label="Stock now" value={inStock(product.stock)} />
                    <Fact label="Coming in" value={`+ ${inStock(adding)}`} color="info.main" />
                    <Fact label="New stock" value={inStock(product.stock + adding)} color="success.main" />
                    <Fact label={`Cost of 1 ${base}`} value={baseCost > 0 ? money(baseCost) : '—'} />
                    <Fact
                      label="Margin" color={basePrice > 0 && baseCost > basePrice ? 'error.main' : 'success.main'}
                      value={basePrice > 0 && baseCost > 0 ? `${(((basePrice - baseCost) / basePrice) * 100).toFixed(1)}%` : '—'}
                    />
                    {last && <Fact label="Last cost" value={`${money(last.unitCost)} / ${last.unit}`} sub={last.supplierName} />}
                  </>
                ) : (
                  <Typography fontSize={13} color="text.secondary">Choose a medicine, or scan its barcode.</Typography>
                )}
                <Button variant="outlined" startIcon={<AddOutlinedIcon />} title="Enter in the last row does the same" onClick={() => void addAnother()} sx={{ ml: 'auto' }}>
                  Add another medicine
                </Button>
              </Stack>
            </Card>

            <Card icon={<PaymentsOutlinedIcon />} title="Payment">
              <Box sx={{ display: 'grid', columnGap: 5, rowGap: 2.5, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) 340px' } }}>
              <Stack spacing={2.25}>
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
              <FormControlLabel
                sx={{ alignSelf: 'start' }}
                control={<Checkbox checked={printing} onChange={(e) => { setPrinting(e.target.checked); window.localStorage.setItem(PRINT_KEY, e.target.checked ? '1' : '0'); }} />}
                label="Print the receiving note after saving"
              />
              </Stack>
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
              </Box>
            </Card>
        </Stack>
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
