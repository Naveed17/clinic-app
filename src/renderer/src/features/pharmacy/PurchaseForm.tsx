import { useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SubmitButton } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { formatMedicineDisplayName } from '@shared/medicineCatalog';
import { PAYMENT_METHODS, baseUnitOf, formatStock, purchaseTotals, type PharmacyProduct } from '@shared/pharmacy';
import {
  expiryError, expiryValue, money, num, pharmacyCall, priceText, todayYmd, unitOptions, usePharmacyQuery,
} from './pharmacyApi';
import { ExpiryField, NumberField } from './PharmacyFields';
import { ProductDialog } from './ProductDialog';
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
  price: string;
}
const newLine = (): Line => ({
  key: crypto.randomUUID(), medicineId: '', batchNumber: '', expiry: '', size: 1, quantity: '', free: '', cost: '', price: '',
});
const isEmpty = (l: Line): boolean => !l.medicineId && !l.batchNumber && !l.quantity && !l.cost;

export function PurchaseForm({ onDone }: { onDone: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { data: products = [] } = usePharmacyQuery('products.list', undefined);
  const { data: suppliers = [] } = usePharmacyQuery('suppliers.list', undefined);
  // One id per form: pressing Save again after a lost reply does not receive the goods twice.
  const [id] = useState(() => crypto.randomUUID());
  const [head, setHead] = useState({
    supplierId: '', billNumber: '', date: todayYmd(), discount: '', tax: '', paid: '', method: 'CASH', notes: '',
  });
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
  const [tried, setTried] = useState(false);
  const [addingProduct, setAddingProduct] = useState<{ key: string; name: string } | null>(null);
  const [addingSupplier, setAddingSupplier] = useState(false);

  const byId = new Map(products.map((p) => [p.id, p]));
  const sellable = products.filter((p) => p.isActive);
  const patch = (key: string, change: Partial<Line>): void =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));

  function choose(key: string, product: PharmacyProduct | null): void {
    const top = product?.packs.at(-1)?.size ?? 1;
    patch(key, { medicineId: product?.id ?? '', size: top, price: priceText(product?.salePrice ?? 0, top) });
  }

  const filled = lines.filter((l) => !isEmpty(l));
  const { subtotal, total } = purchaseTotals(
    filled.map((l) => ({ quantity: num(l.quantity) || 0, unitCost: num(l.cost) || 0 })),
    num(head.discount) || 0,
    num(head.tax) || 0,
  );
  const paid = num(head.paid) || 0;

  function problemOf(): string {
    if (!head.supplierId) return 'Choose the supplier.';
    if (filled.length === 0) return 'Add at least one medicine.';
    for (const [i, l] of filled.entries()) {
      const name = byId.get(l.medicineId)?.name ?? `Line ${i + 1}`;
      if (!l.medicineId) return `${name}: choose the medicine.`;
      if (expiryError(l.expiry)) return `${name}: enter the expiry as MM/YYYY.`;
      if (!(num(l.quantity) + num(l.free) > 0)) return `${name}: enter the quantity.`;
      if (num(l.quantity) > 0 && !(num(l.cost) > 0)) return `${name}: enter the cost.`;
    }
    if (total < 0) return 'The discount is more than the bill.';
    if (paid > total) return 'The paid amount is more than the bill.';
    return '';
  }
  const problem = problemOf();

  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('purchases.save', {
        id,
        supplierId: head.supplierId,
        supplierBillNumber: head.billNumber,
        purchasedOn: head.date,
        discount: num(head.discount),
        tax: num(head.tax),
        paid: num(head.paid),
        method: head.method,
        notes: head.notes,
        lines: filled.map((l) => ({
          medicineId: l.medicineId,
          batchNumber: l.batchNumber,
          expiry: expiryValue(l.expiry),
          unitSize: l.size,
          quantity: num(l.quantity),
          freeQuantity: num(l.free),
          unitCost: num(l.cost),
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
    meta: { toast: 'Purchase saved', errorToast: false },
  });

  const cell = { px: 0.75, py: 1, verticalAlign: 'top' } as const;
  return (
    <Stack spacing={2.5}>
      <Stack direction="row" alignItems="center" spacing={1.5}>
        <IconButton aria-label="Back" onClick={onDone}><ArrowBackIcon /></IconButton>
        <Box>
          <Typography variant="h5" fontWeight={800}>New purchase</Typography>
          <Typography variant="body2" color="text.secondary">Enter the supplier&apos;s bill. Stock and the supplier&apos;s balance update when it is saved.</Typography>
        </Box>
      </Stack>
      {(mutation.error || (tried && problem)) && (
        <Alert severity="error">{mutation.error ? mutation.error.message : problem}</Alert>
      )}

      <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '2fr auto 1fr 1fr' } }}>
          <Autocomplete
            size="small"
            options={suppliers}
            getOptionLabel={(s) => s.name}
            value={suppliers.find((s) => s.id === head.supplierId) ?? null}
            onChange={(_, s) => setHead({ ...head, supplierId: s?.id ?? '' })}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(params) => <TextField {...params} label="Supplier" required error={tried && !head.supplierId} />}
          />
          <Button startIcon={<AddOutlinedIcon />} onClick={() => setAddingSupplier(true)}>New supplier</Button>
          <TextField size="small" label="Supplier's bill number" value={head.billNumber} onChange={(e) => setHead({ ...head, billNumber: e.target.value })} />
          <TextField size="small" type="date" label="Date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayYmd() } }} />
        </Box>
      </Paper>

      <Paper elevation={0} sx={{ ...softCardSx, p: 1.5 }}>
        <TableContainer>
          <Table size="small" sx={{ minWidth: 1120, '& td': { border: 0 } }}>
            <TableHead>
              <TableRow>
                {['Medicine', 'Batch', 'Expiry', 'Unit', 'Quantity', 'Free', 'Cost of 1 unit', 'Sale price of 1 unit', 'Total', ''].map((h) => (
                  <TableCell key={h} sx={{ px: 0.75, fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {lines.map((l) => {
                const product = byId.get(l.medicineId) ?? null;
                const check = tried && !isEmpty(l);
                return (
                  <TableRow key={l.key}>
                    <TableCell sx={{ ...cell, minWidth: 250 }}>
                      <Autocomplete
                        size="small"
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
                        onChange={(_, p) => choose(l.key, p)}
                        noOptionsText="Not in the list. Use New product below."
                        renderInput={(params) => (
                          <TextField
                            {...params}
                            placeholder="Search medicine"
                            error={check && !product}
                            helperText={product ? `In stock: ${formatStock(product.stock, product.packs, baseUnitOf(product.type))}` : undefined}
                          />
                        )}
                      />
                    </TableCell>
                    <TableCell sx={{ ...cell, minWidth: 110 }}>
                      <TextField size="small" value={l.batchNumber} onChange={(e) => patch(l.key, { batchNumber: e.target.value })} />
                    </TableCell>
                    <TableCell sx={{ ...cell, minWidth: 150 }}>
                      <ExpiryField value={l.expiry} showError={check} onChange={(expiry) => patch(l.key, { expiry })} />
                    </TableCell>
                    <TableCell sx={{ ...cell, minWidth: 130 }}>
                      <TextField
                        select size="small" fullWidth value={l.size} disabled={!product}
                        onChange={(e) => {
                          const size = Number(e.target.value);
                          patch(l.key, { size, price: priceText(product?.salePrice ?? 0, size) });
                        }}
                      >
                        {unitOptions(product?.type ?? '', product?.packs ?? []).map((u) => (
                          <MenuItem key={u.size} value={u.size}>{u.size > 1 ? `${u.unit} (${u.size})` : u.unit}</MenuItem>
                        ))}
                      </TextField>
                    </TableCell>
                    <TableCell sx={{ ...cell, width: 95 }}><NumberField value={l.quantity} onChange={(e) => patch(l.key, { quantity: e.target.value })} /></TableCell>
                    <TableCell sx={{ ...cell, width: 80 }}><NumberField value={l.free} onChange={(e) => patch(l.key, { free: e.target.value })} /></TableCell>
                    <TableCell sx={{ ...cell, width: 130 }}><NumberField money value={l.cost} onChange={(e) => patch(l.key, { cost: e.target.value })} /></TableCell>
                    <TableCell sx={{ ...cell, width: 130 }}>
                      <NumberField
                        money
                        value={l.price}
                        onChange={(e) => patch(l.key, { price: e.target.value })}
                        helperText={num(l.price) > 0 && num(l.cost) > num(l.price) ? 'Less than the cost' : undefined}
                        color={num(l.cost) > num(l.price) ? 'warning' : undefined}
                      />
                    </TableCell>
                    <TableCell sx={{ ...cell, pt: 2, whiteSpace: 'nowrap', fontWeight: 700 }}>{money((num(l.quantity) || 0) * (num(l.cost) || 0))}</TableCell>
                    <TableCell sx={cell}>
                      <IconButton aria-label="Remove line" onClick={() => setLines((all) => (all.length > 1 ? all.filter((x) => x.key !== l.key) : [newLine()]))}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button startIcon={<AddOutlinedIcon />} onClick={() => setLines((all) => [...all, newLine()])}>Add line</Button>
          <Button
            startIcon={<AddOutlinedIcon />}
            onClick={() => {
              const free = lines.find((l) => !l.medicineId) ?? newLine();
              if (!lines.includes(free)) setLines((all) => [...all, free]);
              setAddingProduct({ key: free.key, name: '' });
            }}
          >
            New product
          </Button>
        </Stack>
      </Paper>

      <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(4, 1fr)' } }}>
          <NumberField money label="Discount on the bill" value={head.discount} onChange={(e) => setHead({ ...head, discount: e.target.value })} />
          <NumberField money label="Tax and other charges" value={head.tax} onChange={(e) => setHead({ ...head, tax: e.target.value })} />
          <NumberField money label="Paid now" value={head.paid} onChange={(e) => setHead({ ...head, paid: e.target.value })} />
          <TextField select size="small" label="Paid by" value={head.method} disabled={!paid} onChange={(e) => setHead({ ...head, method: e.target.value })}>
            {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Notes" value={head.notes} onChange={(e) => setHead({ ...head, notes: e.target.value })} sx={{ gridColumn: { md: 'span 2' } }} />
          <Box sx={{ gridColumn: { md: 'span 2' }, textAlign: 'right' }}>
            <Typography variant="body2" color="text.secondary">Subtotal {money(subtotal)}</Typography>
            <Typography variant="h6" fontWeight={800}>Bill total {money(total)}</Typography>
            <Typography variant="body2" color="text.secondary">Added to the supplier&apos;s balance: {money(total - paid)}</Typography>
          </Box>
        </Box>
      </Paper>
      <Stack direction="row" justifyContent="flex-end" spacing={1}>
        <Button onClick={onDone} disabled={mutation.isPending}>Cancel</Button>
        <SubmitButton
          loading={mutation.isPending}
          onClick={() => {
            setTried(true);
            if (!problem) mutation.mutate();
          }}
        >
          Save purchase
        </SubmitButton>
      </Stack>

      {addingSupplier && (
        <SupplierDialog onClose={() => setAddingSupplier(false)} onSaved={(supplierId) => setHead((h) => ({ ...h, supplierId }))} />
      )}
      {addingProduct && (
        <ProductDialog
          initialName={addingProduct.name}
          onClose={() => setAddingProduct(null)}
          onSaved={(productId) => {
            const list = qc.getQueryData<PharmacyProduct[]>(['pharmacy', 'products.list', null]);
            choose(addingProduct.key, list?.find((p) => p.id === productId) ?? null);
          }}
        />
      )}
    </Stack>
  );
}
