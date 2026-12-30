import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup,
  Typography, type Theme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AccountBalanceOutlinedIcon from '@mui/icons-material/AccountBalanceOutlined';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import PhoneAndroidOutlinedIcon from '@mui/icons-material/PhoneAndroidOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { ConfirmDialog, SubmitButton, dialogPaperProps } from '@/components/DialogUI';
import { PatientAutocomplete } from '@/components/PatientAutocomplete';
import { chipSx, softCardSx } from '@/components/TableUI';
import PauseOutlinedIcon from '@mui/icons-material/PauseOutlined';
import { useAuth } from '@/features/auth/AuthContext';
import { invoicesService } from '@/services/invoices.service';
import { printInvoiceReceipt } from '@/utils/printInvoiceReceipt';
import {
  PAYMENT_METHODS, roundMoney, type PosProduct, type PrescriptionItem, type SaleShortage,
} from '@shared/pharmacy';
import { money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { FormNumber, FormText } from './FormFields';
import { HeldBills } from './HeldBills';
import { NumberField } from './PharmacyFields';
import { RowAction } from './PharmacyTable';
import { PosCart, ProductSearch } from './PosCart';
import { SavedDialog, ShortageDialog, type SavedBill } from './PosDialogs';
import { useHeldBills, hasControlled,
  billOf, draftFromPrescription, medicineLine, newDraft, serviceLine, useDraft, type CartLine, type Draft,
} from './posDraft';
import { PrescriptionTable } from './PrescriptionTable';
import { useScanner } from './useScanner';

const METHOD_ICON: Record<(typeof PAYMENT_METHODS)[number]['value'], React.ReactNode> = {
  CASH: <PaymentsOutlinedIcon />,
  BANK_TRANSFER: <AccountBalanceOutlinedIcon />,
  MOBILE_WALLET: <PhoneAndroidOutlinedIcon />,
  CARD: <CreditCardOutlinedIcon />,
};
/** The tinted strips of a card, as the toolbar and the pager of the tables have. */
const bandSx = { px: 2, py: 1.5, bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.02) };
/** On a low window its middle scrolls and the save button stays. */
const payPanelSx = {
  ...softCardSx,
  overflow: 'hidden',
  display: 'flex',
  flexDirection: 'column',
  // As high as the list beside it.
  minHeight: 0,
} as const;
const methodsSx = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 1,
  '& .MuiToggleButton-root.MuiToggleButton-root': {
    m: 0, gap: 1, py: 0.9, justifyContent: 'flex-start', textTransform: 'none', fontSize: 13, fontWeight: 600,
    border: '1px solid', borderColor: 'divider', borderRadius: 1, color: 'text.secondary',
    '& svg': { fontSize: 18 },
    '&.Mui-selected': {
      color: 'primary.main', borderColor: 'primary.main', bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.1),
    },
  },
};

/** Hidden for now: set to true to bring back the "Service / Lab" button. */
const SHOW_SERVICE_BUTTON: boolean = false;

/** Straight to the receipt printer, without a preview. */
async function printBill(id: string): Promise<void> {
  const invoice = await invoicesService.get(id);
  if (!invoice) throw new Error('The bill could not be opened.');
  await printInvoiceReceipt(invoice, { silent: true });
}

