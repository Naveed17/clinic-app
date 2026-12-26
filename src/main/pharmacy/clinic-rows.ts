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

// ── Controlled medicines ──

/** Kept apart from the product, so that an older version saving the product does not drop it. */
export function controlledIn(rows: Array<{ id: string; isActive: boolean }>): Set<string> {
  return new Set(rows.filter((r) => r.isActive && r.id.startsWith(CONTROLLED_ID)).map((r) => r.id.slice(CONTROLLED_ID.length)));
}

export async function controlledIds(tx: Pick<Tx, 'pharmacyProduct'>): Promise<Set<string>> {
  return controlledIn(await tx.pharmacyProduct.findMany({ where: { id: { startsWith: CONTROLLED_ID } }, select: { id: true, isActive: true } }));
}

export async function setControlled(tx: Tx, medicineId: string, isActive: boolean): Promise<void> {
  const id = CONTROLLED_ID + medicineId;
  if (isActive) await tx.pharmacyProduct.upsert({ where: { id }, create: { id }, update: { isActive } });
  else await tx.pharmacyProduct.updateMany({ where: { id, isActive: true }, data: { isActive } });
}
