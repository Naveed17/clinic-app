import { roundMoney, type CashDay, type CashPerson, type PharmacyOpInput } from '../../shared/pharmacy';
import { getPrisma } from '../database/client';
import type { ActorContext } from '../utils/audit';
import { localDayBoundsFromDateStr, todayPK } from '../utils/date';
import { readJson, writeRow } from './clinic-rows';
import { cleanText, requireAmount, writeTx } from './stock';

/** One count per person and day. */
export const CASH_ID = 'cash:';
const idOf = (date: string, userId: string): string => `${CASH_ID}${date}:${userId}`;

interface SavedCount {
  opening: number;
  counted: number | null;
  note: string;
  /** Fees are recorded on the PC that took them only, so the count brings them along. */
  fees: number;
  tests?: number;
  at: string;
  by: string;
}

function dayOf(date: unknown): string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Choose a date.');
  return date;
}

/** A receptionist sees and counts the own cash only. */
async function mayManage(actor: ActorContext): Promise<boolean> {
  const user = await getPrisma().user.findUnique({ where: { id: actor.userId ?? '' }, select: { role: true } });
  return user !== null && user.role !== 'RECEPTIONIST';
}

/** The cash each person took in and gave out on a day, and what they counted at its end. */
export async function cashDay(input: { date: string }, actor: ActorContext): Promise<CashDay> {
  const date = dayOf(input.date);
  const { dayStart, dayEnd } = localDayBoundsFromDateStr(date);
  const within = { gte: dayStart, lte: dayEnd };
  const db = getPrisma();
  const all = await mayManage(actor);

  const [payments, returned, supplierEntries, fees, counts] = await Promise.all([
    db.payment.findMany({ where: { paidAt: within } }),
    db.pharmacySaleLine.findMany({ where: { kind: 'RETURN', createdAt: within } }),
    db.pharmacySupplierLedger.findMany({ where: { kind: { in: ['PAYMENT', 'REVERSAL'] }, method: 'CASH', createdAt: within } }),
    db.$queryRawUnsafe<Array<{ type: string; amount: number; method: string; userId: string | null; userName: string | null; testTokenId: string | null }>>(
      `SELECT "type", "amount", "method", "userId", "userName", "testTokenId" FROM "CashTransaction" WHERE "createdAt" BETWEEN ? AND ?`,
      dayStart.getTime(),
      dayEnd.getTime(),
    ),
    // Without values: cleared by a reset of the sales.
    db.pharmacyProduct.findMany({ where: { id: { startsWith: idOf(date, '') }, packUnits: { not: null } } }),
  ]);
  const saleIds = [...new Set(payments.map((p) => p.invoiceId))];
  const sales = new Map<string, { createdById: string | null; createdByName: string | null }>();
  for (let i = 0; i < saleIds.length; i += 500) {
    for (const s of await db.pharmacySale.findMany({ where: { id: { in: saleIds.slice(i, i + 500) } } })) sales.set(s.id, s);
  }

  const people = new Map<string, CashPerson>();
  const personOf = (id: string | null, name: string | null): CashPerson => {
    const userId = id ?? '';
    const known = people.get(userId);
    if (known) return known;
    const person: CashPerson = {
      userId, name: name || 'Not recorded', sales: 0, fees: 0, tests: 0, returns: 0, suppliers: 0, notCash: 0,
      opening: 0, counted: null, note: '', countedAt: null, countedBy: null, expected: 0,
    };
    people.set(userId, person);
    return person;
  };

  for (const p of payments) {
    const sale = sales.get(p.invoiceId);
    if (!sale) continue; // An old balance: counted with the fees, where its person is known.
    const amount = Number(p.amount);
    // The lines of a return were saved with the same time as its payment.
    const back = amount < 0 ? returned.find((l) => l.saleId === p.invoiceId && l.createdAt.getTime() === p.paidAt.getTime()) : undefined;
    const person = back ? personOf(back.createdById, back.createdByName) : personOf(sale.createdById, sale.createdByName);
    if (p.method !== 'CASH') person.notCash += amount;
    else if (amount < 0) person.returns -= amount;
    else person.sales += amount;
  }
  for (const e of supplierEntries) personOf(e.createdById, e.createdByName).suppliers -= Number(e.amount);
  for (const f of fees) {
    const amount = Number(f.amount) * (f.type === 'REFUND' ? -1 : 1);
    if (!amount) continue;
    const person = personOf(f.userId, f.userName);
    if (f.method !== 'CASH') person.notCash += amount;
    else if (f.testTokenId) person.tests += amount;
    else person.fees += amount;
  }
  if (date === todayPK() && !people.has(actor.userId ?? '')) {
    const me = await db.user.findUnique({ where: { id: actor.userId ?? '' }, select: { role: true } });
    if (me && me.role !== 'ADMIN') personOf(actor.userId ?? '', actor.userName ?? '');
  }

  const names = new Map(
    (await db.user.findMany({ select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]),
  );
  for (const row of counts) {
    const saved = readJson<SavedCount>(row.packUnits);
    const userId = row.id.slice(idOf(date, '').length);
    const person = personOf(userId, names.get(userId) ?? null);
    person.opening = Number(saved.opening ?? 0);
    person.counted = saved.counted ?? null;
    person.note = saved.note ?? '';
    person.countedAt = saved.at ?? null;
    person.countedBy = saved.by ?? null;
    if (!person.fees) person.fees = Number(saved.fees ?? 0);
    if (!person.tests) person.tests = Number(saved.tests ?? 0);
  }

  const list = [...people.values()]
    .filter((p) => all || p.userId === actor.userId)
    .map((p) => ({
      ...p,
      name: names.get(p.userId) ?? p.name,
      sales: roundMoney(p.sales),
      fees: roundMoney(p.fees),
      tests: roundMoney(p.tests),
      returns: roundMoney(p.returns),
      suppliers: roundMoney(p.suppliers),
      notCash: roundMoney(p.notCash),
      expected: roundMoney(p.opening + p.sales + p.fees + p.tests - p.returns - p.suppliers),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { people: list };
}

export async function saveCash(input: PharmacyOpInput<'cash.save'>, actor: ActorContext): Promise<{ ok: true }> {
  const date = dayOf(input.date);
  if (date > todayPK()) throw new Error('This day has not come yet.');
  if (!(await mayManage(actor))) {
    if (input.userId !== actor.userId) throw new Error('You can only count your own cash.');
    if (date !== todayPK()) throw new Error('Only the pharmacist or the admin can change an earlier day.');
  }
  const user = await getPrisma().user.findUnique({ where: { id: String(input.userId ?? '') }, select: { id: true } });
  if (!user) throw new Error('This person has no login any more.');
  const opening = roundMoney(requireAmount(input.opening, 'Cash at the start'));
  const counted = input.counted === null ? null : roundMoney(requireAmount(input.counted, 'Cash counted'));
  const now = await cashDay({ date }, actor);
  const person = now.people.find((p) => p.userId === user.id);
  const saved: SavedCount = {
    opening, counted, fees: person?.fees ?? 0, tests: person?.tests ?? 0, note: cleanText(input.note) ?? '', at: new Date().toISOString(), by: actor.userName ?? '',
  };
  await writeTx((tx) => writeRow(tx, idOf(date, user.id), saved));
  return { ok: true };
}
