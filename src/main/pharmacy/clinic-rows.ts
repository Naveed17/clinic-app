import { categoryKey } from '../../shared/pharmacy';
import type { Tx } from './stock';

/**
 * Small records of the clinic that need no table of their own. Like the sales tax and the
 * categories they are PharmacyProduct rows without a medicine: the id says what it is and packUnits
 * holds the values, so they reach every PC over the sync that is already there.
 */
const LICENCE_ID = 'setting:licence';
const CONTROLLED_ID = 'controlled:';

export function readJson<T extends object>(raw: string | null | undefined): Partial<T> {
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    return value && typeof value === 'object' ? (value as Partial<T>) : {};
  } catch {
    return {};
  }
}

export async function writeRow(tx: Tx, id: string, value: object): Promise<void> {
  const packUnits = JSON.stringify(value);
  await tx.pharmacyProduct.upsert({ where: { id }, create: { id, packUnits }, update: { packUnits } });
}

// ── Drug sale licence ──

export async function readLicence(tx: Pick<Tx, 'pharmacyProduct'>): Promise<string> {
  const row = await tx.pharmacyProduct.findUnique({ where: { id: LICENCE_ID } });
  return String(readJson<{ number: string }>(row?.packUnits).number ?? '');
}

export const writeLicence = (tx: Tx, number: string): Promise<void> => writeRow(tx, LICENCE_ID, { number });

// ── Surgical categories ──

/** Kept apart from the category, so that an older version saving the category does not drop it. */
const SURGICAL_ID = 'surgical:';

/** The keys of the categories whose products are no medicines. */
export async function surgicalCategories(tx: Pick<Tx, 'pharmacyProduct'>): Promise<Set<string>> {
  const rows = await tx.pharmacyProduct.findMany({ where: { id: { startsWith: SURGICAL_ID }, isActive: true }, select: { id: true } });
  return new Set(rows.map((r) => r.id.slice(SURGICAL_ID.length)));
}

export async function setSurgical(tx: Tx, category: string, isActive: boolean): Promise<void> {
  await setMark(tx, SURGICAL_ID + categoryKey(category), isActive);
}

/** Products that doctors are not offered, by the category they are in. */
export async function surgicalProducts(tx: Pick<Tx, 'pharmacyProduct'>): Promise<Set<string>> {
  const surgical = await surgicalCategories(tx);
  if (surgical.size === 0) return new Set();
  const rows = await tx.pharmacyProduct.findMany({ where: { category: { not: null } }, select: { id: true, category: true } });
  return new Set(rows.filter((r) => surgical.has(categoryKey(r.category))).map((r) => r.id));
}

// ── Controlled medicines ──

/** Kept apart from the product, so that an older version saving the product does not drop it. */
export function controlledIn(rows: Array<{ id: string; isActive: boolean }>): Set<string> {
  return new Set(rows.filter((r) => r.isActive && r.id.startsWith(CONTROLLED_ID)).map((r) => r.id.slice(CONTROLLED_ID.length)));
}

export async function controlledIds(tx: Pick<Tx, 'pharmacyProduct'>): Promise<Set<string>> {
  return controlledIn(await tx.pharmacyProduct.findMany({ where: { id: { startsWith: CONTROLLED_ID } }, select: { id: true, isActive: true } }));
}

export async function setControlled(tx: Tx, medicineId: string, isActive: boolean): Promise<void> {
  await setMark(tx, CONTROLLED_ID + medicineId, isActive);
}

// ── Deleted products ──

/**
 * A PC that did not hear of a reset yet still sees the history of a product and takes it out of
 * the recycle bin again. With this row it deletes the product once more when the reset arrives.
 */
const REMOVED_ID = 'removed:';

export const setRemoved = (tx: Tx, medicineId: string, isActive: boolean): Promise<void> => setMark(tx, REMOVED_ID + medicineId, isActive);

/** The medicine this row says is deleted, if it is such a row. */
export const removedIn = (row: Record<string, unknown>): string | null =>
  String(row.id).startsWith(REMOVED_ID) && row.isActive ? String(row.id).slice(REMOVED_ID.length) : null;

/** A row that says yes by being active. */
async function setMark(tx: Tx, id: string, isActive: boolean): Promise<void> {
  if (isActive) await tx.pharmacyProduct.upsert({ where: { id }, create: { id }, update: { isActive } });
  else await tx.pharmacyProduct.updateMany({ where: { id, isActive: true }, data: { isActive } });
}
