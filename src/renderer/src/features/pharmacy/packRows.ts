import type { PackUnit } from '@shared/pharmacy';

/** One pack level as typed: 1 `unit` holds `count` of the level before it, the first one of the smallest unit. */
export interface PackRow {
  key: string;
  unit: string;
  count: string;
}

export const newRow = (unit: string): PackRow => ({ key: crypto.randomUUID(), unit, count: '' });
const round = (n: number): number => Math.round(n * 1000) / 1000;

export function rowsOf(packs: PackUnit[]): PackRow[] {
  return packs.map((p, i) => ({ ...newRow(p.unit), count: String(round(p.size / (packs[i - 1]?.size ?? 1))) }));
}

/** What each row holds in the smallest unit. */
export function packsOf(rows: PackRow[]): PackUnit[] {
  let size = 1;
  return rows.map((r) => {
    size = round(size * (Number(r.count) || 0));
    return { unit: r.unit, size };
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

export function rowsProblem(rows: PackRow[], base: string): string {
  const packs = packsOf(rows);
  for (const [i, r] of rows.entries()) {
    const smaller = rows[i - 1]?.unit ?? base;
    if (!r.unit) return 'Choose the unit of each pack.';
    if (r.unit === base || rows.findIndex((x) => x.unit === r.unit) < i) return `${r.unit} is there twice. Each pack needs its own unit.`;
    if (!(Number(r.count) > 1)) return `Enter how many ${smaller} are in 1 ${r.unit} (more than 1).`;
    if (!Number.isInteger(packs[i]?.size)) return `1 ${r.unit} must hold a whole number of ${base}.`;
  }
  return '';
}
