import type { PackUnit } from '@shared/pharmacy';

/** One pack level as typed: 1 `unit` holds `count` of the level before it, the first one of the smallest unit. */
export interface PackRow {
  key: string;
  unit: string;
  count: string;
  /** Own sale price. Empty: it follows from the price of one unit. */
  price: string;
}

export const newRow = (unit: string): PackRow => ({ key: crypto.randomUUID(), unit, count: '', price: '' });
const round = (n: number): number => Math.round(n * 1000) / 1000;

export function rowsOf(packs: PackUnit[]): PackRow[] {
  return packs.map((p, i) => ({ ...newRow(p.unit), count: String(round(p.size / (packs[i - 1]?.size ?? 1))), price: p.price ? String(p.price) : '' }));
}

/** What each row holds in the smallest unit. */
export function packsOf(rows: PackRow[]): PackUnit[] {
  let size = 1;
  return rows.map((r) => {
    size = round(size * (Number(r.count) || 0));
    return { unit: r.unit, size, ...(Number(r.price) > 0 ? { price: Number(r.price) } : {}) };
  });
}

/** The larger packs keep their size: a box of 100 tablets stays one without its strips. */
export function withoutRow(rows: PackRow[], index: number): PackRow[] {
  const gone = Number(rows[index]?.count) || 1;
  return rows.flatMap((r, i) => {
    if (i === index) return [];
    return [i === index + 1 && r.count ? { ...r, count: String(round(gone * Number(r.count))) } : r];
  });
}

/** What is wrong with each row, by the field that has to change. */
export function rowIssues(rows: PackRow[], base: string): Array<{ index: number; field: 'unit' | 'count'; message: string }> {
  const packs = packsOf(rows);
  return rows.flatMap((r, index) => {
    const issues: ReturnType<typeof rowIssues> = [];
    if (!r.unit) issues.push({ index, field: 'unit', message: 'Choose the unit.' });
    else if (r.unit === base || rows.findIndex((x) => x.unit === r.unit) < index) issues.push({ index, field: 'unit', message: 'This unit is there twice.' });
    if (!(Number(r.count) > 1)) issues.push({ index, field: 'count', message: 'Enter more than 1.' });
    else if (!Number.isInteger(packs[index]?.size)) issues.push({ index, field: 'count', message: `Not a whole number of ${base}.` });
    return issues;
  });
}
