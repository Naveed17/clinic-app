import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, chipSx, tableSx,
} from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { formatTableDate } from '@/utils/formatDate';
import { roundMoney } from '@shared/pharmacy';
import { formatExpiry, money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { NumberField } from './PharmacyFields';
import { FormText } from './FormFields';
import { CardTable, EmptyRow, Figure, IconText, MedicineCell, RowAction, SupplierCell } from './PharmacyTable';
import { HeldBills } from './HeldBills';
import { printPurchase } from './printPurchase';
import { billOf, isEmpty, useHeldPurchases, type HeldPurchase } from './purchaseDraft';
import { PurchaseForm } from './PurchaseForm';
import { isCount, onSubmit, requiredText, useZodForm } from './zodForm';

const PER_PAGE = 25;
type Kind = 'all' | 'PURCHASE' | 'RETURN';

function PurchaseDialog({ id, onClose }: { id: string; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { data: p, error } = usePharmacyQuery('purchases.get', { id });
  const [returnId] = useState(() => crypto.randomUUID());
  const [returning, setReturning] = useState(false);
  const schema = z.object({
    /** By item of the purchase. */
    quantities: z.record(z.string(), z.string()),
    reason: requiredText('Write the reason.'),
  }).superRefine((v, ctx) => {
    const open = (p?.items ?? []).filter((i) => i.returnable > 0);
    const none = open.every((i) => num(v.quantities[i.id] ?? '') === 0);
    for (const [n, i] of open.entries()) {
      const quantity = num(v.quantities[i.id] ?? '');
      const message = none
        ? n === 0 && 'Enter a quantity.'
        : quantity !== 0 && !(isCount(quantity) && quantity <= i.returnable) && `Enter 1 to ${i.returnable}.`;
      if (message) ctx.addIssue({ code: 'custom', path: ['quantities', i.id], message });
    }
  });
  const form = useZodForm<z.infer<typeof schema>>(schema, { quantities: {}, reason: '' });
  const { quantities, reason } = form.watch();
  const { errors } = form.formState;

  const lines = (p?.items ?? []).map((i) => ({ item: i, quantity: num(quantities[i.id] ?? '') }));
  const refund = lines.reduce((sum, l) => sum + roundMoney((l.quantity || 0) * l.item.baseCost), 0);
  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('purchases.return', {
        id: returnId,
        purchaseId: id,
        reason,
        lines: lines.filter((l) => l.quantity > 0).map((l) => ({ itemId: l.item.id, quantity: l.quantity })),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onClose();
    },
    meta: { toast: 'Return saved', errorToast: false },
  });
  const print = useMutation({ mutationFn: printPurchase });
  const canReturn = p?.kind === 'PURCHASE' && p.items.some((i) => i.returnable > 0);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        title={p ? `${p.kind === 'RETURN' ? 'Return' : 'Purchase'} ${p.purchaseNumber}` : 'Purchase'}
        subtitle={p && [p.supplierName, p.supplierBillNumber && `Bill ${p.supplierBillNumber}`, formatTableDate(p.purchasedAt), p.createdByName].filter(Boolean).join(' · ')}
      />
      <Box component="form" noValidate onSubmit={onSubmit(form, () => mutation.mutate())} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          {error && <Alert severity="error">{error.message}</Alert>}
          {mutation.error && <Alert severity="error" sx={{ mb: 2 }}>{mutation.error.message}</Alert>}
          <CardTable>
            <TableHead sx={tableSx.head}>
              <TableRow>
                <TableCell>Medicine</TableCell>
                <TableCell>Batch</TableCell>
                <TableCell>Expiry</TableCell>
                <TableCell>Quantity</TableCell>
                <TableCell align="right">Cost</TableCell>
                <TableCell align="right">Total</TableCell>
                {returning && <TableCell>Return (single units)</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {!p && !error && <TableRowsSkeleton cols={6} rows={3} />}
              {p?.items.map((i) => (
                <TableRow key={i.id} sx={tableSx.row}>
                  <TableCell><MedicineCell name={i.name} wrap /></TableCell>
                  <TableCell>{i.batchNumber}</TableCell>
                  <TableCell><IconText>{formatExpiry(i.expiryDate)}</IconText></TableCell>
                  <TableCell>
                    {i.quantity} {i.unit}{i.freeQuantity > 0 && ` + ${i.freeQuantity} free`}
                    {i.unitSize > 1 && <Typography component="span" variant="caption" color="text.secondary"> ({i.baseQuantity} single)</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(i.unitCost)}</TableCell>
                  <TableCell align="right"><Figure value={money(i.lineTotal)} /></TableCell>
                  {returning && (
                    <TableCell>
                      <NumberField
                        size="small"
                        sx={{ width: 150 }}
                        disabled={i.returnable === 0}
                        value={quantities[i.id] ?? ''}
                        onChange={(e) => form.setValue('quantities', { ...quantities, [i.id]: e.target.value })}
                        error={Boolean(errors.quantities?.[i.id])}
                        max={i.returnable}
                        helperText={errors.quantities?.[i.id]?.message}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </CardTable>
          {p && !returning && (
            <Box sx={{ mt: 2, textAlign: 'right' }}>
              {p.discount > 0 && <Typography variant="body2">Discount {money(p.discount)}</Typography>}
              {p.tax > 0 && <Typography variant="body2">Tax and other charges {money(p.tax)}</Typography>}
              <Typography fontWeight={800}>Total {money(p.total)}</Typography>
              {p.notes && <Typography variant="body2" color="text.secondary" textAlign="left">{p.notes}</Typography>}
            </Box>
          )}
          {returning && (
            <Stack direction="row" spacing={2} alignItems="flex-start" sx={{ mt: 2 }}>
              <FormText control={form.control} name="reason" label="Reason" required sx={{ flex: 1 }} />
              <Typography fontWeight={800} sx={{ pt: 1.6 }}>Taken off the balance: {money(refund)}</Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          {returning ? (
            <>
              <Button onClick={() => setReturning(false)} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Back</Button>
              <SubmitButton loading={mutation.isPending} type="submit">Save return</SubmitButton>
            </>
          ) : (
            <>
              {p && <Button startIcon={<PrintOutlinedIcon />} loading={print.isPending} onClick={() => print.mutate(id)} sx={{ mr: 'auto' }}>Print</Button>}
              {canReturn && <Button onClick={() => setReturning(true)}>Return to supplier</Button>}
              <Button onClick={onClose} sx={dialogCancelBtnSx}>Close</Button>
            </>
          )}
        </DialogActions>
      </Box>
    </Dialog>
  );
}

export function StockInPage(): React.JSX.Element {
  const { data: purchases = [], isLoading, isFetching, error } = usePharmacyQuery('purchases.list', undefined);
  const { user } = useAuth();
  const print = useMutation({ mutationFn: printPurchase });
  const [held, setHeld] = useHeldPurchases(user?.id ?? '');
  const [heldAt, setHeldAt] = useState<HTMLElement | null>(null);
  /** The delivery being entered: a new one, or one that was on hold. */
  const [entering, setEntering] = useState<'new' | HeldPurchase | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases.filter(
      (p) =>
        (kind === 'all' || p.kind === kind) &&
        [p.supplierName, p.supplierBillNumber, p.purchaseNumber].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [purchases, search, kind]);
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / PER_PAGE) - 1));

  if (entering) {
    return (
      <PurchaseForm
        held={entering === 'new' ? undefined : entering}
        onHold={(h) => {
          setHeld([...held.filter((x) => x.id !== h.id), h]);
          setEntering(null);
        }}
        // Left without saving, one that was on hold stays there as it was.
        onDone={(savedId) => {
          if (savedId && held.some((h) => h.id === savedId)) setHeld(held.filter((h) => h.id !== savedId));
          setEntering(null);
        }}
      />
    );
  }
  return (
    <>
      <TablePageShell
        title="Stock In"
        subtitle="Purchases from suppliers, and goods sent back to them."
        action={
          <Stack direction="row" spacing={1}>
            {held.length > 0 && (
              <Button variant="outlined" color="warning" onClick={(e) => setHeldAt(e.currentTarget)}>On hold ({held.length})</Button>
            )}
            <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setEntering('new')}>New stock in</Button>
          </Stack>
        }
        toolbar={
          <>
            <SearchField value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Search supplier or bill number" sx={{ flex: 1, maxWidth: 360 }} />
            <TextField select size="small" label="Show" value={kind} sx={{ minWidth: 160 }} onChange={(e) => { setKind(e.target.value as Kind); setPage(0); }}>
              <MenuItem value="all">All</MenuItem>
              <MenuItem value="PURCHASE">Purchases</MenuItem>
              <MenuItem value="RETURN">Returns</MenuItem>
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
            <TableCell>Supplier</TableCell>
            <TableCell>Number</TableCell>
            <TableCell>Date</TableCell>
            <TableCell>Supplier&apos;s bill</TableCell>
            <TableCell align="right">Items</TableCell>
            <TableCell align="right">Total</TableCell>
            <TableCell>By</TableCell>
            <TableCell align="right" sx={{ width: 104, pr: 2 }}>Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading ? (
            <TableRowsSkeleton cols={8} />
          ) : filtered.length === 0 ? (
            <EmptyRow cols={8}>{purchases.length === 0 ? 'No purchases yet.' : 'No purchases found.'}</EmptyRow>
          ) : (
            filtered.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((p) => (
              <TableRow key={p.id} sx={tableSx.row}>
                <TableCell><SupplierCell name={p.supplierName} /></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {p.purchaseNumber}
                  {p.kind === 'RETURN' && <Chip size="small" color="warning" label="Return" sx={{ ...chipSx, ml: 1 }} />}
                </TableCell>
                <TableCell><IconText>{formatTableDate(p.purchasedAt)}</IconText></TableCell>
                <TableCell>{p.supplierBillNumber ?? '—'}</TableCell>
                <TableCell align="right">{p.itemCount}</TableCell>
                <TableCell align="right"><Figure value={`${p.kind === 'RETURN' ? '−' : ''}${money(p.total)}`} /></TableCell>
                <TableCell>{p.createdByName ?? '—'}</TableCell>
                <TableCell align="right">
                  <Stack direction="row" justifyContent="flex-end" spacing={0.75}>
                    <RowAction label="Print" icon={<PrintOutlinedIcon />} onClick={() => print.mutate(p.id)} />
                    <RowAction label="View" icon={<VisibilityOutlinedIcon />} onClick={() => setOpenId(p.id)} />
                  </Stack>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </TablePageShell>
      <HeldBills
        anchor={heldAt}
        held={held.map(({ id, at, supplierName, values: v }) => ({
          id, at, name: [supplierName || 'No supplier yet', v.billNumber].filter(Boolean).join(' · '),
          items: v.lines.filter((l) => !isEmpty(l)).length, total: billOf(v.lines, v.discount, v.tax).total,
        }))}
        onClose={() => setHeldAt(null)}
        onOpen={(id) => {
          setHeldAt(null);
          setEntering(held.find((h) => h.id === id) ?? null);
        }}
        onRemove={(id) => {
          const left = held.filter((h) => h.id !== id);
          setHeld(left);
          if (left.length === 0) setHeldAt(null);
        }}
      />
      {openId && <PurchaseDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
