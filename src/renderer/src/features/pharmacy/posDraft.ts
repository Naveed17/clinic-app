import { useEffect, useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { itemTaxes, prescribedQuantity, roundMoney, saleTotals, type PosProduct, type PosServiceOrder, type PrescriptionItem, unitPriceOf } from '@shared/pharmacy';
import type { TokenPerson } from '@/types/token';
import { money, num, readSaved } from './pharmacyApi';
import { isCount, setFields, useZodForm } from './zodForm';

const cartLine = z.object({
  key: z.string(),
  type: z.enum(['MEDICINE', 'SERVICE']),
  /** Empty until a prescribed name is matched to a product. */
  medicineId: z.string(),
  /** Service name, or the name the doctor wrote. */
  name: z.string(),
  size: z.number(),
  quantity: z.string(),
  /** Services only: medicines take the product's price. */
  price: z.string(),
  labOrderId: z.string().nullable(),
  /** A lab order without a price: the counter enters it. */
  askPrice: z.boolean().optional(),
  /** What the doctor wrote about the dose. */
  note: z.string(),
});
export type CartLine = z.infer<typeof cartLine>;

const draftFields = z.object({
  /** Becomes the bill's id, so saving the same draft twice makes one bill. */
  id: z.string(),
  patient: z.custom<TokenPerson | null>().refine(Boolean, 'Choose the patient.'),
  prescriptionId: z.string().nullable(),
  lines: z.array(cartLine),
  discount: z.string(),
  discountIn: z.enum(['rs', 'percent']),
  notes: z.string(),
  /** Who prescribed the controlled medicines. */
  doctor: z.string(),
  method: z.string(),
  /** Second way of paying, when the bill is paid in two parts. */
  secondMethod: z.string(),
  secondAmount: z.string(),
  received: z.string(),
});
export type Draft = z.infer<typeof draftFields>;

/** The money of the open bill: the same sums for the screen and for the checks. */
export function billOf(draft: Draft, products: Map<string, PosProduct>, taxRate: number) {
  const priced = draft.lines.map((l) => ({
    quantity: num(l.quantity) || 0,
    unitPrice: l.type === 'SERVICE' ? num(l.price) || 0 : linePrice(l, products.get(l.medicineId)),
  }));
  const { subtotal } = saleTotals(priced, 0);
  const typed = num(draft.discount) || 0;
  const discount = draft.discountIn === 'percent' ? Math.round(roundMoney((subtotal * typed) / 100)) : roundMoney(typed);
  const { tax: percentTax } = saleTotals(priced, discount, taxRate);
  /** Of each line, in their order. */
  const lineTaxes = itemTaxes(
    draft.lines.map((l) => ({ medicineId: l.type === 'MEDICINE' ? l.medicineId : null, baseQuantity: (num(l.quantity) || 0) * l.size })),
    (id) => {
      const p = products.get(id);
      return p?.taxBatches ?? [{ quantity: 0, unitTax: Number(p?.unitTax ?? 0) }];
    },
  );
  const itemTax = roundMoney(lineTaxes.reduce((sum, t) => sum + t, 0));
  const tax = roundMoney(percentTax + itemTax);
  const total = Math.round(roundMoney(subtotal - discount + tax));
  const second = draft.secondMethod ? roundMoney(num(draft.secondAmount) || 0) : 0;
  const first = roundMoney(total - second);
  const cash = (draft.method === 'CASH' ? first : 0) + (draft.secondMethod === 'CASH' ? second : 0);
  return { priced, subtotal, discount, lineTaxes, itemTax, tax, total, first, second, cash };
}

export const hasControlled = (lines: CartLine[], products: Map<string, PosProduct>): boolean =>
  lines.some((l) => products.get(l.medicineId)?.controlled);

const schemaOf = (products: Map<string, PosProduct>, taxRate: number) =>
  draftFields.superRefine((d, ctx) => {
    const issue = (path: Array<string | number>, message: string): void => ctx.addIssue({ code: 'custom', path, message });
    if (d.lines.length === 0) issue(['lines'], 'Add at least one item.');
    for (const [i, l] of d.lines.entries()) {
      if (l.type === 'MEDICINE' && !products.has(l.medicineId)) issue(['lines', i, 'medicineId'], 'Choose a product, or remove the line.');
      if (l.type === 'SERVICE' && !l.name.trim()) issue(['lines', i, 'name'], 'Write the name of the service.');
      if (l.type === 'SERVICE' && !(num(l.price) > 0)) issue(['lines', i, 'price'], 'Enter the price.');
      if (!isCount(num(l.quantity))) issue(['lines', i, 'quantity'], 'Enter the quantity.');
    }
    if (hasControlled(d.lines, products) && !d.doctor.trim()) issue(['doctor'], 'Enter the doctor who prescribed it.');
    const { subtotal, discount, total, second, cash } = billOf(d, products, taxRate);
    if (!(num(d.discount) >= 0)) issue(['discount'], 'Enter 0 or more.');
    else if (!Number.isInteger(discount)) issue(['discount'], 'Enter whole rupees.');
    else if (discount > subtotal) issue(['discount'], 'More than the bill.');
    if (d.secondMethod && !(second > 0 && second < total)) issue(['secondAmount'], 'Enter a part of the bill.');
    else if (!Number.isInteger(second)) issue(['secondAmount'], 'Enter whole rupees.');
    const received = num(d.received);
    if (cash > 0 && d.received.trim() && !(received >= cash)) {
      issue(['received'], `${money(roundMoney(cash - (received || 0)))} is still to be paid.`);
    }
  });

export const newDraft = (): Draft => ({
  id: crypto.randomUUID(),
  patient: null,
  prescriptionId: null,
  lines: [],
  discount: '',
  discountIn: 'rs',
  notes: '',
  doctor: '',
  method: 'CASH',
  secondMethod: '',
  secondAmount: '',
  received: '',
});

export const medicineLine = (product: PosProduct, more: Partial<CartLine> = {}): CartLine => ({
  key: crypto.randomUUID(),
  type: 'MEDICINE',
  medicineId: product.id,
  name: product.name,
  size: 1,
  quantity: '1',
  price: '',
  labOrderId: null,
  note: '',
  ...more,
});

export const serviceLine = (order?: PosServiceOrder): CartLine => ({
  key: crypto.randomUUID(),
  type: 'SERVICE',
  medicineId: '',
  name: order?.name ?? '',
  size: 1,
  quantity: '1',
  price: order && order.price > 0 ? String(order.price) : '',
  labOrderId: order?.id ?? null,
  askPrice: Boolean(order) && !(Number(order?.price) > 0),
  note: '',
});

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A bill started from the doctor's prescription. Names without a product stay to be chosen. */
export function draftFromPrescription(rx: PrescriptionItem, products: PosProduct[]): Draft {
  const byName = new Map(products.map((p) => [plain(p.name), p]));
  const [firstName = '', ...rest] = rx.patientName.split(' ');
  return {
    ...newDraft(),
    patient: { id: rx.patientId, firstName, lastName: rest.join(' '), mrNumber: rx.patientMrNumber ?? undefined },
    prescriptionId: rx.prescriptionId,
    doctor: rx.doctorName,
    lines: rx.medicines
      .filter((m) => m.name?.trim())
      .map((m) => {
        const product = byName.get(plain(m.name));
        const note = [m.dosage, m.duration, m.instructions].filter((t) => t?.trim()).join(' · ');
        // Tablets can be counted from the dose. A bottle or injection is typed by the counter.
        const counted = product && ['Tablet', 'Capsule'].includes(product.baseUnit);
        const quantity = counted ? prescribedQuantity(m.dosage ?? '', m.duration ?? '') : null;
        const line = { name: m.name.trim(), quantity: quantity ? String(quantity) : '', note };
        return product
          ? medicineLine(product, { ...line, name: product.name })
          : { ...serviceLine(), type: 'MEDICINE' as const, ...line };
      }),
  };
}

export const linePrice = (line: CartLine, product: PosProduct | undefined): number =>
  product ? unitPriceOf(product, line.size) : 0;

/** A bill as an older version may have saved it, with the fields that came later. */
function savedDraft(value: unknown): Draft | null {
  const saved = value as Draft | null;
  if (!saved || !Array.isArray(saved.lines)) return null;
  return { ...newDraft(), ...saved, lines: saved.lines.map((l) => ({ ...l, askPrice: l.askPrice ?? Boolean(l.labOrderId && !l.price) })) };
}

/** A bill put aside while another patient is served. */
export interface HeldBill {
  at: string;
  draft: Draft;
}

/** The bills on hold, the oldest first. Like the open bill they stay on this PC, per user, also after a restart. */
export function useHeldBills(userId: string): [HeldBill[], (next: HeldBill[]) => void] {
  const key = `clinic-pharmacy-held-${userId}`;
  const [held, setHeld] = useState<HeldBill[]>(() => {
    const saved = readSaved(key);
    if (!Array.isArray(saved)) return [];
    return (saved as HeldBill[]).flatMap((h) => {
      const draft = savedDraft(h?.draft);
      return draft ? [{ at: String(h.at), draft }] : [];
    });
  });
  return [held, (next) => {
    window.localStorage.setItem(key, JSON.stringify(next));
    setHeld(next);
  }];
}

/**
 * The open bill, kept on this PC per user: leaving the screen, a restart or the module being
 * turned off does not lose it.
 */
export function useDraft(
  userId: string,
  products: Map<string, PosProduct>,
  taxRate: number,
): [Draft, (next: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => void, UseFormReturn<Draft>] {
  const key = `clinic-pharmacy-draft-${userId}`;
  const [first] = useState<Draft>(() => savedDraft(readSaved(key)) ?? newDraft());
  const form = useZodForm<Draft>(schemaOf(products, taxRate), first);
  const draft = form.watch();
  const text = draft.patient || draft.lines.length > 0 ? JSON.stringify(draft) : '';
  useEffect(() => {
    if (text) window.localStorage.setItem(key, text);
    else window.localStorage.removeItem(key);
  }, [text, key]);
  return [draft, (next) => setFields(form, typeof next === 'function' ? next(form.getValues()) : next), form];
}
