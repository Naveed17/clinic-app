import { UNITS, categoryKey, sameUnit, type PackUnit, type PharmacyCategory, type PharmacyOpInput } from '../../shared/pharmacy';
import { getPrisma } from '../database/client';
import { setSurgical, surgicalCategories } from './clinic-rows';
import { cleanText, writeTx, type Tx } from './stock';

/**
 * A medicine carries the name of its category. The category itself, which may have no medicines
 * yet, is a PharmacyProduct row without a medicine: its id is this prefix and the name in small
 * letters, packUnits lists its units, and isActive = false means deleted. A table of its own would not reach the other PCs
 * through a main PC or cloud server that is not updated yet; these rows already do.
 */
const CATEGORY_ID = 'category:';
const idOf = (name: string): string => CATEGORY_ID + categoryKey(name);
const onlyCategories = { id: { startsWith: CATEGORY_ID } };

/** Few enough for one SQLite statement. */
const CHUNK = 500;
type Done = Promise<{ ok: true }>;

export async function listCategories(): Promise<PharmacyCategory[]> {
  const db = getPrisma();
  const [rows, surgical] = await Promise.all([
    db.pharmacyProduct.findMany({ where: { ...onlyCategories, isActive: true } }),
    surgicalCategories(db),
  ]);
  return rows.flatMap((r) =>
    r.category ? [{ name: r.category, units: readUnits(r.packUnits), surgical: surgical.has(categoryKey(r.category)) }] : [],
  );
}

function readUnits(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : [];
  } catch {
    return [];
  }
}

function cleanUnits(units: string[]): string {
  const byKey = new Map<string, string>();
  for (const raw of units) {
    const unit = cleanText(raw);
    if (unit && !byKey.has(unit.toLowerCase())) byKey.set(unit.toLowerCase(), unit);
  }
  return JSON.stringify([...byKey.values()]);
}

function nameOf(raw: string): string {
  const name = cleanText(raw);
  if (!name) throw new Error('Enter the category name.');
  return name;
}

/** Keeps a category that a product was given, for the day its last medicine leaves it. */
export async function keepCategory(tx: Tx, name: string | null | undefined): Promise<void> {
  if (!name) return;
  const row = await tx.pharmacyProduct.findUnique({ where: { id: idOf(name) } });
  if (!row) await tx.pharmacyProduct.create({ data: { id: idOf(name), category: name } });
  else if (!row.isActive) await tx.pharmacyProduct.update({ where: { id: row.id }, data: { category: name, isActive: true } });
}

async function membersOf(tx: Tx, name: string): Promise<string[]> {
  const rows = await tx.pharmacyProduct.findMany({
    where: { category: { not: null }, NOT: onlyCategories },
    select: { id: true, category: true },
  });
  return rows.filter((r) => categoryKey(r.category) === categoryKey(name)).map((r) => r.id);
}

async function moveTo(tx: Tx, ids: string[], category: string | null): Promise<void> {
  for (let i = 0; i < ids.length; i += CHUNK) {
    await tx.pharmacyProduct.updateMany({ where: { id: { in: ids.slice(i, i + CHUNK) } }, data: { category } });
  }
}

async function refuseTaken(tx: Tx, name: string): Promise<void> {
  const row = await tx.pharmacyProduct.findUnique({ where: { id: idOf(name) } });
  if (row?.isActive || (await membersOf(tx, name)).length > 0) throw new Error(`The category "${name}" already exists.`);
}

export async function addCategory(input: PharmacyOpInput<'categories.add'>): Done {
  const name = nameOf(input.name);
  const packUnits = cleanUnits(input.units);
  await writeTx(async (tx) => {
    await refuseTaken(tx, name);
    await keepCategory(tx, name);
    await tx.pharmacyProduct.update({ where: { id: idOf(name) }, data: { packUnits } });
    await setSurgical(tx, name, input.surgical === true);
  });
  return { ok: true };
}

export async function updateCategory(input: PharmacyOpInput<'categories.update'>): Done {
  const name = nameOf(input.name);
  const packUnits = cleanUnits(input.units);
  await writeTx(async (tx) => {
    const sameRow = idOf(name) === idOf(input.from);
    if (!sameRow) await refuseTaken(tx, name);
    if (name !== input.from) await moveTo(tx, await membersOf(tx, input.from), name);
    await keepCategory(tx, name);
    await tx.pharmacyProduct.update({ where: { id: idOf(name) }, data: { category: name, packUnits } });
    const surgical = input.surgical ?? (await surgicalCategories(tx)).has(categoryKey(input.from));
    await setSurgical(tx, name, surgical);
    if (!sameRow) {
      await tx.pharmacyProduct.updateMany({ where: { id: idOf(input.from) }, data: { isActive: false } });
      await setSurgical(tx, input.from, false);
    }
  });
  return { ok: true };
}

