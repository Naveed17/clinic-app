import { randomUUID } from 'node:crypto';
import { getPrisma } from '../database/client';
import { formatMedicineDisplayName, normalizeMedicineMg } from '../../shared/medicineCatalog';
import {
  PAYMENT_METHODS,
  TAX_UNIT,
  hasExpiry,
  isExpired,
  itemTaxes,
  parsePacks,
  productBaseUnit,
  roundMoney,
  lineAmount,
  saleTotals,
  splitAmount,
  unitPriceOf,
  type PosProduct,
  type PosServiceOrder,
  type SaleInput,
  type SaleResult,
  type SaleShortage,
  type TaxBatch,
} from '../../shared/pharmacy';
import type { ActorContext } from '../utils/audit';
import { todayPK } from '../utils/date';
import { listPharmacyQueue, type PharmacyQueueItem } from '../tokens/token.service';
import { actorFields, cleanText, ensureBatch, priceOf, requireAmount, requireInt, stockByBatch, writeTx, type Tx } from './stock';
import { readBatches, readDetails, readMedicines } from './catalog';
import { controlledIds, controlledIn } from './clinic-rows';

/** How far back unpaid lab orders are offered. Older ones were settled before the module came. */
const LAB_ORDER_DAYS = 30;

/** The batches in the order `takeFromBatches` uses them, each with its tax. */
function taxBatchesOf(
  batches: Array<{ id: string; expiryDate: Date; createdAt: Date; unitTax: unknown }>,
  stock: Map<string, number>,
): TaxBatch[] {
  const known = batches.filter((b) => stock.has(b.id));
  const usable = known
    .filter((b) => !isExpired(b.expiryDate))
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
  if (usable.length > 0) return usable.map((b) => ({ quantity: stock.get(b.id) ?? 0, unitTax: Number(b.unitTax) }));
  return known.slice(-1).map((b) => ({ quantity: 0, unitTax: Number(b.unitTax) }));
}

/** What the counter may see: no cost, no supplier, only what can be sold now. */
export async function listPosProducts(): Promise<PosProduct[]> {
  const db = getPrisma();
  const [medicines, batchesOf, details, stock] = await Promise.all([readMedicines(db), readBatches(db), readDetails(db), stockByBatch(db)]);
  const detailById = new Map(details.map((d) => [d.id, d]));
  const controlled = controlledIn(details);
  return medicines
    .filter((m) => detailById.get(m.id)?.isActive !== false)
    .map((m) => {
      const d = detailById.get(m.id);
      const batches = batchesOf.get(m.id) ?? [];
      const usable = batches.filter((b) => stock.has(b.id) && !isExpired(b.expiryDate));
      const onShelf = usable
        .filter((b) => (stock.get(b.id) ?? 0) > 0 && hasExpiry(b.expiryDate))
        .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
      const taxBatches = taxBatchesOf(batches, stock);
      return {
        id: m.id,
        name: formatMedicineDisplayName(m.name, m.mg),
        type: m.unit,
        mg: normalizeMedicineMg(m.mg),
        genericName: m.genericName,
        company: d?.company ?? null,
        category: d?.category ?? null,
        rack: m.rackNumber,
        barcode: m.barcode,
        controlled: controlled.has(m.id),
        salePrice: priceOf(batches),
        unitTax: (taxBatches.find((b) => b.quantity > 0) ?? taxBatches.at(-1))?.unitTax ?? 0,
        taxBatches,
        baseUnit: productBaseUnit(m.unit, d?.packUnits),
        packs: parsePacks(d?.packUnits),
        stock: usable.reduce((sum, b) => sum + (stock.get(b.id) ?? 0), 0),
        nextExpiry: onShelf[0]?.expiryDate.toISOString() ?? null,
      };
    });
}

