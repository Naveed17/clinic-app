import type { Prisma } from '@prisma/client';
import { getPrisma } from '../database/client';
import { cleanText, requireAmount, writeTx, type Tx } from '../pharmacy/stock';
import type { ActorContext } from '../utils/audit';
import { todayPK } from '../utils/date';
import {
  summarizeTests, testFeeHeld, testTokenNumber, type ClinicTest, type TestOpInput, type TestsReport, type TestTokenInput, type TestTokenRow,
} from '../../shared/clinicTests';
import { dateOfBirthToAgeParts } from '../../shared/patientAge';
import { PAYMENT_METHODS } from '../../shared/pharmacy';
import { roundMoney } from '../../shared/tokenFee';

type TestTable = Prisma.ClinicTestGetPayload<object>;
type TokenTable = Prisma.TestTokenGetPayload<object>;

const plainTest = (t: TestTable): ClinicTest => ({ id: t.id, name: t.name, price: Number(t.price), isActive: t.isActive });

// ── The admin's list ──

export async function listTests(): Promise<ClinicTest[]> {
  return (await getPrisma().clinicTest.findMany({ orderBy: { name: 'asc' } })).map(plainTest);
}

export async function saveTest(input: TestOpInput<'list.save'>): Promise<ClinicTest> {
  const name = cleanText(input.name);
  if (!name) throw new Error('Enter the name of the test.');
  if (name.length > 80) throw new Error('The name is too long.');
  const price = roundMoney(requireAmount(input.price, 'Price'));
  return writeTx(async (tx) => {
    const same = (await tx.clinicTest.findMany()).find((t) => t.id !== input.id && t.name.toLowerCase() === name.toLowerCase());
    if (same) throw new Error(`${same.name} is already in the list.`);
    const data = { name, price, isActive: input.isActive !== false };
    return plainTest(input.id ? await tx.clinicTest.update({ where: { id: input.id }, data }) : await tx.clinicTest.create({ data }));
  });
}

// ── Test tokens ──

async function rowsOf(db: Tx, tokens: TokenTable[]): Promise<TestTokenRow[]> {
  const [items, patients, doctors] = await Promise.all([
    db.testTokenItem.findMany({ where: { testTokenId: { in: tokens.map((t) => t.id) } }, orderBy: { name: 'asc' } }),
    db.patient.findMany({ where: { id: { in: tokens.map((t) => t.patientId) } } }),
    db.user.findMany({
      where: { id: { in: tokens.flatMap((t) => (t.doctorId ? [t.doctorId] : [])) } },
      select: { id: true, firstName: true, lastName: true },
    }),
  ]);
  const patientById = new Map(patients.map((p) => [p.id, p]));
  const doctorById = new Map(doctors.map((d) => [d.id, `Dr. ${d.firstName} ${d.lastName}`.trim()]));
  const itemsByToken = new Map<string, TestTokenRow['items']>();
  for (const i of items) {
    const list = itemsByToken.get(i.testTokenId) ?? [];
    list.push({ name: i.name, price: Number(i.price) });
    itemsByToken.set(i.testTokenId, list);
  }
  return tokens.map((t) => {
    const p = patientById.get(t.patientId);
    return {
      id: t.id,
      tokenNumber: t.tokenNumber,
      date: t.date,
      status: t.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE',
      patient: {
        name: p ? [p.firstName, p.lastName].filter(Boolean).join(' ') : 'Deleted patient',
        mrNumber: p?.mrNumber ?? '',
        phone: p?.phone ?? null,
        gender: p?.gender ?? null,
        age: dateOfBirthToAgeParts(p?.dateOfBirth)?.label ?? null,
      },
      source: t.source === 'CLINIC' ? 'CLINIC' : 'OUTSIDE',
      doctorName: t.doctorId ? (doctorById.get(t.doctorId) ?? null) : t.outsideDoctor,
      items: itemsByToken.get(t.id) ?? [],
      subtotal: Number(t.subtotal),
      discount: Number(t.discount),
      total: Number(t.total),
      refunded: Number(t.refunded),
      method: t.method,
      cancelledReason: t.cancelledReason,
      createdBy: t.createdByName,
      createdAt: t.createdAt.toISOString(),
    };
  });
}

