import { randomUUID } from 'node:crypto';
import { getPrisma } from '../database/client';
import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import {
  hasExpiry,
  parsePacks,
  productBaseUnit,
  purchaseTotals,
  roundMoney,
  roundUnitPrice,
  type LastPurchase,
  type PurchaseDetail,
  type PurchaseInput,
  type PurchaseReturnInput,
  type PurchaseSummary,
} from '../../shared/pharmacy';
import type { ActorContext } from '../utils/audit';
import {
  actorFields,
  cleanText,
  ensureBatch,
  isReal,
  priceOf,
  refreshBatchCost,
  requireAmount,
  requireInt,
  setPackPrice,
  setSalePrice,
  stockByBatch,
  writeTx,
  type Tx,
} from './stock';
import { requireMethod, requireSupplier } from './suppliers.service';

function newNumber(prefix: string, day: Date): string {
  const ymd = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
  return `${prefix}-${ymd}-${randomUUID().slice(0, 6).toUpperCase()}`;
}

/** The chosen day with the present time, so entries of one day keep their order. */
function purchaseMoment(day: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ''));
  if (!m) throw new Error('Enter the purchase date.');
  const at = new Date();
  at.setFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 60_000) {
    throw new Error('The purchase date cannot be in the future.');
  }
  return at;
}

/**
 * What one base unit of every line cost, and what was paid for it. The bill's discount and tax are
 * shared over the lines by value, but the tax of a line stays with that line. That tax is paid by
 * the patient on top of the price, so it is no cost: the supplier gives it back on a return.
 */
function unitCosts(
  bill: { subtotal: unknown; discount: unknown; tax: unknown },
  lines: Array<{ quantity: number; unitSize: number; baseQuantity: number; unitTax: unknown; lineTotal: unknown }>,
): Array<{ cost: number; paid: number }> {
  const [subtotal, discount, tax] = [Number(bill.subtotal), Number(bill.discount), Number(bill.tax)];
  const lineTaxes = lines.map((l) => roundMoney(l.quantity * l.unitSize * Number(l.unitTax)));
  const all = lineTaxes.reduce((sum, t) => sum + t, 0);
  // The tax of the bill can be typed over, also with less than the lines add up to.
  const part = all > 0 ? Math.min(1, tax / all) : 0;
  const factor = subtotal > 0 ? (subtotal - discount + tax - all * part) / subtotal : 0;
  return lines.map((l, i) => {
    const net = Number(l.lineTotal) * factor;
    return {
      cost: roundUnitPrice(net / l.baseQuantity),
      paid: roundUnitPrice((net + (lineTaxes[i] ?? 0) * part) / l.baseQuantity),
    };
  });
}

/**
 * Receive a supplier's bill. The bill, batches, stock, supplier balance and new sale prices are
 * saved together or not at all.
 */
export async function lastPurchase(medicineId: string): Promise<LastPurchase | null> {
  const db = getPrisma();
  const item = await db.pharmacyPurchaseItem.findFirst({
    where: { ...isReal, medicineId, returnOfItemId: null, unitCost: { gt: 0 } },
    orderBy: { createdAt: 'desc' },
  });
  if (!item) return null;
  const purchase = await db.pharmacyPurchase.findUnique({ where: { id: item.purchaseId }, select: { supplierId: true } });
  const supplier = purchase && (await db.pharmacySupplier.findUnique({ where: { id: purchase.supplierId } }));
  return { unit: item.unit, unitCost: Number(item.unitCost), supplierName: supplier?.name ?? '' };
}

