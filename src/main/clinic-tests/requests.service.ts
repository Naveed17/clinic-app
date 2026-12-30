import { getPrisma } from '../database/client';
import { writeTx, type Tx } from '../pharmacy/stock';
import type { ActorContext } from '../utils/audit';
import { TEST_REQUEST_DAYS, type DueTests, type TestRequest } from '../../shared/clinicTests';

const recent = (): Date => new Date(Date.now() - TEST_REQUEST_DAYS * 86_400_000);

/** Unpaid requests, one entry for each patient and doctor, the longest waiting first. */
async function dueTests(db: Tx, only: { patientId?: string; doctorId?: string } = {}): Promise<DueTests[]> {
  const requests = await db.testRequest.findMany({
    where: { ...only, status: 'PENDING', createdAt: { gte: recent() } },
    orderBy: { createdAt: 'asc' },
  });
  const [patients, doctors, tests] = await Promise.all([
    db.patient.findMany({ where: { id: { in: requests.map((r) => r.patientId) }, isDeleted: false } }),
    db.user.findMany({ where: { id: { in: requests.map((r) => r.doctorId) } }, select: { id: true, firstName: true, lastName: true } }),
    db.clinicTest.findMany(),
  ]);
  const groups = new Map<string, DueTests>();
  for (const r of requests) {
    const patient = patients.find((p) => p.id === r.patientId);
    if (!patient) continue;
    const doctor = doctors.find((d) => d.id === r.doctorId);
    const test = tests.find((t) => t.id === r.testId);
    const key = `${r.patientId} ${r.doctorId}`;
    const group = groups.get(key) ?? {
      patient: {
        id: patient.id,
        name: [patient.firstName, patient.lastName].filter(Boolean).join(' '),
        mrNumber: patient.mrNumber,
        phone: patient.phone,
      },
      doctorId: r.doctorId,
      doctorName: doctor ? `Dr. ${doctor.firstName} ${doctor.lastName}`.trim() : 'Doctor',
      sentAt: r.createdAt.toISOString(),
      items: [],
    };
    group.items.push({ id: r.id, testId: r.testId, name: test?.name ?? r.name, price: test?.isActive ? Number(test.price) : null });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export const listDueTests = (): Promise<DueTests[]> => dueTests(getPrisma());

/** The logged-in doctor asks for tests. One that is already waiting for its fee is not added twice. */
export async function requestTests(input: { patientId: string; testIds: string[] }, actor: ActorContext): Promise<DueTests> {
  const testIds = [...new Set(input.testIds ?? [])];
  if (testIds.length === 0) throw new Error('Choose at least one test.');
  const doctorId = actor.userId;
  if (!doctorId) throw new Error('Please log in again.');
  return writeTx(async (tx) => {
    const patient = await tx.patient.findUnique({ where: { id: String(input.patientId ?? '') }, select: { id: true, isDeleted: true } });
    if (!patient || patient.isDeleted) throw new Error('Patient not found.');
    const tests = await tx.clinicTest.findMany({ where: { id: { in: testIds }, isActive: true } });
    if (tests.length !== testIds.length) throw new Error('A chosen test is no longer in the list. Choose the tests again.');
    const waiting = await tx.testRequest.findMany({
      where: { patientId: patient.id, testId: { in: testIds }, status: 'PENDING', createdAt: { gte: recent() } },
    });
    const added = tests.filter((t) => !waiting.some((r) => r.testId === t.id));
    if (added.length === 0) throw new Error('This was already sent to the desk.');
    for (const t of added) await tx.testRequest.create({ data: { patientId: patient.id, doctorId, testId: t.id, name: t.name } });
    const [due] = await dueTests(tx, { patientId: patient.id, doctorId });
    return { ...due!, items: due!.items.filter((i) => added.some((t) => t.id === i.testId)) };
  });
}

/** For the doctor: what was asked for this patient lately, by anyone, and whether it is paid. */
export async function listPatientRequests(input: { patientId: string }): Promise<TestRequest[]> {
  const db = getPrisma();
  const requests = await db.testRequest.findMany({
    where: { patientId: String(input.patientId ?? ''), createdAt: { gte: recent() } },
    orderBy: { createdAt: 'desc' },
  });
  const tokens = await db.testToken.findMany({
    where: { id: { in: requests.flatMap((r) => (r.testTokenId ? [r.testTokenId] : [])) } },
    select: { id: true, tokenNumber: true },
  });
  return requests.map((r) => ({
    id: r.id,
    testId: r.testId,
    name: r.name,
    status: r.status as TestRequest['status'],
    tokenNumber: tokens.find((t) => t.id === r.testTokenId)?.tokenNumber ?? null,
    doctorId: r.doctorId,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** The patient does not want the test, or the doctor changed their mind. A doctor removes the own ones only. */
export async function removeTestRequests(input: { ids: string[] }, actor: ActorContext): Promise<{ removed: number; text: string }> {
  return writeTx(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: actor.userId ?? '' }, select: { role: true } });
    const requests = await tx.testRequest.findMany({ where: { id: { in: input.ids ?? [] } } });
    if (requests.length === 0) throw new Error('This request no longer exists.');
    if (user?.role === 'DOCTOR' && requests.some((r) => r.doctorId !== actor.userId)) throw new Error('Another doctor asked for this test.');
    if (requests.some((r) => r.status === 'DONE')) throw new Error('The fee was already taken. Cancel the test token instead.');
    const { count } = await tx.testRequest.updateMany({ where: { id: { in: requests.map((r) => r.id) }, status: 'PENDING' }, data: { status: 'REMOVED' } });
    const patient = await tx.patient.findUnique({ where: { id: requests[0]!.patientId }, select: { firstName: true, lastName: true } });
    const name = [patient?.firstName, patient?.lastName].filter(Boolean).join(' ');
    return { removed: count, text: [name, requests.map((r) => r.name).join(' + ')].filter(Boolean).join(', ') };
  });
}
