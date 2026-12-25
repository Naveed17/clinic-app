import type { AppointmentStatus } from '@prisma/client';
import { getPrisma } from '../database/client';
import { assertDoctorAvailable, assertDoctorAvailableOnDate, getDoctorSchedule } from '../doctors/schedule.service';
import { completeWaitingTokenForVisit, createToken, updateTokenStatus } from '../tokens/token.service';

export interface AppointmentInput {
  patientId: string;
  providerId: string;
  startsAt: string;
  endsAt: string;
  reason?: string | null;
  notes?: string | null;
  feeType?: string | null;
  recurrenceRule?: string | null;
  tokenId?: string | null;
}

function parseDate(value: unknown, name: string): Date {
  if (value === undefined || value === null) throw new Error(`${name} is required`);
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new Error(`${name} is not a valid date: ${value}`);
  return d;
}

function toData(input: AppointmentInput) {
  return {
    patientId: input.patientId,
    providerId: input.providerId,
    startsAt: parseDate(input.startsAt, 'startsAt'),
    endsAt: parseDate(input.endsAt, 'endsAt'),
    reason: input.reason?.trim() ?? null,
    notes: input.notes?.trim() ?? null,
    recurrenceRule: input.recurrenceRule ?? null,
  };
}

async function assertProviderActive(providerId: string): Promise<void> {
  const doctor = await getPrisma().user.findFirst({
    where: { id: providerId, role: 'DOCTOR' },
    select: { id: true, isActive: true },
  });
  if (!doctor) throw new Error('Doctor not found.');
  if (!doctor.isActive) throw new Error('This doctor is inactive. Activate them in Doctor Schedule first.');
}

export async function listAppointments(date?: string) {
  const db = getPrisma();
  let whereClause: Record<string, unknown> = { isDeleted: false };
  if (date) {
    const [y, m, d] = date.split('-').map(Number);
    const startOfDay = new Date(y, m - 1, d, 0, 0, 0, 0);
    const endOfDay = new Date(y, m - 1, d, 23, 59, 59, 999);
    whereClause = {
      isDeleted: false,
      startsAt: {
        gte: startOfDay,
        lte: endOfDay,
      },
    };
  }

  const appointments = await db.appointment.findMany({
    where: whereClause,
    include: {
      patient: { select: { id: true, firstName: true, lastName: true, phone: true, address: true } },
      provider: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          avatar: true,
          doctorProfile: { select: { avatar: true, specialization: true } },
        },
      },
    },
    orderBy: [
      { startsAt: 'desc' },
      { createdAt: 'desc' },
    ],
    take: date ? undefined : 500,
  });

  const patientIds = Array.from(new Set(appointments.map((a) => a.patientId)));
  const tokens = await db.token.findMany({
    where: date
      ? { date }
      : patientIds.length > 0
        ? { patientId: { in: patientIds } }
        : { id: '__none__' },
    select: { id: true, tokenNumber: true, patientId: true, doctorId: true, date: true, consultationFee: true, feeDiscount: true, status: true },
    orderBy: { tokenNumber: 'asc' },
  });

  const tokenMap = new Map<string, { id: string; tokenNumber: number; feeType: string }>();
  for (const t of tokens) {
    const fee = Number(t.consultationFee ?? 0);
    const discount = Number((t as unknown as { feeDiscount?: number }).feeDiscount ?? 0);
    const isHalf = fee > 0 && discount > 0 && Math.abs(discount - fee / 2) <= 1;
    const tokenFeeType = fee === 0 || discount >= fee ? 'FREE' : isHalf ? 'HALF' : discount > 0 ? 'DISCOUNTED' : 'PAID';
    // A cancelled token stays in the table; keep it apart so the live visit shows its own number.
    const tokenKey = `${t.patientId}_${t.doctorId}_${t.date}${t.status === 'CANCELLED' ? '_cancelled' : ''}`;
    tokenMap.set(tokenKey, { id: t.id, tokenNumber: t.tokenNumber, feeType: tokenFeeType });
  }

  return appointments.map((a) => {
    const dateStr = a.startsAt.toLocaleDateString('en-CA');
    const dayKey = `${a.patientId}_${a.providerId}_${dateStr}`;
    const token =
      a.status === 'CANCELLED'
        ? (tokenMap.get(`${dayKey}_cancelled`) ?? tokenMap.get(dayKey))
        : (tokenMap.get(dayKey) ?? tokenMap.get(`${dayKey}_cancelled`));
    const resolvedFeeType = token?.feeType ?? (a as unknown as { feeType?: string }).feeType ?? 'PAID';
    const doctorObj = {
      id: a.provider.id,
      firstName: a.provider.firstName,
      lastName: a.provider.lastName,
      role: String(a.provider.role),
      specialization: a.provider.doctorProfile?.specialization || 'General',
      avatar: a.provider.avatar || a.provider.doctorProfile?.avatar || null,
    };
    return {
      id: a.id,
      patientId: a.patientId,
      providerId: a.providerId,
      doctorId: a.providerId,
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
      status: a.status,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
      reason: a.reason,
      notes: a.notes,
      feeType: resolvedFeeType,
      recurrenceRule: a.recurrenceRule,
      parentId: a.parentId,
      tokenId: token?.id ?? null,
      tokenNumber: token?.tokenNumber ?? null,
      patient: {
        id: a.patient.id,
        firstName: a.patient.firstName,
        lastName: a.patient.lastName,
        role: 'patient',
        phone: a.patient.phone ?? null,
        address: (a.patient as { address?: string | null }).address ?? null,
      },
      provider: doctorObj,
      doctor: doctorObj,
    };
  });
}

