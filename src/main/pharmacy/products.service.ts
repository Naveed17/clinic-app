import { randomUUID } from 'node:crypto';
import { getPrisma } from '../database/client';
import { formatMedicineDisplayName, normalizeMedicineMg } from '../../shared/medicineCatalog';
import { DEFAULT_MEDICINE_TYPE, MEDICINE_TYPES, medicineTypeUsesMg } from '../../shared/medicineTypes';
import {
  baseUnitOf,
  buildPacks,
  cleanBarcode,
  hasExpiry,
  isExpired,
  packSizes,
  ownBaseUnit,
  parsePacks,
  roundMoney,
  productBaseUnit,
  writeUnits,
  type ImportResult,
  type ImportRow,
  type OpeningStockInput,
  type PharmacyProduct,
  type ProductInput,
  type StockBatch,
} from '../../shared/pharmacy';
import { getSavedKey } from '../license/license.ipc';
import type { ActorContext } from '../utils/audit';
import { controlledIn, setControlled, setRemoved } from './clinic-rows';
import { amountOf, msOf } from '../database/raw';
import { readBatches, readDetails, readMedicines } from './catalog';
import { keepCategory } from './categories.service';
import {
  addOpeningStock,
  cleanText,
  priceOf,
  requireAmount,
  requireInt,
  setSalePrice,
  stableId,
  stockByBatch,
  withHistory,
  writeTx,
  type Tx,
} from './stock';

export async function listProducts(): Promise<PharmacyProduct[]> {
  const db = getPrisma();
  const [medicines, batches, details, movements, historyIds] = await Promise.all([
    readMedicines(db),
    readBatches(db),
    readDetails(db),
    db.$queryRawUnsafe<Array<{ id: string; quantity: number | bigint; traded: number | bigint }>>(
      `SELECT "medicineId" AS id, SUM("quantity") AS quantity, MAX("kind" <> 'OPENING') AS traded
         FROM "PharmacyStockMovement" GROUP BY "medicineId"`,
    ),
    withHistory(db),
  ]);
  const detailById = new Map(details.map((d) => [d.id, d]));
  const controlled = controlledIn(details);
  const stock = new Map(movements.map((m) => [m.id, Number(m.quantity)]));
  const traded = new Set(movements.flatMap((m) => (Number(m.traded) ? [m.id] : [])));
  return medicines.map((m) => {
    const d = detailById.get(m.id);
    return {
      id: m.id,
      name: m.name,
      mg: normalizeMedicineMg(m.mg),
      type: m.unit || DEFAULT_MEDICINE_TYPE,
      genericName: m.genericName,
      company: d?.company ?? null,
      category: d?.category ?? null,
      rack: m.rackNumber,
      barcode: m.barcode,
      controlled: controlled.has(m.id),
      minStock: m.minStockAlert,
      salePrice: priceOf(batches.get(m.id) ?? []),
      baseUnit: productBaseUnit(m.unit, d?.packUnits),
      packs: parsePacks(d?.packUnits),
      isActive: d?.isActive ?? true,
      stock: stock.get(m.id) ?? 0,
      hasTrade: traded.has(m.id),
      hasHistory: historyIds.has(m.id),
    };
  });
}

function cleanUnits(input: ProductInput, name: string): string {
  const baseUnit = cleanText(input.baseUnit) ?? baseUnitOf(input.type);
  const packs = input.packs
    ? input.packs.map((p) => {
        const price = roundMoney(requireAmount(p.price, `${name}: price of 1 ${p.unit}`));
        return { unit: cleanText(p.unit) ?? '', size: requireInt(p.size, `${name}: size of 1 ${p.unit}`, 2), ...(price > 0 ? { price } : {}) };
      })
    : buildPacks(requireInt(input.perStrip, `${name}: strip size`, 1), requireInt(input.stripsPerBox, `${name}: box size`, 1));
  const units = [baseUnit, ...packs.map((p) => p.unit)].map((u) => u.toLowerCase());
  if (units.includes('') || new Set(units).size < units.length) throw new Error(`${name}: each unit needs its own name.`);
  // A bill line knows its pack by the size.
  if (new Set(packs.map((p) => p.size)).size < packs.length) throw new Error(`${name}: two units have the same size.`);
  return writeUnits(input.type, baseUnit, packs);
}

