import { amountOf, msOf } from '../database/raw';
import type { Tx } from './stock';

/** The whole catalog, read fast: every pharmacy screen needs it, and it can have thousands of rows. */
type Reader = Pick<Tx, '$queryRawUnsafe'>;

export interface CatalogMedicine {
  id: string;
  name: string;
  mg: number | null;
  unit: string;
  genericName: string | null;
  rackNumber: string | null;
  barcode: string | null;
  minStockAlert: number;
}

/** Medicines that are not in the recycle bin, by name. */
export async function readMedicines(tx: Reader): Promise<CatalogMedicine[]> {
  const rows = await tx.$queryRawUnsafe<CatalogMedicine[]>(
    `SELECT "id", "name", "mg", "unit", "genericName", "rackNumber", "barcode", "minStockAlert"
       FROM "Medicine" WHERE "isDeleted" = 0 ORDER BY "name"`,
  );
  return rows.map((m) => ({ ...m, mg: m.mg === null ? null : Number(m.mg), minStockAlert: Number(m.minStockAlert) }));
}

export interface ProductDetails {
  id: string;
  company: string | null;
  category: string | null;
  packUnits: string | null;
  isActive: boolean;
}

/** Also the small records kept in the same table (see clinic-rows.ts). */
export async function readDetails(tx: Reader): Promise<ProductDetails[]> {
  const rows = await tx.$queryRawUnsafe<ProductDetails[]>(
    'SELECT "id", "company", "category", "packUnits", "isActive" FROM "PharmacyProduct"',
  );
  return rows.map((d) => ({ ...d, isActive: Boolean(d.isActive) }));
}

export interface CatalogBatch {
  id: string;
  medicineId: string;
  expiryDate: Date;
  createdAt: Date;
  salePrice: number;
  unitTax: number;
  quantity: number;
}

/** The batches of each medicine, by batch number. */
export async function readBatches(tx: Reader): Promise<Map<string, CatalogBatch[]>> {
  const rows = await tx.$queryRawUnsafe<Array<Omit<CatalogBatch, 'expiryDate' | 'createdAt'> & { expiryMs: number; createdMs: number }>>(
    `SELECT "id", "medicineId", "quantity", ${amountOf('"salePrice"')} AS "salePrice", ${amountOf('"unitTax"')} AS "unitTax",
            ${msOf('"expiryDate"')} AS "expiryMs", ${msOf('"createdAt"')} AS "createdMs"
       FROM "MedicineBatch" ORDER BY "medicineId", "batchNumber"`,
  );
  const byMedicine = new Map<string, CatalogBatch[]>();
  for (const { expiryMs, createdMs, ...b } of rows) {
    const batch = { ...b, quantity: Number(b.quantity), expiryDate: new Date(expiryMs), createdAt: new Date(createdMs) };
    const list = byMedicine.get(b.medicineId);
    if (list) list.push(batch);
    else byMedicine.set(b.medicineId, [batch]);
  }
  return byMedicine;
}
