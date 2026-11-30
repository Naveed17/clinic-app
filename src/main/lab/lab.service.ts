import { randomUUID } from 'node:crypto';
import { getPrisma } from '../database/client';
import { localDayBoundsFromDateStr, todayPK } from '../utils/date';

export interface LabOrderInput {
  patientId: string;
  orderedById: string;
  tokenId?: string | null;
  test: string;
  testId?: string | null;
  price?: number;
  notes?: string | null;
}

export interface LabTestCatalogInput {
  id?: string;
  key: string;
  name: string;
  category?: string | null;
  price: number;
  specimen?: string | null;
  method?: string | null;
  parametersJson?: string | null;
  isActive?: boolean;
}

const include = {
  patient: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      mrNumber: true,
      dateOfBirth: true,
      phone: true,
      bloodGroup: true,
      primaryDoctor: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  orderedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
  token: {
    select: {
      id: true,
      tokenNumber: true,
      doctor: { select: { id: true, firstName: true, lastName: true } },
    },
  },
} as const;

type LabOrderWithRelations = {
  id: string;
  patientId: string;
  orderedById: string;
  tokenId: string | null;
  test: string;
  status: string;
  result: string | null;
  notes: string | null;
  orderedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  patient: {
    id: string;
    firstName: string;
    lastName: string | null;
    mrNumber: string;
    dateOfBirth: Date | null;
    phone: string | null;
    bloodGroup: string | null;
    primaryDoctor?: { id: string; firstName: string; lastName: string } | null;
  };
  orderedBy: { id: string; firstName: string; lastName: string; role?: string };
  token: { id: string; tokenNumber: number; doctor?: { id: string; firstName: string; lastName: string } | null } | null;
};

function serialize(order: LabOrderWithRelations) {
  const doctor =
    (order.orderedBy && order.orderedBy.role === 'DOCTOR' ? order.orderedBy : null) ||
    order.token?.doctor ||
    order.patient.primaryDoctor ||
    order.orderedBy;

  const rawDocName = doctor ? `${doctor.firstName} ${doctor.lastName}`.trim() : '';
  const resolvedOrderedByName = rawDocName
    ? rawDocName.startsWith('Dr.') ? rawDocName : `Dr. ${rawDocName}`
    : '—';

  return {
    ...order,
    price: Number((order as { price?: unknown }).price ?? 0),
    tokenNumber: order.token?.tokenNumber ?? null,
    patientName: `${order.patient.firstName} ${order.patient.lastName || ''}`.trim(),
    orderedByName: resolvedOrderedByName,
    patientMrNumber: order.patient.mrNumber,
    patientDob: order.patient.dateOfBirth,
    patientPhone: order.patient.phone,
    patientBloodGroup: order.patient.bloodGroup,
  };
}

export async function listLabOrders(limit: number = 200) {
  const orders = await getPrisma().labOrder.findMany({
    include,
    orderBy: { orderedAt: 'desc' }, // Latest order sab se top par
    take: limit,
  });
  return orders.map(serialize);
}

export async function getLabOrder(id: string) {
  const order = await getPrisma().labOrder.findUnique({ where: { id }, include });
  return order ? serialize(order) : null;
}

export async function listLabOrdersByToken(tokenId: string) {
  const orders = await getPrisma().labOrder.findMany({
    where: { tokenId },
    include,
    orderBy: { createdAt: 'desc' },
  });
  return orders.map(serialize);
}

export async function listLabOrdersByPatient(patientId: string) {
  const orders = await getPrisma().labOrder.findMany({
    where: { patientId },
    include,
    orderBy: { orderedAt: 'desc' },
    take: 100,
  });
  return orders.map(serialize);
}

export async function createLabOrder(input: LabOrderInput) {
  const db = getPrisma();
  let resolvedTestId = input.testId ?? null;
  let resolvedPrice = Number.isFinite(Number(input.price)) ? Math.max(0, Number(input.price)) : 0;

  if (resolvedTestId || (!input.price && input.test)) {
    const catalogRow = resolvedTestId
      ? await db.labTest.findUnique({ where: { id: resolvedTestId } })
      : await db.labTest.findFirst({
          where: {
            isActive: true,
            OR: [{ key: input.test.trim().toLowerCase() }, { name: input.test.trim() }],
          },
        });
    if (catalogRow) {
      resolvedTestId = catalogRow.id;
      if (input.price === undefined || input.price === null) {
        resolvedPrice = Number(catalogRow.price || 0);
      }
    }
  }

  const order = await db.labOrder.create({
    data: {
      patientId: input.patientId,
      orderedById: input.orderedById,
      tokenId: input.tokenId ?? null,
      test: input.test,
      testId: resolvedTestId,
      price: resolvedPrice,
      notes: input.notes?.trim() || null,
      updatedAt: new Date(),
    },
    include,
  });
  return serialize(order);
}

export async function updateLabOrderStatus(id: string, status: string) {
  const order = await getPrisma().labOrder.update({
    where: { id },
    data: { status: status as import('@prisma/client').LabOrderStatus, updatedAt: new Date() },
    include,
  });
  return serialize(order);
}

function computeLabFlag(numericValue: number | null, rangeLow: number | null, rangeHigh: number | null): string {
  if (numericValue === null) return 'NORMAL';
  if (rangeLow !== null && numericValue < rangeLow) return 'LOW';
  if (rangeHigh !== null && numericValue > rangeHigh) return 'HIGH';
  return 'NORMAL';
}

