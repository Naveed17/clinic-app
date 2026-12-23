import { getPrisma } from '../database/client';
import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import { productBaseUnit, roundMoney, type ReportDay, type SalesReport } from '../../shared/pharmacy';
import { formatDatePK, localDayBoundsFromDateStr } from '../utils/date';

const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

const emptyDay = (date: string): ReportDay => ({
  date, bills: 0, sales: 0, returns: 0, net: 0, cost: 0, profit: 0, services: 0, losses: 0,
});

/** Adds in whole paisas at the end only: thousands of small amounts must not drift. */
function closeDay(d: ReportDay): ReportDay {
  const net = roundMoney(d.sales - d.returns);
  const cost = roundMoney(d.cost);
  return {
    ...d,
    sales: roundMoney(d.sales),
    returns: roundMoney(d.returns),
    net,
    cost,
    profit: roundMoney(net - cost),
    services: roundMoney(d.services),
    losses: roundMoney(d.losses),
  };
}

/**
 * Pharmacy figures of a period. A sale counts on the day it was made and a return on the day it
 * came back. Service and lab money is kept apart: it has no stock and no cost.
 */
export async function salesReport(range: { from: string; to: string }): Promise<SalesReport> {
  if (!isYmd(range?.from) || !isYmd(range?.to) || range.from > range.to) throw new Error('Choose the dates.');
  const start = localDayBoundsFromDateStr(range.from).dayStart;
  const end = localDayBoundsFromDateStr(range.to).dayEnd;
  if (end.getTime() - start.getTime() > 367 * 86_400_000) throw new Error('Choose at most one year.');
  const db = getPrisma();
  const within = { gte: start, lte: end };

  const [sales, lines, movements, payments] = await Promise.all([
    db.pharmacySale.findMany({ where: { createdAt: within }, select: { createdAt: true } }),
    db.pharmacySaleLine.findMany({ where: { createdAt: within }, orderBy: { createdAt: 'asc' } }),
    db.pharmacyStockMovement.findMany({
      where: { createdAt: within, kind: { in: ['COUNT', 'DAMAGE'] }, quantity: { not: 0 } },
      orderBy: { createdAt: 'desc' },
    }),
    db.$queryRawUnsafe<Array<{ method: string; amount: number }>>(
      `SELECT p.method, SUM(p.amount) AS amount FROM "Payment" p JOIN "PharmacySale" s ON s.id = p.invoiceId
        WHERE p.paidAt BETWEEN ? AND ? GROUP BY p.method ORDER BY amount DESC`,
      start.getTime(),
      end.getTime(),
    ),
  ]);

  const days = new Map<string, ReportDay>();
  for (let t = new Date(start); t <= end; t.setDate(t.getDate() + 1)) {
    const date = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    days.set(date, emptyDay(date));
  }
  const dayOf = (at: Date): ReportDay => {
    const date = formatDatePK(at);
    const day = days.get(date) ?? emptyDay(date);
    days.set(date, day);
    return day;
  };

  for (const s of sales) dayOf(s.createdAt).bills += 1;

  const medicines = new Map<string, SalesReport['medicines'][number]>();
  const returns = new Map<string, SalesReport['returns'][number] & { saleId: string }>();
  let noCost = 0;
  for (const l of lines) {
    const back = l.kind === 'RETURN';
    const sign = back ? -1 : 1;
    const amount = Number(l.lineTotal) - Number(l.discount);
    const day = dayOf(l.createdAt);
    if (back) {
      const key = `${l.saleId} ${l.createdAt.getTime()}`;
      const r = returns.get(key) ?? {
        saleId: l.saleId, at: l.createdAt.toISOString(), invoiceNumber: '', patientName: '', items: '', reason: l.reason ?? '', by: l.createdByName, amount: 0,
      };
      r.amount = roundMoney(r.amount + amount);
      r.items = [r.items, `${l.name} × ${l.baseQuantity}`].filter(Boolean).join(', ');
      returns.set(key, r);
    }
    if (l.lineType === 'SERVICE') {
      day.services += sign * amount;
      continue;
    }
    if (back) day.returns += amount;
    else day.sales += amount;
    const cost = sign * Number(l.unitCost) * l.baseQuantity;
    day.cost += cost;
    if (!back && Number(l.unitCost) <= 0) noCost += 1;
    const id = l.medicineId ?? l.name;
    const m = medicines.get(id) ?? { id, name: l.name, unit: '', quantity: 0, net: 0, cost: 0, profit: 0 };
    m.quantity += sign * l.baseQuantity;
    m.net += sign * amount;
    m.cost += cost;
    medicines.set(id, m);
  }
  for (const m of movements) dayOf(m.createdAt).losses -= m.quantity * Number(m.unitCost);

  // Names. Everything is read at once: a year of ids would be too long for an IN list.
  const [catalog, details, batches, invoices] = await Promise.all([
    db.medicine.findMany({ select: { id: true, name: true, mg: true, unit: true } }),
    db.pharmacyProduct.findMany({ select: { id: true, packUnits: true } }),
    movements.length > 0 ? db.medicineBatch.findMany({ select: { id: true, batchNumber: true } }) : [],
    Promise.all(
      [...new Set([...returns.values()].map((r) => r.saleId))].map((id) =>
        db.invoice.findUnique({ where: { id }, select: { id: true, invoiceNumber: true, patient: { select: { firstName: true, lastName: true } } } }),
      ),
    ),
  ]);
  const medicineById = new Map(catalog.map((m) => [m.id, m]));
  const unitsById = new Map(details.map((d) => [d.id, d.packUnits]));
  const unitOf = (id: string): string => productBaseUnit(medicineById.get(id)?.unit ?? '', unitsById.get(id));
  const batchById = new Map(batches.map((b) => [b.id, b.batchNumber]));
  const invoiceById = new Map(invoices.flatMap((i) => (i ? [[i.id, i] as const] : [])));

  const closed = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(closeDay);
  const sum = (key: Exclude<keyof ReportDay, 'date'>): number => roundMoney(closed.reduce((all, d) => all + d[key], 0));
  return {
    totals: {
      bills: sum('bills'), sales: sum('sales'), returns: sum('returns'), net: sum('net'), cost: sum('cost'),
      profit: sum('profit'), services: sum('services'), losses: sum('losses'), noCost,
    },
    days: closed,
    medicines: [...medicines.values()]
      .map((m) => {
        const net = roundMoney(m.net);
        const cost = roundMoney(m.cost);
        return { ...m, unit: unitOf(m.id), net, cost, profit: roundMoney(net - cost) };
      })
      .sort((a, b) => b.net - a.net),
    payments: payments.map((p) => ({ method: p.method, amount: roundMoney(Number(p.amount)) })),
    returns: [...returns.values()].reverse().map(({ saleId, ...r }) => {
      const invoice = invoiceById.get(saleId);
      return {
        ...r,
        invoiceNumber: invoice?.invoiceNumber ?? '',
        patientName: [invoice?.patient.firstName, invoice?.patient.lastName].filter(Boolean).join(' '),
      };
    }),
    adjustments: movements.map((m) => {
      const medicine = medicineById.get(m.medicineId);
      return {
        id: m.id,
        at: m.createdAt.toISOString(),
        name: medicine ? formatMedicineDisplayName(medicine.name, medicine.mg) : '',
        unit: unitOf(m.medicineId),
        batchNumber: batchById.get(m.batchId) ?? '',
        quantity: m.quantity,
        value: roundMoney(m.quantity * Number(m.unitCost)),
        reason: m.kind === 'DAMAGE' ? `Returned by a patient, not fit to sell: ${m.reason ?? ''}` : (m.reason ?? ''),
        by: m.createdByName,
      };
    }),
  };
}
