import { useMemo } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  categoryKey,
  parseExpiryMonth,
  roundMoney,
  type PackUnit,
  type PharmacyCategory,
  type PharmacyOp,
  type PharmacyOpInput,
  type PharmacyOpOutput,
} from '@shared/pharmacy';

export async function pharmacyCall<K extends PharmacyOp>(
  operation: K,
  input: PharmacyOpInput<K>,
): Promise<PharmacyOpOutput<K>> {
  try {
    return (await window.clinic.pharmacy.call(operation, input)) as PharmacyOpOutput<K>;
  } catch (err) {
    // Electron puts its own words before the message of a failed call.
    const text = err instanceof Error ? err.message : String(err);
    throw new Error(text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''));
  }
}

/** All keys start with 'pharmacy', which the realtime hook reloads after any pharmacy change. */
export function usePharmacyQuery<K extends PharmacyOp>(
  operation: K,
  input: PharmacyOpInput<K>,
  enabled = true,
): UseQueryResult<PharmacyOpOutput<K>> {
  return useQuery({
    queryKey: ['pharmacy', operation, input ?? null],
    queryFn: () => pharmacyCall(operation, input),
    enabled,
  });
}

const TYPE_LABEL: Record<string, string> = { Tab: 'Tablet', 'D/W': 'Drip (D/W)', 'D/S': 'Drip (D/S)' };
/** The type of a medicine in full, "Tab" → "Tablet". */
export const typeLabel = (type: string): string => TYPE_LABEL[type] ?? type;

/** All categories, one spelling each: the saved ones, and those that products got from a file. */
export function useCategories(): PharmacyCategory[] {
  const { data: saved } = usePharmacyQuery('categories.list', undefined);
  const { data: products } = usePharmacyQuery('products.list', undefined);
  return useMemo(() => {
    const found = new Map((saved ?? []).map((c) => [categoryKey(c.name), c]));
    for (const { category } of products ?? []) {
      if (category && !found.has(categoryKey(category))) found.set(categoryKey(category), { name: category.trim(), units: [] });
    }
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [saved, products]);
}
export function useCategoryNames(): string[] {
  return useCategories().map((c) => c.name);
}
/** In the address of the Products page: medicines without a category. */
export const NO_CATEGORY = '-';

export const money = (value: number): string =>
  `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(Number(value) || 0)}`;

/** "2027-05-31T…" → "05/2027" */
export function formatExpiry(iso: string | null): string {
  return iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : 'No expiry';
}

/** Units that usually hold several of a smaller one. */
export const PACK_UNITS = ['Strip', 'Roll', 'Bag', 'Pack', 'Box', 'Carton'];
/** Smallest first: the first one a category has is offered as the smallest unit of its products. */
export const UNITS = ['Tablet', 'Capsule', 'Piece', 'Bottle', 'Injection', 'Vial', 'Ampoule', 'Tube', 'Sachet', ...PACK_UNITS];

export function unitOptions(baseUnit: string, packs: PackUnit[]): PackUnit[] {
  return [{ unit: baseUnit, size: 1 }, ...packs];
}

/** Text of a price field: the price of one unit shown for a pack of `size`. */
export function priceText(perBase: number, size: number): string {
  return perBase > 0 ? String(roundMoney(perBase * size)) : '';
}

export function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A number typed in a field. Empty is 0, anything unreadable is NaN so saving is refused. */
export function num(text: string): number {
  const t = text.replace(/,/g, '').trim();
  return t === '' ? 0 : Number(t);
}

/** Text of an expiry field for goods that never expire. */
export const NO_EXPIRY_TEXT = 'None';

export function expiryError(text: string): string | null {
  if (text === NO_EXPIRY_TEXT) return null;
  if (!text.trim()) return 'Enter the expiry';
  return parseExpiryMonth(text) ? null : 'Use MM/YYYY';
}

/** Value for saving. Check `expiryError` first. */
export function expiryValue(text: string): string | null {
  return text === NO_EXPIRY_TEXT ? null : parseExpiryMonth(text);
}

export const billCount = (n: number): string => `${n} ${n === 1 ? 'bill' : 'bills'}`;

/** "2026-12-23" → "23 Dec" */
export function formatDay(ymd: string): string {
  const [y = 0, m = 1, d = 1] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "2026-12" → "Dec 2026" */
export const formatMonth = (ym: string): string =>
  new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1).toLocaleDateString('en', { month: 'short', year: 'numeric' });

export function saveCsv(name: string, header: string[], rows: Array<Array<string | number>>): void {
  const cell = (v: string | number): string => {
    if (typeof v === 'number') return String(v);
    // A name starting with = or @ would run as a formula in Excel.
    const text = /^[=+\-@]/.test(v) ? `'${v}` : v;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const text = `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