async function syncStructuredLabResults(labOrderId: string, rawResult: string): Promise<void> {
  try {
    const trimmed = rawResult.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const rows = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.rows)
        ? parsed.rows
        : Array.isArray(parsed.parameters)
          ? parsed.parameters
          : null;
    if (!rows) return;

    const db = getPrisma();
    await db.$executeRawUnsafe(`DELETE FROM "LabOrderResult" WHERE "labOrderId" = ?`, labOrderId);
    const now = Date.now();
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const item = r as Record<string, unknown>;
      const paramName = String(item.name ?? item.paramName ?? '').trim();
      const valueStr = String(item.value ?? '').trim();
      if (!paramName || !valueStr) continue;

      const paramId = String(item.id ?? item.paramId ?? paramName.toLowerCase().replace(/\s+/g, '_'));
      const numVal = Number(valueStr);
      const numericValue = valueStr !== '' && Number.isFinite(numVal) ? numVal : null;
      const rangeLow = item.rangeLow != null && Number.isFinite(Number(item.rangeLow)) ? Number(item.rangeLow) : null;
      const rangeHigh = item.rangeHigh != null && Number.isFinite(Number(item.rangeHigh)) ? Number(item.rangeHigh) : null;
      const flag = typeof item.flag === 'string' && item.flag
        ? item.flag
        : computeLabFlag(numericValue, rangeLow, rangeHigh);

      await db.$executeRawUnsafe(
        `INSERT INTO "LabOrderResult" ("id", "labOrderId", "paramId", "paramName", "value", "numericValue", "unit", "rangeLow", "rangeHigh", "flag", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        labOrderId,
        paramId,
        paramName,
        valueStr,
        numericValue,
        item.unit != null ? String(item.unit) : null,
        rangeLow,
        rangeHigh,
        flag,
        now,
      );
    }
  } catch (err) {
    console.warn('[Lab] Failed to sync structured lab results:', err);
  }
}

export async function saveLabResult(id: string, result: string) {
  const trimmed = result.trim();
  const order = await getPrisma().labOrder.update({
    where: { id },
    data: { result: trimmed, status: 'COMPLETED', updatedAt: new Date() },
    include,
  });
  await syncStructuredLabResults(id, trimmed);
  return serialize(order);
}

function plainLabTest<T extends { price: unknown }>(t: T) {
  return { ...t, price: Number(t.price ?? 0) };
}

export async function listLabTests(includeInactive = false) {
  const rows = await getPrisma().labTest.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: { name: 'asc' },
  });
  return rows.map(plainLabTest);
}

export async function upsertLabTest(input: LabTestCatalogInput) {
  const db = getPrisma();
  const key = input.key.trim().toLowerCase();
  const data = {
    key,
    name: input.name.trim(),
    category: input.category?.trim() || null,
    price: Math.max(0, Number(input.price || 0)),
    specimen: input.specimen?.trim() || null,
    method: input.method?.trim() || null,
    parametersJson: input.parametersJson ?? null,
    isActive: input.isActive ?? true,
    updatedAt: new Date(),
  };
  if (input.id) {
    return plainLabTest(await db.labTest.update({ where: { id: input.id }, data }));
  }
  return plainLabTest(
    await db.labTest.upsert({
      where: { key },
      update: data,
      create: { ...data, createdAt: new Date() },
    }),
  );
}

export async function deleteLabTest(id: string) {
  return getPrisma().labTest.update({
    where: { id },
    data: { isActive: false, updatedAt: new Date() },
  });
}

export async function getLabIncomeReport(dateFrom?: string, dateTo?: string) {
  const from = dateFrom?.trim() || todayPK();
  const to = dateTo?.trim() || from;
  const { dayStart } = localDayBoundsFromDateStr(from);
  const { dayEnd } = localDayBoundsFromDateStr(to);

  const orders = await getPrisma().labOrder.findMany({
    where: {
      orderedAt: { gte: dayStart, lte: dayEnd },
      status: { not: 'CANCELLED' },
    },
    select: {
      id: true,
      test: true,
      price: true,
      status: true,
    },
  });

  let totalIncome = 0;
  let completedCount = 0;
  let pendingCount = 0;
  const byTest = new Map<string, { test: string; count: number; totalIncome: number }>();

  for (const o of orders) {
    const p = Number(o.price || 0);
    totalIncome += p;
    if (o.status === 'COMPLETED') completedCount++;
    else pendingCount++;

    const cur = byTest.get(o.test) ?? { test: o.test, count: 0, totalIncome: 0 };
    cur.count += 1;
    cur.totalIncome = Math.round((cur.totalIncome + p) * 100) / 100;
    byTest.set(o.test, cur);
  }

  return {
    dateFrom: from,
    dateTo: to,
    totalOrders: orders.length,
    completedOrders: completedCount,
    pendingOrders: pendingCount,
    totalIncome: Math.round(totalIncome * 100) / 100,
    byTest: Array.from(byTest.values()).sort((a, b) => b.totalIncome - a.totalIncome),
  };
}

export async function labPatients(search?: string) {
  const query = search?.trim();
  const where = query
    ? {
        OR: [
          { firstName: { contains: query } },
          { lastName: { contains: query } },
          { mrNumber: { contains: query } },
        ],
      }
    : {};
  return getPrisma().patient.findMany({
    where,
    select: { id: true, firstName: true, lastName: true },
    orderBy: { createdAt: 'desc' },
    take: query ? 50 : 100,
  });
}