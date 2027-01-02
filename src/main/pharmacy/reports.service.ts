import { getPrisma } from '../database/client';
import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import { TAX_UNIT, productBaseUnit, roundMoney, type ReportDay, type SalesReport, type TaxReport } from '../../shared/pharmacy';
import { formatDatePK, localDayBoundsFromDateStr } from '../utils/date';
import { amountOf, msOf } from '../database/raw';
import { isTaxLine } from './tax.service';

const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

const emptyDay = (date: string): ReportDay => ({
  date, bills: 0, sales: 0, returns: 0, net: 0, cost: 0, profit: 0, services: 0, tax: 0, losses: 0,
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
    tax: roundMoney(d.tax),
    losses: roundMoney(d.losses),
  };
}

export function boundsOf(range: { from: string; to: string }): { start: Date; end: Date } {
  if (!isYmd(range?.from) || !isYmd(range?.to) || range.from > range.to) throw new Error('Choose the dates.');
  const start = localDayBoundsFromDateStr(range.from).dayStart;
  const end = localDayBoundsFromDateStr(range.to).dayEnd;
  if (end.getTime() - start.getTime() > 367 * 86_400_000) throw new Error('Choose at most one year.');
  return { start, end };
}

interface SaleLine {
  id: string;
  saleId: string;
  kind: string;
  lineType: string;
  medicineId: string | null;
  name: string;
  unit: string | null;
  baseQuantity: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  lineTotal: number;
  reason: string | null;
  createdByName: string | null;
  createdAt: Date;
}

/** The sold and returned lines of a period. */
async function readLines(from: Date, to: Date, order: 'ASC' | 'DESC'): Promise<SaleLine[]> {
  const rows = await getPrisma().$queryRawUnsafe<Array<Omit<SaleLine, 'createdAt'> & { ms: number }>>(
    `SELECT "id", "saleId", "kind", "lineType", "medicineId", "name", "unit", "baseQuantity", "reason", "createdByName",
            ${amountOf('"unitPrice"')} AS "unitPrice", ${amountOf('"unitCost"')} AS "unitCost",
            ${amountOf('"discount"')} AS "discount", ${amountOf('"lineTotal"')} AS "lineTotal", ${msOf('"createdAt"')} AS ms
       FROM "PharmacySaleLine" WHERE "createdAt" BETWEEN ? AND ? ORDER BY "createdAt" ${order}`,
    from.getTime(),
    to.getTime(),
  );
  return rows.map(({ ms, ...l }) => ({ ...l, baseQuantity: Number(l.baseQuantity), createdAt: new Date(ms) }));
}

/** The sales tax of a period, bill by bill: collected on the day of the bill, given back on the day of the return. */
export async function taxReport(range: { from: string; to: string }): Promise<TaxReport> {
  const { start, end } = boundsOf(range);
  const db = getPrisma();
  // The tax is the last line of its bill, a few milliseconds after the items.
  const from = new Date(start.getTime() - 60_000);
  const lines = await readLines(from, end, 'DESC');
  /** A bill, or one return: the lines of a return share their time. */
  const keyOf = (l: (typeof lines)[number]): string => (l.kind === 'RETURN' ? `${l.saleId} ${l.createdAt.getTime()}` : l.saleId);
  const items = new Map<string, number>();
  for (const l of lines) {
    if (!isTaxLine(l)) items.set(keyOf(l), (items.get(keyOf(l)) ?? 0) + Number(l.lineTotal) - Number(l.discount));
  }
  // The exact tax is the price of its line; the line total is what brought the bill to whole rupees.
  const taxes = lines.filter((l) => isTaxLine(l) && l.createdAt >= start && Number(l.unitPrice) > 0);

  const found = await db.$queryRawUnsafe<Array<{ id: string; invoiceNumber: string; firstName: string; lastName: string | null }>>(
    `SELECT i."id", i."invoiceNumber", p."firstName", p."lastName" FROM "Invoice" i JOIN "Patient" p ON p."id" = i."patientId"
      WHERE i."id" IN (SELECT "saleId" FROM "PharmacySaleLine" WHERE "createdAt" BETWEEN ? AND ? AND "unit" = ?)`,
    from.getTime(), end.getTime(), TAX_UNIT,
  );
  const bills = new Map(found.map((b) => [b.id, { invoiceNumber: b.invoiceNumber, patientName: [b.firstName, b.lastName].filter(Boolean).join(' ') }]));

  const rows = taxes.map((l): TaxReport['rows'][number] => {
    const returned = l.kind === 'RETURN';
    const sign = returned ? -1 : 1;
    const rate = l.name.match(/([\d.]+)%/)?.[1];
    return {
      id: l.id,
      at: l.createdAt.toISOString(),
      returned,
      invoiceNumber: bills.get(l.saleId)?.invoiceNumber ?? '',
      patientName: bills.get(l.saleId)?.patientName ?? '',
      net: sign * roundMoney(items.get(keyOf(l)) ?? 0),
      rate: rate === undefined ? null : Number(rate),
      tax: sign * roundMoney(Number(l.unitPrice)),
    };
  });
  const sum = (of: typeof rows, key: 'net' | 'tax'): number => roundMoney(of.reduce((all, r) => all + r[key], 0));
  return {
    collected: sum(rows.filter((r) => !r.returned), 'tax'),
    givenBack: Math.abs(sum(rows.filter((r) => r.returned), 'tax')),
    due: sum(rows, 'tax'),
    net: sum(rows, 'net'),
    rows,
  };
}

