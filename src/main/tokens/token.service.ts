import type { TokenStatus, Prisma } from '@prisma/client';
import { getPrisma, ensurePrescriptionPharmacyColumns } from '../database/client';
import { randomUUID } from 'node:crypto';
import { markCheckIn, markCheckOut } from '../doctors/attendance.service';
import { assertDoctorAvailableOnDate } from '../doctors/schedule.service';
import {
  clampFeeDiscount,
  mapTokenFee,
  tokenNetFee,
  weekVisitFromDate,
} from '../../shared/tokenFee';
import { dateOfBirthToAge } from '../../shared/patientAge';
import { recordAuditLog, recordCashTransaction, type ActorContext } from '../utils/audit';

export interface TokenInput {
  patientId: string;
  doctorId: string;
  date: string;
  notes?: string | null;
  reason?: string | null;
  consultationFee?: number;
  feeDiscount?: number;
  /**
   * Amount actually received when the token is issued. Omit (or pay the full payable) for a
   * normal paid visit; 0 = fee will be collected later (shows as dues in the patient ledger).
   */
  feePaid?: number | null;
  priority?: string;
  vitals?: unknown;
}

export interface PrescriptionInput {
  diagnosis: string;
  medicines: { name: string; dosage: string; duration: string; instructions: string }[];
  tests: string[];
  advice: string;
  thumbName?: string | null;
  thumbnail?: string | null;
}

export interface PrescriptionFeedItem {
  id: string;
  tokenId: string;
  tokenNumber: number;
  patientName: string;
  doctorName: string;
  createdAt: string;
}

export type PharmacyStatus = 'PENDING' | 'DISPENSED';

export interface PharmacyQueueItem {
  prescriptionId: string;
  tokenId: string;
  tokenNumber: number;
  date: string;
  patientId: string;
  doctorId: string;
  patientName: string;
  patientMrNumber: string | null;
  doctorName: string;
  diagnosis: string;
  medicines: { name: string; dosage: string; duration: string; instructions: string }[];
  tests: string[];
  advice: string;
  pharmacyStatus: PharmacyStatus;
  dispensedAt: string | null;
  invoiceId: string | null;
  appointmentCompleted: boolean;
  createdAt: string;
  updatedAt: string;
}

async function resolveConsultationFee(doctorId: string, override?: number): Promise<number> {
  if (override !== undefined && override !== null && String(override) !== '') {
    return mapTokenFee(override);
  }
  const profile = await getPrisma().doctorProfile.findUnique({
    where: { userId: doctorId },
    select: { consultationFee: true },
  });
  return mapTokenFee(profile?.consultationFee);
}

const tokenInclude = {
  patient: { select: { id: true, firstName: true, lastName: true, mrNumber: true, gender: true, dateOfBirth: true, weight: true, phone: true, address: true } },
  doctor:  { select: { id: true, firstName: true, lastName: true } },
} as unknown as Prisma.TokenInclude;

function mapPatientPerson(p: { id: string; firstName: string; lastName: string; mrNumber?: string | null; gender?: string | null; dateOfBirth?: Date | null; phone?: string | null; address?: string | null; weight?: number | null }) {
  return {
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    mrNumber: p.mrNumber ?? undefined,
    gender: p.gender ?? null,
    phone: p.phone ?? null,
    address: p.address ?? null,
    age: dateOfBirthToAge(p.dateOfBirth),
    weight: p.weight != null && !Number.isNaN(Number(p.weight)) ? Number(p.weight) : null,
  };
}

function mapTokenRecord(token: {
  id: string;
  tokenNumber: number;
  date: string;
  patientId: string;
  doctorId: string;
  status: TokenStatus;
  notes: string | null;
  reason: string | null;
  consultationFee: unknown;
  feeDiscount?: unknown;
  feeRefunded?: unknown;
  priority?: unknown;
  vitals?: unknown;
  createdAt: Date;
  updatedAt: Date;
  patient: Parameters<typeof mapPatientPerson>[0];
  doctor: { id: string; firstName: string; lastName: string };
  prescription?: unknown;
}) {
  return {
    ...token,
    consultationFee: mapTokenFee(token.consultationFee),
    feeDiscount: mapTokenFee(token.feeDiscount),
    feeRefunded: mapTokenFee(token.feeRefunded),
    // Prisma Decimal objects cannot cross IPC; send plain numbers.
    ...('feePaid' in token ? { feePaid: (token as { feePaid?: unknown }).feePaid == null ? null : mapTokenFee((token as { feePaid?: unknown }).feePaid) } : {}),
    ...('feeCollected' in token ? { feeCollected: mapTokenFee((token as { feeCollected?: unknown }).feeCollected) } : {}),
    priority: (token.priority as string) || 'NORMAL',
    vitals: token.vitals
      ? typeof token.vitals === 'string'
        ? (() => { try { return JSON.parse(token.vitals as string); } catch { return null; } })()
        : token.vitals
      : null,
    patient: mapPatientPerson(token.patient),
    prescription: token.prescription ?? null,
  };
}

function mapPrescription(tokenId: unknown, r: Record<string, unknown>) {
  return {
    id: r.prescriptionId ?? r.id,
    tokenId,
    diagnosis: r.diagnosis,
    medicines: JSON.parse((r.medicines as string) || '[]'),
    tests: JSON.parse((r.tests as string) || '[]'),
    advice: r.advice,
    thumbName: (r.thumbName as string | null | undefined) ?? null,
    thumbnail: (r.thumbnail as string | null | undefined) ?? null,
    pharmacyStatus: ((r.pharmacyStatus as string) || 'PENDING') as PharmacyStatus,
    dispensedAt: (r.dispensedAt as string | null | undefined) ?? null,
    invoiceId: (r.invoiceId as string | null | undefined) ?? null,
    createdAt: r.prescriptionCreatedAt ?? r.createdAt,
  };
}