export async function listAppointmentsByPatient(patientId: string) {
  const db = getPrisma();
  const appointments = await db.appointment.findMany({
    where: { patientId, isDeleted: false },
    include: {
      patient: { select: { id: true, firstName: true, lastName: true, phone: true, address: true } },
      provider: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          avatar: true,
          doctorProfile: { select: { avatar: true, specialization: true } },
        },
      },
    },
    orderBy: { startsAt: 'desc' },
    take: 100,
  });

  const tokens = await db.token.findMany({
    where: { patientId },
    select: { id: true, tokenNumber: true, patientId: true, doctorId: true, date: true, consultationFee: true, status: true },
    orderBy: { tokenNumber: 'asc' },
  });

  const tokenMap = new Map<string, { id: string; tokenNumber: number; feeType: string }>();
  for (const t of tokens) {
    const fee = Number(t.consultationFee ?? 0);
    const discount = Number((t as unknown as { feeDiscount?: number }).feeDiscount ?? 0);
    const isHalf = fee > 0 && discount > 0 && Math.abs(discount - fee / 2) <= 1;
    const tokenFeeType = fee === 0 || discount >= fee ? 'FREE' : isHalf ? 'HALF' : discount > 0 ? 'DISCOUNTED' : 'PAID';
    // A cancelled token stays in the table; keep it apart so the live visit shows its own number.
    const tokenKey = `${t.patientId}_${t.doctorId}_${t.date}${t.status === 'CANCELLED' ? '_cancelled' : ''}`;
    tokenMap.set(tokenKey, { id: t.id, tokenNumber: t.tokenNumber, feeType: tokenFeeType });
  }

  return appointments.map((a) => {
    const dateStr = a.startsAt.toLocaleDateString('en-CA');
    const dayKey = `${a.patientId}_${a.providerId}_${dateStr}`;
    const token =
      a.status === 'CANCELLED'
        ? (tokenMap.get(`${dayKey}_cancelled`) ?? tokenMap.get(dayKey))
        : (tokenMap.get(dayKey) ?? tokenMap.get(`${dayKey}_cancelled`));
    const resolvedFeeType = token?.feeType ?? (a as unknown as { feeType?: string }).feeType ?? 'PAID';
    const doctorObj = {
      id: a.provider.id,
      firstName: a.provider.firstName,
      lastName: a.provider.lastName,
      role: String(a.provider.role),
      specialization: a.provider.doctorProfile?.specialization || 'General',
      avatar: a.provider.avatar || a.provider.doctorProfile?.avatar || null,
    };
    return {
      id: a.id,
      patientId: a.patientId,
      providerId: a.providerId,
      doctorId: a.providerId,
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
      status: a.status,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
      reason: a.reason,
      notes: a.notes,
      feeType: resolvedFeeType,
      recurrenceRule: a.recurrenceRule,
      parentId: a.parentId,
      tokenId: token?.id ?? null,
      tokenNumber: token?.tokenNumber ?? null,
      patient: {
        id: a.patient.id,
        firstName: a.patient.firstName,
        lastName: a.patient.lastName,
        role: 'patient',
        phone: a.patient.phone ?? null,
      },
      provider: doctorObj,
      doctor: doctorObj,
    };
  });
}