/**
 * Pharmacy figures of a period. A sale counts on the day it was made and a return on the day it
 * came back. Service and lab money is kept apart: it has no stock and no cost.
 */
export async function salesReport(range: { from: string; to: string }): Promise<SalesReport> {
  const { start, end } = boundsOf(range);
  const db = getPrisma();
  const within = { gte: start, lte: end };

  const [sales, lines, movements, payments] = await Promise.all([
    db.$queryRawUnsafe<Array<{ ms: number }>>(
      `SELECT ${msOf('"createdAt"')} AS ms FROM "PharmacySale" WHERE "createdAt" BETWEEN ? AND ?`, start.getTime(), end.getTime(),
    ),
    readLines(start, end, 'ASC'),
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
  /** The date of each quarter of an hour: asking the calendar for every line of a year is slow. */
  const dates = new Map<number, string>();
  const dayOf = (at: Date): ReportDay => {
    const quarter = Math.floor(at.getTime() / 900_000);
    const date = dates.get(quarter) ?? formatDatePK(at);
    dates.set(quarter, date);
    const day = days.get(date) ?? emptyDay(date);
    days.set(date, day);
    return day;
  };

  for (const s of sales) dayOf(new Date(s.ms)).bills += 1;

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
      if (!isTaxLine(l)) r.items = [r.items, `${l.name} × ${l.baseQuantity}`].filter(Boolean).join(', ');
      returns.set(key, r);
    }
    if (isTaxLine(l)) {
      day.tax += sign * Number(l.unitPrice);
      continue;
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

  // Names, of the medicines in this period only.
  const [catalog, batches, invoices] = await Promise.all([
    db.$queryRawUnsafe<Array<{ id: string; name: string; mg: number | null; unit: string; packUnits: string | null }>>(
      `SELECT m."id", m."name", m."mg", m."unit", d."packUnits" FROM "Medicine" m LEFT JOIN "PharmacyProduct" d ON d."id" = m."id"
        WHERE m."id" IN (
          SELECT "medicineId" FROM "PharmacySaleLine" WHERE "createdAt" BETWEEN ? AND ?
          UNION SELECT "medicineId" FROM "PharmacyStockMovement" WHERE "createdAt" BETWEEN ? AND ? AND "kind" IN ('COUNT', 'DAMAGE'))`,
      start.getTime(), end.getTime(), start.getTime(), end.getTime(),
    ),
    movements.length > 0 ? db.medicineBatch.findMany({ select: { id: true, batchNumber: true } }) : [],
    Promise.all(
      [...new Set([...returns.values()].map((r) => r.saleId))].map((id) =>
        db.invoice.findUnique({ where: { id }, select: { id: true, invoiceNumber: true, patient: { select: { firstName: true, lastName: true } } } }),
      ),
    ),
  ]);
  const medicineById = new Map(catalog.map((m) => [m.id, m]));
  const unitOf = (id: string): string => productBaseUnit(medicineById.get(id)?.unit ?? '', medicineById.get(id)?.packUnits);
  const batchById = new Map(batches.map((b) => [b.id, b.batchNumber]));
  const invoiceById = new Map(invoices.flatMap((i) => (i ? [[i.id, i] as const] : [])));

  const closed = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(closeDay);
  const sum = (key: Exclude<keyof ReportDay, 'date'>): number => roundMoney(closed.reduce((all, d) => all + d[key], 0));
  return {
    totals: {
      bills: sum('bills'), sales: sum('sales'), returns: sum('returns'), net: sum('net'), cost: sum('cost'),
      profit: sum('profit'), services: sum('services'), tax: sum('tax'), losses: sum('losses'), noCost,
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