export function PosPage(): React.JSX.Element {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { data: products = [], isSuccess, error: loadError } = usePharmacyQuery('pos.products', undefined);
  const taxRate = 0;
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [draft, setDraft, form] = useDraft(user?.id ?? '', byId, taxRate);
  const { control } = form;
  const { errors } = form.formState;
  const { data: labOrders = [] } = usePharmacyQuery('pos.labOrders', { patientId: draft.patient?.id ?? '' }, Boolean(draft.patient));
  const [short, setShort] = useState<SaleShortage[] | null>(null);
  const [saved, setSaved] = useState<SavedBill | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [held, setHeld] = useHeldBills(user?.id ?? '');
  const [heldAt, setHeldAt] = useState<HTMLElement | null>(null);
  /** A prescription waiting for the answer to "hold the open bill?". */
  const [replacing, setReplacing] = useState<PrescriptionItem | null>(null);

  const patch = (change: Partial<Draft>): void => setDraft(change);
  const patchLine = (key: string, change: Partial<CartLine>): void =>
    setDraft((d) => ({ lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));

  function start(next: Draft): void {
    form.reset(next);
    mutation.reset();
  }
  const started = Boolean(draft.patient) || draft.lines.length > 0;
  /** Puts the open bill aside, if there is one, and shows the next. */
  function holdAndOpen(next: Draft): void {
    const others = held.filter((h) => h.draft.id !== next.id);
    setHeld(started ? [...others, { at: new Date().toISOString(), draft: form.getValues() }] : others);
    start(next);
  }
  function openPrescription(rx: PrescriptionItem): void {
    setChoosing(false);
    const onHold = held.find((h) => h.draft.prescriptionId === rx.prescriptionId);
    if (onHold) holdAndOpen(onHold.draft);
    else if (draft.lines.length > 0 && draft.prescriptionId !== rx.prescriptionId) setReplacing(rx);
    else start(draftFromPrescription(rx, products));
  }

  // Coming from the Prescriptions screen, once the products to match the names with are loaded.
  const fromPage = (location.state as { prescription?: PrescriptionItem } | null)?.prescription;
  useEffect(() => {
    if (!fromPage || !isSuccess) return;
    navigate(location.pathname, { replace: true, state: null });
    openPrescription(fromPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromPage, isSuccess]);

  function addProduct(p: PosProduct): void {
    setDraft((d) => {
      const same = d.lines.find((l) => l.medicineId === p.id && l.size === 1);
      if (!same) return { lines: [...d.lines, medicineLine(p)] };
      const quantity = String((num(same.quantity) || 0) + 1);
      return { lines: d.lines.map((l) => (l.key === same.key ? { ...l, quantity } : l)) };
    });
  }

  const [unknown, setUnknown] = useState('');
  useScanner((code) => {
    // The bill before this one is saved: a scan starts the next.
    if (saved) setSaved(null);
    else if (busy || document.querySelector('.MuiDialog-root')) return;
    const product = products.find((p) => p.barcode === code);
    setUnknown(product ? '' : code);
    if (product) addProduct(product);
  });

  // ── Money ──
  const { priced, subtotal, discount, lineTaxes, itemTax, tax, total, first, second, cash } = billOf(draft, byId, taxRate);
  const received = num(draft.received);
  const change = cash > 0 && received > cash ? roundMoney(received - cash) : 0;

  // Started by the sale itself and not by the dialog, so a bill is never printed twice.
  const printing = useMutation({ mutationFn: printBill, meta: { silent: true } });
  const mutation = useMutation({
    mutationFn: (allowShort: boolean) =>
      pharmacyCall('pos.save', {
        id: draft.id,
        patientId: draft.patient?.id ?? '',
        prescriptionId: draft.prescriptionId,
        discount,
        taxRate,
        itemTax,
        notes: draft.notes,
        doctor: draft.doctor,
        allowShort,
        lines: draft.lines.map((l, i) =>
          l.type === 'SERVICE'
            ? { type: 'SERVICE' as const, name: l.name, labOrderId: l.labOrderId, quantity: num(l.quantity), unitPrice: num(l.price) }
            : { type: 'MEDICINE' as const, medicineId: l.medicineId, unitSize: l.size, quantity: num(l.quantity), unitPrice: priced[i]?.unitPrice ?? 0 },
        ),
        payments: [
          ...(first > 0 ? [{ method: draft.method, amount: first }] : []),
          ...(second > 0 ? [{ method: draft.secondMethod, amount: second }] : []),
        ],
      }),
    onSuccess: (result) => {
      if (!result.ok) {
        setShort(result.short);
        return;
      }
      setShort(null);
      printing.mutate(result.id);
      setSaved({ id: result.id, invoiceNumber: result.invoiceNumber, total, change });
      start(newDraft());
    },
    onError: () => {
      setShort(null);
    },
    // Also after an error: a changed price or a prescription billed elsewhere then shows up.
    onSettled: () =>
      Promise.all(['pharmacy', 'medicines', 'invoices', 'patient-ledger', 'tokens'].map((key) => qc.invalidateQueries({ queryKey: [key] }))),
    meta: { silent: true },
  });

  const confirm = (): void => void form.handleSubmit(() => mutation.mutate(false))();
  const busy = mutation.isPending || choosing || Boolean(short ?? saved ?? replacing ?? heldAt);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'F9' && !(e.ctrlKey && e.key === 'Enter')) return;
      e.preventDefault();
      if (!busy && !e.repeat) confirm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const offered = labOrders.filter((o) => !draft.lines.some((l) => l.labOrderId === o.id));

  return (
    // On a wide window the page itself never scrolls: a long bill scrolls inside its own list.
    <Stack spacing={2} sx={{ pb: { xs: 9, lg: 0 }, flex: { lg: 1 }, minHeight: { lg: 0 } }}>
      <Stack direction="row" alignItems="flex-end" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1.5}>
        <Box>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>Pharmacy POS</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Search medicines, or bill what the doctor prescribed.</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          {started && (
            <>
              <Button color="inherit" startIcon={<RestartAltOutlinedIcon />} disabled={busy} onClick={() => start(newDraft())}>Clear</Button>
              <Button variant="outlined" startIcon={<PauseOutlinedIcon />} disabled={busy} onClick={() => holdAndOpen(newDraft())}>Hold bill</Button>
            </>
          )}
          {held.length > 0 && (
            <Button variant="outlined" color="warning" disabled={mutation.isPending} onClick={(e) => setHeldAt(e.currentTarget)}>On hold ({held.length})</Button>
          )}
          <Button variant="contained" startIcon={<AssignmentOutlinedIcon />} onClick={() => setChoosing(true)}>Doctor&apos;s prescriptions</Button>
        </Stack>
      </Stack>
      {printing.error && !saved && (
        <Alert severity="warning" action={<Button color="inherit" onClick={() => printing.mutate(printing.variables)}>Print again</Button>}>
          The last bill is saved but was not printed: {printing.error.message}
        </Alert>
      )}
      {loadError && <Alert severity="error">{loadError.message}</Alert>}
      {unknown && <Alert severity="warning" onClose={() => setUnknown('')}>No medicine for sale has the barcode {unknown}.</Alert>}

      <Box
        sx={{
          display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 360px' },
          gridTemplateRows: { lg: 'minmax(0, 1fr)' }, flex: { lg: 1 }, minHeight: { lg: 0 },
        }}
      >
        <Paper elevation={0} sx={{ ...softCardSx, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ ...bandSx, borderBottom: '1px solid', borderBottomColor: 'divider' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <ProductSearch scan products={products} onPick={addProduct} label="Scan, or search medicine, company or category" />
            </Box>
            {SHOW_SERVICE_BUTTON && (
              <Button
                variant="outlined" startIcon={<AddOutlinedIcon />} sx={{ whiteSpace: 'nowrap' }}
                onClick={() => patch({ lines: [...draft.lines, serviceLine()] })}
              >
                Service / Lab
              </Button>
            )}
          </Stack>
          {offered.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 2, pt: 1.5 }}>
              <Typography fontSize={13} fontWeight={600} color="text.secondary">Unpaid lab tests:</Typography>
              {offered.map((o) => (
                <Chip
                  key={o.id}
                  size="small"
                  color="info"
                  variant="outlined"
                  icon={<AddOutlinedIcon />}
                  label={`${o.name} · ${money(o.price)} · ${new Date(o.orderedAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}`}
                  onClick={() => patch({ lines: [...draft.lines, serviceLine(o)] })}
                />
              ))}
            </Stack>
          )}
          <Box sx={{ flex: 1, minHeight: 0, px: 2, py: 1.5, display: 'flex', flexDirection: 'column' }}>
            <PosCart
              lines={draft.lines}
              products={byId}
              taxes={lineTaxes}
              errors={errors.lines}
              onChange={patchLine}
              onRemove={(key) => setDraft((d) => ({ lines: d.lines.filter((l) => l.key !== key) }))}
            />
          </Box>
          {draft.lines.length > 0 && (
            <Stack direction="row" justifyContent="space-between" sx={{ ...bandSx, borderTop: '1px solid', borderTopColor: 'divider' }}>
              <Typography fontSize={13} fontWeight={600} color="text.secondary">
                {draft.lines.length} {draft.lines.length === 1 ? 'item' : 'items'}
              </Typography>
              <Typography fontSize={13.5} fontWeight={700}>{money(subtotal)}</Typography>
            </Stack>
          )}
        </Paper>

        <Paper elevation={0} sx={payPanelSx}>
          <Box sx={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
            <Stack spacing={1.5} sx={{ p: 2 }}>
              <PatientAutocomplete
                size="small"
                label="Patient"
                value={draft.patient}
                error={Boolean(errors.patient)}
                helperText={errors.patient?.message}
                // The prescription and lab orders belong to the patient they were written for.
                onChange={(_, patient) =>
                  setDraft((d) =>
                    d.patient?.id === patient?.id
                      ? { patient }
                      : { patient, prescriptionId: null, lines: d.lines.filter((l) => !l.labOrderId) },
                  )
                }
              />
              {draft.prescriptionId && (
                <Chip color="info" size="small" label="From the doctor's prescription" sx={{ ...chipSx, alignSelf: 'flex-start' }} />
              )}
              {hasControlled(draft.lines, byId) && (
                <FormText control={control} name="doctor" size="small" label="Prescribed by (doctor)" required fullWidth />
              )}
            </Stack>

            <Stack spacing={0.75} sx={{ ...bandSx, py: 2, borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider' }}>
              <Row label="Subtotal" value={money(subtotal)} />
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Typography fontSize={13.5} color="text.secondary">Discount</Typography>
                <Stack direction="row" spacing={0.75}>
                  <NumberField
                    size="small"
                    sx={{ width: 96, '& input': { textAlign: 'right' } }} placeholder="0" value={draft.discount} error={Boolean(errors.discount)}
                    slotProps={{ htmlInput: { min: 0, step: 1, 'aria-label': 'Discount' } }}
                    onChange={(e) => patch({ discount: e.target.value })}
                  />
                  <TextField select size="small" value={draft.discountIn} sx={{ width: 76 }} slotProps={{ htmlInput: { 'aria-label': 'Discount in' } }}
                    onChange={(e) => patch({ discountIn: e.target.value as Draft['discountIn'] })}>
                    <MenuItem value="rs">Rs.</MenuItem>
                    <MenuItem value="percent">%</MenuItem>
                  </TextField>
                </Stack>
              </Stack>
              {errors.discount && <Typography fontSize={12} color="error.main" textAlign="right">{errors.discount.message}</Typography>}
              {discount > 0 && draft.discountIn === 'percent' && <Row label="Discount in rupees" value={`− ${money(discount)}`} />}
              {(taxRate > 0 || tax > 0) && (
                <Row
                  label={
                    taxRate > 0 && itemTax > 0 ? `Tax (${taxRate}% + Item)` : taxRate > 0 ? `Tax (${taxRate}%)` : 'Tax'
                  }
                  value={money(tax)}
                />
              )}
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ pt: 0.5 }}>
                <Typography fontSize={15} fontWeight={700}>To pay</Typography>
                <Typography fontSize={26} fontWeight={800} color="primary.main" sx={{ lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{money(total)}</Typography>
              </Stack>
            </Stack>

            <Stack spacing={1.5} sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ minHeight: 32 }}>
                <Typography fontSize={14} fontWeight={700}>Payment</Typography>
                {!draft.secondMethod && (
                  <Button size="small" startIcon={<AddOutlinedIcon />} sx={{ mr: -1 }}
                    onClick={() => patch({ secondMethod: draft.method === 'CASH' ? 'BANK_TRANSFER' : 'CASH' })}>
                    Pay in two ways
                  </Button>
                )}
              </Stack>
              <ToggleButtonGroup
                exclusive value={draft.method} aria-label="Paid by" sx={methodsSx}
                onChange={(_, method: string | null) =>
                  method && patch({ method, ...(method === draft.secondMethod ? { secondMethod: '', secondAmount: '' } : {}) })
                }
              >
                {PAYMENT_METHODS.map((m) => (
                  <ToggleButton key={m.value} value={m.value}>{METHOD_ICON[m.value]}{m.label}</ToggleButton>
                ))}
              </ToggleButtonGroup>
              {draft.secondMethod && (
                <>
                  <Row label={PAYMENT_METHODS.find((m) => m.value === draft.method)?.label ?? ''} value={money(Math.max(0, first))} />
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <FormText control={control} name="secondMethod" select size="small" fullWidth label="And by">
                      {PAYMENT_METHODS.filter((m) => m.value !== draft.method).map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                    </FormText>
                    <FormNumber control={control} name="secondAmount" size="small" money label="Amount" sx={{ minWidth: 120 }} />
                    <RowAction label="Pay in one way" icon={<CloseOutlinedIcon />} onClick={() => patch({ secondMethod: '', secondAmount: '' })} />
                  </Stack>
                </>
              )}
              {cash > 0 && (
                <FormNumber control={control} name="received" size="small" money label="Cash received (optional)" />
              )}
              {change > 0 && (
                <Stack direction="row" justifyContent="space-between" sx={{ px: 1.5, py: 1, borderRadius: 1, color: 'warning.main', bgcolor: (t) => alpha(t.palette.warning.main, 0.1) }}>
                  <Typography fontSize={13.5} fontWeight={600}>Give back</Typography>
                  <Typography fontSize={15} fontWeight={800}>{money(change)}</Typography>
                </Stack>
              )}
              <FormText control={control} name="notes" size="small" label="Notes" />
            </Stack>
          </Box>
          <Stack spacing={1.5} sx={{ ...bandSx, borderTop: '1px solid', borderTopColor: 'divider' }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <SubmitButton
              size="large"
              loading={mutation.isPending}
              title="Confirm order (F9 or Ctrl+Enter)"
              onClick={confirm}
            >
              Confirm order
              <Box component="span" sx={{ ml: 1.25, px: 0.75, borderRadius: '6px', border: '1px solid currentColor', fontSize: 12, fontWeight: 600, lineHeight: 1.6, opacity: 0.8 }}>F9</Box>
            </SubmitButton>
          </Stack>
        </Paper>
      </Box>

      <HeldBills
        anchor={heldAt}
        held={held.map(({ at, draft: d }) => ({
          id: d.id, at, items: d.lines.length, total: billOf(d, byId, taxRate).total,
          name: [d.patient?.firstName, d.patient?.lastName].filter(Boolean).join(' ') || 'No patient yet',
        }))}
        onClose={() => setHeldAt(null)}
        onOpen={(id) => {
          const bill = held.find((h) => h.draft.id === id);
          setHeldAt(null);
          if (bill) holdAndOpen(bill.draft);
        }}
        onRemove={(id) => {
          const left = held.filter((h) => h.draft.id !== id);
          setHeld(left);
          if (left.length === 0) setHeldAt(null);
        }}
      />
      {short && <ShortageDialog short={short} loading={mutation.isPending} onConfirm={() => mutation.mutate(true)} onClose={() => setShort(null)} />}
      {saved && <SavedDialog
        bill={saved} printing={printing.isPending} error={printing.error?.message}
        onPrint={() => printing.mutate(saved.id)} onClose={() => setSaved(null)} />}
      <Dialog open={choosing} onClose={() => setChoosing(false)} fullWidth maxWidth="lg" PaperProps={dialogPaperProps}>
        <DialogContent>
          <PrescriptionTable onBill={openPrescription} onOpenBill={(id) => navigate(`/pharmacy/bills/${id}`)} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(replacing)}
        title="Hold the open bill?"
        message={`The bill on the screen is not finished. Put it on hold and open the prescription of ${replacing?.patientName ?? ''}?`}
        confirmLabel="Hold it"
        cancelLabel="Keep the open bill"
        onConfirm={() => {
          if (replacing) holdAndOpen(draftFromPrescription(replacing, products));
          setReplacing(null);
        }}
        onClose={() => setReplacing(null)}
      />
    </Stack>
  );
}

function Row({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography fontSize={13.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={13.5} fontWeight={600}>{value}</Typography>
    </Stack>
  );
}
