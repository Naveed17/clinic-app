import { getPrisma } from '../database/client';
import { expiresSoon, isLowStock, roundMoney, type PharmacyOverview } from '../../shared/pharmacy';
import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import { formatDatePK, todayPK } from '../utils/date';
import { listProducts, listStock } from './products.service';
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

export async function getPharmacyOverview(): Promise<PharmacyOverview> {
  const today = todayPK();
  const [products, stock, suppliers, trend, month, offBills, recent] = await Promise.all([
    listProducts(),
    listStock(),
    listSuppliers(),
    salesReport({ from: formatDatePK(new Date(Date.now() - (TREND_DAYS - 1) * 86_400_000)), to: today }),
    salesReport({ from: `${today.slice(0, 8)}01`, to: today }),
    billsWhileOff(),
    recentSales(),
  ]);
  const low = products.filter(isLowStock).sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
  // In the order of the stock list: what expires first is on top.
  const expiring = stock.filter((b) => b.quantity > 0 && b.expiryDate && (b.expired || expiresSoon(new Date(b.expiryDate))));
  const day = trend.days.find((d) => d.date === today);
  return {
    today: { bills: day?.bills ?? 0, net: day?.net ?? 0, profit: day?.profit ?? 0, services: day?.services ?? 0, returns: day?.returns ?? 0 },
    month: { bills: month.totals.bills, net: month.totals.net, profit: month.totals.profit },
    trend: trend.days.map((d) => ({ date: d.date, net: d.net, profit: d.profit })),
    topMedicines: month.medicines.filter((m) => m.net > 0).slice(0, 3).map((m) => ({ id: m.id, name: m.name, net: m.net })),
    recentSales: recent,
    stockValue: roundMoney(stock.reduce((sum, b) => sum + Math.max(0, b.quantity) * b.unitCost, 0)),
    supplierDues: roundMoney(suppliers.reduce((sum, s) => sum + Math.max(0, s.balance), 0)),
    lowStock: low.length,
    outOfStock: low.filter((p) => p.stock <= 0).length,
    lowStockItems: low.slice(0, LIST_LENGTH).map((p) => ({
      id: p.id, name: formatMedicineDisplayName(p.name, p.mg), type: p.type, baseUnit: p.baseUnit, packs: p.packs, stock: p.stock, minStock: p.minStock,
    })),
    expiring: expiring.length,
    expired: expiring.filter((b) => b.expired).length,
    expiringItems: expiring.slice(0, LIST_LENGTH).map((b) => ({
      id: b.batchId, name: b.name, type: b.type, baseUnit: b.baseUnit, packs: b.packs, batchNumber: b.batchNumber, expiryDate: b.expiryDate, expired: b.expired, quantity: b.quantity,
    })),
    billsWhileOff: offBills,
  };
}