function cleanProduct(input: ProductInput) {
  const name = input.name?.trim();
  if (!name) throw new Error('Medicine name is required.');
  if (!(MEDICINE_TYPES as readonly string[]).includes(input.type)) throw new Error(`${name}: choose a valid type.`);
  const mg = medicineTypeUsesMg(input.type) ? normalizeMedicineMg(input.mg) : null;
  return {
    label: formatMedicineDisplayName(name, mg),
    medicine: {
      name,
      mg,
      unit: input.type,
      genericName: cleanText(input.genericName),
      rackNumber: cleanText(input.rack),
      barcode: input.barcode === undefined ? undefined : cleanBarcode(input.barcode) || null,
      minStockAlert: requireInt(input.minStock, `${name}: low stock limit`),
    },
    details: {
      company: cleanText(input.company),
      category: cleanText(input.category),
      packUnits: cleanUnits(input, name),
      isActive: input.isActive !== false,
    },
    salePrice: requireAmount(input.salePrice, `${name}: sale price`),
  };
}

/** Same name and strength, upper / lower case ignored. Includes the recycle bin. */
async function findSame(tx: Tx, name: string, mg: number | null) {
  const rows = await tx.$queryRawUnsafe<Array<{ id: string; isDeleted: boolean | number }>>(
    `SELECT id, isDeleted FROM "Medicine" WHERE LOWER(name) = LOWER(?) AND IFNULL(mg, -1) = IFNULL(?, -1) ORDER BY isDeleted LIMIT 1`,
    name,
    mg,
  );
  return rows[0] ? { id: rows[0].id, isDeleted: Boolean(rows[0].isDeleted) } : null;
}

/**
 * The same id when the same new medicine is entered on two PCs that cannot reach each other, so it
 * is one medicine after sync. The license keeps clinics apart, which share one cloud database.
 */
async function newMedicineId(tx: Tx, name: string, mg: number | null): Promise<string> {
  const license = getSavedKey();
  if (!license) return randomUUID();
  const id = stableId('medicine', license.trim().toUpperCase(), name.toLowerCase(), String(mg ?? ''));
  // Taken by a medicine that was renamed since, or deleted for good: this one is a new medicine.
  const used = await tx.$queryRawUnsafe<unknown[]>(
    `SELECT 1 FROM "Medicine" WHERE id = ? UNION ALL SELECT 1 FROM "_DeletedRecord" WHERE id = ?`,
    id,
    id,
  );
  return used.length > 0 ? randomUUID() : id;
}

/** One barcode is one medicine. A medicine in the recycle bin gives its barcode up. */
async function freeBarcode(tx: Tx, barcode: string | null | undefined, id: string | undefined): Promise<void> {
  if (!barcode) return;
  const others = (await tx.medicine.findMany({ where: { barcode } })).filter((m) => m.id !== id);
  const used = others.find((m) => !m.isDeleted);
  if (used) throw new Error(`Barcode ${barcode} belongs to ${formatMedicineDisplayName(used.name, used.mg)}.`);
  for (const m of others) await tx.medicine.update({ where: { id: m.id }, data: { barcode: null } });
}

