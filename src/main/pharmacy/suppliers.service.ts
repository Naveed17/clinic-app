import { randomUUID } from 'node:crypto';
import { getPrisma } from '../database/client';
import {
  PAYMENT_METHODS,
  roundMoney,
  type LedgerEntry,
  type LedgerKind,
  type Supplier,
  type SupplierInput,
  type SupplierPaymentInput,
} from '../../shared/pharmacy';
import type { ActorContext } from '../utils/audit';
import { actorFields, cleanText, isReal, requireAmount, stableId, writeTx, type Tx } from './stock';

export function requireMethod(method: string): string {
  if (!PAYMENT_METHODS.some((m) => m.value === method)) throw new Error('Choose how it was paid.');
  return method;
}

export async function requireSupplier(tx: Tx, id: string) {
  const supplier = await tx.pharmacySupplier.findUnique({ where: { id: String(id ?? '') } });
  if (!supplier || supplier.isDeleted) throw new Error('This supplier no longer exists.');
  return supplier;
}

async function balanceOf(tx: Tx, supplierId: string): Promise<number> {
  const sum = await tx.pharmacySupplierLedger.aggregate({ where: { supplierId }, _sum: { amount: true } });
  return roundMoney(Number(sum._sum.amount ?? 0));
}

export async function listSuppliers(): Promise<Supplier[]> {
  const db = getPrisma();
  const [suppliers, sums] = await Promise.all([
    db.pharmacySupplier.findMany({ where: { isDeleted: false }, orderBy: { name: 'asc' } }),
    db.pharmacySupplierLedger.groupBy({ by: ['supplierId'], _sum: { amount: true } }),
  ]);
  const balance = new Map(sums.map((s) => [s.supplierId, roundMoney(Number(s._sum.amount ?? 0))]));
  return suppliers.map((s) => ({
    id: s.id,
    name: s.name,
    contactPerson: s.contactPerson,
    phone: s.phone,
    address: s.address,
    notes: s.notes,
    balance: balance.get(s.id) ?? 0,
  }));
}

export async function saveSupplier(
  args: { id?: string; input: SupplierInput },
  actor: ActorContext,
): Promise<{ id: string }> {
  const { input } = args;
  const name = input.name?.trim();
  if (!name) throw new Error('Supplier name is required.');
  const data = {
    name,
    contactPerson: cleanText(input.contactPerson),
    phone: cleanText(input.phone),
    address: cleanText(input.address),
    notes: cleanText(input.notes),
  };
  return writeTx(async (tx) => {
    const active = await tx.pharmacySupplier.findMany({ where: { isDeleted: false }, select: { id: true, name: true } });
    if (active.some((s) => s.id !== args.id && s.name.trim().toLowerCase() === name.toLowerCase())) {
      throw new Error(`Supplier ${name} already exists.`);
    }
    if (args.id) {
      await requireSupplier(tx, args.id);
      await tx.pharmacySupplier.update({ where: { id: args.id }, data });
      return { id: args.id };
    }
    const id = randomUUID();
    await tx.pharmacySupplier.create({ data: { id, ...data } });
    const opening = roundMoney(requireAmount(input.openingBalance, 'Opening balance'));
    if (opening > 0) {
      await tx.pharmacySupplierLedger.create({
        data: { supplierId: id, kind: 'OPENING', amount: opening, entryAt: new Date(), ...actorFields(actor) },
      });
    }
    return { id };
  });
}

export async function removeSupplier(id: string): Promise<{ ok: true }> {
  await writeTx(async (tx) => {
    await requireSupplier(tx, id);
    if ((await balanceOf(tx, id)) !== 0) {
      throw new Error('This supplier still has a balance. Clear it before removing the supplier.');
    }
    await tx.pharmacySupplier.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date() } });
  });
  return { ok: true };
}

/** Newest first, each row with the balance right after it. */
export async function supplierLedger(id: string): Promise<LedgerEntry[]> {
  const db = getPrisma();
  const rows = await db.pharmacySupplierLedger.findMany({
    where: { supplierId: String(id ?? ''), ...isReal },
    orderBy: [{ entryAt: 'asc' }, { createdAt: 'asc' }],
  });
  const purchases = await db.pharmacyPurchase.findMany({
    where: { supplierId: String(id ?? '') },
    select: { id: true, purchaseNumber: true },
  });
  const numberOf = new Map(purchases.map((p) => [p.id, p.purchaseNumber]));
  const ids = new Set(rows.map((r) => r.id));
  let balance = 0;
  return rows
    .map((r) => {
      balance = roundMoney(balance + Number(r.amount));
      return {
        id: r.id,
        kind: r.kind as LedgerKind,
        amount: Number(r.amount),
        balanceAfter: balance,
        purchaseId: r.purchaseId,
        purchaseNumber: r.purchaseId ? (numberOf.get(r.purchaseId) ?? null) : null,
        method: r.method,
        reference: r.reference,
        notes: r.notes,
        entryAt: r.entryAt.toISOString(),
        createdByName: r.createdByName,
        reversed: ids.has(stableId('reversal', r.id)),
      };
    })
    .reverse();
}

export async function paySupplier(input: SupplierPaymentInput, actor: ActorContext): Promise<{ ok: true }> {
  const amount = roundMoney(requireAmount(input.amount, 'Payment'));
  if (amount <= 0) throw new Error('Enter the amount paid.');
  if (!input.id) throw new Error('Payment id is missing.');
  await writeTx(async (tx) => {
    await requireSupplier(tx, input.supplierId);
    if (await tx.pharmacySupplierLedger.findUnique({ where: { id: input.id } })) return;
    await tx.pharmacySupplierLedger.create({
      data: {
        id: input.id,
        supplierId: input.supplierId,
        kind: 'PAYMENT',
        amount: -amount,
        method: requireMethod(input.method),
        reference: cleanText(input.reference),
        notes: cleanText(input.notes),
        entryAt: new Date(),
        ...actorFields(actor),
      },
    });
  });
  return { ok: true };
}

/** A wrong payment is cancelled by an opposite entry, so the record of both stays. */
export async function reversePayment(entryId: string, reason: string, actor: ActorContext): Promise<{ ok: true }> {
  if (!reason?.trim()) throw new Error('Write the reason for cancelling this payment.');
  await writeTx(async (tx) => {
    const entry = await tx.pharmacySupplierLedger.findUnique({ where: { id: String(entryId ?? '') } });
    if (!entry || entry.kind !== 'PAYMENT') throw new Error('Only a payment can be cancelled.');
    const id = stableId('reversal', entry.id);
    if (await tx.pharmacySupplierLedger.findUnique({ where: { id } })) {
      throw new Error('This payment was already cancelled.');
    }
    await tx.pharmacySupplierLedger.create({
      data: {
        id,
        supplierId: entry.supplierId,
        kind: 'REVERSAL',
        amount: -Number(entry.amount),
        method: entry.method,
        notes: reason.trim(),
        entryAt: new Date(),
        ...actorFields(actor),
      },
    });
  });
  return { ok: true };
}