export async function savePurchase(
  input: PurchaseInput,
  actor: ActorContext,
): Promise<{ id: string; purchaseNumber: string }> {
  if (!input.id) throw new Error('Purchase id is missing.');
  const purchasedAt = purchaseMoment(input.purchasedOn);
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new Error('Add at least one medicine.');
  const discount = roundMoney(requireAmount(input.discount, 'Discount'));
  const tax = roundMoney(requireAmount(input.tax, 'Tax'));
  const paid = roundMoney(requireAmount(input.paid, 'Paid amount'));
  const billNumber = cleanText(input.supplierBillNumber);

  return writeTx(async (tx) => {
    const done = await tx.pharmacyPurchase.findUnique({ where: { id: input.id } });
    if (done) return { id: done.id, purchaseNumber: done.purchaseNumber };

    const supplier = await requireSupplier(tx, input.supplierId);
    if (billNumber) {
      const same = await tx.pharmacyPurchase.findMany({
        where: { supplierId: supplier.id, kind: 'PURCHASE', supplierBillNumber: { not: null } },
        select: { supplierBillNumber: true },
      });
      if (same.some((p) => p.supplierBillNumber?.toLowerCase() === billNumber.toLowerCase())) {
        throw new Error(`Bill ${billNumber} of ${supplier.name} was already entered.`);
      }
    }

    const lines = [];
    for (const l of input.lines) {
      const medicine = await tx.medicine.findUnique({ where: { id: String(l.medicineId ?? '') }, include: { batches: true } });
      if (!medicine || medicine.isDeleted) throw new Error('One of the medicines no longer exists.');
      const label = formatMedicineDisplayName(medicine.name, medicine.mg);
      const packUnits = (await tx.pharmacyProduct.findUnique({ where: { id: medicine.id } }))?.packUnits;
      const packs = parsePacks(packUnits);
      const unitSize = requireInt(l.unitSize, `${label}: unit`, 1);
      const pack = packs.find((p) => p.size === unitSize);
      if (unitSize !== 1 && !pack) throw new Error(`${label}: its pack size has changed. Choose the unit again.`);
      const quantity = requireInt(l.quantity, `${label}: quantity`);
      const freeQuantity = requireInt(l.freeQuantity ?? 0, `${label}: free quantity`);
      const unitCost = requireAmount(l.unitCost, `${label}: cost`);
      const unitTax = roundUnitPrice(requireAmount(l.unitTax ?? 0, `${label}: tax`));
      if (quantity + freeQuantity === 0) throw new Error(`${label}: enter the quantity.`);
      if (quantity > 0 && unitCost <= 0) throw new Error(`${label}: enter the cost.`);
      lines.push({
        medicine,
        label,
        batchNumber: l.batchNumber,
        expiry: l.expiry ?? null,
        unit: pack?.unit ?? productBaseUnit(medicine.unit, packUnits),
        unitSize,
        /** The pack has a price of its own: then that one changes, not the price of a single unit. */
        ownPrice: Number(pack?.price) > 0 ? roundMoney(l.salePrice) : 0,
        quantity,
        freeQuantity,
        unitCost,
        unitTax,
        hasExplicitTax: l.unitTax !== undefined,
        baseQuantity: (quantity + freeQuantity) * unitSize,
        lineTotal: roundMoney(quantity * unitCost),
        salePrice: roundUnitPrice(requireAmount(l.salePrice, `${label}: sale price`) / unitSize),
      });
    }

    const { subtotal, total } = purchaseTotals(lines, discount, tax);
    if (discount > subtotal) throw new Error('The discount is more than the bill.');
    if (paid > total) throw new Error('The paid amount is more than the bill.');

    const purchaseNumber = newNumber('PUR', purchasedAt);
    await tx.pharmacyPurchase.create({
      data: {
        id: input.id,
        purchaseNumber,
        kind: 'PURCHASE',
        supplierId: supplier.id,
        supplierBillNumber: billNumber,
        purchasedAt,
        subtotal,
        discount,
        tax,
        total,
        notes: cleanText(input.notes),
        ...actorFields(actor),
      },
    });

    const unitCostOf = unitCosts({ subtotal, discount, tax }, lines);
    for (const [i, l] of lines.entries()) {
      const batch = await ensureBatch(tx, l.medicine.id, l.label, l.batchNumber, l.expiry, priceOf(l.medicine.batches));
      const itemId = randomUUID();
      await tx.pharmacyPurchaseItem.create({
        data: {
          id: itemId,
          purchaseId: input.id,
          medicineId: l.medicine.id,
          batchId: batch.id,
          name: l.label,
          batchNumber: batch.batchNumber,
          expiryDate: hasExpiry(batch.expiryDate) ? batch.expiryDate : null,
          unit: l.unit,
          unitSize: l.unitSize,
          quantity: l.quantity,
          freeQuantity: l.freeQuantity,
          baseQuantity: l.baseQuantity,
          unitCost: l.unitCost,
          unitTax: l.unitTax,
          salePrice: l.salePrice,
          lineTotal: l.lineTotal,
        },
      });
      if (l.hasExplicitTax) {
        const baseUnitTax = roundUnitPrice(l.unitTax);
        await tx.medicineBatch.update({
          where: { id: batch.id },
          data: { unitTax: baseUnitTax },
        });
      }
      await tx.pharmacyStockMovement.create({
        data: {
          medicineId: l.medicine.id,
          batchId: batch.id,
          kind: 'PURCHASE',
          quantity: l.baseQuantity,
          unitCost: unitCostOf[i]?.cost ?? 0,
          purchaseItemId: itemId,
          ...actorFields(actor),
        },
      });
      await refreshBatchCost(tx, batch.id);
      if (l.ownPrice > 0) await setPackPrice(tx, l.medicine.id, l.unitSize, l.ownPrice);
      else if (l.salePrice > 0) await setSalePrice(tx, l.medicine.id, l.salePrice);
    }

    const ledger = { supplierId: supplier.id, purchaseId: input.id, entryAt: purchasedAt, ...actorFields(actor) };
    await tx.pharmacySupplierLedger.create({ data: { ...ledger, kind: 'PURCHASE', amount: total, reference: billNumber } });
    if (paid > 0) {
      await tx.pharmacySupplierLedger.create({
        data: { ...ledger, kind: 'PAYMENT', amount: -paid, method: requireMethod(input.method), entryAt: new Date(purchasedAt.getTime() + 1) },
      });
    }
    return { id: input.id, purchaseNumber };
  });
}

