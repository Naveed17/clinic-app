import { useState } from 'react';
import { z } from 'zod';
import { purchaseTotals, roundMoney, unitPriceOf, type PharmacyProduct } from '@shared/pharmacy';
import { expiryError, num, priceText, readSaved, todayYmd } from './pharmacyApi';
import { amountText } from './zodForm';

const lineFields = z.object({
  key: z.string(),
  medicineId: z.string(),
  batchNumber: z.string(),
  expiry: z.string(),
  size: z.number(),
  quantity: z.string(),
  free: z.string(),
  cost: z.string(),
  /** Percent off the cost. */
  discount: z.string(),
  /** Vendor tax of one base unit in Rs. */
  tax: z.string(),
  price: z.string(),
});
export type Line = z.infer<typeof lineFields>;
export const newLine = (): Line => ({
  key: crypto.randomUUID(), medicineId: '', batchNumber: '', expiry: '', size: 1, quantity: '', free: '', cost: '', discount: '', tax: '', price: '',
});
export const salePriceText = (product: PharmacyProduct | null | undefined, size: number): string =>
  product ? priceText(unitPriceOf(product, size), 1) : '';
export const isEmpty = (l: Line): boolean => !l.medicineId && !l.batchNumber && !l.quantity && !l.cost;
/** Per unit, after the discount of the line. */
export const netCost = (l: Line): number => (num(l.cost) || 0) * (1 - (num(l.discount) || 0) / 100);
export const lineTotal = (l: Line): number => (num(l.quantity) || 0) * netCost(l);
/** Row tax = per-base-unit tax * (paid quantity * pack size). Excludes free quantity. */
export const lineTax = (l: Line): number => roundMoney((num(l.quantity) || 0) * l.size * (num(l.tax) || 0));
/** What one base unit costs with the free goods in it, and what it sells for. */
export function unitFigures(line: Line): { adding: number; baseCost: number; basePrice: number } {
  const adding = Math.round(((num(line.quantity) || 0) + (num(line.free) || 0)) * line.size);
  return {
    adding,
    baseCost: adding > 0 ? lineTotal(line) / adding : netCost(line) / line.size,
    basePrice: (num(line.price) || 0) / line.size,
  };
}
export const billOf = (lines: Line[], discount: string, tax: string): { subtotal: number; total: number } =>
  purchaseTotals(
    lines.filter((l) => !isEmpty(l)).map((l) => ({ quantity: num(l.quantity) || 0, unitCost: netCost(l) })),
    num(discount) || 0,
    num(tax) || 0,
  );

export const schema = z.object({
  supplierId: z.string().min(1, 'Choose the supplier.'),
  billNumber: z.string(),
  date: z.string().min(1, 'Enter the bill date.').refine((d) => d <= todayYmd(), 'The date is in the future.'),
  discount: amountText(),
  tax: amountText(),
  payment: z.string(),
  paid: z.string(),
  method: z.string(),
  notes: z.string(),
  lines: z.array(lineFields),
}).superRefine((v, ctx) => {
  const none = v.lines.every(isEmpty);
  for (const [i, l] of v.lines.entries()) {
    // An empty line is left out of the bill, but a bill needs one that is filled in.
    if (isEmpty(l) && !(none && i === 0)) continue;
    const issue = (field: keyof Line, message: string): void => ctx.addIssue({ code: 'custom', path: ['lines', i, field], message });
    const [quantity, free] = [num(l.quantity), num(l.free)];
    if (!l.medicineId) issue('medicineId', 'Choose the medicine.');
    if (!(quantity >= 0 && Number.isInteger(quantity))) issue('quantity', 'Enter a whole number.');
    else if (quantity === 0 && !(free > 0)) issue('quantity', 'Enter the quantity.');
    if (!(free >= 0 && Number.isInteger(free))) issue('free', 'Enter a whole number.');
    if (!(num(l.cost) > 0) && !(quantity === 0 && free > 0)) issue('cost', 'Enter the cost.');
    if (!(num(l.discount) >= 0 && num(l.discount) < 100)) issue('discount', 'Enter less than 100.');
    if (!(num(l.tax) >= 0)) issue('tax', 'Enter 0 or more.');
    if (!(num(l.price) >= 0)) issue('price', 'Enter 0 or more.');
    const expiry = expiryError(l.expiry);
    if (expiry) issue('expiry', expiry);
  }
  const { total } = billOf(v.lines, v.discount, v.tax);
  if (total < 0) ctx.addIssue({ code: 'custom', path: ['discount'], message: 'More than the bill.' });
  if (v.payment === 'part' && !(num(v.paid) > 0)) ctx.addIssue({ code: 'custom', path: ['paid'], message: 'Enter the amount paid now.' });
  else if (v.payment === 'part' && num(v.paid) > total) ctx.addIssue({ code: 'custom', path: ['paid'], message: 'More than the bill.' });
});
export type Values = z.infer<typeof schema>;

export const newPurchase = (): Values => ({
  supplierId: '', billNumber: '', date: todayYmd(), discount: '', tax: '', payment: 'credit', paid: '', method: 'CASH', notes: '',
  lines: [newLine()],
});

/** A delivery put aside before everything was typed in. */
export interface HeldPurchase {
  /** The id it will be saved with, so it cannot be received twice. */
  id: string;
  at: string;
  supplierName: string;
  values: Values;
}

/** The deliveries on hold, the oldest first. They stay on this PC, per user, also after a restart. */
export function useHeldPurchases(userId: string): [HeldPurchase[], (next: HeldPurchase[]) => void] {
  const key = `clinic-pharmacy-held-purchases-${userId}`;
  const [held, setHeld] = useState<HeldPurchase[]>(() => {
    const saved = readSaved(key);
    if (!Array.isArray(saved)) return [];
    return (saved as HeldPurchase[])
      .filter((h) => h?.id && Array.isArray(h.values?.lines) && h.values.lines.length > 0)
      .map((h) => ({ ...h, values: { ...newPurchase(), ...h.values, lines: h.values.lines.map((l) => ({ ...newLine(), ...l })) } }));
  });
  return [held, (next) => {
    window.localStorage.setItem(key, JSON.stringify(next));
    setHeld(next);
  }];
}
