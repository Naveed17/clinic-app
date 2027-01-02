import { getPrisma } from '../database/client';
import { amountOf, msOf } from '../database/raw';
import {
  EXPIRY_WARNING_DAYS, expiresSoon, hasExpiry, isExpired, isLowStock, parsePacks, productBaseUnit, roundMoney, type PharmacyOverview,
} from '../../shared/pharmacy';
import { DEFAULT_MEDICINE_TYPE } from '../../shared/medicineTypes';
import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import { formatDatePK, todayPK } from '../utils/date';
import { salesReport } from './reports.service';
import { listSuppliers } from './suppliers.service';

const TREND_DAYS = 14;
const LIST_LENGTH = 8;
/** Bills emptied by a reset of the sales have the time 0. */
const NOT_RESET = new Date('2000-01-01');

/**
 * Bills made in the simple Billing after the pharmacy had started, which is only possible while
 * the module was off. They took nothing from the stock, so it has to be counted.
 */
async function billsWhileOff(): Promise<number> {
  const db = getPrisma();
  const [firstSale, lastCount] = await Promise.all([
    db.pharmacySale.findFirst({ where: { createdAt: { gt: NOT_RESET } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    db.pharmacyStockMovement.findFirst({ where: { kind: 'COUNT' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  if (!firstSale) return 0;
  const since = Math.max(firstSale.createdAt.getTime(), lastCount?.createdAt.getTime() ?? 0);
  const rows = await db.$queryRawUnsafe<Array<{ n: number | bigint }>>(
    `SELECT COUNT(*) AS n FROM "Invoice" i WHERE i.createdAt > ? AND i.isDeleted = 0
      AND NOT EXISTS (SELECT 1 FROM "PharmacySale" s WHERE s.id = i.id)`,
    since,
  );
  return Number(rows[0]?.n ?? 0);
}

async function recentSales(): Promise<PharmacyOverview['recentSales']> {
  const db = getPrisma();
  const sales = await db.pharmacySale.findMany({ where: { createdAt: { gt: NOT_RESET } }, orderBy: { createdAt: 'desc' }, take: LIST_LENGTH, select: { id: true } });
  const invoices = await db.invoice.findMany({
    where: { id: { in: sales.map((s) => s.id) }, isDeleted: false },
    orderBy: { createdAt: 'desc' },
    include: { patient: { select: { firstName: true, lastName: true } }, items: { where: { quantity: { gt: 0 } }, select: { description: true } } },
  });
  return invoices.map((i) => ({
    id: i.id,
    invoiceNumber: i.invoiceNumber,
    patientName: [i.patient.firstName, i.patient.lastName].filter(Boolean).join(' '),
    items: i.items.map((x) => x.description).join(', '),
    total: Number(i.total),
    status: i.status,
    at: i.createdAt.toISOString(),
  }));
}

const IN_STOCK = 'SELECT "batchId", "medicineId", SUM("quantity") AS q FROM "PharmacyStockMovement" GROUP BY "batchId"';

/** Active products at or under their limit, the emptiest first. Only these are read, not the whole catalog. */
async function lowProducts(): Promise<Array<PharmacyOverview['lowStockItems'][number]>> {
  const rows = await getPrisma().$queryRawUnsafe<
    Array<{ id: string; name: string; mg: number | null; unit: string; packUnits: string | null; minStock: number; stock: number | bigint }>
  >(
    `SELECT m."id", m."name", m."mg", m."unit", d."packUnits", m."minStockAlert" AS "minStock", COALESCE(s.q, 0) AS stock
       FROM "Medicine" m LEFT JOIN "PharmacyProduct" d ON d."id" = m."id"
       LEFT JOIN (SELECT "medicineId", SUM("quantity") AS q FROM "PharmacyStockMovement" GROUP BY "medicineId") s ON s."medicineId" = m."id"
      WHERE m."isDeleted" = 0 AND COALESCE(d."isActive", 1) <> 0 AND COALESCE(s.q, 0) <= m."minStockAlert" ORDER BY m."name"`,
  );
  return rows
    .map((m) => ({ ...m, isActive: true, minStock: Number(m.minStock), stock: Number(m.stock) }))
    .filter(isLowStock)
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name))
    .map((m) => ({
      id: m.id, name: formatMedicineDisplayName(m.name, m.mg), type: m.unit || DEFAULT_MEDICINE_TYPE, baseUnit: productBaseUnit(m.unit, m.packUnits),
      packs: parsePacks(m.packUnits), stock: m.stock, minStock: m.minStock,
    }));
}

async function stockValue(): Promise<number> {
  const rows = await getPrisma().$queryRawUnsafe<Array<{ value: number | null }>>(
    `SELECT SUM(MAX(0, s.q) * ${amountOf('b."purchasePrice"')}) AS value
       FROM (${IN_STOCK}) s JOIN "MedicineBatch" b ON b."id" = s."batchId" JOIN "Medicine" m ON m."id" = b."medicineId"`,
  );
  return roundMoney(Number(rows[0]?.value ?? 0));
}

/** Batches on the shelf that are expired or soon will be, in the order of the stock list. */
async function expiringBatches(): Promise<PharmacyOverview['expiringItems']> {
  const rows = await getPrisma().$queryRawUnsafe<
    Array<{ id: string; name: string; mg: number | null; unit: string; packUnits: string | null; batchNumber: string; expiryMs: number; q: number | bigint }>
  >(
    `SELECT b."id", m."name", m."mg", m."unit", d."packUnits", b."batchNumber", ${msOf('b."expiryDate"')} AS "expiryMs", s.q
       FROM (${IN_STOCK}) s JOIN "MedicineBatch" b ON b."id" = s."batchId" JOIN "Medicine" m ON m."id" = b."medicineId"
       LEFT JOIN "PharmacyProduct" d ON d."id" = m."id"
      WHERE s.q > 0 AND ${msOf('b."expiryDate"')} <= ? ORDER BY b."expiryDate", b.rowid`,
    Date.now() + (EXPIRY_WARNING_DAYS + 1) * 86_400_000,
  );
  return rows.flatMap((b) => {
    const expiryDate = new Date(b.expiryMs);
    const expired = isExpired(expiryDate);
    if (!hasExpiry(expiryDate) || !(expired || expiresSoon(expiryDate))) return [];
    return [{
      id: b.id, name: formatMedicineDisplayName(b.name, b.mg), type: b.unit, baseUnit: productBaseUnit(b.unit, b.packUnits), packs: parsePacks(b.packUnits),
      batchNumber: b.batchNumber, expiryDate: expiryDate.toISOString(), expired, quantity: Number(b.q),
    }];
  });
}

export async function getPharmacyOverview(): Promise<PharmacyOverview> {
  const today = todayPK();
  const [low, value, expiring, suppliers, trend, month, offBills, recent] = await Promise.all([
    lowProducts(),
    stockValue(),
    expiringBatches(),
    listSuppliers(),
    salesReport({ from: formatDatePK(new Date(Date.now() - (TREND_DAYS - 1) * 86_400_000)), to: today }),
    salesReport({ from: `${today.slice(0, 8)}01`, to: today }),
    billsWhileOff(),
    recentSales(),
  ]);
  const day = trend.days.find((d) => d.date === today);
  return {
    today: { bills: day?.bills ?? 0, net: day?.net ?? 0, profit: day?.profit ?? 0, services: day?.services ?? 0, returns: day?.returns ?? 0 },
    month: { bills: month.totals.bills, net: month.totals.net, profit: month.totals.profit },
    trend: trend.days.map((d) => ({ date: d.date, net: d.net, profit: d.profit })),
    topMedicines: month.medicines.filter((m) => m.net > 0).slice(0, 3).map((m) => ({ id: m.id, name: m.name, net: m.net })),
    recentSales: recent,
    stockValue: value,
    supplierDues: roundMoney(suppliers.reduce((sum, s) => sum + Math.max(0, s.balance), 0)),
    lowStock: low.length,
    outOfStock: low.filter((p) => p.stock <= 0).length,
    lowStockItems: low.slice(0, LIST_LENGTH),
    expiring: expiring.length,
    expired: expiring.filter((b) => b.expired).length,
    expiringItems: expiring.slice(0, LIST_LENGTH),
    billsWhileOff: offBills,
  };
}