/** Base units already sent back, per item of the original purchase. */
async function returnedByItem(tx: Tx, purchaseId: string): Promise<Map<string, number>> {
  const returns = await tx.pharmacyPurchase.findMany({ where: { returnOfId: purchaseId }, select: { id: true } });
  const items = await tx.pharmacyPurchaseItem.findMany({ where: { purchaseId: { in: returns.map((r) => r.id) } } });
  const map = new Map<string, number>();
  for (const i of items) {
    if (i.returnOfItemId) map.set(i.returnOfItemId, (map.get(i.returnOfItemId) ?? 0) + i.baseQuantity);
  }
  return map;
}

async function costByItem(tx: Tx, itemIds: string[]): Promise<Map<string, number>> {
  const moves = await tx.pharmacyStockMovement.findMany({
    where: { purchaseItemId: { in: itemIds } },
    select: { purchaseItemId: true, unitCost: true },
  });
  return new Map(moves.map((m) => [m.purchaseItemId ?? '', Number(m.unitCost)]));
}

/** Goods back to the supplier: stock goes down and so does what the clinic owes. */
export async function returnPurchase(
  input: PurchaseReturnInput,
  actor: ActorContext,
): Promise<{ id: string; purchaseNumber: string }> {
  if (!input.id) throw new Error('Return id is missing.');
  const reason = cleanText(input.reason);
  if (!reason) throw new Error('Write the reason for the return.');
  const wanted = (input.lines ?? []).filter((l) => Number(l.quantity) > 0);
  if (wanted.length === 0) throw new Error('Enter the quantity to return.');
  if (new Set(wanted.map((l) => l.itemId)).size !== wanted.length) throw new Error('A medicine is listed twice.');

  return writeTx(async (tx) => {
    const done = await tx.pharmacyPurchase.findUnique({ where: { id: input.id } });
    if (done) return { id: done.id, purchaseNumber: done.purchaseNumber };
    const purchase = await tx.pharmacyPurchase.findUnique({ where: { id: String(input.purchaseId ?? '') } });
    if (!purchase || purchase.kind !== 'PURCHASE') throw new Error('This purchase no longer exists.');

    const items = await tx.pharmacyPurchaseItem.findMany({ where: { purchaseId: purchase.id } });
    const returned = await returnedByItem(tx, purchase.id);
    const costs = await costByItem(tx, items.map((i) => i.id));
    const paidOf = unitCosts(purchase, items);
    const stock = await stockByBatch(tx, { batchId: { in: items.map((i) => i.batchId) } });
    const now = new Date();
    const purchaseNumber = newNumber('PRT', now);

    let total = 0;
    for (const l of wanted) {
      const item = items.find((i) => i.id === l.itemId);
      if (!item) throw new Error('One of the medicines is not on this purchase.');
      const quantity = requireInt(l.quantity, `${item.name}: return quantity`, 1);
      if (quantity > item.baseQuantity - (returned.get(item.id) ?? 0)) {
        throw new Error(`${item.name}: more than what was bought on this bill.`);
      }
      const inStock = stock.get(item.batchId) ?? 0;
      if (quantity > inStock) throw new Error(`${item.name}: only ${Math.max(0, inStock)} left in batch ${item.batchNumber}.`);
      stock.set(item.batchId, inStock - quantity);

      const unitCost = paidOf[items.indexOf(item)]?.paid ?? 0;
      const lineTotal = roundMoney(quantity * unitCost);
      total = roundMoney(total + lineTotal);
      const id = randomUUID();
      await tx.pharmacyPurchaseItem.create({
        data: {
          id,
          purchaseId: input.id,
          returnOfItemId: item.id,
          medicineId: item.medicineId,
          batchId: item.batchId,
          name: item.name,
          batchNumber: item.batchNumber,
          expiryDate: item.expiryDate,
          unit: productBaseUnit(
            (await tx.medicine.findUnique({ where: { id: item.medicineId } }))?.unit ?? '',
            (await tx.pharmacyProduct.findUnique({ where: { id: item.medicineId } }))?.packUnits,
          ),
          unitSize: 1,
          quantity,
          baseQuantity: quantity,
          unitCost,
          lineTotal,
        },
      });
      await tx.pharmacyStockMovement.create({
        data: {
          medicineId: item.medicineId,
          batchId: item.batchId,
          kind: 'SUPPLIER_RETURN',
          quantity: -quantity,
          unitCost: costs.get(item.id) ?? 0,
          purchaseItemId: id,
          reason,
          ...actorFields(actor),
        },
      });
    }

    await tx.pharmacyPurchase.create({
      data: {
        id: input.id,
        purchaseNumber,
        kind: 'RETURN',
        returnOfId: purchase.id,
        supplierId: purchase.supplierId,
        supplierBillNumber: purchase.supplierBillNumber,
        purchasedAt: now,
        subtotal: total,
        total,
        notes: reason,
        ...actorFields(actor),
      },
    });
    await tx.pharmacySupplierLedger.create({
      data: {
        supplierId: purchase.supplierId,
        kind: 'RETURN',
        amount: -total,
        purchaseId: input.id,
        reference: purchase.purchaseNumber,
        notes: reason,
        entryAt: now,
        ...actorFields(actor),
      },
    });
    return { id: input.id, purchaseNumber };
  });
}