const rowOf = async (db: Tx, token: TokenTable): Promise<TestTokenRow> => (await rowsOf(db, [token]))[0]!;

function requireDate(date: unknown): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Choose a date.');
  return String(date);
}

export async function listTestTokens(input: { date: string }): Promise<TestTokenRow[]> {
  const date = requireDate(input.date);
  const db = getPrisma();
  return rowsOf(db, await db.testToken.findMany({ where: { date }, orderBy: { tokenNumber: 'desc' } }));
}

export async function testsReport(input: TestOpInput<'report.get'>): Promise<TestsReport> {
  const dateFrom = requireDate(input.dateFrom);
  const dateTo = requireDate(input.dateTo);
  if (dateFrom > dateTo) throw new Error('The first day is after the last day.');
  const db = getPrisma();
  const tokens = await db.testToken.findMany({
    where: { date: { gte: dateFrom, lte: dateTo }, ...(input.doctorId ? { doctorId: input.doctorId } : {}) },
    orderBy: [{ date: 'desc' }, { tokenNumber: 'desc' }],
  });
  // In parts: a long period has more tokens than one query may name.
  const rows: TestTokenRow[] = [];
  for (let i = 0; i < tokens.length; i += 500) rows.push(...(await rowsOf(db, tokens.slice(i, i + 500))));
  return { dateFrom, dateTo, rows, ...summarizeTests(rows) };
}

function requireMethod(method: unknown): string {
  if (!PAYMENT_METHODS.some((m) => m.value === method)) throw new Error('Choose how the money is paid.');
  return String(method);
}

/** Saved together with the token, so the drawer and the tokens cannot disagree. */
async function recordCash(
  tx: Tx, token: TokenTable, type: 'COLLECTION' | 'REFUND', amount: number, method: string, reason: string, actor: ActorContext,
): Promise<void> {
  await tx.cashTransaction.create({
    data: {
      testTokenId: token.id, type, amount, method, reason: `${testTokenNumber(token.tokenNumber)}: ${reason}`,
      userId: actor.userId ?? null, userName: actor.userName ?? null,
    },
  });
}

export async function createTestToken(input: TestTokenInput, actor: ActorContext): Promise<TestTokenRow> {
  if (!input.id) throw new Error('Token id is missing.');
  const testIds = [...new Set(input.testIds ?? [])];
  if (testIds.length === 0) throw new Error('Choose at least one test.');
  const method = requireMethod(input.method);
  const discount = roundMoney(requireAmount(input.discount, 'Discount'));

  return writeTx(async (tx) => {
    const saved = await tx.testToken.findUnique({ where: { id: input.id } });
    if (saved) return rowOf(tx, saved);

    const patient = await tx.patient.findUnique({ where: { id: String(input.patientId ?? '') }, select: { isDeleted: true } });
    if (!patient || patient.isDeleted) throw new Error('Choose the patient.');
    const clinic = input.source === 'CLINIC';
    if (clinic) {
      const doctor = await tx.user.findFirst({ where: { id: String(input.doctorId ?? ''), role: 'DOCTOR' }, select: { id: true } });
      if (!doctor) throw new Error('Choose the doctor who asked for the test.');
    }

    const tests = await tx.clinicTest.findMany({ where: { id: { in: testIds }, isActive: true } });
    if (tests.length !== testIds.length) throw new Error('A chosen test is no longer in the list. Choose the tests again.');
    const subtotal = roundMoney(tests.reduce((sum, t) => sum + Number(t.price), 0));
    if (discount > subtotal) throw new Error('The discount is more than the fee.');
    const total = roundMoney(subtotal - discount);
    if (total !== roundMoney(input.total)) throw new Error(`The fee is now Rs. ${total}. Check it and save again.`);

    const date = todayPK();
    const last = await tx.testToken.aggregate({ where: { date }, _max: { tokenNumber: true } });
    const token = await tx.testToken.create({
      data: {
        id: input.id,
        tokenNumber: (last._max.tokenNumber ?? 0) + 1,
        date,
        patientId: input.patientId,
        source: clinic ? 'CLINIC' : 'OUTSIDE',
        doctorId: clinic ? input.doctorId : null,
        outsideDoctor: clinic ? null : cleanText(input.outsideDoctor)?.slice(0, 80),
        subtotal,
        discount,
        total,
        method,
        createdById: actor.userId ?? null,
        createdByName: actor.userName ?? null,
      },
    });
    // The price of today stays with the token when the list changes later.
    for (const t of tests) await tx.testTokenItem.create({ data: { testTokenId: token.id, testId: t.id, name: t.name, price: t.price } });
    if (total > 0) await recordCash(tx, token, 'COLLECTION', total, method, 'Test fee', actor);
    // Also when the desk did not start from the list: a paid test must not stay due.
    await tx.testRequest.updateMany({
      where: { patientId: input.patientId, testId: { in: testIds }, status: 'PENDING' },
      data: { status: 'DONE', testTokenId: token.id },
    });
    return rowOf(tx, token);
  });
}