/** Prescriptions of one day that have medicines, the waiting ones first. */
export async function listPrescriptions(date: string): Promise<PharmacyQueueItem[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) throw new Error('Choose a date.');
  return (await listPharmacyQueue(date)).filter((p) => p.medicines.some((m) => m.name?.trim()));
}

/** Lab orders already on a bill, and not taken back since. */
async function billedLabOrders(tx: Tx, ids: string[]): Promise<Set<string>> {
  const lines = await tx.pharmacySaleLine.findMany({
    where: { labOrderId: { in: ids } },
    select: { labOrderId: true, kind: true, quantity: true },
  });
  const billed = new Map<string, number>();
  for (const l of lines) {
    const id = l.labOrderId ?? '';
    billed.set(id, (billed.get(id) ?? 0) + (l.kind === 'RETURN' ? -l.quantity : l.quantity));
  }
  return new Set([...billed].filter(([, count]) => count > 0).map(([id]) => id));
}

export async function listUnbilledLabOrders(patientId: string): Promise<PosServiceOrder[]> {
  const db = getPrisma();
  const orders = await db.labOrder.findMany({
    where: {
      patientId: String(patientId ?? ''),
      status: { not: 'CANCELLED' },
      orderedAt: { gte: new Date(Date.now() - LAB_ORDER_DAYS * 86_400_000) },
    },
    orderBy: { orderedAt: 'desc' },
  });
  const billed = await billedLabOrders(db, orders.map((o) => o.id));
  return orders
    .filter((o) => !billed.has(o.id))
    .map((o) => ({ id: o.id, name: o.test, price: Number(o.price), orderedAt: o.orderedAt.toISOString() }));
}

interface Piece {
  batchId: string;
  quantity: number;
  unitCost: number;
  unitTax: number;
}

/**
 * Takes `quantity` base units from the batches, the one that expires first leading. Expired
 * batches are never touched. What the shelf does not cover goes to the last usable batch, which
 * then shows a minus until the stock is entered or counted.
 */
async function takeFromBatches(
  tx: Tx,
  medicine: { id: string; batches: Array<{ id: string; expiryDate: Date; createdAt: Date; purchasePrice: unknown; salePrice: unknown; unitTax: unknown; quantity: number }> },
  label: string,
  stock: Map<string, number>,
  quantity: number,
): Promise<Piece[]> {
  const usable = medicine.batches
    .filter((b) => stock.has(b.id) && !isExpired(b.expiryDate))
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
  const pieces: Piece[] = [];
  let rest = quantity;
  for (const b of usable) {
    const take = Math.min(rest, stock.get(b.id) ?? 0);
    if (take <= 0) continue;
    pieces.push({ batchId: b.id, quantity: take, unitCost: Number(b.purchasePrice), unitTax: Number(b.unitTax) });
    stock.set(b.id, (stock.get(b.id) ?? 0) - take);
    rest -= take;
    if (rest === 0) return pieces;
  }

  const last = usable.at(-1);
  const batchId = last?.id ?? (await ensureBatch(tx, medicine.id, label, null, null, priceOf(medicine.batches))).id;
  const known = last ?? medicine.batches.filter((b) => stock.has(b.id)).at(-1);
  stock.set(batchId, (stock.get(batchId) ?? 0) - rest);
  const same = pieces.find((p) => p.batchId === batchId);
  if (same) same.quantity += rest;
  else pieces.push({ batchId, quantity: rest, unitCost: Number(known?.purchasePrice ?? 0), unitTax: Number(known?.unitTax ?? 0) });
  return pieces;
}

/**
 * Save a counter bill: invoice, full payment, stock and prescription together or not at all.
 * Returns the shortages instead of saving when the shelf has less and `allowShort` is not set.
 */