function mapJoinToken(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tokenNumber: Number(r.tokenNumber),
    date: String(r.date),
    patientId: String(r.patientId),
    doctorId: String(r.doctorId),
    status: String(r.status),
    notes: (r.notes as string | null) ?? null,
    reason: (r.reason as string | null) ?? null,
    consultationFee: mapTokenFee(r.consultationFee),
    feeDiscount: mapTokenFee(r.feeDiscount),
    feeRefunded: mapTokenFee(r.feeRefunded),
    priority: (r.priority as string) || 'NORMAL',
    vitals: r.vitals
      ? typeof r.vitals === 'string'
        ? (() => { try { return JSON.parse(r.vitals as string); } catch { return null; } })()
        : r.vitals
      : null,
    createdAt: r.createdAt, updatedAt: r.updatedAt,
    patient: mapPatientPerson({
      id: r.patientObjId as string,
      firstName: r.patientFirstName as string,
      lastName: r.patientLastName as string,
      mrNumber: r.patientMrNumber as string | null,
      gender: r.patientGender as string | null,
      dateOfBirth: r.patientDob ? new Date(r.patientDob as string) : null,
      weight: r.patientWeight != null ? Number(r.patientWeight) : null,
      phone: (r.patientPhone as string | null) ?? null,
      address: (r.patientAddress as string | null) ?? null,
    }),
    doctor: {
      id: String(r.doctorObjId || ''),
      firstName: String(r.doctorFirstName || ''),
      lastName: String(r.doctorLastName || ''),
    },
    prescription: r.prescriptionRaw ? mapPrescription(r.id as string, r) : null,
  };
}

export async function listTokens(date: string) {
  const db = getPrisma();
  const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`
    SELECT t.*, p.id as patientObjId, p.firstName as patientFirstName, p.lastName as patientLastName, p.mrNumber as patientMrNumber, p.gender as patientGender, p.dateOfBirth as patientDob, p.weight as patientWeight, p.phone as patientPhone, p.address as patientAddress,
           u.id as doctorObjId, u.firstName as doctorFirstName, u.lastName as doctorLastName,
           pr.id as prescriptionId, pr.diagnosis, pr.medicines, pr.tests, pr.advice,
           pr.thumbName, NULL as thumbnail, pr.pharmacyStatus, pr.dispensedAt, pr.invoiceId,
           pr.createdAt as prescriptionCreatedAt,
           CASE WHEN pr.id IS NOT NULL THEN 1 ELSE 0 END as prescriptionRaw
    FROM "Token" t
    JOIN "Patient" p ON p.id = t.patientId
    JOIN "User" u ON u.id = t.doctorId
    LEFT JOIN "Prescription" pr ON pr.tokenId = t.id
    WHERE t.date = ?
    ORDER BY t.tokenNumber ASC
  `, date);
  return rows.map(mapJoinToken);
}

export async function listPrescriptionFeed(date: string): Promise<PrescriptionFeedItem[]> {
  const db = getPrisma();
  const rows = await db.$queryRawUnsafe<PrescriptionFeedItem[]>(`
    SELECT pr.id, pr.tokenId, t.tokenNumber,
           TRIM(p.firstName || ' ' || COALESCE(p.lastName, '')) AS patientName,
           TRIM(u.firstName || ' ' || COALESCE(u.lastName, '')) AS doctorName,
           pr.createdAt
    FROM "Prescription" pr
    JOIN "Token" t ON t.id = pr.tokenId
    JOIN "Patient" p ON p.id = t.patientId
    JOIN "User" u ON u.id = t.doctorId
    WHERE t.date = ?
    ORDER BY pr.createdAt DESC
  `, date);
  return rows;
}

export async function listPrescriptionsForPatient(patientId: string) {
  const db = getPrisma();
  await ensurePrescriptionPharmacyColumns(db);
  const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`
    SELECT pr.*, pr.id as prescriptionId, pr.createdAt as prescriptionCreatedAt,
           t.tokenNumber, t.date,
           u.firstName as doctorFirstName, u.lastName as doctorLastName
    FROM "Prescription" pr
    JOIN "Token" t ON t.id = pr.tokenId
    JOIN "User" u ON u.id = t.doctorId
    WHERE t.patientId = ?
    ORDER BY pr.createdAt DESC
  `, patientId);

  return rows.map((r) => ({
    prescription: mapPrescription(r.tokenId, r),
    doctor: {
      firstName: (r.doctorFirstName as string) || '',
      lastName: (r.doctorLastName as string) || '',
    },
    tokenNumber: r.tokenNumber != null ? Number(r.tokenNumber) : undefined,
    date: r.date ? String(r.date) : undefined,
  }));
}