async function writeProduct(tx: Tx, id: string | undefined, input: ProductInput): Promise<{ id: string; label: string }> {
  const p = cleanProduct(input);
  const same = await findSame(tx, p.medicine.name, p.medicine.mg);
  let productId = id;
  await freeBarcode(tx, p.medicine.barcode, id ?? same?.id);
  if (productId) {
    if (same && same.id !== productId) {
      throw new Error(
        same.isDeleted
          ? `${p.label} is in the Recycle Bin. Restore it there or use another name.`
          : `${p.label} already exists.`,
      );
    }
    const current = await tx.medicine.findUnique({ where: { id: productId } });
    if (!current || current.isDeleted) throw new Error('This product no longer exists.');
    await tx.medicine.update({ where: { id: productId }, data: p.medicine });
  } else if (same) {
    if (!same.isDeleted) throw new Error(`${p.label} already exists.`);
    // Deleted earlier: bring the same row back, with its stock history.
    productId = same.id;
    await tx.medicine.update({ where: { id: productId }, data: { ...p.medicine, isDeleted: false, deletedAt: null } });
    await setRemoved(tx, productId, false);
  } else {
    productId = await newMedicineId(tx, p.medicine.name, p.medicine.mg);
    await tx.medicine.create({ data: { id: productId, ...p.medicine } });
  }
  await tx.pharmacyProduct.upsert({
    where: { id: productId },
    create: { id: productId, ...p.details },
    update: p.details,
  });
  if (input.controlled !== undefined) await setControlled(tx, productId, input.controlled);
  await keepCategory(tx, p.details.category);
  await setSalePrice(tx, productId, p.salePrice);
  return { id: productId, label: p.label };
}

export async function saveProduct(
  args: { id?: string; input: ProductInput; opening?: OpeningStockInput | null },
  actor: ActorContext,
): Promise<{ id: string }> {
  return writeTx(async (tx) => {
    const saved = await writeProduct(tx, args.id, args.input);
    if (args.opening) await addOpeningStock(tx, saved.id, saved.label, args.opening, actor);
    return { id: saved.id };
  });
}

export async function addProductOpening(
  args: { id: string; opening: OpeningStockInput },
  actor: ActorContext,
): Promise<{ ok: true }> {
  await writeTx(async (tx) => {
    const m = await tx.medicine.findUnique({ where: { id: args.id } });
    if (!m || m.isDeleted) throw new Error('This product no longer exists.');
    await addOpeningStock(tx, m.id, formatMedicineDisplayName(m.name, m.mg), args.opening, actor);
  });
  return { ok: true };
}

/** Soft-delete a product into the Recycle Bin only if it has no stock, purchase, or sales history left. */
export async function removeProduct(id: string): Promise<{ ok: true }> {
  const medicineId = String(id ?? '');
  await writeTx(async (tx) => {
    const medicine = await tx.medicine.findUnique({ where: { id: medicineId } });
    if (!medicine || medicine.isDeleted) throw new Error('This product no longer exists.');
    if ((await withHistory(tx, medicineId)).size > 0) {
      throw new Error('This product has stock, purchase, or sales history and cannot be deleted. Make it inactive instead.');
    }
    await tx.medicine.update({
      where: { id: medicineId },
      data: { isDeleted: true, deletedAt: new Date() },
    });
    await setRemoved(tx, medicineId, true);
  });
  return { ok: true };
}

/** After a sync: products that were deleted elsewhere, but came in before the reset that allowed it. */
export async function removeAgain(tx: Tx, medicineId: string): Promise<void> {
  if ((await withHistory(tx, medicineId)).size > 0) return;
  await tx.medicine.updateMany({ where: { id: medicineId, isDeleted: false }, data: { isDeleted: true, deletedAt: new Date() } });
}

/** Values of the existing product, so an empty cell in the file keeps them. */
async function currentInput(tx: Tx, id: string): Promise<ProductInput> {
  const m = await tx.medicine.findUniqueOrThrow({ where: { id }, include: { batches: true } });
  const d = await tx.pharmacyProduct.findUnique({ where: { id } });
  return {
    name: m.name,
    mg: m.mg,
    type: m.unit,
    genericName: m.genericName,
    company: d?.company,
    category: d?.category,
    rack: m.rackNumber,
    barcode: m.barcode,
    minStock: m.minStockAlert,
    salePrice: priceOf(m.batches),
    ...packSizes(parsePacks(d?.packUnits)),
    baseUnit: ownBaseUnit(d?.packUnits),
    packs: parsePacks(d?.packUnits),
    isActive: d?.isActive ?? true,
  };
}

const NEW_PRODUCT: Omit<ProductInput, 'name'> = {
  type: DEFAULT_MEDICINE_TYPE,
  minStock: 10,
  salePrice: 0,
  perStrip: 1,
  stripsPerBox: 1,
  isActive: true,
};

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Could not be saved.');