export async function saveSale(input: SaleInput, actor: ActorContext): Promise<SaleResult> {
  if (!input.id) throw new Error('Bill id is missing.');
  if (!input.patientId) throw new Error('Choose the patient.');
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new Error('Add at least one item.');
  const discount = roundMoney(requireAmount(input.discount, 'Discount'));
  const payments = (input.payments ?? []).map((p) => {
    if (!PAYMENT_METHODS.some((m) => m.value === p.method)) throw new Error('Choose how it was paid.');
    return { method: p.method, amount: roundMoney(requireAmount(p.amount, 'Payment')), reference: cleanText(p.reference) };
  }).filter((p) => p.amount > 0);

  return writeTx(async (tx) => {
    const done = await tx.pharmacySale.findUnique({ where: { id: input.id } });
    if (done) {
      const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: input.id } });
      return { ok: true, id: invoice.id, invoiceNumber: invoice.invoiceNumber };
    }

    const patient = await tx.patient.findUnique({ where: { id: input.patientId } });
    if (!patient || patient.isDeleted) throw new Error('Choose the patient.');

    // ── Check and price every line ──
    const labIds = input.lines.flatMap((l) => (l.type === 'SERVICE' && l.labOrderId ? [l.labOrderId] : []));
    if (new Set(labIds).size !== labIds.length) throw new Error('A lab test is on the bill twice.');
    const billed = await billedLabOrders(tx, labIds);

    const controlled = await controlledIds(tx);
    const doctor = cleanText(input.doctor);
    const lines = [];
    for (const l of input.lines) {
      const quantity = requireInt(l.quantity, 'Quantity', 1);
      if (l.type === 'SERVICE') {
        const name = cleanText(l.name);
        if (!name) throw new Error('Write the name of the service.');
        const unitPrice = roundMoney(requireAmount(l.unitPrice, `${name}: price`));
        if (unitPrice <= 0) throw new Error(`${name}: enter the price.`);
        if (l.labOrderId) {
          const order = await tx.labOrder.findUnique({ where: { id: l.labOrderId } });
          if (!order || order.patientId !== patient.id || order.status === 'CANCELLED') {
            throw new Error(`${name}: this lab order is not for this patient or was cancelled.`);
          }
          if (quantity !== 1) throw new Error(`${name}: a lab order is billed once.`);
          if (billed.has(order.id)) throw new Error(`${name}: this lab order is already on another bill.`);
        }
        lines.push({ type: 'SERVICE' as const, name, labOrderId: l.labOrderId ?? null, quantity, unitPrice });
        continue;
      }
      const medicine = await tx.medicine.findUnique({ where: { id: String(l.medicineId ?? '') }, include: { batches: true } });
      const details = medicine && (await tx.pharmacyProduct.findUnique({ where: { id: medicine.id } }));
      if (!medicine || medicine.isDeleted || details?.isActive === false) {
        throw new Error('One of the medicines is no longer sold.');
      }
      const label = formatMedicineDisplayName(medicine.name, medicine.mg);
      if (controlled.has(medicine.id) && !doctor) throw new Error(`${label} is a controlled medicine. Enter the doctor who prescribed it.`);
      const unitSize = requireInt(l.unitSize, `${label}: unit`, 1);
      const baseUnit = productBaseUnit(medicine.unit, details?.packUnits);
      const packs = parsePacks(details?.packUnits);
      const pack = packs.find((p) => p.size === unitSize);
      if (unitSize !== 1 && !pack) throw new Error(`${label}: its pack size has changed. Choose the unit again.`);
      const unitPrice = unitPriceOf({ salePrice: priceOf(medicine.batches), packs }, unitSize);
      if (unitPrice <= 0) throw new Error(`${label} has no sale price. Set it in Products first.`);
      if (Math.abs(unitPrice - Number(l.unitPrice)) > 0.004) {
        throw new Error(`${label}: the price is now Rs. ${unitPrice}. Check the bill and save again.`);
      }
      lines.push({
        type: 'MEDICINE' as const,
        name: label,
        medicine,
        baseUnit,
        unit: pack?.unit ?? baseUnit,
        unitSize,
        quantity,
        unitPrice,
      });
    }

    // ── Stock & Per-Item Tax ──
    const medicineIds = [...new Set(lines.flatMap((l) => (l.type === 'MEDICINE' ? [l.medicine.id] : [])))];
    const stock = await stockByBatch(tx, { medicineId: { in: medicineIds } });

    const batchesById = new Map(lines.flatMap((l) => (l.type === 'MEDICINE' ? [[l.medicine.id, l.medicine.batches] as const] : [])));
    const tax = roundMoney(
      itemTaxes(
        lines.map((l) => (l.type === 'MEDICINE' ? { medicineId: l.medicine.id, baseQuantity: l.quantity * l.unitSize } : { medicineId: null, baseQuantity: 0 })),
        (id) => taxBatchesOf(batchesById.get(id) ?? [], stock),
      ).reduce((sum, t) => sum + t, 0),
    );
    if (input.itemTax !== undefined && Math.abs(Number(input.itemTax) - tax) > 0.004) {
      throw new Error(`The tax of this bill is now Rs. ${tax}. Check the bill and save again.`);
    }

    // ── Money: the bill is only saved fully paid ──
    const { subtotal } = saleTotals(lines, discount);
    const total = Math.round(roundMoney(subtotal - discount + tax));
    if (!Number.isInteger(discount)) throw new Error('Enter the discount in whole rupees.');
    if (discount > subtotal) throw new Error('The discount is more than the bill.');
    const paid = roundMoney(payments.reduce((sum, p) => sum + p.amount, 0));
    if (paid < total) throw new Error(`Rs. ${roundMoney(total - paid)} is still to be paid. A bill is saved only when it is fully paid.`);
    if (paid > total) throw new Error('The payment is more than the bill.');

    if (!input.allowShort) {
      const short: SaleShortage[] = [];
      for (const id of medicineIds) {
        const mine = lines.flatMap((l) => (l.type === 'MEDICINE' && l.medicine.id === id ? [l] : []));
        const first = mine[0];
        if (!first) continue;
        const wanted = mine.reduce((sum, l) => sum + l.quantity * l.unitSize, 0);
        const available = first.medicine.batches
          .filter((b) => !isExpired(b.expiryDate))
          .reduce((sum, b) => sum + (stock.get(b.id) ?? 0), 0);
        if (wanted > available) {
          short.push({ medicineId: id, name: first.name, unit: first.baseUnit, available: Math.max(0, available), wanted });
        }
      }
      if (short.length > 0) return { ok: false, short };
    }

    // ── Prescription ──
    if (input.prescriptionId) {
      const rows = await tx.$queryRawUnsafe<Array<{ patientId: string; status: string | null }>>(
        `SELECT t.patientId, pr.pharmacyStatus AS status FROM "Prescription" pr JOIN "Token" t ON t.id = pr.tokenId WHERE pr.id = ?`,
        input.prescriptionId,
      );
      if (rows[0]?.patientId !== patient.id) throw new Error('This prescription is not for this patient.');
      if (rows[0].status === 'DISPENSED') throw new Error('This prescription was already given on another bill.');
    }

    // ── Save ──
    const now = new Date();
    const invoiceNumber = `INV-${todayPK().replaceAll('-', '')}-${randomUUID().slice(0, 6).toUpperCase()}`;
    await tx.invoice.create({
      data: {
        id: input.id,
        patientId: patient.id,
        invoiceNumber,
        status: 'PAID',
        issuedAt: now,
        subtotal,
        discount,
        tax,
        total,
        amountPaid: total,
        notes: cleanText(input.notes),
      },
    });
    await tx.pharmacySale.create({
      data: { id: input.id, patientId: patient.id, prescriptionId: input.prescriptionId ?? null, ...actorFields(actor) },
    });
    for (const [i, p] of payments.entries()) {
      await tx.payment.create({ data: { invoiceId: input.id, ...p, method: p.method as never, paidAt: new Date(now.getTime() + i) } });
    }

    const lineTotals = lines.map((l) => lineAmount(l.quantity, l.unitPrice));
    const discounts = splitAmount(discount, lineTotals);
    for (const [i, l] of lines.entries()) {
      const lineTotal = lineTotals[i] ?? 0;
      const lineDiscount = discounts[i] ?? 0;
      // Kept in the order of the bill when printed.
      const createdAt = new Date(now.getTime() + i);
      const packed = l.type === 'MEDICINE' && l.unitSize > 1;
      await tx.invoiceItem.create({
        data: {
          invoiceId: input.id,
          description: packed ? `${l.name} (${l.unit} of ${l.unitSize})` : l.name,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          lineTotal,
          createdAt,
        },
      });
      const common = { saleId: input.id, kind: 'SALE', name: l.name, createdAt, ...actorFields(actor) };
      if (l.type === 'SERVICE') {
        await tx.pharmacySaleLine.create({
          data: {
            ...common,
            lineType: 'SERVICE',
            labOrderId: l.labOrderId,
            quantity: l.quantity,
            baseQuantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: lineDiscount,
            lineTotal,
            tax: 0,
          },
        });
        continue;
      }

      // One sale line per batch, so a return can go back to the batch it came from. A line taken
      // from two batches is written in single units: 6 tablets of one and 4 of the other.
      const pieces = await takeFromBatches(tx, l.medicine, l.name, stock, l.quantity * l.unitSize);
      const whole = pieces.length === 1;
      const totals = splitAmount(lineTotal, pieces.map((p) => p.quantity));
      const parts = splitAmount(lineDiscount, totals);
      for (const [n, piece] of pieces.entries()) {
        const saleLineId = randomUUID();
        await tx.pharmacySaleLine.create({
          data: {
            ...common,
            id: saleLineId,
            lineType: 'MEDICINE',
            medicineId: l.medicine.id,
            // For the register of controlled medicines.
            reason: controlled.has(l.medicine.id) ? doctor : null,
            batchId: piece.batchId,
            unit: whole ? l.unit : l.baseUnit,
            unitSize: whole ? l.unitSize : 1,
            quantity: whole ? l.quantity : piece.quantity,
            baseQuantity: piece.quantity,
            unitPrice: whole ? l.unitPrice : l.unitPrice / l.unitSize,
            discount: parts[n] ?? 0,
            unitCost: piece.unitCost,
            lineTotal: totals[n] ?? 0,
            // A return gives back the tax of what came back, not a share of the whole bill's.
            tax: roundMoney(piece.quantity * piece.unitTax),
          },
        });
        await tx.pharmacyStockMovement.create({
          data: {
            medicineId: l.medicine.id,
            batchId: piece.batchId,
            kind: 'SALE',
            quantity: -piece.quantity,
            unitCost: piece.unitCost,
            saleLineId,
            ...actorFields(actor),
          },
        });
      }
    }

    if (tax > 0) {
      await tx.pharmacySaleLine.create({
        data: {
          saleId: input.id,
          kind: 'SALE',
          lineType: 'SERVICE',
          name: 'Item Tax',
          unit: TAX_UNIT,
          quantity: 1,
          baseQuantity: 1,
          // The exact tax, and what was paid for it: that brings the bill to whole rupees.
          unitPrice: tax,
          lineTotal: roundMoney(total - (subtotal - discount)),
          createdAt: new Date(now.getTime() + lines.length),
          ...actorFields(actor),
        },
      });
    }

    if (input.prescriptionId) {
      await tx.$executeRawUnsafe(
        `UPDATE "Prescription" SET pharmacyStatus = 'DISPENSED', dispensedAt = ?, invoiceId = ?, updatedAt = ? WHERE id = ?`,
        now.getTime(),
        input.id,
        now.getTime(),
        input.prescriptionId,
      );
    }
    return { ok: true, id: input.id, invoiceNumber };
  });
}

