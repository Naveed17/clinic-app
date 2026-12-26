import { errorText } from '@/utils/errorText';
import { useMemo } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  categoryKey,
  expiryDateOf,
  isExpired,
  parseExpiryDate,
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
    throw new Error(errorText(text));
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

/** What this PC keeps under a key, or null. */
export function readSaved(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export const money = (value: number): string =>
  `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(Number(value) || 0)}`;

/** "2027-05-31T…" → "05/2027" */
/** "2027-05-31" → "31/05/2027" */
export const expiryText = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function formatExpiry(iso: string | null): string {
  return iso ? expiryText(iso) : 'No expiry';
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
  if (!text.trim()) return 'Enter the expiry.';
  const date = parseExpiryDate(text);
  if (!date) return 'Use DD/MM/YYYY or MM/YYYY.';
  return isExpired(expiryDateOf(date)) ? 'This date has passed.' : null;
}

/**
 * Text of an expiry field after a key: "22052028" becomes 22/05/2028 and "052028" becomes 05/2028.
 * After a first number up to 12, a 2 can only start a year, because no month starts with it.
 */
export function typeExpiry(next: string, before: string): string {
  // Taking characters away must not bring the slash back; pasted dates like "May-28" stay as they are.
  if (next.length < before.length || /[a-z]|^\d{4}[-/.]/i.test(next)) return next;
  const digits = next
    .split(/\D+/)
    .map((part, i, all) => (part.length === 1 && i < all.length - 1 ? `0${part}` : part))
    .join('');
  const pad = (n: string, max: number): string => (n.length === 1 && Number(n) > max ? `0${n}` : n);
  const first = pad(digits.slice(0, 2), 3);
  if (first.length < 2) return first;
  const rest = digits.slice(digits.startsWith(first) ? 2 : 1);
  if (Number(first) <= 12 && rest.startsWith('2')) return `${first}/${rest.slice(0, 4)}`;
  const month = pad(rest.slice(0, 2), 1);
  if (month.length < 2) return `${first}/${month}`;
  return `${first}/${month}/${rest.slice(rest.startsWith(month) ? 2 : 1).slice(0, 4)}`;
}

/** Value for saving. Check `expiryError` first. */
export function expiryValue(text: string): string | null {
  return text === NO_EXPIRY_TEXT ? null : parseExpiryDate(text);
}

/** Days of a report, both included. */
export interface Period {
  from: string;
  to: string;
}
export const thisMonth = (): Period => ({ from: `${todayYmd().slice(0, 8)}01`, to: todayYmd() });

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