export async function listPharmacyQueue(date: string): Promise<PharmacyQueueItem[]> {
  const db = getPrisma();
  await ensurePrescriptionPharmacyColumns(db);
  const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`
    SELECT
      pr.id AS prescriptionId,
      pr.tokenId,
      t.tokenNumber,
      t.date,
      t.patientId,
      t.doctorId,
      TRIM(p.firstName || ' ' || COALESCE(p.lastName, '')) AS patientName,
      p.mrNumber AS patientMrNumber,
      TRIM(u.firstName || ' ' || COALESCE(u.lastName, '')) AS doctorName,
      pr.diagnosis,
      pr.medicines,
      pr.tests,
      pr.advice,
      COALESCE(pr.pharmacyStatus, 'PENDING') AS pharmacyStatus,
      pr.dispensedAt,
      pr.invoiceId,
      pr.createdAt,
      pr.updatedAt,
      CASE WHEN EXISTS (
        SELECT 1 FROM "Appointment" a
        WHERE a.patientId = t.patientId
          AND a.providerId = t.doctorId
          AND a.status = 'COMPLETED'
          AND date(a.startsAt) = t.date
      ) THEN 1 ELSE 0 END AS appointmentCompleted
    FROM "Prescription" pr
    JOIN "Token" t ON t.id = pr.tokenId
    JOIN "Patient" p ON p.id = t.patientId
    JOIN "User" u ON u.id = t.doctorId
    WHERE t.date = ?
    ORDER BY
      appointmentCompleted DESC,
      CASE WHEN COALESCE(pr.pharmacyStatus, 'PENDING') = 'PENDING' THEN 0 ELSE 1 END ASC,
      t.tokenNumber ASC
  `, date);

  return rows.map((r) => ({
    prescriptionId: String(r.prescriptionId),
    tokenId: String(r.tokenId),
    tokenNumber: Number(r.tokenNumber),
    date: String(r.date),
    patientId: String(r.patientId),
    doctorId: String(r.doctorId),
    patientName: String(r.patientName || ''),
    patientMrNumber: (r.patientMrNumber as string | null) ?? null,
    doctorName: String(r.doctorName || ''),
    diagnosis: String(r.diagnosis || ''),
    medicines: JSON.parse(String(r.medicines || '[]')),
    tests: JSON.parse(String(r.tests || '[]')),
    advice: String(r.advice || ''),
    pharmacyStatus: ((r.pharmacyStatus as string) || 'PENDING') as PharmacyStatus,
    dispensedAt: (r.dispensedAt as string | null) ?? null,
    invoiceId: (r.invoiceId as string | null) ?? null,
    appointmentCompleted: Number(r.appointmentCompleted) === 1,
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  }));
}