type PurchaseRow = Awaited<ReturnType<typeof loadPurchase>>;
async function loadPurchase(tx: Tx, id: string) {
  const row = await tx.pharmacyPurchase.findUnique({ where: { id: String(id ?? '') } });
  if (!row) throw new Error('This purchase no longer exists.');
  return row;
}

function toSummary(p: PurchaseRow, supplierName: string, itemCount: number): PurchaseSummary {
  return {
    id: p.id,
    purchaseNumber: p.purchaseNumber,
    kind: p.kind as PurchaseSummary['kind'],
    supplierId: p.supplierId,
    supplierName,
    supplierBillNumber: p.supplierBillNumber,
    purchasedAt: p.purchasedAt.toISOString(),
    total: Number(p.total),
    itemCount,
    createdByName: p.createdByName,
  };
}

export async function listPurchases(): Promise<PurchaseSummary[]> {
  const db = getPrisma();
  const [rows, suppliers, counts] = await Promise.all([
    db.pharmacyPurchase.findMany({ where: isReal, orderBy: { purchasedAt: 'desc' } }),
    db.pharmacySupplier.findMany({ select: { id: true, name: true } }),
    db.pharmacyPurchaseItem.groupBy({ by: ['purchaseId'], _count: { _all: true } }),
  ]);
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  const items = new Map(counts.map((c) => [c.purchaseId, c._count._all]));
  return rows.map((p) => toSummary(p, names.get(p.supplierId) ?? '—', items.get(p.id) ?? 0));
}

export async function getPurchase(id: string): Promise<PurchaseDetail> {
  const db = getPrisma();
  const p = await loadPurchase(db, id);
  const [supplier, items] = await Promise.all([
    db.pharmacySupplier.findUnique({ where: { id: p.supplierId } }),
    db.pharmacyPurchaseItem.findMany({ where: { purchaseId: p.id }, orderBy: { createdAt: 'asc' } }),
  ]);
  const returned = await returnedByItem(db, p.id);
  const paidOf = unitCosts(p, items);
  const stock = await stockByBatch(db, { batchId: { in: items.map((i) => i.batchId) } });
  return {
    ...toSummary(p, supplier?.name ?? '—', items.length),
    subtotal: Number(p.subtotal),
    discount: Number(p.discount),
    tax: Number(p.tax),
    notes: p.notes,
    items: items.map((i, n) => ({
      id: i.id,
      name: i.name,
      batchNumber: i.batchNumber,
      expiryDate: i.expiryDate?.toISOString() ?? null,
      unit: i.unit,
      unitSize: i.unitSize,
      quantity: i.quantity,
      freeQuantity: i.freeQuantity,
      baseQuantity: i.baseQuantity,
      unitCost: Number(i.unitCost),
      lineTotal: Number(i.lineTotal),
      baseCost: p.kind === 'RETURN' ? Number(i.unitCost) : (paidOf[n]?.paid ?? 0),
      returnable:
        p.kind === 'PURCHASE'
          ? Math.max(0, Math.min(i.baseQuantity - (returned.get(i.id) ?? 0), stock.get(i.batchId) ?? 0))
          : 0,
    })),
  };
}
