import { useRef, useState, type ReactNode } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, IconButton, MenuItem, Paper, Stack, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SubmitButton } from '@/components/DialogUI';
import { chipSx, softCardSx, tableSx } from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { PAYMENT_METHODS, categoryKey, formatStock, packPrice, purchaseTotals, type PharmacyProduct } from '@shared/pharmacy';
import {
  NO_CATEGORY, NO_EXPIRY_TEXT, expiryError, expiryValue, money, num, pharmacyCall, priceText, todayYmd, typeLabel, unitOptions,
  useCategoryNames, usePharmacyQuery,
} from './pharmacyApi';
import { ExpiryField, NumberField } from './PharmacyFields';
import { CardTable, MedicineCell, RowAction } from './PharmacyTable';
import { ProductForm } from './ProductForm';
import { StockChip } from './ProductsPage';
import { SupplierDialog } from './SupplierDialog';

interface Line {
  key: string;
  medicineId: string;
  batchNumber: string;
  expiry: string;
  size: number;
  quantity: string;
  free: string;
  cost: string;
  /** Percent off the cost. */
  discount: string;
  price: string;
}
const newLine = (): Line => ({
  key: crypto.randomUUID(), medicineId: '', batchNumber: '', expiry: '', size: 1, quantity: '', free: '', cost: '', discount: '', price: '',
});
const isEmpty = (l: Line): boolean => !l.medicineId && !l.batchNumber && !l.quantity && !l.cost;
/** Per unit, after the discount of the line. */
const netCost = (l: Line): number => (num(l.cost) || 0) * (1 - (num(l.discount) || 0) / 100);
const lineTotal = (l: Line): number => (num(l.quantity) || 0) * netCost(l);
const row = { display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(4, 1fr)' } } as const;
const boxSx = { p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'action.hover' } as const;

function Section({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <Stack spacing={1.75}>
      <Typography fontSize={13} fontWeight={700} color="text.secondary">{title}</Typography>
      {children}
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
  const [head, setHead] = useState({
    supplierId: '', billNumber: '', date: todayYmd(), discount: '', tax: '', payment: 'credit', paid: '', method: 'CASH', notes: '',
  });
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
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
  const [tried, setTried] = useState(false);
  const [addingProduct, setAddingProduct] = useState<{ key: string; name: string } | null>(null);
  const [addingSupplier, setAddingSupplier] = useState(false);

  const byId = new Map(products.map((p) => [p.id, p]));
  const sellable = products.filter(
    (p) => p.isActive && (!category || categoryKey(p.category) === (category === NO_CATEGORY ? '' : categoryKey(category))),
  );
  const patch = (key: string, change: Partial<Line>): void =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));

  function choose(key: string, product: PharmacyProduct | null): void {
    const top = product?.packs.at(-1)?.size ?? 1;
    patch(key, { medicineId: product?.id ?? '', size: top, price: priceText(product?.salePrice ?? 0, top) });
  }

  const filled = lines.filter((l) => !isEmpty(l));
  const { subtotal, total } = purchaseTotals(
    filled.map((l) => ({ quantity: num(l.quantity) || 0, unitCost: netCost(l) })),
    num(head.discount) || 0,
    num(head.tax) || 0,
  );
  const paid = head.payment === 'credit' ? 0 : head.payment === 'full' ? total : num(head.paid) || 0;

  function lineProblem(l: Line): string {
    const name = byId.get(l.medicineId)?.name;
    if (!name) return 'Choose the medicine.';
    if (!(num(l.quantity) + num(l.free) > 0)) return `${name}: enter the quantity.`;
    if (num(l.quantity) > 0 && !(num(l.cost) > 0)) return `${name}: enter the cost.`;
    if (!(num(l.discount) >= 0 && num(l.discount) < 100)) return `${name}: the discount must be less than 100%.`;
    if (expiryError(l.expiry)) return `${name}: enter the expiry as MM/YYYY.`;
    return '';
  }
  const wrong = filled.find((l) => lineProblem(l));
  function problemOf(): string {
    if (!head.supplierId) return 'Choose the supplier.';
    if (filled.length === 0) return 'Choose the medicine.';
    if (wrong) return lineProblem(wrong);
    if (total < 0) return 'The discount is more than the bill.';
    if (head.payment === 'part' && !(paid > 0)) return 'Enter the amount paid now.';
    if (paid > total) return 'The paid amount is more than the bill.';
    return '';
  }
  const problem = problemOf();

  const line = lines.find((l) => l.key === openKey) ?? lines[0]!;
  const product = byId.get(line.medicineId) ?? null;
  const base = product?.baseUnit ?? 'unit';
  const units = unitOptions(product?.baseUnit ?? 'Piece', product?.packs ?? []);
  const unit = units.find((u) => u.size === line.size)?.unit ?? base;
  const change = (c: Partial<Line>): void => patch(line.key, c);
  const adding = Math.round(((num(line.quantity) || 0) + (num(line.free) || 0)) * line.size);
  const inStock = (n: number): string => (product ? formatStock(n, product.packs, product.baseUnit) : '');
  /** Free goods bring the cost of each one down. */
  const baseCost = adding > 0 ? lineTotal(line) / adding : netCost(line) / line.size;
  const basePrice = (num(line.price) || 0) / line.size;
  const { data: last } = usePharmacyQuery('purchases.last', { medicineId: line.medicineId }, Boolean(line.medicineId));
  const others = filled.length > 1 || (filled.length === 1 && filled[0] !== line);

  function addAnother(): void {
    setTried(!isEmpty(line) && Boolean(lineProblem(line)));
    if (isEmpty(line) || lineProblem(line)) return;
    const next = newLine();
    setLines([...filled, next]);
    openLine(next.key);
  }
  function save(): void {
    setTried(true);
    if (wrong && head.supplierId) openLine(wrong.key);
    if (!problem) mutation.mutate();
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
          salePrice: l.price === priceText(byId.get(l.medicineId)?.salePrice ?? 0, l.size) ? 0 : num(l.price),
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

  const check = tried && !isEmpty(line);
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
      {(mutation.error || (tried && problem)) && (
        <Alert severity="error">{mutation.error ? mutation.error.message : problem}</Alert>
      )}

      <Box ref={scroller} sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
          <Stack spacing={2.5}>
            <Stack spacing={1}>
              <Stack direction="row" justifyContent="flex-end" spacing={1}>
                <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setAddingSupplier(true)}>New supplier</Button>
                <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setAddingProduct({ key: line.key, name: '' })}>New product</Button>
              </Stack>
              <Box sx={{ ...row, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1.5fr' } }}>
                <Autocomplete
                  options={suppliers}
                  getOptionLabel={(s) => s.name}
                  value={suppliers.find((s) => s.id === head.supplierId) ?? null}
                  onChange={(_, s) => setHead({ ...head, supplierId: s?.id ?? '' })}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(params) => <TextField {...params} label="Supplier" required error={tried && !head.supplierId} />}
                />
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
                      .filter((p) => `${formatMedicineDisplayName(p.name, p.mg)} ${p.genericName ?? ''}`.toLowerCase().includes(q))
                      .slice(0, 50);
                  }}
                  onChange={(_, p) => choose(line.key, p)}
                  noOptionsText="Not in the list. Use New product above."
                  renderInput={(params) => <TextField {...params} label="Medicine" required error={tried && !product && (check || filled.length === 0)} />}
                />
              </Box>
            </Stack>

            {product && (
              <Stack spacing={2} sx={boxSx}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
                  <MedicineCell
                    wrap name={formatMedicineDisplayName(product.name, product.mg)}
                    sub={[typeLabel(product.type), product.category, product.company].filter(Boolean).join(' · ')}
                  />
                  {StockChip({ product }) ?? <Chip size="small" color="success" label="In stock" sx={chipSx} />}
                </Stack>
                <Box sx={row}>
                  <Fact label="Stock now" value={inStock(product.stock)} sub={product.packs.length > 0 && `${product.stock} ${base}`} />
                  <Fact label="Coming in" value={`+ ${inStock(adding)}`} sub={product.packs.length > 0 && `${adding} ${base}`} color="info.main" />
                  <Fact label="New stock" value={inStock(product.stock + adding)} sub={product.packs.length > 0 && `${product.stock + adding} ${base}`} color="success.main" />
                  <Fact
                    label="Cost and sale price" value={netCost(line) > 0 ? `${money(netCost(line))} / ${unit}` : '—'}
                    sub={num(line.price) > 0 ? `Sale ${money(num(line.price))} / ${unit}` : 'No sale price'}
                  />
                </Box>
              </Stack>
            )}

            <Section title="Quantity and cost">
              <Box sx={row}>
                <NumberField
                  label={`Quantity (${unit})`} required value={line.quantity} onChange={(e) => change({ quantity: e.target.value })}
                  error={check && !(num(line.quantity) + num(line.free) > 0)}
                />
                <NumberField label={`Free (${unit})`} value={line.free} onChange={(e) => change({ free: e.target.value })} helperText="For example 1 free with 10" />
                <NumberField
                  money label={`Cost of 1 ${unit}`} required value={line.cost} onChange={(e) => change({ cost: e.target.value })}
                  error={check && num(line.quantity) > 0 && !(num(line.cost) > 0)}
                  helperText={last ? `Last time ${money(last.unitCost)} / ${last.unit}${last.supplierName && `, ${last.supplierName}`}` : undefined}
                />
                <NumberField label="Discount %" value={line.discount} onChange={(e) => change({ discount: e.target.value })} slotProps={{ htmlInput: { min: 0, max: 99, step: 'any' } }} />
              </Box>
            </Section>

            <Section title="Batch and sale price">
              <Box sx={row}>
                <TextField
                  select label="Receive in" value={line.size} disabled={!product}
                  helperText={adding > 0 ? `${adding} ${base} into stock` : undefined}
                  onChange={(e) => {
                    const size = Number(e.target.value);
                    change({ size, price: priceText(product?.salePrice ?? 0, size) });
                  }}
                >
                  {units.map((u) => (
                    <MenuItem key={u.size} value={u.size}>{u.size > 1 ? `${u.unit} (1 = ${u.size} ${base})` : u.unit}</MenuItem>
                  ))}
                </TextField>
                <TextField label="Batch number" value={line.batchNumber} onChange={(e) => change({ batchNumber: e.target.value })} />
                <ExpiryField label="Expiry" required value={line.expiry} showError={check} onChange={(expiry) => change({ expiry })} />
                <NumberField
                  money label={`Sale price of 1 ${unit}`} value={line.price} onChange={(e) => change({ price: e.target.value })}
                  color={basePrice > 0 && baseCost > basePrice ? 'warning' : undefined}
                  helperText={
                    basePrice > 0 && baseCost > basePrice ? 'Less than the cost' : basePrice > 0 && line.size > 1 ? `${money(packPrice(basePrice, 1))} / ${base}` : undefined
                  }
                />
              </Box>
            </Section>

            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={4} sx={boxSx}>
              <Fact label="Line total" value={money(lineTotal(line))} color="success.main" />
              <Fact label="Into stock" value={`${adding} ${base}`} />
              <Fact label={`Cost of 1 ${base}`} value={baseCost > 0 ? money(baseCost) : '—'} />
              <Fact
                label="Margin" color={basePrice > 0 && baseCost > basePrice ? 'error.main' : 'success.main'}
                value={basePrice > 0 && baseCost > 0 ? `${(((basePrice - baseCost) / basePrice) * 100).toFixed(1)}%` : '—'}
              />
              <Button variant="outlined" startIcon={<AddOutlinedIcon />} onClick={addAnother} sx={{ ml: 'auto' }}>
                Add another medicine
              </Button>
            </Stack>

            {others && (
              <Section title={`Medicines in this bill (${filled.length})`}>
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
                                  setLines(rest.length > 0 ? rest : [newLine()]);
                                }}
                              />
                            </Stack>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </CardTable>
              </Section>
            )}

            <Section title="Supplier's bill and payment">
              <Box sx={row}>
                <TextField label="Supplier's bill number" value={head.billNumber} onChange={(e) => setHead({ ...head, billNumber: e.target.value })} />
                <TextField
                  type="date" label="Bill date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })}
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayYmd() } }}
                />
                <NumberField money label="Discount on the bill" value={head.discount} onChange={(e) => setHead({ ...head, discount: e.target.value })} />
                <NumberField money label="Tax and other charges" value={head.tax} onChange={(e) => setHead({ ...head, tax: e.target.value })} />
                <TextField select label="Payment" value={head.payment} onChange={(e) => setHead({ ...head, payment: e.target.value })}>
                  <MenuItem value="credit">On credit (supplier balance)</MenuItem>
                  <MenuItem value="full">Paid in full</MenuItem>
                  <MenuItem value="part">Part paid</MenuItem>
                </TextField>
                {head.payment === 'part' && (
                  <NumberField money label="Paid now" value={head.paid} onChange={(e) => setHead({ ...head, paid: e.target.value })} error={tried && !(paid > 0 && paid <= total)} />
                )}
                {head.payment !== 'credit' && (
                  <TextField select label="Paid by" value={head.method} onChange={(e) => setHead({ ...head, method: e.target.value })}>
                    {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                  </TextField>
                )}
                <TextField label="Notes" value={head.notes} onChange={(e) => setHead({ ...head, notes: e.target.value })} />
              </Box>
            </Section>

            {/* Room on the right for the chat button. */}
            <Stack direction="row" flexWrap="wrap" gap={4} sx={{ ...boxSx, pr: 10 }}>
              {total !== subtotal && <Fact label="Subtotal" value={money(subtotal)} />}
              <Fact label="Bill total" value={money(total)} color="success.main" />
              <Fact label="Paid now" value={money(paid)} />
              <Fact label="Added to the supplier's balance" value={money(total - paid)} />
            </Stack>
          </Stack>
        </Paper>
      </Box>

      {addingSupplier && (
        <SupplierDialog onClose={() => setAddingSupplier(false)} onSaved={(supplierId) => setHead((h) => ({ ...h, supplierId }))} />
      )}
      {addingProduct && (
        // Over the page, so the bill typed so far stays.
        <Dialog open fullScreen onClose={() => setAddingProduct(null)}>
          <Box sx={{ p: 3, height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
            <ProductForm
              initialName={addingProduct.name}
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