export async function listTokenDoctors() {
  const doctors = await getPrisma().user.findMany({
    where: { role: 'DOCTOR', isActive: true },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      avatar: true,
      doctorProfile: { select: { consultationFee: true, avatar: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return doctors.map((d) => ({
    id: d.id,
    firstName: d.firstName,
    lastName: d.lastName,
    avatar: d.avatar || d.doctorProfile?.avatar || null,
    consultationFee: mapTokenFee(d.doctorProfile?.consultationFee),
  }));
}

export async function listTokenPatients(search?: string, includePatientId?: string) {
  const query = search?.trim();
  const words = query ? query.split(/\s+/).filter(Boolean) : [];
  const where: Prisma.PatientWhereInput = words.length > 0
    ? {
        AND: words.map((w) => ({
          OR: [
            { firstName: { contains: w } },
            { lastName: { contains: w } },
            { phone: { contains: w } },
            { mrNumber: { contains: w } },
          ],
        })),
      }
    : {};
  const rows = (await getPrisma().patient.findMany({
    where,
    select: { id: true, firstName: true, lastName: true, mrNumber: true, gender: true, dateOfBirth: true, phone: true, weight: true },
    orderBy: { createdAt: 'desc' },
    take: query ? 50 : 100,
  } as unknown as Prisma.PatientFindManyArgs)) as Array<{
    id: string;
    firstName: string;
    lastName: string;
    mrNumber: string | null;
    gender: string | null;
    dateOfBirth: Date | null;
    phone: string | null;
    weight: number | null;
  }>;

  if (includePatientId && !rows.some((r) => r.id === includePatientId)) {
    const extra = await getPrisma().patient.findUnique({
      where: { id: includePatientId },
      select: { id: true, firstName: true, lastName: true, mrNumber: true, gender: true, dateOfBirth: true, phone: true, weight: true },
    });
    if (extra) {
      rows.unshift(extra as unknown as (typeof rows)[0]);
    }
  }

  return rows.map((row) => mapPatientPerson(row as Parameters<typeof mapPatientPerson>[0]));
}

function localDayBoundsFromDateStr(dateStr: string): { dayStart: Date; dayEnd: Date } {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) throw new Error('Invalid token date.');
  return {
    dayStart: new Date(y, m - 1, d, 0, 0, 0, 0),
    dayEnd: new Date(y, m - 1, d, 23, 59, 59, 999),
  };
}

async function hasBookedVisitOnDate(patientId: string, doctorId: string, dateStr: string): Promise<boolean> {
  const { dayStart, dayEnd } = localDayBoundsFromDateStr(dateStr);
  const found = await getPrisma().appointment.findFirst({
    where: {
      patientId,
      providerId: doctorId,
      startsAt: { gte: dayStart, lte: dayEnd },
      status: { notIn: ['CANCELLED', 'NO_SHOW'] },
    },
    select: { id: true },
  });
  return Boolean(found);
}

async function nextTokenNumber(date: string, doctorId: string): Promise<number> {
  const db = getPrisma();
  const seqName = `token:${date}:${doctorId}`;
  return db.$transaction(async (tx) => {
    const seqRows = await tx.$queryRawUnsafe<Array<{ nextVal: number }>>(
      `SELECT "nextVal" FROM "_AppSequence" WHERE "name" = ? LIMIT 1`,
      seqName,
    );
    // Tokens can also arrive by sync from another computer; never hand out a
    // number at or below one already in the table.
    const maxRows = await tx.$queryRawUnsafe<Array<{ maxNum: number | bigint | null }>>(
      `SELECT COALESCE(MAX("tokenNumber"), 0) AS maxNum FROM "Token" WHERE "date" = ? AND "doctorId" = ?`,
      date,
      doctorId,
    );
    const fromTable = Number(maxRows[0]?.maxNum ?? 0) + 1;
    const fromSeq = seqRows.length > 0 ? Number(seqRows[0].nextVal) : 0;
    const nextNum = Math.max(fromSeq, fromTable);
    if (seqRows.length > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE "_AppSequence" SET "nextVal" = ? WHERE "name" = ?`,
        nextNum + 1,
        seqName,
      );
    } else {
      await tx.$executeRawUnsafe(
        `INSERT INTO "_AppSequence" ("name", "nextVal") VALUES (?, ?)`,
        seqName,
        nextNum + 1,
      );
    }
    return nextNum;
  });
}

export async function createToken(input: TokenInput, actor?: ActorContext) {
  const doctor = await getPrisma().user.findFirst({
    where: { id: input.doctorId, role: 'DOCTOR' },
    select: { id: true, isActive: true },
  });
  if (!doctor) throw new Error('Doctor not found.');
  if (!doctor.isActive) throw new Error('This doctor is inactive. Activate them in Doctor Schedule first.');
  if (!(await hasBookedVisitOnDate(input.patientId, input.doctorId, input.date))) {
    try {
      await assertDoctorAvailableOnDate(input.doctorId, input.date);
    } catch {
      /* Walk-in token: allow token generation even if weekly schedule day template is unconfigured */
    }
  }

  const consultationFee = await resolveConsultationFee(input.doctorId, input.consultationFee);
  const feeDiscount = clampFeeDiscount(input.feeDiscount, consultationFee);

  const active = await getPrisma().token.findFirst({
    where: { patientId: input.patientId, date: input.date, doctorId: input.doctorId, status: { in: ['CALLED', 'IN_PROGRESS'] } },
    select: { id: true, tokenNumber: true },
  });
  if (active) {
    throw new Error(
      `This patient is already with the doctor on token #${String(active.tokenNumber).padStart(3, '0')}. Finish that visit before issuing a new token.`,
    );
  }
  const existing = await getPrisma().token.findFirst({
    where: { patientId: input.patientId, date: input.date, doctorId: input.doctorId, status: 'WAITING' },
    include: tokenInclude,
  });
  if (existing) {
    const updated = await getPrisma().token.update({
      where: { id: existing.id },
      data: { consultationFee },
      include: tokenInclude,
    });
    await getPrisma().$executeRawUnsafe(
      `UPDATE "Token" SET feeDiscount = ?, updatedAt = ? WHERE id = ?`,
      feeDiscount,
      Date.now(),
      existing.id,
    );
    return mapTokenRecord({
      ...updated,
      patient: updated.patient as Parameters<typeof mapPatientPerson>[0],
      feeDiscount,
      feeRefunded: (updated as { feeRefunded?: unknown }).feeRefunded,
      prescription: null,
    });
  }

  let attempts = 0;
  while (attempts < 5) {
    attempts++;
    try {
      const tokenNumber = await nextTokenNumber(input.date, input.doctorId);

      const token = await getPrisma().token.create({
        data: {
          tokenNumber,
          date: input.date,
          patientId: input.patientId,
          doctorId: input.doctorId,
          notes: input.notes?.trim() ?? null,
          reason: input.reason?.trim() ?? null,
          consultationFee,
        },
        include: tokenInclude,
      });
      if (input.priority) {
        await getPrisma().$executeRawUnsafe(
          `UPDATE "Token" SET "priority" = ? WHERE id = ?`,
          input.priority,
          token.id,
        );
      }
      if (input.vitals) {
        const json = typeof input.vitals === 'string' ? input.vitals : JSON.stringify(input.vitals);
        await getPrisma().$executeRawUnsafe(
          `UPDATE "Token" SET "vitals" = ? WHERE id = ?`,
          json,
          token.id,
        );
        await syncStructuredVitals(token.id, input.vitals);
      }
      await getPrisma().$executeRawUnsafe(
        `UPDATE "Token" SET feeDiscount = ? WHERE id = ?`,
        feeDiscount,
        token.id,
      );
      // Unpaid / partly paid visit: remember what was received now (NULL = paid in full).
      const payable = Math.max(0, mapTokenFee(consultationFee - feeDiscount));
      let paidAtIssue = payable;
      if (input.feePaid !== undefined && input.feePaid !== null && Number.isFinite(Number(input.feePaid))) {
        const paidNow = Math.min(Math.max(0, mapTokenFee(Number(input.feePaid))), payable);
        paidAtIssue = paidNow;
        if (paidNow < payable - 0.009) {
          await getPrisma().$executeRawUnsafe(`UPDATE "Token" SET "feePaid" = ? WHERE id = ?`, paidNow, token.id);
        }
      }
      if (paidAtIssue > 0) {
        await recordCashTransaction({
          tokenId: token.id,
          type: 'COLLECTION',
          amount: paidAtIssue,
          method: 'CASH',
          reason: 'Token consultation fee',
          actor,
        });
      }
      const isHalf = consultationFee > 0 && feeDiscount > 0 && Math.abs(feeDiscount - consultationFee / 2) <= 1;
      const derivedFeeType = consultationFee === 0 || feeDiscount >= consultationFee ? 'FREE' : isHalf ? 'HALF' : feeDiscount > 0 ? 'DISCOUNTED' : 'PAID';
      const { dayStart, dayEnd } = localDayBoundsFromDateStr(input.date);
      await getPrisma().$executeRawUnsafe(
        `UPDATE "Appointment" SET "feeType" = ? WHERE "patientId" = ? AND "providerId" = ? AND "startsAt" >= ? AND "startsAt" <= ?`,
        derivedFeeType,
        input.patientId,
        input.doctorId,
        dayStart.getTime(),
        dayEnd.getTime(),
      );
      return mapTokenRecord({
        ...token,
        patient: token.patient as Parameters<typeof mapPatientPerson>[0],
        feeDiscount,
        feeRefunded: (token as { feeRefunded?: unknown }).feeRefunded,
        priority: input.priority || 'NORMAL',
        vitals: input.vitals || null,
        prescription: null,
      });
    } catch (err: unknown) {
      const errorObj = err as { code?: string };
      if (errorObj?.code === 'P2002' && attempts < 5) {
        continue;
      }
      throw err;
    }
  }
  throw new Error('Could not allocate a unique token number. Please try again.');
}

export function normalizeTokenStatus(status: TokenStatus | string): TokenStatus {
  const upper = String(status).toUpperCase();
  if (upper === 'COMPLETED') return 'DONE';
  if (upper === 'IN_CONSULTATION') return 'IN_PROGRESS';
  return upper as TokenStatus;
}

export async function updateTokenStatus(id: string, status: TokenStatus | string) {
  const normalized = normalizeTokenStatus(status);
  await getPrisma().$executeRawUnsafe(
    `UPDATE "Token" SET status = ?, updatedAt = ? WHERE id = ?`,
    normalized,
    Date.now(),
    id,
  );
  const token = await getTokenById(id);
  if (!token) throw new Error('Token not found.');

  if (status === 'DONE') {
    const existing = await getPrisma().doctorAttendance.findUnique({
      where: { doctorId_date: { doctorId: token.doctor.id, date: token.date } },
    });
    if (!existing) await markCheckIn(token.doctor.id, token.date);
  }
  if (status === 'DONE' || status === 'SKIPPED') {
    const remaining = await getPrisma().token.count({
      where: { doctorId: token.doctor.id, date: token.date, status: { in: ['WAITING'] } },
    });
    if (remaining === 0) await markCheckOut(token.doctor.id, token.date);
  }
  return token;
}

export async function updateTokenPriority(id: string, priority: string) {
  const valid = ['NORMAL', 'URGENT', 'SENIOR', 'CHILD'];
  const safePriority = valid.includes(priority) ? priority : 'NORMAL';
  await getPrisma().$executeRawUnsafe(
    `UPDATE "Token" SET "priority" = ?, "updatedAt" = ? WHERE id = ?`,
    safePriority,
    Date.now(),
    id,
  );
  return getTokenById(id);
}

async function syncStructuredVitals(tokenId: string, rawVitals: unknown): Promise<void> {
  try {
    const db = getPrisma();
    const v =
      typeof rawVitals === 'string'
        ? (JSON.parse(rawVitals) as Record<string, unknown>)
        : (rawVitals as Record<string, unknown> | null | undefined);
    if (!v || typeof v !== 'object') return;

    let bpSystolic: number | null = null;
    let bpDiastolic: number | null = null;
    const bpRaw = String(v.bp ?? '').trim();
    if (bpRaw) {
      const m = bpRaw.match(/^(\d{2,3})\s*[/-]\s*(\d{2,3})$/);
      if (m) {
        bpSystolic = Number(m[1]);
        bpDiastolic = Number(m[2]);
      }
    }
    const toNum = (val: unknown): number | null => {
      if (val === undefined || val === null || val === '') return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };
    const temperature = toNum(v.temp ?? v.temperature);
    const pulse = toNum(v.pulse);
    const spo2 = toNum(v.spo2);
    const weightKg = toNum(v.weight ?? v.weightKg);
    const respiratoryRate = toNum(v.rr ?? v.respiratoryRate);
    const bloodSugar = toNum(v.rbs ?? v.bloodSugar);
    const now = Date.now();

    await db.$executeRawUnsafe(
      `INSERT INTO "TokenVitals" ("id", "tokenId", "bpSystolic", "bpDiastolic", "temperature", "pulse", "spo2", "weightKg", "respiratoryRate", "bloodSugar", "recordedAt", "updatedAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT("tokenId") DO UPDATE SET
         "bpSystolic" = excluded."bpSystolic",
         "bpDiastolic" = excluded."bpDiastolic",
         "temperature" = excluded."temperature",
         "pulse" = excluded."pulse",
         "spo2" = excluded."spo2",
         "weightKg" = excluded."weightKg",
         "respiratoryRate" = excluded."respiratoryRate",
         "bloodSugar" = excluded."bloodSugar",
         "updatedAt" = excluded."updatedAt"`,
      randomUUID(),
      tokenId,
      bpSystolic,
      bpDiastolic,
      temperature,
      pulse != null ? Math.round(pulse) : null,
      spo2 != null ? Math.round(spo2) : null,
      weightKg,
      respiratoryRate != null ? Math.round(respiratoryRate) : null,
      bloodSugar,
      now,
      now,
    );
  } catch (err) {
    console.warn('[Vitals] Failed to sync structured vitals:', err);
  }
}

async function syncPrescriptionItems(prescriptionId: string, medicines: unknown[]): Promise<void> {
  try {
    const db = getPrisma();
    await db.$executeRawUnsafe(`DELETE FROM "PrescriptionItem" WHERE "prescriptionId" = ?`, prescriptionId);
    const now = Date.now();
    for (const raw of medicines) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const name = String(item.name ?? item.medicine ?? '').trim();
      if (!name) continue;
      await db.$executeRawUnsafe(
        `INSERT INTO "PrescriptionItem" ("id", "prescriptionId", "medicineId", "name", "dosage", "frequency", "duration", "route", "instructions", "quantity", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        prescriptionId,
        typeof item.medicineId === 'string' ? item.medicineId : null,
        name,
        item.dosage != null ? String(item.dosage) : null,
        item.frequency != null ? String(item.frequency) : null,
        item.duration != null ? String(item.duration) : null,
        item.route != null ? String(item.route) : null,
        item.instructions != null ? String(item.instructions) : null,
        item.quantity != null && Number.isFinite(Number(item.quantity)) ? Math.round(Number(item.quantity)) : null,
        now,
      );
    }
  } catch (err) {
    console.warn('[Prescription] Failed to sync structured prescription items:', err);
  }
}

export async function updateTokenVitals(id: string, vitals: unknown) {
  const json = vitals ? JSON.stringify(vitals) : null;
  await getPrisma().$executeRawUnsafe(
    `UPDATE "Token" SET "vitals" = ?, "updatedAt" = ? WHERE id = ?`,
    json,
    Date.now(),
    id,
  );
  await syncStructuredVitals(id, vitals);
  if (vitals && typeof vitals === 'object' && 'weight' in (vitals as Record<string, unknown>)) {
    const rawWeight = (vitals as Record<string, unknown>).weight;
    const numWeight = Number(rawWeight);
    if (!Number.isNaN(numWeight) && numWeight > 0) {
      try {
        const tok = await getPrisma().token.findUnique({ where: { id }, select: { patientId: true } });
        if (tok?.patientId) {
          await getPrisma().patient.update({ where: { id: tok.patientId }, data: { weight: numWeight } });
        }
      } catch {
        /* ignore */
      }
    }
  }
  return getTokenById(id);
}

/** Same patient + doctor + local day — used when a visit appointment is completed. */
export async function completeWaitingTokenForVisit(
  patientId: string,
  doctorId: string,
  visitAt: Date,
): Promise<string | null> {
  const date = [
    visitAt.getFullYear(),
    String(visitAt.getMonth() + 1).padStart(2, '0'),
    String(visitAt.getDate()).padStart(2, '0'),
  ].join('-');
  const token = await getPrisma().token.findFirst({
    where: {
      patientId,
      doctorId,
      date,
      status: { in: ['WAITING', 'CALLED', 'IN_PROGRESS'] },
    },
    orderBy: { tokenNumber: 'desc' },
    select: { id: true },
  });
  if (!token) return null;
  await updateTokenStatus(token.id, 'DONE');
  return token.id;
}

export async function upsertPrescription(tokenId: string, input: PrescriptionInput) {
  const db = getPrisma();
  await ensurePrescriptionPharmacyColumns(db);
  const existing = await db.$queryRawUnsafe<{ id: string; medicines: string; pharmacyStatus?: string }[]>(
    `SELECT id, medicines, pharmacyStatus FROM "Prescription" WHERE tokenId = ? LIMIT 1`, tokenId
  );
  const now = Date.now();
  const medicines = JSON.stringify(input.medicines);
  const tests = JSON.stringify(input.tests);
  const thumbName =
    input.thumbName === undefined ? undefined : input.thumbName?.trim() || null;
  const thumbnail =
    input.thumbnail === undefined ? undefined : input.thumbnail?.trim() || null;

  if (existing.length > 0) {
    const medsChanged = (existing[0].medicines || '[]') !== medicines;
    const nextStatus =
      existing[0].pharmacyStatus === 'DISPENSED' && !medsChanged ? 'DISPENSED' : 'PENDING';

    if (thumbName !== undefined || thumbnail !== undefined) {
      await db.$executeRawUnsafe(
        `UPDATE "Prescription" SET diagnosis=?, medicines=?, tests=?, advice=?,
          thumbName=COALESCE(?, thumbName), thumbnail=COALESCE(?, thumbnail),
          pharmacyStatus=?,
          dispensedAt=CASE WHEN ? = 'PENDING' THEN NULL ELSE dispensedAt END,
          invoiceId=CASE WHEN ? = 'PENDING' AND ? = 1 THEN NULL ELSE invoiceId END,
          updatedAt=? WHERE tokenId=?`,
        input.diagnosis,
        medicines,
        tests,
        input.advice,
        thumbName ?? null,
        thumbnail ?? null,
        nextStatus,
        nextStatus,
        nextStatus,
        medsChanged ? 1 : 0,
        now,
        tokenId,
      );
    } else {
      await db.$executeRawUnsafe(
        `UPDATE "Prescription" SET diagnosis=?, medicines=?, tests=?, advice=?,
          pharmacyStatus=?,
          dispensedAt=CASE WHEN ? = 'PENDING' THEN NULL ELSE dispensedAt END,
          invoiceId=CASE WHEN ? = 'PENDING' AND ? = 1 THEN NULL ELSE invoiceId END,
          updatedAt=? WHERE tokenId=?`,
        input.diagnosis,
        medicines,
        tests,
        input.advice,
        nextStatus,
        nextStatus,
        nextStatus,
        medsChanged ? 1 : 0,
        now,
        tokenId,
      );
    }

    await syncPrescriptionItems(existing[0].id, Array.isArray(input.medicines) ? input.medicines : []);
    return existing[0].id;
  }

  const id = randomUUID();
  await db.$executeRawUnsafe(
    `INSERT INTO "Prescription" (id, tokenId, diagnosis, medicines, tests, advice, thumbName, thumbnail, pharmacyStatus, createdAt, updatedAt)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    tokenId,
    input.diagnosis,
    medicines,
    tests,
    input.advice,
    thumbName ?? null,
    thumbnail ?? null,
    'PENDING',
    now,
    now,
  );

  await syncPrescriptionItems(id, Array.isArray(input.medicines) ? input.medicines : []);
  return id;
}

/** Mark Rx dispensed; when pharmacy module is on, FEFO-decrement stock once. */
export async function dispensePharmacyPrescription(
  tokenId: string,
  options?: { invoiceId?: string | null; skipStock?: boolean },
): Promise<PharmacyQueueItem | null> {
  const db = getPrisma();
  await ensurePrescriptionPharmacyColumns(db);
  const rows = await db.$queryRawUnsafe<{
    id: string;
    medicines: string;
    pharmacyStatus: string;
  }[]>(
    `SELECT id, medicines, COALESCE(pharmacyStatus, 'PENDING') AS pharmacyStatus
     FROM "Prescription" WHERE tokenId = ? LIMIT 1`,
    tokenId,
  );
  if (!rows[0]) throw new Error('Prescription not found.');

  const now = Date.now();
  const invoiceId = options?.invoiceId?.trim() || null;

  await db.$executeRawUnsafe(
    `UPDATE "Prescription"
     SET pharmacyStatus = 'DISPENSED',
         dispensedAt = COALESCE(dispensedAt, ?),
         invoiceId = COALESCE(?, invoiceId),
         updatedAt = ?
     WHERE tokenId = ?`,
    now,
    invoiceId,
    now,
    tokenId,
  );

  const token = await getTokenById(tokenId);
  if (!token) return null;
  const queue = await listPharmacyQueue(String(token.date));
  return queue.find((item) => item.tokenId === tokenId) ?? null;
}

export async function linkPrescriptionInvoice(tokenId: string, invoiceId: string): Promise<void> {
  const db = getPrisma();
  const now = Date.now();
  await db.$executeRawUnsafe(
    `UPDATE "Prescription" SET invoiceId = ?, updatedAt = ? WHERE tokenId = ?`,
    invoiceId,
    now,
    tokenId,
  );
}

export async function getTokenForPatient(patientId: string, date: string, doctorId?: string) {
  const db = getPrisma();
  const doctorFilter = doctorId ? 'AND t.doctorId = ?' : '';
  const params = doctorId ? [patientId, date, doctorId] : [patientId, date];
  const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`
    SELECT t.*, p.id as patientObjId, p.firstName as patientFirstName, p.lastName as patientLastName, p.mrNumber as patientMrNumber, p.gender as patientGender, p.dateOfBirth as patientDob, p.weight as patientWeight, p.phone as patientPhone, p.address as patientAddress,
           u.id as doctorObjId, u.firstName as doctorFirstName, u.lastName as doctorLastName,
           pr.id as prescriptionId, pr.diagnosis, pr.medicines, pr.tests, pr.advice,
           pr.thumbName, pr.thumbnail, pr.pharmacyStatus, pr.dispensedAt, pr.invoiceId,
           pr.createdAt as prescriptionCreatedAt,
           CASE WHEN pr.id IS NOT NULL THEN 1 ELSE 0 END as prescriptionRaw
    FROM "Token" t
    JOIN "Patient" p ON p.id = t.patientId
    JOIN "User" u ON u.id = t.doctorId
    LEFT JOIN "Prescription" pr ON pr.tokenId = t.id
    WHERE t.patientId = ? AND t.date = ? AND t.status <> 'CANCELLED' ${doctorFilter}
    ORDER BY t.tokenNumber DESC
    LIMIT 1
  `, ...params);
  if (!rows[0]) return null;
  return mapJoinToken(rows[0]);
}

export async function getTokenById(tokenId: string) {
  const db = getPrisma();
  const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`
    SELECT t.*, p.id as patientObjId, p.firstName as patientFirstName, p.lastName as patientLastName, p.mrNumber as patientMrNumber, p.gender as patientGender, p.dateOfBirth as patientDob, p.weight as patientWeight, p.phone as patientPhone, p.address as patientAddress,
           u.id as doctorObjId, u.firstName as doctorFirstName, u.lastName as doctorLastName,
           pr.id as prescriptionId, pr.diagnosis, pr.medicines, pr.tests, pr.advice,
           pr.thumbName, pr.thumbnail, pr.pharmacyStatus, pr.dispensedAt, pr.invoiceId,
           pr.createdAt as prescriptionCreatedAt,
           CASE WHEN pr.id IS NOT NULL THEN 1 ELSE 0 END as prescriptionRaw
    FROM "Token" t
    JOIN "Patient" p ON p.id = t.patientId
    JOIN "User" u ON u.id = t.doctorId
    LEFT JOIN "Prescription" pr ON pr.tokenId = t.id
    WHERE t.id = ?
    LIMIT 1
  `, tokenId);
  if (!rows[0]) return null;
  return mapJoinToken(rows[0]);
}

export async function countPriorVisitsThisWeek(
  patientId: string,
  doctorId: string,
  date: string,
): Promise<{ count: number }> {
  if (!patientId || !doctorId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { count: 0 };
  const from = weekVisitFromDate(date);
  const count = await getPrisma().token.count({
    where: {
      patientId,
      doctorId,
      date: { gte: from, lt: date },
      status: { not: 'SKIPPED' },
    },
  });
  return { count };
}

/** Fee still owed on a token: payable − (paid at issue) − (collected later) − refunded. */
async function tokenFeeState(id: string): Promise<{ payable: number; paid: number; due: number } | null> {
  const rows = await getPrisma().$queryRawUnsafe<Array<{
    consultationFee: number | null; feeDiscount: number | null; feeRefunded: number | null;
    feePaid: number | null; feeCollected: number | null;
  }>>(
    `SELECT "consultationFee", "feeDiscount", "feeRefunded", "feePaid", "feeCollected" FROM "Token" WHERE id = ?`,
    id,
  );
  const r = rows[0];
  if (!r) return null;
  const payable = Math.max(0, mapTokenFee(Number(r.consultationFee || 0) - Number(r.feeDiscount || 0) - Number(r.feeRefunded || 0)));
  const atIssue = r.feePaid === null || r.feePaid === undefined ? payable : Number(r.feePaid);
  const paid = mapTokenFee(Math.min(payable, atIssue + Number(r.feeCollected || 0)));
  return { payable, paid, due: mapTokenFee(Math.max(0, payable - paid)) };
}

/** Collect an unpaid (or partly paid) consultation fee later. Defaults to the full amount due. */
export async function collectTokenFee(
  id: string,
  amount?: number,
  actor?: ActorContext,
  method: string = 'CASH',
) {
  const state = await tokenFeeState(id);
  if (!state) throw new Error('Token not found.');
  if (state.due <= 0) throw new Error('This consultation fee is already fully paid.');
  const collect =
    amount === undefined || amount === null || Number.isNaN(Number(amount)) ? state.due : mapTokenFee(Number(amount));
  if (!Number.isFinite(collect) || collect <= 0) throw new Error('Amount must be greater than 0.');
  if (collect > state.due + 0.009) throw new Error(`Only Rs. ${state.due} is due on this token.`);
  const now = Date.now();
  await getPrisma().$executeRawUnsafe(
    `UPDATE "Token" SET "feeCollected" = COALESCE("feeCollected", 0) + ?, "feeCollectedAt" = ?, "updatedAt" = ? WHERE id = ?`,
    collect,
    now,
    now,
    id,
  );
  await recordCashTransaction({
    tokenId: id,
    type: 'COLLECTION',
    amount: collect,
    method,
    reason: 'Due fee collection',
    actor,
  });
  await recordAuditLog({
    action: 'FEE_COLLECTED',
    entity: 'Token',
    entityId: id,
    details: { amount: collect, method },
    actor,
  });
  return getTokenById(id);
}

export async function refundTokenFee(
  id: string,
  amount?: number,
  reason?: string,
  actor?: ActorContext,
  method: string = 'CASH',
) {
  const token = await getTokenById(id);
  if (!token) throw new Error('Token not found.');
  const remaining = tokenNetFee(token.consultationFee, token.feeDiscount, token.feeRefunded);
  if (remaining <= 0) throw new Error('No consultation fee left to refund.');
  const refund =
    amount === undefined || amount === null || Number.isNaN(Number(amount))
      ? remaining
      : mapTokenFee(amount);
  if (!Number.isFinite(refund) || refund <= 0) throw new Error('Refund amount must be greater than 0.');
  if (refund > remaining) throw new Error('Refund cannot exceed the collected consultation fee.');
  const already = mapTokenFee(token.feeRefunded);
  const db = getPrisma();
  await db.$executeRawUnsafe(
    `UPDATE "Token" SET feeRefunded = ?, updatedAt = ? WHERE id = ?`,
    mapTokenFee(already + refund),
    Date.now(),
    id,
  );
  await recordCashTransaction({
    tokenId: id,
    type: 'REFUND',
    amount: refund,
    method,
    reason: reason?.trim() || 'Consultation fee refund',
    actor,
  });
  await recordAuditLog({
    action: 'FEE_REFUNDED',
    entity: 'Token',
    entityId: id,
    details: { amount: refund, reason: reason?.trim() || null, method },
    actor,
  });
  return getTokenById(id);
}

export async function deleteToken(id: string, reason?: string, actor?: ActorContext) {
  const db = getPrisma();
  const token = await db.token.findUnique({
    where: { id },
    select: { id: true, patientId: true, doctorId: true, date: true, tokenNumber: true, status: true },
  });
  if (!token) return { ok: true, refunded: 0 };
  if (token.status === 'CANCELLED') return { ok: true, refunded: 0 };
  // Cancelled tokens are left out of the income report, so the fee in hand goes
  // back to the patient (owner's choice). "Pay later" with nothing paid refunds 0.
  let refunded = 0;
  const fee = await tokenFeeState(id);
  if (fee && fee.paid > 0) {
    await refundTokenFee(id, fee.paid, `Token cancelled: ${reason?.trim() || 'no reason'}`, actor);
    refunded = fee.paid;
  }
  const { dayStart, dayEnd } = localDayBoundsFromDateStr(token.date);
  await db.appointment.updateMany({
    where: {
      patientId: token.patientId,
      providerId: token.doctorId,
      startsAt: { gte: dayStart, lte: dayEnd },
      status: { notIn: ['COMPLETED', 'CANCELLED'] },
    },
    data: { status: 'CANCELLED' },
  });
  const now = Date.now();
  await db.$executeRawUnsafe(
    `UPDATE "Token" SET "status" = 'CANCELLED', "cancelledAt" = ?, "cancelledBy" = ?, "cancelledReason" = ?, "updatedAt" = ? WHERE id = ?`,
    now,
    actor?.userName ?? actor?.userId ?? null,
    reason?.trim() || 'Cancelled',
    now,
    id,
  );
  await recordAuditLog({
    action: 'TOKEN_CANCELLED',
    entity: 'Token',
    entityId: id,
    details: {
      tokenNumber: token.tokenNumber,
      date: token.date,
      previousStatus: token.status,
      reason: reason?.trim() || null,
      refunded,
    },
    actor,
  });
  return { ok: true, refunded };
}
