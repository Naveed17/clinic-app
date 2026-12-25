import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import PaymentOutlinedIcon from '@mui/icons-material/PaymentOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import MoreVertOutlinedIcon from '@mui/icons-material/MoreVertOutlined';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Autocomplete,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  Divider,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Popover,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
  Snackbar,
  Select,
  createFilterOptions,
  TablePagination,
} from '@mui/material';
import {
  ConfirmDialog, FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx,
  dialogFormSx, dialogPaperProps, telInputDialogProps,
} from '@/components/DialogUI';
import { useFieldArray, useForm } from 'react-hook-form';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useEffect, useRef, useState } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import { useNavigate } from 'react-router-dom';
import { ReturnDialog } from '@/features/pharmacy/BillReturns';
import { pharmacyCall } from '@/features/pharmacy/pharmacyApi';
import { AmountSummary } from '@/components/AmountSummary';
import { errorText } from '@/utils/errorText';
import { InvoiceItemsTable, ItemSearch } from '@/features/billing/InvoiceItems';
import { invoicesService } from '@/services/invoices.service';
import { patientsService } from '@/services/patients.service';
import { PatientAutocomplete } from '@/components/PatientAutocomplete';
import { GenderRadioGroup } from '@/components/GenderRadioGroup';
import { ageToDateOfBirth, dateOfBirthToAge, type AgeUnit } from '@shared/patientAge';
import type { Invoice, InvoiceInput, InvoicePerson, InvoiceUpdateInput, Payment } from '@/types/invoice';
import { printInvoiceReceipt } from '@/utils/printInvoiceReceipt';
import { formatTableDate } from '@/utils/formatDate';
import { tableSx, chipSx, actionBtnSx, TablePageShell, SearchField, TablePager, Table, TableHead, TableBody, TableRow, TableCell } from '@/components/TableUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { useAuth } from '@/features/auth/AuthContext';
import { alpha, useTheme, type Theme } from '@mui/material/styles';

const statusConfig: Record<string, { label: string; color: 'default' | 'warning' | 'info' | 'success' | 'error' }> = {
  DRAFT: { label: 'Draft', color: 'default' },
  ISSUED: { label: 'Issued', color: 'info' },
  PARTIALLY_PAID: { label: 'Partial', color: 'warning' },
  PAID: { label: 'Paid', color: 'success' },
  REFUNDED: { label: 'Refunded', color: 'error' },
  VOID: { label: 'Void', color: 'error' },
};

const PAYMENT_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'MOBILE_WALLET', 'OTHER'];

const money = (value: number) =>
  `Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value) || 0)}`;
const personLabel = (person: InvoicePerson) => [person.firstName, person.lastName].filter(Boolean).join(' ').trim();

