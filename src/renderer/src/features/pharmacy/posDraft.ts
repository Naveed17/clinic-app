import { useEffect, useState } from 'react';
import { packPrice, prescribedQuantity, type PosProduct, type PosServiceOrder, type PrescriptionItem } from '@shared/pharmacy';
import type { TokenPerson } from '@/types/token';

export interface CartLine {
  key: string;
  type: 'MEDICINE' | 'SERVICE';
  /** Empty until a prescribed name is matched to a product. */
  medicineId: string;
  /** Service name, or the name the doctor wrote. */
  name: string;
  size: number;
  quantity: string;
  /** Services only: medicines take the product's price. */
  price: string;
  labOrderId: string | null;
  /** What the doctor wrote about the dose. */
  note: string;
}

export interface Draft {
  /** Becomes the bill's id, so saving the same draft twice makes one bill. */
  id: string;
  patient: TokenPerson | null;
  prescriptionId: string | null;
  lines: CartLine[];
  discount: string;
  discountIn: 'rs' | 'percent';
  notes: string;
  method: string;
  /** Second way of paying, when the bill is paid in two parts. */
  secondMethod: string;
  secondAmount: string;
  received: string;
}

export const newDraft = (): Draft => ({
  id: crypto.randomUUID(),
  patient: null,
  prescriptionId: null,
  lines: [],
  discount: '',
  discountIn: 'rs',
  notes: '',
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
  product ? packPrice(product.salePrice, line.size) : 0;

/**
 * The open bill, kept on this PC per user: leaving the screen, a restart or the module being
 * turned off does not lose it.
 */
export function useDraft(userId: string): [Draft, (next: Draft | ((d: Draft) => Draft)) => void] {
  const key = `clinic-pharmacy-draft-${userId}`;
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Draft | null;
      return saved && Array.isArray(saved.lines) ? { ...newDraft(), ...saved } : newDraft();
    } catch {
      return newDraft();
    }
  });
  useEffect(() => {
    if (draft.patient || draft.lines.length > 0) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
  }, [draft, key]);
  return [draft, setDraft];
}