export async function assignCategory(input: PharmacyOpInput<'categories.assign'>): Done {
  const name = nameOf(input.name);
  await writeTx(async (tx) => {
    const members = new Set(await membersOf(tx, name));
    await moveTo(tx, input.remove.filter((id) => members.has(id)), null);
    const wanted = [...new Set(input.add)];
    for (let i = 0; i < wanted.length; i += CHUNK) {
      const id = { in: wanted.slice(i, i + CHUNK) };
      const known = await tx.medicine.findMany({ where: { id, isDeleted: false }, select: { id: true } });
      const detailed = new Set((await tx.pharmacyProduct.findMany({ where: { id }, select: { id: true } })).map((d) => d.id));
      // Medicines from before the pharmacy have no product details yet.
      for (const m of known) if (!detailed.has(m.id)) await tx.pharmacyProduct.create({ data: { id: m.id, category: name } });
      await moveTo(tx, known.map((m) => m.id).filter((m) => detailed.has(m)), name);
    }
    await keepCategory(tx, name);
  });
  return { ok: true };
}

export async function removeCategory(input: PharmacyOpInput<'categories.remove'>): Done {
  const target = cleanText(input.moveTo);
  if (target && categoryKey(target) === categoryKey(input.name)) throw new Error('Choose another category for the medicines.');
  await writeTx(async (tx) => {
    await moveTo(tx, await membersOf(tx, input.name), target);
    await keepCategory(tx, target);
    await tx.pharmacyProduct.updateMany({ where: { id: idOf(input.name) }, data: { isActive: false } });
    await setSurgical(tx, input.name, false);
  });
  return { ok: true };
}

// ── Units the clinic added itself ──

function ownUnit(raw: string): string {
  const name = cleanText(raw);
  if (!name) throw new Error('Enter the unit.');
  if (UNITS.some((u) => sameUnit(u, name))) throw new Error(`${name} is a standard unit and cannot be changed.`);
  return name;
}

async function categoriesWith(tx: Tx, unit: string) {
  const rows = await tx.pharmacyProduct.findMany({ where: { ...onlyCategories, packUnits: { not: null } } });
  return rows.map((r) => ({ ...r, units: readUnits(r.packUnits) })).filter((r) => r.units.some((u) => sameUnit(u, unit)));
}

/** Products that are counted or sold in this unit. Those in the recycle bin too, they can come back. */
async function productsWith(tx: Tx, unit: string): Promise<Array<{ id: string; name: string; units: PackUnit[] }>> {
  const rows = await tx.pharmacyProduct.findMany({ where: { packUnits: { startsWith: '[{' } }, select: { id: true, packUnits: true } });
  const used = rows
    .map((r) => ({ id: r.id, units: JSON.parse(r.packUnits ?? '[]') as PackUnit[] }))
    .filter((r) => r.units.some((u) => sameUnit(u.unit, unit)));
  const names = new Map<string, string>();
  for (let i = 0; i < used.length; i += CHUNK) {
    const id = { in: used.slice(i, i + CHUNK).map((r) => r.id) };
    for (const m of await tx.medicine.findMany({ where: { id }, select: { id: true, name: true } })) names.set(m.id, m.name);
  }
  return used.flatMap((r) => (names.has(r.id) ? [{ ...r, name: names.get(r.id)! }] : []));
}

/** Changes the word only: the sizes, prices and stock of the products stay as they are. */
export async function renameUnit(input: PharmacyOpInput<'units.rename'>): Done {
  const from = ownUnit(input.from);
  const typed = cleanText(input.to);
  if (!typed) throw new Error('Enter the unit.');
  const to = UNITS.find((u) => sameUnit(u, typed)) ?? typed;
  await writeTx(async (tx) => {
    const products = await productsWith(tx, from);
    const both = !sameUnit(from, to) && products.find((p) => p.units.some((u) => sameUnit(u.unit, to)));
    if (both) throw new Error(`${both.name} has ${from} and ${to}. Change its units first.`);
    for (const p of products) {
      const units = p.units.map((u) => (sameUnit(u.unit, from) ? { ...u, unit: to } : u));
      await tx.pharmacyProduct.update({ where: { id: p.id }, data: { packUnits: JSON.stringify(units) } });
    }
    for (const c of await categoriesWith(tx, from)) {
      const packUnits = cleanUnits(c.units.map((u) => (sameUnit(u, from) ? to : u)));
      await tx.pharmacyProduct.update({ where: { id: c.id }, data: { packUnits } });
    }
  });
  return { ok: true };
}

export async function removeUnit(input: PharmacyOpInput<'units.remove'>): Done {
  const name = ownUnit(input.name);
  await writeTx(async (tx) => {
    const [product, ...more] = await productsWith(tx, name);
    if (product) {
      const others = more.length > 0 ? ` and ${more.length} more` : '';
      throw new Error(`${name} is used by ${product.name}${others}. Rename it, or change the unit there first.`);
    }
    const categories = await categoriesWith(tx, name);
    const only = categories.find((c) => c.isActive && c.units.length === 1);
    if (only) throw new Error(`${only.category} has no other unit. Choose another one for it first.`);
    for (const c of categories) {
      await tx.pharmacyProduct.update({ where: { id: c.id }, data: { packUnits: cleanUnits(c.units.filter((u) => !sameUnit(u, name))) } });
    }
  });
  return { ok: true };
}