export async function listAppointmentPatients(search?: string) {
  const query = search?.trim();
  const baseWhere = { isDeleted: false };
  const where = query
    ? {
        ...baseWhere,
        OR: [
          { firstName: { contains: query } },
          { lastName: { contains: query } },
          { phone: { contains: query } },
          { mrNumber: { contains: query } },
        ],
      }
    : baseWhere;
  return getPrisma().patient.findMany({
    where,
    select: { id: true, firstName: true, lastName: true, mrNumber: true, phone: true },
    orderBy: { createdAt: 'desc' },
    take: query ? 50 : 100,
  });
}

export async function listDoctors() {
  const rows = await getPrisma().user.findMany({
    where: { role: 'DOCTOR', isActive: true },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      avatar: true,
      doctorProfile: { select: { avatar: true, specialization: true, consultationFee: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((d) => ({
    id: d.id,
    firstName: d.firstName,
    lastName: d.lastName,
    specialization: d.doctorProfile?.specialization || 'General',
    avatar: d.avatar || d.doctorProfile?.avatar || null,
    consultationFee: Number(d.doctorProfile?.consultationFee ?? 0),
  }));
}

async function getAppointmentById(id: string) {
  const db = getPrisma();
  const a = await db.appointment.findUnique({
    where: { id },
    include: {
      patient: { select: { id: true, firstName: true, lastName: true, phone: true } },
      provider: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          avatar: true,
          doctorProfile: { select: { avatar: true, specialization: true } },
        },
      },
    },
  });
  if (!a || a.isDeleted) return null;

  const dateStr = a.startsAt.toLocaleDateString('en-CA');
  const token = await db.token.findFirst({
    where: { patientId: a.patientId, doctorId: a.providerId, date: dateStr, ...(a.status === 'CANCELLED' ? {} : { status: { not: 'CANCELLED' } }) },
    select: { id: true, tokenNumber: true },
    orderBy: { tokenNumber: 'desc' },
  });

  const doctorObj = {
    id: a.provider.id,
    firstName: a.provider.firstName,
    lastName: a.provider.lastName,
    role: String(a.provider.role),
    specialization: a.provider.doctorProfile?.specialization || 'General',
    avatar: a.provider.avatar || a.provider.doctorProfile?.avatar || null,
  };

  return {
    id: a.id,
    patientId: a.patientId,
    providerId: a.providerId,
    doctorId: a.providerId,
    startsAt: a.startsAt.toISOString(),
    endsAt: a.endsAt.toISOString(),
    status: a.status,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    reason: a.reason,
    notes: a.notes,
    recurrenceRule: a.recurrenceRule,
    parentId: a.parentId,
    tokenId: token?.id ?? null,
    tokenNumber: token?.tokenNumber ?? null,
    patient: {
      id: a.patient.id,
      firstName: a.patient.firstName,
      lastName: a.patient.lastName,
      role: 'patient',
      phone: a.patient.phone ?? null,
    },
    provider: doctorObj,
    doctor: doctorObj,
  };
}

export async function getAppointment(id: string) {
  return getAppointmentById(id);
}

const SLOT_STEP_MS = 15 * 60 * 1000;

/** Machine-local calendar day containing `date` (not UTC — avoids midnight PKT duplicates). */
function localDayBounds(date: Date): { dayStart: Date; dayEnd: Date } {
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
  return { dayStart, dayEnd };
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

async function findClash(
  providerId: string,
  startsAt: Date,
  endsAt: Date,
  excludeId?: string,
) {
  return getPrisma().appointment.findFirst({
    where: {
      providerId,
      status: { notIn: ['CANCELLED', 'NO_SHOW'] },
      ...(excludeId ? { id: { not: excludeId } } : {}),
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
    },
    select: { id: true, startsAt: true, endsAt: true },
    orderBy: { endsAt: 'asc' },
  });
}

async function assertSlotFree(
  providerId: string,
  startsAt: Date,
  endsAt: Date,
  excludeId?: string,
): Promise<void> {
  const clash = await findClash(providerId, startsAt, endsAt, excludeId);
  if (clash) {
    throw new Error('This time slot is busy. The next free slot is after the current visit ends.');
  }
}

/**
 * Walk-in / token: prefer the next free slot inside doctor hours.
 * If the day is packed or hours have ended, keep the requested time so the queue
 * still works (overbook / after-hours walk-in). Never throws for a full calendar.
 */
async function resolveWalkInSlot(
  providerId: string,
  startsAt: Date,
  endsAt: Date,
  excludeId?: string,
): Promise<{ startsAt: Date; endsAt: Date }> {
  const durationMs = Math.max(endsAt.getTime() - startsAt.getTime(), 15 * 60 * 1000);
  const { dayEnd } = localDayBounds(startsAt);
  let windowStart = new Date(startsAt.getFullYear(), startsAt.getMonth(), startsAt.getDate(), 0, 0, 0, 0);
  let windowEnd = dayEnd;

  const y = startsAt.getFullYear();
  const m = String(startsAt.getMonth() + 1).padStart(2, '0');
  const d = String(startsAt.getDate()).padStart(2, '0');
  try {
    await assertDoctorAvailableOnDate(providerId, `${y}-${m}-${d}`);
  } catch {
    /* Walk-in visit: allow slot creation even if schedule is unconfigured for the day */
  }
  const slots = await getDoctorSchedule(providerId);
  const slot = slots.find((s) => s.dayOfWeek === startsAt.getDay());
  if (slot?.isActive) {
    const [sh, sm] = slot.startTime.split(':').map(Number);
    const [eh, em] = slot.endTime.split(':').map(Number);
    windowStart = new Date(startsAt.getFullYear(), startsAt.getMonth(), startsAt.getDate(), sh, sm, 0, 0);
    windowEnd = new Date(startsAt.getFullYear(), startsAt.getMonth(), startsAt.getDate(), eh, em, 0, 0);
  }

  let cursor = startsAt.getTime() > windowStart.getTime() ? new Date(startsAt.getTime()) : windowStart;

  const db = getPrisma();
  const existingAppts = await db.appointment.findMany({
    where: {
      providerId,
      status: { notIn: ['CANCELLED', 'NO_SHOW'] },
      ...(excludeId ? { id: { not: excludeId } } : {}),
      startsAt: { lt: windowEnd },
      endsAt: { gt: windowStart },
    },
    select: { startsAt: true, endsAt: true },
    orderBy: { startsAt: 'asc' },
  });

  const apptIntervals = existingAppts.map((a) => ({
    start: asDate(a.startsAt).getTime(),
    end: asDate(a.endsAt).getTime(),
  }));

  for (let i = 0; i < 96; i++) {
    const candidateStartMs = cursor.getTime();
    const candidateEndMs = candidateStartMs + durationMs;
    if (candidateEndMs > windowEnd.getTime()) break;
    const clash = apptIntervals.find((a) => a.start < candidateEndMs && a.end > candidateStartMs);
    if (!clash) return { startsAt: cursor, endsAt: new Date(candidateEndMs) };
    const afterHit = clash.end;
    cursor = new Date(afterHit > candidateStartMs ? afterHit : candidateStartMs + SLOT_STEP_MS);
  }
  return { startsAt, endsAt };
}

export async function createAppointment(input: AppointmentInput) {
  await assertProviderActive(input.providerId);
  let startsAt = parseDate(input.startsAt, 'startsAt');
  let endsAt = parseDate(input.endsAt, 'endsAt');

  const clash = await findClash(input.providerId, startsAt, endsAt);
  if (clash) {
    const resolved = await resolveWalkInSlot(input.providerId, startsAt, endsAt);
    startsAt = resolved.startsAt;
    endsAt = resolved.endsAt;
  }

  const durationMs = Math.max(endsAt.getTime() - startsAt.getTime(), 15 * 60 * 1000);

  const first = await getPrisma().appointment.create({
    data: toData({
      ...input,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    }),
  });
  if (input.feeType) {
    await getPrisma().$executeRawUnsafe('UPDATE "Appointment" SET "feeType" = ? WHERE id = ?', String(input.feeType), first.id);
  }

  if (input.recurrenceRule) {
    const [freq, countStr] = input.recurrenceRule.split(':');
    const count = parseInt(countStr ?? '1', 10);
    if (freq === 'WEEKLY' && count > 1) {
      for (let i = 1; i < count; i++) {
        const occStartsAt = new Date(startsAt.getTime() + i * 7 * 24 * 60 * 60 * 1000);
        const sub = await getPrisma().appointment.create({
          data: {
            ...toData({
              ...input,
              startsAt: occStartsAt.toISOString(),
              endsAt: new Date(occStartsAt.getTime() + durationMs).toISOString(),
            }),
            parentId: first.id,
            recurrenceRule: null,
          },
        });
        if (input.feeType) {
          await getPrisma().$executeRawUnsafe('UPDATE "Appointment" SET "feeType" = ? WHERE id = ?', String(input.feeType), sub.id);
        }
      }
    }
  }

  return getAppointmentById(first.id);
}

/**
 * Token / walk-in: same patient + doctor + day → update existing appointment
 * instead of inserting a duplicate card (same token #).
 * New walk-ins prefer the next free 30-min slot; if none remain, still create
 * the visit so issuing a token never fails on a full calendar.
 */
export async function ensureSameDayAppointment(input: AppointmentInput) {
  await assertProviderActive(input.providerId);
  const startsAt = parseDate(input.startsAt, 'startsAt');
  const endsAt = parseDate(input.endsAt, 'endsAt');

  const { dayStart, dayEnd } = localDayBounds(startsAt);

  const existing = await getPrisma().appointment.findMany({
    where: {
      patientId: input.patientId,
      providerId: input.providerId,
      startsAt: { gte: dayStart, lte: dayEnd },
      status: { notIn: ['CANCELLED', 'NO_SHOW'] },
    },
    orderBy: { startsAt: 'desc' },
  });

  const open = existing.find((a) => a.status === 'SCHEDULED' || a.status === 'CHECKED_IN');
  const target = open ?? existing[0];

  if (target) {
    const nextStatus: AppointmentStatus =
      target.status === 'COMPLETED' ? 'SCHEDULED' : (target.status as AppointmentStatus);
    await getPrisma().appointment.update({
      where: { id: target.id },
      data: {
        startsAt,
        endsAt,
        reason: input.reason?.trim() ?? target.reason,
        notes: input.notes?.trim() ?? target.notes,
        status: nextStatus,
      },
    });
    if (input.feeType) {
      await getPrisma().$executeRawUnsafe('UPDATE "Appointment" SET "feeType" = ? WHERE id = ?', String(input.feeType), target.id);
    }
    // One visit card per patient+doctor+day — cancel leftover duplicates (e.g. UTC-bound bug).
    const extras = existing.filter((a) => a.id !== target.id);
    if (extras.length > 0) {
      await getPrisma().appointment.updateMany({
        where: { id: { in: extras.map((a) => a.id) } },
        data: { status: 'CANCELLED' },
      });
    }
    return getAppointmentById(target.id);
  }

  const resolved = await resolveWalkInSlot(input.providerId, startsAt, endsAt);
  const created = await getPrisma().appointment.create({
    data: toData({
      ...input,
      startsAt: resolved.startsAt.toISOString(),
      endsAt: resolved.endsAt.toISOString(),
      recurrenceRule: null,
    }),
  });
  if (input.feeType) {
    await getPrisma().$executeRawUnsafe('UPDATE "Appointment" SET "feeType" = ? WHERE id = ?', String(input.feeType), created.id);
  }
  return getAppointmentById(created.id);
}

export async function updateAppointment(id: string, input: AppointmentInput) {
  const startsAt = parseDate(input.startsAt, 'startsAt');
  const endsAt = parseDate(input.endsAt, 'endsAt');
  const current = await getPrisma().appointment.findUnique({
    where: { id },
    select: { providerId: true, startsAt: true, endsAt: true },
  });
  // Walk-ins may be overbooked or after hours. Their notes must still save, so only a new time is checked.
  const sameSlot = current?.providerId === input.providerId
    && current.startsAt.getTime() === startsAt.getTime()
    && current.endsAt.getTime() === endsAt.getTime();
  if (!sameSlot) {
    await assertProviderActive(input.providerId);
    await assertDoctorAvailable(input.providerId, startsAt, endsAt);
    await assertSlotFree(input.providerId, startsAt, endsAt, id);
  }
  await getPrisma().appointment.update({ where: { id }, data: toData(input) });
  if (input.feeType) {
    await getPrisma().$executeRawUnsafe('UPDATE "Appointment" SET "feeType" = ? WHERE id = ?', String(input.feeType), id);
  }
  return getAppointmentById(id);
}

export async function cancelAppointment(id: string) {
  await getPrisma().appointment.update({ where: { id }, data: { status: 'CANCELLED' satisfies AppointmentStatus } });
  return getAppointmentById(id);
}

export async function updateAppointmentStatus(id: string, status: AppointmentStatus) {
  await getPrisma().appointment.update({ where: { id }, data: { status } });
  const appointment = await getAppointmentById(id);
  if (status === 'COMPLETED' && appointment) {
    const visitAt = new Date(appointment.startsAt);
    if (!Number.isNaN(visitAt.getTime())) {
      await completeWaitingTokenForVisit(
        String(appointment.patientId),
        String(appointment.providerId),
        visitAt,
      );
    }
  }
  return appointment;
}

export async function deleteAppointment(id: string) {
  return getPrisma().appointment.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
}