/** Each row stands alone: a bad row is reported and the others are still saved. */
export async function importProducts(rows: ImportRow[], actor: ActorContext): Promise<ImportResult> {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('The file has no rows.');
  if (rows.length > 200) throw new Error('Too many rows in one request.');
  const result: ImportResult = { created: 0, updated: 0, stockAdded: 0, stockSkipped: [], failed: [] };
  for (const { line, opening, ...cells } of rows) {
    const name = String(cells.name ?? '').trim();
    let saved: { id: string; label: string };
    try {
      if (!name) throw new Error('Medicine name is required.');
      const outcome = await writeTx(async (tx) => {
        const type = cells.type ?? DEFAULT_MEDICINE_TYPE;
        const mg = medicineTypeUsesMg(type) ? normalizeMedicineMg(cells.mg) : null;
        const same = await findSame(tx, name, mg);
        const existing = same && !same.isDeleted ? same.id : undefined;
        const base = existing ? await currentInput(tx, existing) : { ...NEW_PRODUCT, name };
        const filled = Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== undefined && v !== ''));
        const input = { ...base, ...filled, mg } as ProductInput;
        // The file knows strips and boxes only; other packs of the product stay.
        if (input.packs && (cells.perStrip !== undefined || cells.stripsPerBox !== undefined)) {
          const others = input.packs.filter((p) => p.unit !== 'Strip' && p.unit !== 'Box');
          const before = input.packs;
          const fromFile = buildPacks(input.perStrip, input.stripsPerBox);
          // A pack that did not change keeps its own price.
          input.packs = [...others, ...fromFile.map((n) => before.find((p) => p.unit === n.unit && p.size === n.size) ?? n)];
        }
        return { existing, product: await writeProduct(tx, existing, input) };
      });
      saved = outcome.product;
      if (outcome.existing) result.updated += 1;
      else result.created += 1;
    } catch (err) {
      result.failed.push({ line, name, reason: messageOf(err) });
      continue;
    }
    if (!opening) continue;
    try {
      await writeTx((tx) => addOpeningStock(tx, saved.id, saved.label, opening, actor));
      result.stockAdded += 1;
    } catch (err) {
      result.stockSkipped.push({ line, name, reason: messageOf(err) });
    }
  }
  return result;
}

/** Every batch that ever had stock. Empty ones too: a stock count may still find some. */
export async function listStock(): Promise<StockBatch[]> {
  const db = getPrisma();
  const [stock, details, batches] = await Promise.all([
    stockByBatch(db),
    readDetails(db),
    db.$queryRawUnsafe<
      Array<{
        id: string; medicineId: string; name: string; mg: number | null; unit: string; rackNumber: string | null;
        batchNumber: string; expiryMs: number; purchasePrice: number; salePrice: number;
      }>
    >(
      `SELECT b."id", b."medicineId", m."name", m."mg", m."unit", m."rackNumber", b."batchNumber",
              ${msOf('b."expiryDate"')} AS "expiryMs", ${amountOf('b."purchasePrice"')} AS "purchasePrice", ${amountOf('b."salePrice"')} AS "salePrice"
         FROM "MedicineBatch" b JOIN "Medicine" m ON m."id" = b."medicineId" ORDER BY b."expiryDate", b.rowid`,
    ),
  ]);
  const unitsById = new Map(details.map((d) => [d.id, d.packUnits]));
  return batches
    .filter((b) => stock.has(b.id))
    .map((b) => {
      const expiryDate = new Date(b.expiryMs);
      return {
        batchId: b.id,
        medicineId: b.medicineId,
        name: formatMedicineDisplayName(b.name, b.mg),
        type: b.unit,
        baseUnit: productBaseUnit(b.unit, unitsById.get(b.medicineId)),
        packs: parsePacks(unitsById.get(b.medicineId)),
        rack: b.rackNumber,
        batchNumber: b.batchNumber,
        expiryDate: hasExpiry(expiryDate) ? expiryDate.toISOString() : null,
        expired: isExpired(expiryDate),
        quantity: stock.get(b.id) ?? 0,
        unitCost: b.purchasePrice,
        salePrice: b.salePrice,
      };
    });
}
