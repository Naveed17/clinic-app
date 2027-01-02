import type { Prisma } from '@prisma/client';
import { getPrisma } from '../database/client';
import { amountOf, msOf } from '../database/raw';
import { formatDatePK } from '../utils/date';
import { tokenFeeStatus } from '../../shared/tokenFee';

function atStartOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function localTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseReportDate(dateStr: string | undefined): string {
  const s = String(dateStr || localTodayYmd()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Invalid date. Use YYYY-MM-DD.');
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    throw new Error('Invalid date.');
  }
  return s;
}

function localDayBounds(dateStr: string): { dayStart: Date; dayEnd: Date } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return {
    dayStart: new Date(y, m - 1, d, 0, 0, 0, 0),
    dayEnd: new Date(y, m - 1, d, 23, 59, 59, 999),
  };
}

function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function personName(person: { firstName: string; lastName?: string | null }): string {
  return `${person.firstName} ${person.lastName || ''}`.trim();
}

function displayInvoiceStatus(status: string, _amountPaid: number, hasRefund: boolean): string {
  if (status !== 'VOID' && status !== 'DRAFT' && hasRefund) return 'REFUNDED';
  return status;
}

export async function getReportSummary(): Promise<{
  todaysPatients: number;
  todaysRevenue: number;
  monthlyRevenue: number;
}> {
  const now = new Date();
  const today = atStartOfDay(now);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const database = getPrisma();

  const [apptCountRes, todaysInvoices, monthlyInvoices] = await Promise.all([
    database.$queryRawUnsafe<{ count: number | bigint }[]>(
      `SELECT COUNT(DISTINCT "patientId") as count FROM "Appointment" WHERE "startsAt" >= ? AND "startsAt" < ? AND "status" <> 'CANCELLED'`,
      // Dates are stored as epoch ms integers — compare with numbers, not ISO text.
      today.getTime(),
      tomorrow.getTime(),
    ),
    database.invoice.aggregate({
      where: { createdAt: { gte: today, lt: tomorrow } },
      _sum: { total: true },
    }),
    database.invoice.aggregate({
      where: { createdAt: { gte: monthStart } },
      _sum: { total: true },
    }),
  ]);

  return {
    todaysPatients: Number(apptCountRes[0]?.count ?? 0),
    todaysRevenue: Number(todaysInvoices._sum.total ?? 0),
    monthlyRevenue: Number(monthlyInvoices._sum.total ?? 0),
  };
}

export interface OpdReportInput {
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  doctorId?: string | null;
}

function resolveReportDateRange(input: OpdReportInput = {}): { dateFrom: string; dateTo: string } {
  const legacy = input.date ? parseReportDate(input.date) : null;
  const dateFrom = parseReportDate(input.dateFrom ?? legacy ?? undefined);
  const dateTo = parseReportDate(input.dateTo ?? legacy ?? dateFrom);
  if (dateFrom > dateTo) throw new Error('Start date cannot be after end date.');
  return { dateFrom, dateTo };
}