async function activeToken(tx: Tx, id: unknown): Promise<TokenTable> {
  const token = await tx.testToken.findUnique({ where: { id: String(id ?? '') } });
  if (!token) throw new Error('Token not found.');
  if (token.status === 'CANCELLED') throw new Error('This token is already cancelled.');
  return token;
}

const heldOf = (t: TokenTable): number => testFeeHeld({ total: Number(t.total), refunded: Number(t.refunded) });

export async function refundTestToken(input: TestOpInput<'tokens.refund'>, actor: ActorContext): Promise<TestTokenRow> {
  const reason = cleanText(input.reason);
  if (!reason) throw new Error('Write the reason for the refund.');
  const method = requireMethod(input.method);
  const amount = roundMoney(requireAmount(input.amount, 'Refund'));
  if (amount <= 0) throw new Error('Enter an amount above 0.');
  return writeTx(async (tx) => {
    const token = await activeToken(tx, input.id);
    const held = heldOf(token);
    if (amount > held) throw new Error(held > 0 ? `Only Rs. ${held} can be given back.` : 'The whole fee was already given back.');
    const updated = await tx.testToken.update({ where: { id: token.id }, data: { refunded: roundMoney(Number(token.refunded) + amount) } });
    await recordCash(tx, token, 'REFUND', amount, method, reason, actor);
    return rowOf(tx, updated);
  });
}

export async function cancelTestToken(input: TestOpInput<'tokens.cancel'>, actor: ActorContext): Promise<TestTokenRow> {
  const reason = cleanText(input.reason);
  if (!reason) throw new Error('Write the reason for the cancellation.');
  const method = requireMethod(input.method);
  return writeTx(async (tx) => {
    const token = await activeToken(tx, input.id);
    const held = heldOf(token);
    const updated = await tx.testToken.update({
      where: { id: token.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userName ?? null, cancelledReason: reason, refunded: token.total },
    });
    if (held > 0) await recordCash(tx, token, 'REFUND', held, method, reason, actor);
    // The test was not done: the doctor's request is due again, until the desk removes it.
    await tx.testRequest.updateMany({ where: { testTokenId: token.id }, data: { status: 'PENDING', testTokenId: null } });
    return rowOf(tx, updated);
  });
}

/** The records of a patient who was deleted for good. */
export async function deleteTestsOfPatient(db: Tx, patientId: string): Promise<void> {
  const tokens = await db.testToken.findMany({ where: { patientId }, select: { id: true } });
  await db.testTokenItem.deleteMany({ where: { testTokenId: { in: tokens.map((t) => t.id) } } });
  await db.testToken.deleteMany({ where: { patientId } });
  await db.testRequest.deleteMany({ where: { patientId } });
}
