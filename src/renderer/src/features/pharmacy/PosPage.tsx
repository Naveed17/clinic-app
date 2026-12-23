import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { ConfirmDialog, SubmitButton, dialogPaperProps } from '@/components/DialogUI';
import { PatientAutocomplete } from '@/components/PatientAutocomplete';
import { softCardSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import {
  PAYMENT_METHODS, roundMoney, saleTotals, type PosProduct, type PrescriptionItem, type SaleShortage,
} from '@shared/pharmacy';
import { money, num, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { NumberField } from './PharmacyFields';
import { PosCart, ProductSearch } from './PosCart';
import { SavedDialog, ShortageDialog, type SavedBill } from './PosDialogs';
import {
  draftFromPrescription, linePrice, medicineLine, newDraft, serviceLine, useDraft, type CartLine, type Draft,
} from './posDraft';
import { PrescriptionTable } from './PrescriptionTable';

export function PosPage(): React.JSX.Element {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [draft, setDraft] = useDraft(user?.id ?? '');
  const { data: products = [], isSuccess, error: loadError } = usePharmacyQuery('pos.products', undefined);
  const { data: labOrders = [] } = usePharmacyQuery('pos.labOrders', { patientId: draft.patient?.id ?? '' }, Boolean(draft.patient));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const [short, setShort] = useState<SaleShortage[] | null>(null);
  const [saved, setSaved] = useState<SavedBill | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** A prescription waiting for the answer to "replace the open bill?". */
  const [replacing, setReplacing] = useState<PrescriptionItem | null>(null);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const patch = (change: Partial<Draft>): void => setDraft((d) => ({ ...d, ...change }));
  const patchLine = (key: string, change: Partial<CartLine>): void =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));

  function start(next: Draft): void {
    setDraft(next);
    setTried(false);
    setError('');
  }
  function openPrescription(rx: PrescriptionItem): void {
    setChoosing(false);
    if (draft.lines.length > 0 && draft.prescriptionId !== rx.prescriptionId) setReplacing(rx);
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
      if (!same) return { ...d, lines: [...d.lines, medicineLine(p)] };
      const quantity = String((num(same.quantity) || 0) + 1);
      return { ...d, lines: d.lines.map((l) => (l === same ? { ...l, quantity } : l)) };
    });
  }

  // ── Money ──
  const priced = draft.lines.map((l) => ({
    quantity: num(l.quantity) || 0,
    unitPrice: l.type === 'SERVICE' ? num(l.price) || 0 : linePrice(l, byId.get(l.medicineId)),
  }));
  const { subtotal } = saleTotals(priced, 0);
  const typedDiscount = num(draft.discount) || 0;
  const discount = roundMoney(draft.discountIn === 'percent' ? (subtotal * typedDiscount) / 100 : typedDiscount);
  const { total } = saleTotals(priced, discount);
  const second = draft.secondMethod ? roundMoney(num(draft.secondAmount) || 0) : 0;
  const first = roundMoney(total - second);
  const cash = (draft.method === 'CASH' ? first : 0) + (draft.secondMethod === 'CASH' ? second : 0);
  const received = num(draft.received);
  const change = cash > 0 && received > cash ? roundMoney(received - cash) : 0;

  const problem = ((): string => {
    if (!draft.patient) return 'Choose the patient.';
    if (draft.lines.length === 0) return 'Add at least one item.';
    for (const l of draft.lines) {
      if (l.type === 'MEDICINE' && !byId.has(l.medicineId)) return `Choose a product for "${l.name}", or remove the line.`;
      if (l.type === 'SERVICE' && !l.name.trim()) return 'Write the name of the service.';
      if (l.type === 'SERVICE' && !(num(l.price) > 0)) return `${l.name}: enter the price.`;
      if (!(Number.isInteger(num(l.quantity)) && num(l.quantity) > 0)) return `${l.name}: enter the quantity.`;
    }
    if (!(num(draft.discount) >= 0) || discount > subtotal) return 'The discount is not valid.';
    if (draft.secondMethod && !(second > 0 && second < total)) return 'Enter how much is paid the second way.';
    if (cash > 0 && draft.received.trim() && !(received >= cash)) {
      return `${money(roundMoney(cash - (received || 0)))} is still to be paid. The bill is saved only when it is fully paid.`;
    }
    return '';
  })();

  const mutation = useMutation({
    mutationFn: (allowShort: boolean) =>
      pharmacyCall('pos.save', {
        id: draft.id,
        patientId: draft.patient?.id ?? '',
        prescriptionId: draft.prescriptionId,
        discount,
        notes: draft.notes,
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
      setSaved({ id: result.id, invoiceNumber: result.invoiceNumber, total, change });
      start(newDraft());
    },
    onError: (err) => {
      setShort(null);
      setError(err.message);
    },
    // Also after an error: a changed price or a prescription billed elsewhere then shows up.
    onSettled: () =>
      Promise.all(['pharmacy', 'medicines', 'invoices', 'patient-ledger', 'tokens'].map((key) => qc.invalidateQueries({ queryKey: [key] }))),
    meta: { silent: true },
  });

  const offered = labOrders.filter((o) => !draft.lines.some((l) => l.labOrderId === o.id));

  return (
    // Room below, so the chat button does not cover the save button.
    <Stack spacing={2} sx={{ pb: 9 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1.5}>
        <Box>
          <Typography variant="h4" fontWeight={900} sx={{ letterSpacing: '-0.02em' }}>Pharmacy POS</Typography>
          <Typography variant="body2" color="text.secondary">New bill for a patient.</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          {(draft.patient || draft.lines.length > 0) && <Button color="inherit" onClick={() => start(newDraft())}>Clear</Button>}
          <Button variant="outlined" startIcon={<AssignmentOutlinedIcon />} onClick={() => setChoosing(true)}>Prescriptions</Button>
        </Stack>
      </Stack>
      {loadError && <Alert severity="error">{loadError.message}</Alert>}

      <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 380px' } }}>
        <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
          <ProductSearch products={products} onPick={addProduct} label="Search medicine, generic name or company" />
          <Box sx={{ mt: 1.5 }}>
            <PosCart
              lines={draft.lines}
              products={byId}
              tried={tried}
              onChange={patchLine}
              onRemove={(key) => setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.key !== key) }))}
            />
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            <Button startIcon={<AddOutlinedIcon />} onClick={() => patch({ lines: [...draft.lines, serviceLine()] })}>Service / Lab</Button>
            {offered.length > 0 && <Typography variant="body2" color="text.secondary">Unpaid lab tests:</Typography>}
            {offered.map((o) => (
              <Chip
                key={o.id}
                icon={<AddOutlinedIcon />}
                label={`${o.name} · ${money(o.price)} · ${new Date(o.orderedAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}`}
                onClick={() => patch({ lines: [...draft.lines, serviceLine(o)] })}
              />
            ))}
          </Stack>
        </Paper>

        <Paper elevation={0} sx={{ ...softCardSx, p: 2 }}>
          <Stack spacing={2}>
            <PatientAutocomplete
              size="small"
              label="Patient"
              value={draft.patient}
              error={tried && !draft.patient}
              // The prescription and lab orders belong to the patient they were written for.
              onChange={(_, patient) =>
                setDraft((d) =>
                  d.patient?.id === patient?.id
                    ? { ...d, patient }
                    : { ...d, patient, prescriptionId: null, lines: d.lines.filter((l) => !l.labOrderId) },
                )
              }
            />
            {draft.prescriptionId && <Chip color="info" size="small" label="From the doctor's prescription" sx={{ alignSelf: 'flex-start' }} />}

            <Stack direction="row" spacing={1}>
              <NumberField
                sx={{ flex: 1 }} label="Discount" value={draft.discount} error={tried && discount > subtotal}
                onChange={(e) => patch({ discount: e.target.value })}
              />
              <TextField select size="small" value={draft.discountIn} sx={{ width: 90 }} slotProps={{ htmlInput: { 'aria-label': 'Discount in' } }}
                onChange={(e) => patch({ discountIn: e.target.value as Draft['discountIn'] })}>
                <MenuItem value="rs">Rs.</MenuItem>
                <MenuItem value="percent">%</MenuItem>
              </TextField>
            </Stack>

            <Box>
              <Row label="Subtotal" value={money(subtotal)} />
              {discount > 0 && <Row label="Discount" value={`− ${money(discount)}`} />}
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mt: 0.5 }}>
                <Typography fontWeight={800}>To pay</Typography>
                <Typography variant="h5" fontWeight={900}>{money(total)}</Typography>
              </Stack>
            </Box>

            <Stack direction="row" spacing={1}>
              <TextField select size="small" fullWidth label="Paid by" value={draft.method}
                onChange={(e) => patch({ method: e.target.value, ...(e.target.value === draft.secondMethod ? { secondMethod: '', secondAmount: '' } : {}) })}>
                {PAYMENT_METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
              </TextField>
              {draft.secondMethod && <Typography sx={{ alignSelf: 'center', minWidth: 100, textAlign: 'right' }} fontWeight={700}>{money(Math.max(0, first))}</Typography>}
            </Stack>
            {draft.secondMethod ? (
              <Stack direction="row" spacing={1}>
                <TextField select size="small" fullWidth label="And by" value={draft.secondMethod} onChange={(e) => patch({ secondMethod: e.target.value })}>
                  {PAYMENT_METHODS.filter((m) => m.value !== draft.method).map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                </TextField>
                <NumberField money label="Amount" sx={{ minWidth: 130 }} value={draft.secondAmount} onChange={(e) => patch({ secondAmount: e.target.value })} />
                <Button size="small" onClick={() => patch({ secondMethod: '', secondAmount: '' })}>Undo</Button>
              </Stack>
            ) : (
              <Button size="small" sx={{ alignSelf: 'flex-start' }}
                onClick={() => patch({ secondMethod: draft.method === 'CASH' ? 'BANK_TRANSFER' : 'CASH' })}>
                Pay in two ways
              </Button>
            )}
            {cash > 0 && (
              <NumberField
                money label="Cash received" value={draft.received} onChange={(e) => patch({ received: e.target.value })}
                helperText={change > 0 ? `Give back ${money(change)}` : 'Optional, to see the change'}
              />
            )}
            <TextField size="small" label="Notes" value={draft.notes} onChange={(e) => patch({ notes: e.target.value })} />

            {(error || (tried && problem)) && <Alert severity="error">{error || problem}</Alert>}
            <SubmitButton
              size="large"
              loading={mutation.isPending}
              onClick={() => {
                setTried(true);
                setError('');
                if (!problem) mutation.mutate(false);
              }}
            >
              Take {money(Math.max(0, total))} and save
            </SubmitButton>
          </Stack>
        </Paper>
      </Box>

      {short && <ShortageDialog short={short} loading={mutation.isPending} onConfirm={() => mutation.mutate(true)} onClose={() => setShort(null)} />}
      {saved && <SavedDialog bill={saved} onClose={() => setSaved(null)} />}
      <Dialog open={choosing} onClose={() => setChoosing(false)} fullWidth maxWidth="lg" PaperProps={dialogPaperProps}>
        <DialogContent>
          <PrescriptionTable onBill={openPrescription} onOpenBill={(id) => navigate(`/pharmacy/bills/${id}`)} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(replacing)}
        title="Replace the open bill?"
        message={`The bill on the screen is not saved yet. Open the prescription of ${replacing?.patientName ?? ''} instead?`}
        confirmLabel="Replace it"
        cancelLabel="Keep the open bill"
        onConfirm={() => {
          if (replacing) start(draftFromPrescription(replacing, products));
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
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value}</Typography>
    </Stack>
  );
}