export async function getOpdDailyReport(input: OpdReportInput = {}) {
  const { dateFrom, dateTo } = resolveReportDateRange(input);
  const doctorId = String(input.doctorId || '').trim() || null;
  const { dayStart: rangeStart } = localDayBounds(dateFrom);
  const { dayEnd: rangeEnd } = localDayBounds(dateTo);
  const database = getPrisma();

  let doctorName: string | null = null;
  if (doctorId) {
    const doctor = await database.user.findFirst({
      where: { id: doctorId, role: 'DOCTOR' },
      select: { firstName: true, lastName: true },
    });
    if (!doctor) throw new Error('Doctor not found.');
    doctorName = personName(doctor);
  }

  type TokenReportRow = {
    id: string;
    tokenNumber: number;
    date: string;
    status: string;
    consultationFee: unknown;
    feeDiscount: unknown;
    feeRefunded: unknown;
    feePaid: unknown;
    feeCollected: unknown;
    patientId: string;
    doctorId: string;
    createdAt: Date | string;
    patientFirstName: string;
    patientLastName: string;
    patientMrNumber: string | null;
    doctorFirstName: string;
    doctorLastName: string;
    doctorConsultationFee: unknown;
    appointmentFeeType: string | null;
  };

  const [rawTokens, matchingAppointments] = await Promise.all([
    doctorId
      ? database.$queryRawUnsafe<TokenReportRow[]>(
          `
          SELECT t.id, t.tokenNumber, t.date, t.status, t.consultationFee, t.feeDiscount, t.feeRefunded,
            t.feePaid, t.feeCollected,
            t.patientId, t.doctorId, t.createdAt,
            p.firstName as patientFirstName, p.lastName as patientLastName, p.mrNumber as patientMrNumber,
            u.firstName as doctorFirstName, u.lastName as doctorLastName,
            dp.consultationFee as doctorConsultationFee,
            NULL as appointmentFeeType
          FROM "Token" t
          JOIN "Patient" p ON p.id = t.patientId
          JOIN "User" u ON u.id = t.doctorId
          LEFT JOIN "DoctorProfile" dp ON dp.userId = t.doctorId
          WHERE t.date >= ? AND t.date <= ? AND t.doctorId = ? AND t.status <> 'CANCELLED'
          ORDER BY t.date DESC, t.tokenNumber DESC
          `,
          dateFrom,
          dateTo,
          doctorId,
        )
      : database.$queryRawUnsafe<TokenReportRow[]>(
          `
          SELECT t.id, t.tokenNumber, t.date, t.status, t.consultationFee, t.feeDiscount, t.feeRefunded,
            t.feePaid, t.feeCollected,
            t.patientId, t.doctorId, t.createdAt,
            p.firstName as patientFirstName, p.lastName as patientLastName, p.mrNumber as patientMrNumber,
            u.firstName as doctorFirstName, u.lastName as doctorLastName,
            dp.consultationFee as doctorConsultationFee,
            NULL as appointmentFeeType
          FROM "Token" t
          JOIN "Patient" p ON p.id = t.patientId
          JOIN "User" u ON u.id = t.doctorId
          LEFT JOIN "DoctorProfile" dp ON dp.userId = t.doctorId
          WHERE t.date >= ? AND t.date <= ? AND t.status <> 'CANCELLED'
          ORDER BY t.date DESC, t.tokenNumber DESC
          `,
          dateFrom,
          dateTo,
        ),
    database.appointment.findMany({
      where: {
        startsAt: { gte: rangeStart, lte: rangeEnd },
        ...(doctorId ? { providerId: doctorId } : {}),
      },
      select: { patientId: true, providerId: true, feeType: true, startsAt: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const apptFeeMap = new Map<string, string>();
  for (const appt of matchingAppointments) {
    const dStr = formatDatePK(appt.startsAt);
    const key = `${appt.patientId}_${appt.providerId}_${dStr}`;
    if (!apptFeeMap.has(key)) {
      apptFeeMap.set(key, appt.feeType || 'PAID');
    }
  }

  const tokens = rawTokens.map((t) => ({
    ...t,
    appointmentFeeType: apptFeeMap.get(`${t.patientId}_${t.doctorId}_${t.date}`) ?? null,
  }));

  const patientDoctors = new Map<string, Set<string>>();
  for (const token of tokens) {
    const name = personName({ firstName: token.doctorFirstName, lastName: token.doctorLastName });
    if (!patientDoctors.has(token.patientId)) patientDoctors.set(token.patientId, new Set());
    patientDoctors.get(token.patientId)!.add(name);
  }

  const invoiceWhere: Prisma.InvoiceWhereInput = {
    createdAt: { gte: rangeStart, lte: rangeEnd },
  };
  if (doctorId) {
    const tokenPatientIds = [...new Set(tokens.map((token) => token.patientId))].slice(0, 500);
    const or: Prisma.InvoiceWhereInput[] = [{ appointment: { providerId: doctorId } }];
    if (tokenPatientIds.length) or.push({ patientId: { in: tokenPatientIds } });
    invoiceWhere.OR = or;
  }

  const invoices = await database.invoice.findMany({
    where: invoiceWhere,
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      total: true,
      amountPaid: true,
      createdAt: true,
      patientId: true,
      patient: { select: { firstName: true, lastName: true } },
      appointment: { select: { provider: { select: { firstName: true, lastName: true } } } },
      payments: { select: { amount: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  const pharmacySales = await database.pharmacySale.findMany({
    where: { createdAt: { gte: rangeStart, lte: rangeEnd } },
    select: { id: true },
  });
  const pharmacyIds = new Set(pharmacySales.map((sale) => sale.id));

  const invoiceRows = invoices.map((invoice) => {
    const pharmacy = pharmacyIds.has(invoice.id);
    const amountPaid = roundMoney(Number(invoice.amountPaid));
    const refunded = roundMoney(
      invoice.payments.reduce((sum, payment) => sum + (Number(payment.amount) < 0 ? -Number(payment.amount) : 0), 0),
    );
    const total = roundMoney(Number(invoice.total));
    const hasRefund = invoice.payments.some((payment) => Number(payment.amount) < 0);
    const status = pharmacy ? invoice.status : displayInvoiceStatus(invoice.status, amountPaid, hasRefund);
    const names = new Set<string>();
    if (invoice.appointment?.provider) names.add(personName(invoice.appointment.provider));
    for (const name of patientDoctors.get(invoice.patientId) ?? []) names.add(name);
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      patientName: personName(invoice.patient),
      doctors: [...names].join(', ') || '—',
      status,
      total,
      amountPaid,
      refunded,
      outstanding: roundMoney(Math.max(0, total - amountPaid)),
      createdAt: invoice.createdAt.toISOString(),
      pharmacy,
    };
  });

  const countableInvoices = invoiceRows.filter((row) => row.status !== 'VOID' && row.status !== 'DRAFT');
  const pharmacyRows = countableInvoices.filter((row) => row.pharmacy);
  const invoiceBilled = roundMoney(countableInvoices.reduce((sum, row) => sum + row.total, 0));
  const invoiceCollected = roundMoney(countableInvoices.reduce((sum, row) => sum + row.amountPaid, 0));
  const invoiceRefunded = roundMoney(countableInvoices.reduce((sum, row) => sum + row.refunded, 0));

  const feeRows = tokens.map((token) => {
    const rawGross = roundMoney(Number(token.consultationFee));
    const doctorDefaultFee = roundMoney(Number(token.doctorConsultationFee));
    const apptType = String(token.appointmentFeeType || '').toUpperCase();

    let gross = rawGross > 0 ? rawGross : (doctorDefaultFee > 0 ? doctorDefaultFee : 0);
    let discounted = roundMoney(Number(token.feeDiscount));
    const refunded = roundMoney(Number(token.feeRefunded));
    let feeType: 'PAID' | 'FREE' | 'HALF' | 'DISCOUNTED';

    if (apptType === 'FREE' || (rawGross === 0 && (token.consultationFee !== null && token.consultationFee !== undefined)) || gross === 0) {
      feeType = 'FREE';
      gross = 0;
      discounted = 0;
    } else {
      if (apptType === 'HALF' && discounted === 0) {
        discounted = roundMoney(gross / 2);
      }
      const isHalf = discounted > 0 && Math.abs(discounted - gross / 2) <= 1;
      if (discounted >= gross) {
        feeType = 'FREE';
      } else if (isHalf) {
        feeType = 'HALF';
      } else if (discounted > 0) {
        feeType = 'DISCOUNTED';
      } else {
        feeType = 'PAID';
      }
    }

    const collected = roundMoney(Math.max(0, gross - discounted));
    const net = roundMoney(Math.max(0, collected - refunded));
    // Pay-later tokens: only what was really received counts; the rest is unpaid.
    const { paid: received, due: unpaid } = tokenFeeStatus({ ...token, consultationFee: gross, feeDiscount: discounted });

    return {
      id: token.id,
      tokenNumber: Number(token.tokenNumber),
      date: String(token.date),
      patientName: personName({ firstName: token.patientFirstName, lastName: token.patientLastName }),
      mrNumber: token.patientMrNumber || null,
      doctorId: token.doctorId,
      doctorName: personName({ firstName: token.doctorFirstName, lastName: token.doctorLastName }),
      status: token.status,
      feeType,
      consultationFee: gross,
      feeDiscount: discounted,
      feeRefunded: refunded,
      net,
      received,
      unpaid,
      createdAt: token.createdAt instanceof Date ? token.createdAt.toISOString() : String(token.createdAt),
    };
  });

  const byDoctorMap = new Map<
    string,
    {
      doctorId: string;
      doctorName: string;
      tokens: number;
      paidCount: number;
      discountedCount: number;
      halfCount: number;
      freeCount: number;
      collected: number;
      discounted: number;
      refunded: number;
      net: number;
      received: number;
      unpaid: number;
      unpaidCount: number;
    }
  >();
  for (const row of feeRows) {
    const current = byDoctorMap.get(row.doctorId) ?? {
      doctorId: row.doctorId,
      doctorName: row.doctorName,
      tokens: 0,
      paidCount: 0,
      discountedCount: 0,
      halfCount: 0,
      freeCount: 0,
      collected: 0,
      discounted: 0,
      refunded: 0,
      net: 0,
      received: 0,
      unpaid: 0,
      unpaidCount: 0,
    };
    current.tokens += 1;
    if (row.feeType === 'FREE') {
      current.freeCount += 1;
    } else if (row.feeType === 'HALF') {
      current.halfCount += 1;
    } else if (row.feeType === 'DISCOUNTED') {
      current.discountedCount += 1;
    } else {
      current.paidCount += 1;
    }
    current.collected = roundMoney(current.collected + (row.consultationFee - row.feeDiscount));
    current.discounted = roundMoney(current.discounted + row.feeDiscount);
    current.refunded = roundMoney(current.refunded + row.feeRefunded);
    current.net = roundMoney(current.net + row.net);
    current.received = roundMoney(current.received + row.received);
    current.unpaid = roundMoney(current.unpaid + row.unpaid);
    if (row.unpaid > 0) current.unpaidCount += 1;
    byDoctorMap.set(row.doctorId, current);
  }

  const overallPaidCount = feeRows.filter((r) => r.feeType === 'PAID').length;
  const overallHalfCount = feeRows.filter((r) => r.feeType === 'HALF').length;
  const overallDiscountedCount = feeRows.filter((r) => r.feeType === 'DISCOUNTED').length;
  const overallFreeCount = feeRows.filter((r) => r.feeType === 'FREE').length;

  return {
    date: dateFrom === dateTo ? dateFrom : `${dateFrom} — ${dateTo}`,
    dateFrom,
    dateTo,
    doctorId,
    doctorName,
    invoices: {
      rows: invoiceRows,
      count: countableInvoices.length,
      billed: invoiceBilled,
      collected: invoiceCollected,
      refunded: invoiceRefunded,
      outstanding: roundMoney(Math.max(0, invoiceBilled - invoiceCollected)),
      /** The part of the figures above that was sold in the pharmacy. */
      pharmacy: {
        count: pharmacyRows.length,
        collected: roundMoney(pharmacyRows.reduce((sum, row) => sum + row.amountPaid, 0)),
        refunded: roundMoney(pharmacyRows.reduce((sum, row) => sum + row.refunded, 0)),
      },
    },
    fees: {
      rows: feeRows,
      byDoctor: [...byDoctorMap.values()],
      count: feeRows.length,
      paidCount: overallPaidCount,
      halfCount: overallHalfCount,
      discountedCount: overallDiscountedCount,
      freeCount: overallFreeCount,
      collected: roundMoney(feeRows.reduce((sum, row) => sum + (row.consultationFee - row.feeDiscount), 0)),
      discounted: roundMoney(feeRows.reduce((sum, row) => sum + row.feeDiscount, 0)),
      refunded: roundMoney(feeRows.reduce((sum, row) => sum + row.feeRefunded, 0)),
      net: roundMoney(feeRows.reduce((sum, row) => sum + row.net, 0)),
      /** Actually received (at the visit + collected later). */
      received: roundMoney(feeRows.reduce((sum, row) => sum + row.received, 0)),
      /** Pay-later fees not collected yet. */
      unpaid: roundMoney(feeRows.reduce((sum, row) => sum + row.unpaid, 0)),
      unpaidCount: feeRows.filter((row) => row.unpaid > 0).length,
    },
  };
}

const STATS_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATS_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function statsStartOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function statsTopReasonFromList(list: { reason: string | null }[]): { topReason: string; topCount: number } {
  const counts: Record<string, number> = {};
  list.forEach((a) => {
    const raw = (a.reason && a.reason.trim()) || 'Unspecified';
    counts[raw] = (counts[raw] ?? 0) + 1;
  });
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return { topReason: '—', topCount: 0 };
  return { topReason: entries[0][0], topCount: entries[0][1] };
}

function statsDayOrdinal(n: number): string {
  const j = n % 10;
  const k = n % 100;
  if (j === 1 && k !== 11) return `${n}st`;
  if (j === 2 && k !== 12) return `${n}nd`;
  if (j === 3 && k !== 13) return `${n}rd`;
  return `${n}th`;
}

export interface ClinicStatistics {
  totalAppointments: number;
  completedAppointments: number;
  completionRate: number;
  totalRevenue: number;
  totalPatients: number;
  overview: {
    weekly: { label: string; appointments: number; revenue: number }[];
    monthly: { label: string; appointments: number; revenue: number }[];
    yearly: { label: string; appointments: number; revenue: number }[];
  };
  monthlyAppointments: { month: string; appointments: number }[];
  monthlyRevenue: { month: string; revenue: number }[];
  statusCounts: Record<string, number>;
  reasonYears: number[];
  reasonTrends: {
    byYear: Record<number, { label: string; fullLabel: string; total: number; topReason: string; topCount: number }[]>;
    byMonth: Record<number, { label: string; fullLabel: string; total: number; topReason: string; topCount: number }[]>;
  };
}

export async function getClinicStatistics(): Promise<ClinicStatistics> {
  const prisma = getPrisma();
  const now = new Date();
  const currentYear = now.getFullYear();

  const [totalPatients, appts, invoices] = await Promise.all([
    prisma.patient.count(),
    prisma.$queryRawUnsafe<Array<{ startsAt: number; status: string; reason: string | null }>>(
      `SELECT ${msOf('"startsAt"')} AS "startsAt", "status", "reason" FROM "Appointment" ORDER BY "Appointment"."startsAt"`,
    ),
    prisma.$queryRawUnsafe<Array<{ createdAt: number; total: number }>>(
      `SELECT ${msOf('"createdAt"')} AS "createdAt", ${amountOf('"total"')} AS "total" FROM "Invoice"`,
    ),
  ]);

  const totalAppts = appts.length;
  const completedAppts = appts.filter((a) => a.status === 'COMPLETED').length;
  const completionRate = totalAppts ? Math.round((completedAppts / totalAppts) * 100) : 0;
  const totalRevenue = invoices.reduce((s, inv) => s + Number(inv.total || 0), 0);

  // One pass: bucket every record by its LOCAL year / month / day (same rules as before:
  // new Date(x).getFullYear()/getMonth()/getDate()), instead of re-filtering all rows per bucket.
  const dayKey = (y: number, m: number, d: number) => `${y}-${m}-${d}`;
  const monthKey = (y: number, m: number) => `${y}-${m}`;
  const add = (map: Map<string | number, number>, key: string | number, by: number) =>
    map.set(key, (map.get(key) ?? 0) + by);
  const push = <T,>(map: Map<string, T[]>, key: string, item: T) => {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };

  const statusCounts: Record<string, number> = {};
  const apptsByDay = new Map<string | number, number>();
  const apptsByMonth = new Map<string | number, number>();
  const apptsByYear = new Map<string | number, number>();
  const apptListByMonth = new Map<string, typeof appts>();
  const apptListByDay = new Map<string, typeof appts>();
  const yearSet = new Set<number>([currentYear]);
  for (const a of appts) {
    statusCounts[a.status] = (statusCounts[a.status] ?? 0) + 1;
    const t = new Date(a.startsAt);
    const y = t.getFullYear();
    const m = t.getMonth();
    const d = t.getDate();
    if (Number.isNaN(y)) continue;
    yearSet.add(y);
    add(apptsByDay, dayKey(y, m, d), 1);
    add(apptsByMonth, monthKey(y, m), 1);
    add(apptsByYear, y, 1);
    push(apptListByMonth, monthKey(y, m), a);
    push(apptListByDay, dayKey(y, m, d), a);
  }

  const revByDay = new Map<string | number, number>();
  const revByMonth = new Map<string | number, number>();
  const revByYear = new Map<string | number, number>();
  for (const inv of invoices) {
    const t = new Date(inv.createdAt);
    const y = t.getFullYear();
    if (Number.isNaN(y)) continue;
    const m = t.getMonth();
    const amount = Number(inv.total || 0);
    add(revByDay, dayKey(y, m, t.getDate()), amount);
    add(revByMonth, monthKey(y, m), amount);
    add(revByYear, y, amount);
  }

  // Overview Weekly (last 7 days)
  const weekly = Array.from({ length: 7 }, (_, i) => {
    const day = statsStartOfDay(now);
    day.setDate(day.getDate() - (6 - i));
    const key = dayKey(day.getFullYear(), day.getMonth(), day.getDate());
    return {
      label: `${STATS_WEEKDAYS[day.getDay()]} ${day.getDate()}`,
      appointments: apptsByDay.get(key) ?? 0,
      revenue: revByDay.get(key) ?? 0,
    };
  });

  // Overview Monthly (last 12 months)
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    return {
      label: `${STATS_MONTHS[m]} ${String(y).slice(2)}`,
      appointments: apptsByMonth.get(monthKey(y, m)) ?? 0,
      revenue: revByMonth.get(monthKey(y, m)) ?? 0,
    };
  });

  // Overview Yearly (last 5 years)
  const yearly = Array.from({ length: 5 }, (_, i) => {
    const y = now.getFullYear() - (4 - i);
    return { label: String(y), appointments: apptsByYear.get(y) ?? 0, revenue: revByYear.get(y) ?? 0 };
  });

  // Monthly breakdown for Jan - Dec of current year
  const monthlyAppts = STATS_MONTHS.map((month, i) => ({
    month,
    appointments: apptsByMonth.get(monthKey(currentYear, i)) ?? 0,
  }));

  const monthlyRevenue = STATS_MONTHS.map((month, i) => ({
    month,
    revenue: revByMonth.get(monthKey(currentYear, i)) ?? 0,
  }));

  // Reason Years
  const reasonYears = Array.from(yearSet).sort((a, b) => b - a);

  // Reason Trends
  const reasonTrendsByYear: Record<number, { label: string; fullLabel: string; total: number; topReason: string; topCount: number }[]> = {};
  const reasonTrendsByMonth: Record<number, { label: string; fullLabel: string; total: number; topReason: string; topCount: number }[]> = {};

  for (const yr of reasonYears) {
    reasonTrendsByYear[yr] = STATS_MONTHS.map((month, i) => {
      const inMonth = apptListByMonth.get(monthKey(yr, i)) ?? [];
      const top = statsTopReasonFromList(inMonth);
      return {
        label: month,
        fullLabel: new Date(yr, i, 1).toLocaleString('en', { month: 'long' }),
        total: inMonth.length,
        ...top,
      };
    });

    const monthIdx = yr === now.getFullYear() ? now.getMonth() : 11;
    const daysInMonth = new Date(yr, monthIdx + 1, 0).getDate();
    const monthName = new Date(yr, monthIdx, 1).toLocaleString('en', { month: 'long' });

    reasonTrendsByMonth[yr] = Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1;
      const inDay = apptListByDay.get(dayKey(yr, monthIdx, day)) ?? [];
      const top = statsTopReasonFromList(inDay);
      return {
        label: String(day),
        fullLabel: `${statsDayOrdinal(day)} of ${monthName}`,
        total: inDay.length,
        ...top,
      };
    });
  }

  return {
    totalAppointments: totalAppts,
    completedAppointments: completedAppts,
    completionRate,
    totalRevenue,
    totalPatients,
    overview: {
      weekly,
      monthly,
      yearly,
    },
    monthlyAppointments: monthlyAppts,
    monthlyRevenue,
    statusCounts,
    reasonYears,
    reasonTrends: {
      byYear: reasonTrendsByYear,
      byMonth: reasonTrendsByMonth,
    },
  };
}