/* ── Payment History Dialog ── */
function PaymentHistoryDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }): React.JSX.Element {
  const { data: payments = [], isLoading, isError } = useQuery<Payment[]>({
    queryKey: ['invoice-payments', invoice.id],
    queryFn: () => window.clinic.invoices.payments(invoice.id),
  });
  return (
    <Dialog open fullWidth maxWidth="xs" onClose={onClose} PaperProps={dialogPaperProps}>
      <FormDialogTitle title={`Payment History — ${invoice.invoiceNumber}`} subtitle="All payments recorded for this invoice." />
      <DialogContent sx={{ ...dialogContentSx, p: 0, px: 0, py: 0 }}>
        <Box sx={{ px: 3, py: 1.5, bgcolor: 'background.default', display: 'flex', gap: 3 }}>
          <Typography variant="body2" color="text.secondary">Total: <strong>{money(invoice.total)}</strong></Typography>
          <Typography variant="body2" color="text.secondary">Paid: <strong>{money(Number(invoice.amountPaid))}</strong></Typography>
          <Typography variant="body2" color="text.secondary">Remaining: <strong>{money(invoice.total - Number(invoice.amountPaid))}</strong></Typography>
        </Box>
        <Divider />
        {isLoading ? (
          <Stack spacing={1.2} sx={{ p: 2 }}>
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} variant="rounded" height={48} />
            ))}
          </Stack>
        ) : isError ? (
          <Alert severity="error" sx={{ m: 2 }}>Unable to load payment history.</Alert>
        ) : payments.length === 0 ? (
          <Typography sx={{ p: 3 }} color="text.secondary">No payments recorded.</Typography>
        ) : (
          <Stack divider={<Divider />}>
            {payments.map((p) => (
              <Box key={p.id} sx={{ px: 3, py: 1.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Box>
                  <Typography fontWeight={700} fontSize={14} color={Number(p.amount) < 0 ? 'error.main' : undefined}>
                    {money(Number(p.amount))}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {p.method.replace('_', ' ')} · {new Date(p.paidAt).toLocaleString()}
                  </Typography>
                  {(p.reference || p.notes) && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {p.notes || `Ref: ${p.reference}`}
                    </Typography>
                  )}
                </Box>
                <Chip
                  label={Number(p.amount) < 0 ? 'Refund' : p.method.replace('_', ' ')}
                  size="small"
                  color={Number(p.amount) < 0 ? 'error' : 'default'}
                  sx={{ fontSize: 11 }}
                />
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} sx={dialogCancelBtnSx}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/* ── Void Confirm Dialog ── */
export function VoidDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => invoicesService.void(invoice.id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      await qc.invalidateQueries({ queryKey: ['invoice', invoice.id] });
      onClose();
    },
    meta: { toast: 'Invoice voided', errorToast: 'Failed to void invoice.' },
  });
  return (
    <ConfirmDialog
      open
      title="Void invoice?"
      message={<>Void <strong>{invoice.invoiceNumber}</strong>?</>}
      confirmLabel="Void Invoice"
      loading={mutation.isPending}
      error={mutation.isError ? <Alert severity="error" sx={{ mt: 2 }}>Failed to void invoice.</Alert> : undefined}
      onConfirm={() => mutation.mutate()}
      onClose={onClose}
    />
  );
}

/* ── Delete Confirm Dialog ── */
export function DeleteInvoiceDialog({
  invoice,
  onClose,
  onDeleted,
}: {
  invoice: Invoice;
  onClose: () => void;
  onDeleted?: () => void;
}): React.JSX.Element {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => invoicesService.delete(invoice.id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      onClose();
      onDeleted?.();
    },
    meta: { toast: 'Invoice deleted', errorToast: 'Failed to delete invoice.' },
  });
  return (
    <ConfirmDialog
      open
      title="Delete invoice?"
      message={
        <>
          Delete <strong>{invoice.invoiceNumber}</strong> for{' '}
          <strong>{personLabel(invoice.patient)}</strong>?
        </>
      }
      confirmLabel="Delete"
      loading={mutation.isPending}
      error={mutation.isError ? <Alert severity="error" sx={{ mt: 2 }}>Failed to delete invoice.</Alert> : undefined}
      onConfirm={() => mutation.mutate()}
      onClose={onClose}
    />
  );
}

/* ── Payment Dialog ── */
export function PaymentDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }): React.JSX.Element {
  const queryClient = useQueryClient();
  const paid = Number(invoice.amountPaid ?? 0);
  const remaining = Math.max(0, Math.round((Number(invoice.total) - paid) * 100) / 100);
  const form = useForm({ mode: 'onChange', defaultValues: { amount: remaining, method: 'CASH', reference: '' } });
  const amountError = form.formState.errors.amount?.message;
  const mutation = useMutation({
    mutationFn: (v: { amount: number; method: string; reference: string }) =>
      invoicesService.addPayment(invoice.id, v.amount, v.method, v.reference || undefined),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
      await queryClient.invalidateQueries({ queryKey: ['invoice', invoice.id] });
      await queryClient.invalidateQueries({ queryKey: ['invoice-payments', invoice.id] });
      await queryClient.invalidateQueries({ queryKey: ['patient-ledger'] });
      onClose();
    },
    meta: { toast: 'Payment recorded', errorToast: 'Failed to record payment.' },
  });
  return (
    <Dialog open fullWidth maxWidth="xs" onClose={() => !mutation.isPending && onClose()} PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<PaymentOutlinedIcon />} title={`Record Payment — ${invoice.invoiceNumber}`} subtitle="Add a payment against this invoice." />
      <Box component="form" onSubmit={form.handleSubmit((v) => mutation.mutate(v))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.isError && <Alert severity="error">{errorText((mutation.error as Error)?.message || 'Failed to record payment.')}</Alert>}
            <AmountSummary
              rows={[['Total', Number(invoice.total)], ['Paid', paid]]}
              total={['Remaining', remaining]}
            />
            <TextField label="Amount" type="number" fullWidth
              error={Boolean(amountError)}
              helperText={amountError}
              slotProps={{
                htmlInput: { min: 0, step: 'any' },
                input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> },
              }}
              {...form.register('amount', {
                valueAsNumber: true,
                validate: (v) => !(v > 0) ? 'Enter an amount above 0.' : v > remaining ? `Only ${money(remaining)} is due.` : true,
              })} />
            <TextField select label="Payment Method" fullWidth defaultValue="CASH"
              {...form.register('method')}>
              {PAYMENT_METHODS.map((m) => (
                <MenuItem key={m} value={m}>{m.replace('_', ' ')}</MenuItem>
              ))}
            </TextField>
            <TextField label="Reference (optional)" fullWidth {...form.register('reference')} />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending} disabled={Boolean(amountError)}>
            Record Payment
          </SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/* ── Refund Dialog ── */
