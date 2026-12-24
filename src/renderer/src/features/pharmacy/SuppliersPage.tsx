import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, MenuItem, Stack, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ConfirmDialog, FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, chipSx, tableSx,
} from '@/components/TableUI';
import { formatTableDate } from '@/utils/formatDate';
import { PAYMENT_METHODS, type LedgerEntry, type LedgerKind, type Supplier } from '@shared/pharmacy';
import { money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { FormNumber, FormText } from './FormFields';
import { CardTable, EmptyRow, Figure, IconText, RowAction, SupplierCell } from './PharmacyTable';
import { SupplierDialog } from './SupplierDialog';
import { numberText, onSubmit, requiredText, useZodForm } from './zodForm';

const PER_PAGE = 25;
const KIND_LABEL: Record<LedgerKind, string> = {
  OPENING: 'Old balance',
  PURCHASE: 'Purchase',
  RETURN: 'Return to supplier',
  PAYMENT: 'Payment',
  REVERSAL: 'Payment cancelled',
};
const methodLabel = (method: string | null): string =>
  PAYMENT_METHODS.find((m) => m.value === method)?.label ?? '';

function Balance({ value }: { value: number }): React.JSX.Element {
  if (value > 0) return <Figure value={money(value)} color="error.main" />;
  if (value < 0) return <Figure value={`${money(-value)} advance`} color="success.main" />;
  return <Chip size="small" color="success" label="Clear" sx={chipSx} />;
}

const paymentSchema = z.object({
  amount: numberText((n) => n > 0, 'Enter the amount paid.'),
  method: z.string(),
  reference: z.string(),
  notes: z.string(),
});
type Payment = z.infer<typeof paymentSchema>;
const reasonSchema = z.object({ reason: requiredText('Write the reason.') });
type Reason = z.infer<typeof reasonSchema>;

function PaymentDialog({ supplier, onClose }: { supplier: Supplier; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  // One id per opened form: pressing Save again after a lost reply does not pay twice.
  const [id] = useState(() => crypto.randomUUID());
  const form = useZodForm<Payment>(paymentSchema, {
    amount: supplier.balance > 0 ? String(supplier.balance) : '', method: 'CASH', reference: '', notes: '',
  });
  const amount = num(form.watch('amount'));
  const mutation = useMutation({
    mutationFn: (v: Payment) => pharmacyCall('suppliers.pay', { id, supplierId: supplier.id, ...v, amount: num(v.amount) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      onClose();
    },
    meta: { toast: 'Payment saved', errorToast: false },
  });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={`Pay ${supplier.name}`} subtitle={supplier.balance > 0 ? `Owed: ${money(supplier.balance)}` : 'Nothing is owed now'} />
      <Box component="form" noValidate onSubmit={onSubmit(form, (values) => mutation.mutate(values))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <FormNumber control={form.control} name="amount" money autoFocus required label="Amount paid" />
            {amount > Math.max(0, supplier.balance) && (
              <Alert severity="info">{money(amount - Math.max(0, supplier.balance))} will be kept as advance with the supplier.</Alert>
            )}
            <FormText control={form.control} name="method" select label="Paid by">
              {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
            </FormText>
            <FormText control={form.control} name="reference" label="Reference (cheque, transaction)" />
            <FormText control={form.control} name="notes" label="Notes" />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton loading={mutation.isPending} type="submit">Save payment</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function LedgerDialog({ supplier, onClose }: { supplier: Supplier; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { data: entries = [], isLoading, error } = usePharmacyQuery('suppliers.ledger', { id: supplier.id });
  const [cancelling, setCancelling] = useState<LedgerEntry | null>(null);
  const form = useZodForm<Reason>(reasonSchema, { reason: '' });
  const reverse = useMutation({
    mutationFn: (input: Reason & { entryId: string }) => pharmacyCall('suppliers.reversePayment', input),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      setCancelling(null);
    },
    meta: { toast: 'Payment cancelled', errorToast: false },
  });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" PaperProps={dialogPaperProps}>
      <FormDialogTitle title={`${supplier.name} ledger`} subtitle={supplier.balance < 0 ? `Advance: ${money(-supplier.balance)}` : `Owed: ${money(supplier.balance)}`} />
      <DialogContent sx={dialogContentSx}>
        {error && <Alert severity="error">{error.message}</Alert>}
        <CardTable>
          <TableHead sx={tableSx.head}>
            <TableRow>
              <TableCell>Date</TableCell>
              <TableCell>Entry</TableCell>
              <TableCell>Details</TableCell>
              <TableCell>By</TableCell>
              <TableCell align="right">Bill</TableCell>
              <TableCell align="right">Paid / returned</TableCell>
              <TableCell align="right">Balance</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading ? (
              <TableRowsSkeleton cols={8} rows={4} />
            ) : entries.length === 0 ? (
              <EmptyRow cols={8}>No entries yet.</EmptyRow>
            ) : (
              entries.map((e) => (
                <TableRow key={e.id} sx={tableSx.row}>
                  <TableCell><IconText>{formatTableDate(e.entryAt)}</IconText></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {KIND_LABEL[e.kind] ?? e.kind}
                    {e.reversed && <Chip size="small" label="Cancelled" sx={{ ...chipSx, ml: 1 }} />}
                  </TableCell>
                  <TableCell>{[e.purchaseNumber, methodLabel(e.method), e.reference, e.notes].filter(Boolean).join(' · ') || '—'}</TableCell>
                  <TableCell>{e.createdByName ?? '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{e.amount > 0 ? money(e.amount) : ''}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{e.amount < 0 ? money(-e.amount) : ''}</TableCell>
                  <TableCell align="right"><Figure value={e.balanceAfter < 0 ? `${money(-e.balanceAfter)} advance` : money(e.balanceAfter)} /></TableCell>
                  <TableCell align="right">
                    {e.kind === 'PAYMENT' && !e.reversed && (
                      <Button size="small" color="error" onClick={() => { reverse.reset(); form.reset(); setCancelling(e); }}>Cancel</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </CardTable>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} sx={dialogCancelBtnSx}>Close</Button>
      </DialogActions>
      <ConfirmDialog
        open={Boolean(cancelling)}
        title="Cancel this payment?"
        message={
          <Stack spacing={2}>
            <Typography>{money(-(cancelling?.amount ?? 0))} will be owed again. Both entries stay in the ledger.</Typography>
            <FormText control={form.control} name="reason" label="Reason" required autoFocus />
          </Stack>
        }
        confirmLabel="Cancel payment"
        cancelLabel="Keep it"
        loading={reverse.isPending}
        error={reverse.error ? <Alert severity="error" sx={{ mt: 2 }}>{reverse.error.message}</Alert> : undefined}
        onConfirm={() => void form.handleSubmit((v) => cancelling && reverse.mutate({ ...v, entryId: cancelling.id }))()}
        onClose={() => setCancelling(null)}
      />
    </Dialog>
  );
}

type Open = { what: 'edit' | 'pay' | 'ledger' | 'remove'; id: string } | { what: 'new' } | null;

export function SuppliersPage(): React.JSX.Element {
  const qc = useQueryClient();
  const { data: suppliers = [], isLoading, isFetching, error } = usePharmacyQuery('suppliers.list', undefined);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const close = (): void => setOpen(null);
  const chosen = open && 'id' in open ? suppliers.find((s) => s.id === open.id) : undefined;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => [s.name, s.contactPerson, s.phone].some((v) => v?.toLowerCase().includes(q)));
  }, [suppliers, search]);
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / PER_PAGE) - 1));
  const owed = suppliers.reduce((sum, s) => sum + Math.max(0, s.balance), 0);

  const remove = useMutation({
    mutationFn: (id: string) => pharmacyCall('suppliers.remove', { id }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pharmacy'] });
      close();
    },
    meta: { toast: 'Supplier removed', errorToast: false },
  });

  return (
    <>
      <TablePageShell
        title="Suppliers"
        subtitle="Suppliers, their bills and what the clinic owes them."
        action={<Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setOpen({ what: 'new' })}>Add supplier</Button>}
        toolbar={
          <>
            <SearchField value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Search name or phone" sx={{ flex: 1, maxWidth: 360 }} />
            <Typography variant="body2" fontWeight={700} sx={{ ml: 'auto' }}>Total owed: {money(owed)}</Typography>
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
            <TableCell>Phone</TableCell>
            <TableCell align="right">Owed</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading ? (
            <TableRowsSkeleton cols={4} />
          ) : filtered.length === 0 ? (
            <EmptyRow cols={4}>{suppliers.length === 0 ? 'No suppliers yet.' : 'No suppliers found.'}</EmptyRow>
          ) : (
            filtered.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((s) => (
              <TableRow key={s.id} sx={tableSx.row}>
                <TableCell><SupplierCell name={s.name} sub={s.contactPerson} /></TableCell>
                <TableCell>{s.phone ? <IconText icon={<PhoneOutlinedIcon />}>{s.phone}</IconText> : '—'}</TableCell>
                <TableCell align="right"><Balance value={s.balance} /></TableCell>
                <TableCell align="right">
                  <Stack direction="row" gap={0.5} justifyContent="flex-end">
                    <RowAction label="Pay" icon={<PaymentsOutlinedIcon />} onClick={() => setOpen({ what: 'pay', id: s.id })} />
                    <RowAction label="Ledger" icon={<MenuBookOutlinedIcon />} onClick={() => setOpen({ what: 'ledger', id: s.id })} />
                    <RowAction label="Edit" icon={<EditOutlinedIcon />} onClick={() => setOpen({ what: 'edit', id: s.id })} />
                    <RowAction label="Remove" danger icon={<DeleteOutlineIcon />} onClick={() => { remove.reset(); setOpen({ what: 'remove', id: s.id }); }} />
                  </Stack>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </TablePageShell>
      {open?.what === 'new' && <SupplierDialog onClose={close} />}
      {open?.what === 'edit' && chosen && <SupplierDialog supplier={chosen} onClose={close} />}
      {open?.what === 'pay' && chosen && <PaymentDialog supplier={chosen} onClose={close} />}
      {open?.what === 'ledger' && chosen && <LedgerDialog supplier={chosen} onClose={close} />}
      <ConfirmDialog
        open={open?.what === 'remove' && Boolean(chosen)}
        title="Remove supplier?"
        message={`${chosen?.name ?? ''} will no longer be listed. Old purchases keep the name.`}
        confirmLabel="Remove"
        loading={remove.isPending}
        error={remove.error ? <Alert severity="error" sx={{ mt: 2 }}>{remove.error.message}</Alert> : undefined}
        onConfirm={() => chosen && remove.mutate(chosen.id)}
        onClose={close}
      />
    </>
  );
}