export function RefundDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }): React.JSX.Element {
  const queryClient = useQueryClient();
  const maxRefund = Math.max(0, Number(invoice.amountPaid ?? 0));
  const form = useForm<{ amount: number | ''; method: string; reason: string }>({
    mode: 'onChange',
    defaultValues: { amount: '', method: 'CASH', reason: '' },
  });
  const amountError = form.formState.errors.amount?.message;
  const mutation = useMutation({
    mutationFn: (v: { amount: number | ''; method: string; reason: string }) =>
      invoicesService.refund(invoice.id, Number(v.amount), v.method, v.reason || undefined),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
      await queryClient.invalidateQueries({ queryKey: ['invoice', invoice.id] });
      await queryClient.invalidateQueries({ queryKey: ['invoice-payments', invoice.id] });
      await queryClient.invalidateQueries({ queryKey: ['patient-ledger'] });
      onClose();
    },
    meta: { toast: 'Refund recorded', errorToast: 'Failed to record refund.' },
  });
  return (
    <Dialog open fullWidth maxWidth="xs" onClose={() => !mutation.isPending && onClose()} PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<UndoOutlinedIcon />} title={`Refund — ${invoice.invoiceNumber}`} subtitle="Return money already collected on this invoice." />
      <Box component="form" onSubmit={form.handleSubmit((v) => mutation.mutate(v))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.isError && (
              <Alert severity="error">{errorText((mutation.error as Error)?.message || 'Failed to record refund.')}</Alert>
            )}
            <AmountSummary rows={[['Total', Number(invoice.total)]]} total={['Can be refunded', maxRefund]} />
            <TextField label="Refund amount" type="number" fullWidth autoFocus
              error={Boolean(amountError)}
              helperText={amountError}
              slotProps={{
                htmlInput: { min: 0, step: 'any' },
                input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> },
              }}
              {...form.register('amount', {
                valueAsNumber: true,
                validate: (v) => !(Number(v) > 0) ? 'Enter an amount above 0.' : Number(v) > maxRefund ? `Only ${money(maxRefund)} can be refunded.` : true,
              })} />
            <TextField select label="Refund method" fullWidth defaultValue="CASH"
              {...form.register('method')}>
              {PAYMENT_METHODS.map((m) => (
                <MenuItem key={m} value={m}>{m.replace('_', ' ')}</MenuItem>
              ))}
            </TextField>
            <TextField label="Reason (optional)" fullWidth {...form.register('reason')} />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending} disabled={!form.formState.isValid}>
            Record Refund
          </SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/* ── Create Invoice Dialog ── */
const itemSchema = z.object({
  description: z.string().trim().min(1, 'Required'),
  quantity: z.number({ error: 'Required' }).min(1, 'Min 1'),
  unitPrice: z.number({ error: 'Required' }).min(0, 'Min 0'),
});
const schema = z.object({
  patientId: z.string().min(1, 'Select a patient.'),
  discount: z.number({ error: 'Enter 0 for no discount.' }).min(0, 'Cannot be less than 0.'),
  notes: z.string(),
  items: z.array(itemSchema).min(1, 'Add at least one item.'),
});
type FormValues = z.infer<typeof schema>;
const defaults: FormValues = { patientId: '', discount: 0, notes: '', items: [] };

/** Not wider: the chat button in the corner would cover the save button. */
const invoicePaperProps = { sx: { ...dialogPaperProps.sx, maxWidth: 1080 } };
/** The tinted strips, as the pharmacy POS has. */
const invoiceBandSx = { px: 2, py: 1.5, bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.02) };

export function InvoiceDialog({
  open,
  onClose,
  onCreated,
  onUpdated,
  initialValues,
  tokenId,
  invoice,
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (invoice: Invoice) => void;
  onUpdated?: (invoice: Invoice) => void;
  initialValues?: Partial<FormValues>;
  /** When set, invoice create links & dispenses the pharmacy Rx. */
  tokenId?: string | null;
  /** When set, edit an existing invoice instead of creating. */
  invoice?: Invoice | null;
}): React.JSX.Element {
  const isEdit = Boolean(invoice);
  const client = useQueryClient();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults });
  const fields = useFieldArray({ control: form.control, name: 'items' });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) =>
      invoicesService.create({
        ...values,
        tokenId: tokenId || undefined,
      } as InvoiceInput),
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ['invoices'] });
      onClose();
      onCreated?.(created as Invoice);
    },
    meta: { toast: 'Invoice created', errorToast: 'Unable to create the invoice.' },
  });

  const updateMutation = useMutation({
    mutationFn: (values: FormValues) =>
      invoicesService.update(invoice!.id, {
        discount: values.discount,
        notes: values.notes || null,
        items: values.items,
      } as InvoiceUpdateInput),
    onSuccess: async (updated) => {
      await client.invalidateQueries({ queryKey: ['invoices'] });
      await client.invalidateQueries({ queryKey: ['invoice', invoice!.id] });
      onClose();
      onUpdated?.(updated as Invoice);
    },
    meta: { toast: 'Invoice updated', errorToast: 'Unable to update the invoice.' },
  });


  useEffect(() => {
    if (!open) return;
    if (invoice) {
      form.reset({
        patientId: invoice.patient.id,
        discount: Number(invoice.discount) || 0,
        notes: invoice.notes ?? '',
        items: invoice.items.length > 0
          ? invoice.items.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
          }))
          : defaults.items,
      });
      return;
    }
    form.reset({
      ...defaults,
      ...initialValues,
      items:
        initialValues?.items && initialValues.items.length > 0
          ? initialValues.items
          : defaults.items,
    });
  }, [form, open, initialValues, invoice]);

  const items = form.watch('items');
  const discount = form.watch('discount');
  const subtotal = items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0);
  const total = Math.max(0, subtotal - (Number(discount) || 0));
  const errors = form.formState.errors;
  const noItems = errors.items?.root?.message ?? errors.items?.message;
  /** The same item again is one more of it. A typed name has no price yet: the cursor goes there. */
  function addItem(description: string, price: number | null): void {
    const same = items.findIndex((i) => i.description === description);
    if (same >= 0) {
      form.setValue(`items.${same}.quantity`, (Number(items[same].quantity) || 0) + 1, { shouldValidate: form.formState.isSubmitted });
      return;
    }
    fields.append(
      { description, quantity: 1, unitPrice: price ?? 0 },
      price === null ? { focusName: `items.${items.length}.unitPrice` } : { shouldFocus: false },
    );
  }
  const mutation = isEdit ? updateMutation : createMutation;

  return (
    <Dialog fullWidth maxWidth={false} open={open} onClose={onClose} PaperProps={invoicePaperProps} {...telInputDialogProps}>
      <FormDialogTitle
        icon={<ReceiptLongOutlinedIcon />}
        title={isEdit ? `Edit Invoice — ${invoice?.invoiceNumber ?? ''}` : 'Create Invoice'}
        subtitle={isEdit ? 'Update medicines and adjust the bill total.' : 'Bill a patient for medicines and services.'}
      />
      <Box component="form" onSubmit={form.handleSubmit((values) => mutation.mutate(values))} sx={dialogFormSx}>
        <DialogContent sx={{ p: 0, flex: '1 1 auto', minHeight: 0, overflowY: { xs: 'auto', md: 'hidden' }, display: 'flex', flexDirection: 'column' }}>
          {mutation.isError && (
            <Alert severity="error" sx={{ m: 2, mb: 0, flexShrink: 0 }}>
              {mutation.error instanceof Error ? mutation.error.message : `Unable to ${isEdit ? 'update' : 'create'} the invoice.`}
            </Alert>
          )}
          {/* Items beside the bill, as in the pharmacy POS: a long list scrolls and the total stays. */}
          <Box
            sx={{
              display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 280px', lg: 'minmax(0, 1fr) 340px' },
              gridTemplateRows: { md: 'minmax(0, 1fr)' }, flex: { md: '1 1 480px' }, minHeight: { md: 0 },
            }}
          >
            <Stack sx={{ minHeight: 0, minWidth: 0, borderRight: { md: '1px solid' }, borderRightColor: { md: 'divider' } }}>
              <Box sx={{ ...invoiceBandSx, borderBottom: '1px solid', borderBottomColor: 'divider' }}>
                <ItemSearch error={Boolean(noItems)} onPick={addItem} />
              </Box>
              <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 2, py: 1 }}>
                <InvoiceItemsTable
                  lines={fields.fields.map((f, i) => ({ ...f, ...items[i], key: f.id }))}
                  error={noItems}
                  errorOf={(i) => ({ quantity: errors.items?.[i]?.quantity?.message, unitPrice: errors.items?.[i]?.unitPrice?.message })}
                  priceProps={(i) => form.register(`items.${i}.unitPrice`, { valueAsNumber: true })}
                  onQuantity={(i, q) => form.setValue(`items.${i}.quantity`, q, { shouldValidate: form.formState.isSubmitted })}
                  onRemove={(i) => fields.remove(i)}
                />
              </Box>
              {items.length > 0 && (
                <Stack direction="row" justifyContent="space-between" sx={{ ...invoiceBandSx, borderTop: '1px solid', borderTopColor: 'divider' }}>
                  <Typography fontSize={13} fontWeight={600} color="text.secondary">
                    {items.length} {items.length === 1 ? 'item' : 'items'}
                  </Typography>
                  <Typography fontSize={13.5} fontWeight={700}>{money(subtotal)}</Typography>
                </Stack>
              )}
            </Stack>

            <Box sx={{ minHeight: 0, overflowY: { md: 'auto' }, borderTop: { xs: '1px solid', md: 'none' }, borderTopColor: { xs: 'divider' } }}>
              <Box sx={{ p: 2 }}>
                {isEdit ? (
                  <TextField fullWidth label="Patient" value={personLabel(invoice!.patient)} disabled />
                ) : (
                  <PatientAutocomplete
                    label="Patient"
                    value={form.watch('patientId')}
                    onChange={(id) => form.setValue('patientId', id, { shouldValidate: true })}
                    error={Boolean(errors.patientId)}
                    helperText={errors.patientId?.message}
                  />
                )}
              </Box>
              <Stack spacing={1} sx={{ ...invoiceBandSx, py: 2, borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography fontSize={13.5} color="text.secondary">Subtotal</Typography>
                  <Typography fontSize={13.5} fontWeight={600}>{money(subtotal)}</Typography>
                </Stack>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography fontSize={13.5} color="text.secondary">Discount</Typography>
                  <TextField
                    size="small" type="number" error={Boolean(errors.discount)} sx={{ width: 120, '& input': { textAlign: 'right' } }}
                    slotProps={{ htmlInput: { min: 0, step: 'any', 'aria-label': 'Discount' } }} {...form.register('discount', { valueAsNumber: true })}
                  />
                </Stack>
                {errors.discount && <Typography fontSize={12} color="error.main" textAlign="right">{errors.discount.message}</Typography>}
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ pt: 0.5 }}>
                  <Typography fontSize={15} fontWeight={700}>Total</Typography>
                  <Typography fontSize={26} fontWeight={800} color="primary.main" sx={{ lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{money(total)}</Typography>
                </Stack>
              </Stack>
              <Box sx={{ p: 2 }}>
                <TextField fullWidth label="Notes" {...form.register('notes')} />
              </Box>
            </Box>
          </Box>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending}>
            {isEdit ? 'Save changes' : 'Create invoice'}
          </SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/* ── Invoices Page ── */
/** `collectOnly`: the pharmacy's Bills page. View, print, return, and collect old balances. */
export function InvoicesPage({ collectOnly = false }: { collectOnly?: boolean }): React.JSX.Element {
  const theme = useTheme();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canEdit = !isAdmin && !collectOnly;
  const detailBase = collectOnly ? '/pharmacy/bills' : '/billing';
  const [open, setOpen] = useState(false);
  const [paymentInvoice, setPaymentInvoice] = useState<Invoice | undefined>();
  const [refundInvoice, setRefundInvoice] = useState<Invoice | undefined>();
  const [returnInvoice, setReturnInvoice] = useState<Invoice | undefined>();
  const [historyInvoice, setHistoryInvoice] = useState<Invoice | undefined>();
  const [voidInvoice, setVoidInvoice] = useState<Invoice | undefined>();
  const [deleteInvoice, setDeleteInvoice] = useState<Invoice | undefined>();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [activeMenuInvoice, setActiveMenuInvoice] = useState<Invoice | null>(null);
  const closeMenuTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleMenuOpen = (anchor: HTMLElement, invoice: Invoice) => {
    if (closeMenuTimeoutRef.current) {
      clearTimeout(closeMenuTimeoutRef.current);
      closeMenuTimeoutRef.current = null;
    }
    setMenuAnchor(anchor);
    setActiveMenuInvoice(invoice);
  };

  const handleMenuClose = () => {
    if (closeMenuTimeoutRef.current) {
      clearTimeout(closeMenuTimeoutRef.current);
    }
    closeMenuTimeoutRef.current = setTimeout(() => {
      setMenuAnchor(null);
      setActiveMenuInvoice(null);
    }, 200);
  };

  const handleMenuCloseImmediate = () => {
    if (closeMenuTimeoutRef.current) {
      clearTimeout(closeMenuTimeoutRef.current);
      closeMenuTimeoutRef.current = null;
    }
    setMenuAnchor(null);
    setActiveMenuInvoice(null);
  };

  useEffect(() => {
    return () => {
      if (closeMenuTimeoutRef.current) {
        clearTimeout(closeMenuTimeoutRef.current);
      }
    };
  }, []);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const [rowsPerPage] = useState(10);
  const [isPageChanging, setIsPageChanging] = useState(false);
  const handlePageChange = (newPage: number) => {
    setIsPageChanging(true);
    setPage(newPage);
    setTimeout(() => setIsPageChanging(false), 250);
  };
  const invoices = useQuery({
    // The pharmacy makes too many bills for one list, so there the database does the search.
    queryKey: collectOnly ? ['invoices', 'bills', debouncedSearch] : ['invoices'],
    queryFn: collectOnly
      ? async () => (await pharmacyCall('bills.list', { search: debouncedSearch })) as Invoice[]
      : invoicesService.list,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  async function handlePrintInvoice(invoice: Invoice): Promise<void> {
    setPrintingId(invoice.id);
    setPrintError(null);
    try {
      await Promise.race([
        printInvoiceReceipt(invoice),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Print request timed out')), 6000)),
      ]);
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : 'Print failed');
    } finally {
      setPrintingId(null);
    }
  }

  const filtered = (invoices.data ?? []).filter((inv) => {
    if (statusFilter !== 'ALL' && inv.status !== statusFilter) return false;
    if (!debouncedSearch || collectOnly) return true;
    const q = debouncedSearch.toLowerCase();
    return (
      inv.invoiceNumber.toLowerCase().includes(q) ||
      personLabel(inv.patient).toLowerCase().includes(q)
    );
  });
  const paginated = filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  return (
    <>
      <TablePageShell
        title={collectOnly ? 'Bills & Returns' : 'Invoices'}
        subtitle={collectOnly ? 'View and print bills, take back medicines, and collect old balances.' : 'Create itemized invoices and track payments.'}
        action={
          canEdit && <Button onClick={() => setOpen(true)} startIcon={<AddOutlinedIcon />} variant="contained" sx={{ borderRadius: 2, fontWeight: 600 }}>Create invoice</Button>
        }
        toolbar={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flex: 1, minWidth: 0 }}>
            <SearchField
              value={search}
              onChange={(v) => { setSearch(v); setPage(0); }}
              placeholder={collectOnly ? 'Search bill, patient or phone' : 'Search invoice or patient...'}
              sx={{ flex: 1, maxWidth: 360, '& .MuiOutlinedInput-root': { borderRadius: 0.5 } }}
            />
            <FormControl size="small" sx={{ minWidth: 160, flexShrink: 0 }}>
              <InputLabel>Status</InputLabel>
              <Select
                label="Status"
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
                sx={{
                  borderRadius: 0.5,
                  fontSize: 13.5,
                  fontWeight: 500,
                  bgcolor: 'background.paper',
                  '& .MuiOutlinedInput-notchedOutline': { borderRadius: 0.5 },
                }}
              >
                <MenuItem value="ALL">All statuses</MenuItem>
                <MenuItem value="DRAFT">Draft</MenuItem>
                <MenuItem value="ISSUED">Issued</MenuItem>
                <MenuItem value="PARTIALLY_PAID">Partial</MenuItem>
                <MenuItem value="PAID">Paid</MenuItem>
                <MenuItem value="REFUNDED">Refunded</MenuItem>
                <MenuItem value="VOID">Void</MenuItem>
              </Select>
            </FormControl>
          </Box>
        }
        pager={
          filtered.length > rowsPerPage ? (
            <TablePager page={page} rowsPerPage={rowsPerPage} total={filtered.length} onPageChange={handlePageChange} />
          ) : undefined
        }
        error={invoices.isError && <Alert severity="error" sx={{ mx: 2, mb: 1 }}>Unable to load invoices.</Alert>}
        fetching={(invoices.isFetching && !invoices.isLoading) || isPageChanging}
      >
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Invoice</TableCell>
            <TableCell>Patient</TableCell>
            <TableCell>Created</TableCell>
            <TableCell>Status</TableCell>
            <TableCell align="right">Total</TableCell>
            <TableCell align="right">Paid</TableCell>
            <TableCell align="right" sx={{ width: 64, pr: 2, whiteSpace: 'nowrap' }}>Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {invoices.isLoading ? (
            <TableRowsSkeleton cols={7} />
          ) : filtered.length === 0 ? (
            <TableRow><TableCell colSpan={7} sx={{ py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>No invoices created.</TableCell></TableRow>
          ) : (
            paginated.map((invoice) => {
              const cfg = statusConfig[invoice.status] ?? { label: invoice.status, color: 'default' as const };
              return (
                <TableRow
                  key={invoice.id}
                  sx={{ ...tableSx.row, cursor: 'pointer' }}
                  onClick={() => navigate(`${detailBase}/${invoice.id}`)}
                >
                  <TableCell><Typography fontSize={13.5} fontWeight={600}>{invoice.invoiceNumber}</Typography></TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                      <Avatar sx={{ width: 34, height: 34, fontSize: 13, fontWeight: 700, bgcolor: 'primary.main' }}>
                        {invoice.patient.firstName[0]}{invoice.patient.lastName?.[0] ?? ''}
                      </Avatar>
                      <Box>
                        <Typography fontSize={13.5} fontWeight={600}>{personLabel(invoice.patient)}</Typography>
                        <Typography fontSize={11.5} color="text.secondary">
                          {invoice.patient.phone?.trim() || '—'}
                        </Typography>
                      </Box>
                    </Box>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1.25, whiteSpace: 'nowrap' }}>
                      <Avatar
                        sx={{
                          width: 28,
                          height: 28,
                          bgcolor: alpha(theme.palette.info.main, 0.1),
                          color: 'info.main',
                          flexShrink: 0,
                        }}
                      >
                        <CalendarMonthOutlinedIcon sx={{ fontSize: 16 }} />
                      </Avatar>
                      <Typography fontSize={13} fontWeight={500} color="text.primary" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {formatTableDate(invoice.createdAt)}
                      </Typography>
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Chip label={cfg.label} color={cfg.color} size="small" sx={chipSx} />
                    {invoice.pharmacyBill && invoice.status === 'PAID' && invoice.items.some((i) => i.quantity < 0) && (
                      <Typography fontSize={11.5} color="text.secondary">Part returned</Typography>
                    )}
                  </TableCell>
                  <TableCell align="right"><Typography fontSize={13.5} fontWeight={700}>{money(invoice.total)}</Typography></TableCell>
                  <TableCell align="right">{money(Number(invoice.amountPaid ?? 0))}</TableCell>
                  <TableCell align="right" onClick={(e) => e.stopPropagation()} sx={{ width: 64, pr: 2 }}>
                    <IconButton
                      size="small"
                      sx={{
                        ...actionBtnSx,
                        border: '1px solid',
                        borderColor: activeMenuInvoice?.id === invoice.id ? 'primary.main' : 'divider',
                        bgcolor: activeMenuInvoice?.id === invoice.id ? alpha(theme.palette.primary.main, 0.12) : 'transparent',
                        '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.08), borderColor: 'primary.main' },
                      }}
                      onMouseEnter={(e) => handleMenuOpen(e.currentTarget, invoice)}
                      onMouseLeave={handleMenuClose}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMenuOpen(e.currentTarget, invoice);
                      }}
                    >
                      <MoreVertOutlinedIcon sx={{ fontSize: 18 }} />
                    </IconButton>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </TablePageShell>

      {/* Floating Action Popover (Right to Left) */}
      <Popover
        open={Boolean(menuAnchor && activeMenuInvoice)}
        anchorEl={menuAnchor}
        onClose={handleMenuCloseImmediate}
        disableRestoreFocus
        disableScrollLock
        sx={{ pointerEvents: 'none' }}
        anchorOrigin={{ vertical: 'center', horizontal: -8 }}
        transformOrigin={{ vertical: 'center', horizontal: 'right' }}
        slotProps={{
          paper: {
            onMouseEnter: () => {
              if (closeMenuTimeoutRef.current) {
                clearTimeout(closeMenuTimeoutRef.current);
                closeMenuTimeoutRef.current = null;
              }
            },
            onMouseLeave: handleMenuClose,
            sx: {
              pointerEvents: 'auto',
              width: 'max-content',
              maxWidth: 'none',
              borderRadius: '8px',
              boxShadow: (t) => t.palette.mode === 'dark'
                ? '0 10px 30px rgba(0,0,0,0.6)'
                : '0 8px 24px rgba(0,0,0,0.12)',
              border: '1px solid',
              borderColor: 'divider',
              borderLeft: '4px solid',
              borderLeftColor: 'primary.main',
              p: 0.5,
              px: 0.75,
              display: 'flex',
              alignItems: 'center',
              bgcolor: 'background.paper',
              position: 'relative',
              overflow: 'visible',
              '&::before': {
                content: '""',
                position: 'absolute',
                top: -8,
                bottom: -8,
                right: -16,
                width: 24,
                pointerEvents: 'auto',
              },
              '&::after': {
                content: '""',
                position: 'absolute',
                top: '50%',
                right: -5,
                transform: 'translateY(-50%) rotate(45deg)',
                width: 8,
                height: 8,
                bgcolor: 'background.paper',
                borderTop: '1px solid',
                borderRight: '1px solid',
                borderColor: 'divider',
                pointerEvents: 'none',
              },
            },
          },
        }}
      >
        {activeMenuInvoice && (() => {
          const invoice = activeMenuInvoice;
          const isVoid = invoice.status === 'VOID';
          const paid = Number(invoice.amountPaid ?? 0);
          const total = Number(invoice.total);
          const balance = Math.max(0, total - paid);
          const canPay = !isAdmin && !isVoid && !invoice.pharmacyBill && invoice.status !== 'PAID' && invoice.status !== 'REFUNDED' && balance > 0;
          const canChange = canEdit && !invoice.pharmacyBill;
          const canRefund = canChange && !isVoid && paid > 0;
          const canReturn = collectOnly && invoice.pharmacyBill && invoice.status !== 'REFUNDED';
          const close = handleMenuCloseImmediate;

          return (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Tooltip title="View details" arrow placement="top">
                <IconButton sx={actionBtnSx} onClick={() => { close(); navigate(`${detailBase}/${invoice.id}`); }}>
                  <VisibilityOutlinedIcon sx={{ fontSize: 17 }} />
                </IconButton>
              </Tooltip>

              {!isAdmin && canPay && (
                <Tooltip title="Record Payment" arrow placement="top">
                  <IconButton sx={{ ...actionBtnSx, color: 'primary.main' }} onClick={() => { close(); setPaymentInvoice(invoice); }}>
                    <PaymentOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}

              {canReturn && (
                <Tooltip title="Return" arrow placement="top">
                  <IconButton sx={actionBtnSx} onClick={() => { close(); setReturnInvoice(invoice); }}>
                    <UndoOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}

              {canRefund && (
                <Tooltip title="Refund" arrow placement="top">
                  <IconButton sx={actionBtnSx} onClick={() => { close(); setRefundInvoice(invoice); }}>
                    <UndoOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}

              <Tooltip title="Payment History" arrow placement="top">
                <IconButton sx={actionBtnSx} onClick={() => { close(); setHistoryInvoice(invoice); }}>
                  <HistoryOutlinedIcon sx={{ fontSize: 17 }} />
                </IconButton>
              </Tooltip>

              <Tooltip title="Print invoice" arrow placement="top">
                <span>
                  <IconButton
                    sx={actionBtnSx}
                    loading={printingId === invoice.id}
                    disabled={printingId === invoice.id}
                    onClick={() => { close(); void handlePrintInvoice(invoice); }}
                  >
                    <PrintOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </span>
              </Tooltip>

              {canChange && invoice.status !== 'VOID' && invoice.status !== 'PAID' && invoice.status !== 'REFUNDED' && (
                <Tooltip title="Void Invoice" arrow placement="top">
                  <IconButton sx={{ ...actionBtnSx, color: 'warning.main' }} onClick={() => { close(); setVoidInvoice(invoice); }}>
                    <BlockOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}

              {canChange && (
                <>
                  <Divider orientation="vertical" flexItem sx={{ my: 0.5, mx: 0.5 }} />
                  <Tooltip title="Delete invoice" arrow placement="top">
                    <IconButton
                      sx={{
                        ...actionBtnSx,
                        color: 'error.main',
                        '&:hover': { bgcolor: alpha(theme.palette.error.main, 0.1) },
                      }}
                      onClick={() => { close(); setDeleteInvoice(invoice); }}
                    >
                      <DeleteOutlineIcon sx={{ fontSize: 17 }} />
                    </IconButton>
                  </Tooltip>
                </>
              )}
            </Stack>
          );
        })()}
      </Popover>
      {open && (
        <InvoiceDialog
          open={open}
          onClose={() => setOpen(false)}
          onCreated={(invoice) => {
            void handlePrintInvoice(invoice);
          }}
        />
      )}
      {paymentInvoice && <PaymentDialog invoice={paymentInvoice} onClose={() => setPaymentInvoice(undefined)} />}
      {returnInvoice && <ReturnDialog invoice={returnInvoice} onClose={() => setReturnInvoice(undefined)} />}
      {refundInvoice && <RefundDialog invoice={refundInvoice} onClose={() => setRefundInvoice(undefined)} />}
      {historyInvoice && <PaymentHistoryDialog invoice={historyInvoice} onClose={() => setHistoryInvoice(undefined)} />}
      {voidInvoice && <VoidDialog invoice={voidInvoice} onClose={() => setVoidInvoice(undefined)} />}
      {deleteInvoice && <DeleteInvoiceDialog invoice={deleteInvoice} onClose={() => setDeleteInvoice(undefined)} />}
      <Snackbar
        open={Boolean(printError)}
        autoHideDuration={5000}
        onClose={() => setPrintError(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="error" onClose={() => setPrintError(null)} variant="filled">
          {printError}
        </Alert>
      </Snackbar>
    </>
  );
}
