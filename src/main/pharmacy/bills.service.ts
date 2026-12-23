import { getPrisma } from '../database/client';
import { listInvoices } from '../invoices/invoice.service';
import {
  PAYMENT_METHODS,
  productBaseUnit,
  returnShare,
  roundMoney,
  roundUnitPrice,
  type BillDetail,
  type SaleReturnInput,
  type SaleReturnResult,
} from '../../shared/pharmacy';
import type { ActorContext } from '../utils/audit';
import { actorFields, cleanText, requireInt, stableId, writeTx, type Tx } from './stock';

/** All bills, also those from before the module. Search looks through every bill, not only the latest. */
export async function listBills(search?: string): Promise<unknown[]> {
  return listInvoices(200, search);
}

type Line = Awaited<ReturnType<Tx['pharmacySaleLine']['findMany']>>[number];

/** What has already come back of each sold line. */
function returnedSoFar(lines: Line[]): Map<string, number> {
  const back = new Map<string, number>();
  for (const l of lines) {
    if (l.kind === 'RETURN' && l.returnOfLineId) back.set(l.returnOfLineId, (back.get(l.returnOfLineId) ?? 0) + l.baseQuantity);
  }
  return back;
}

/** Null for a bill that was not made in the pharmacy: those have no stock and cannot be returned. */
export async function getBill(id: string): Promise<BillDetail | null> {
  const db = getPrisma();
  const sale = await db.pharmacySale.findUnique({ where: { id: String(id ?? '') } });
  if (!sale) return null;
  const lines = await db.pharmacySaleLine.findMany({ where: { saleId: sale.id }, orderBy: { createdAt: 'asc' } });
  const batchIds = lines.flatMap((l) => (l.batchId ? [l.batchId] : []));
  const batches = await db.medicineBatch.findMany({
    where: { id: { in: batchIds } },
    select: { id: true, batchNumber: true, medicine: { select: { id: true, unit: true } } },
  });
  const details = await db.pharmacyProduct.findMany({ where: { id: { in: batches.map((b) => b.medicine.id) } } });
  const unitsById = new Map(details.map((d) => [d.id, d.packUnits]));
  const batchById = new Map(batches.map((b) => [b.id, b]));
  const back = returnedSoFar(lines);

  const returns = new Map<string, BillDetail['returns'][number]>();
  for (const l of lines) {
    if (l.kind !== 'RETURN') continue;
    // The lines of one return share their time.
    const key = l.createdAt.toISOString();
    const entry = returns.get(key) ?? { at: key, by: l.createdByName, reason: l.reason ?? '', amount: 0, items: [] };
    entry.amount = roundMoney(entry.amount + Number(l.lineTotal) - Number(l.discount));
    entry.items.push(`${l.name} × ${l.baseQuantity}`);
    returns.set(key, entry);
  }

  return {
    soldBy: sale.createdByName,
    lines: lines
      .filter((l) => l.kind === 'SALE')
      .map((l) => {
        const batch = l.batchId ? batchById.get(l.batchId) : undefined;
        return {
          id: l.id,
          name: l.name,
          type: l.lineType === 'SERVICE' ? ('SERVICE' as const) : ('MEDICINE' as const),
          unit: l.lineType === 'SERVICE' ? '' : productBaseUnit(batch?.medicine.unit ?? '', unitsById.get(batch?.medicine.id ?? '')),
          batchNumber: batch?.batchNumber ?? null,
          sold: l.baseQuantity,
          returned: back.get(l.id) ?? 0,
          lineTotal: Number(l.lineTotal),
          discount: Number(l.discount),
        };
      }),
    returns: [...returns.values()],
  };
}

/**
 * Two PCs that could not reach each other may both have taken goods back on one bill. Each lowered
 * the bill by its own part, and after sync only one of the two amounts is left. The lines of both
 * are there, so the bill is worked out from them.
 */
export async function settleBill(tx: Tx, saleId: string): Promise<void> {
  const invoice = await tx.invoice.findUnique({ where: { id: saleId } });
  if (!invoice || invoice.isDeleted || invoice.status === 'VOID') return;
  const lines = await tx.pharmacySaleLine.findMany({ where: { saleId } });
  const sum = (amount: (l: Line) => unknown): number =>
    roundMoney(lines.reduce((s, l) => s + (l.kind === 'RETURN' ? -1 : 1) * Number(amount(l)), 0));
  const subtotal = sum((l) => l.lineTotal);
  const discount = sum((l) => l.discount);
  const total = roundMoney(subtotal - discount);
  const back = returnedSoFar(lines);
  const allBack = lines.every((l) => l.kind !== 'SALE' || (back.get(l.id) ?? 0) >= l.baseQuantity);
  const status = allBack ? 'REFUNDED' : 'PAID';
  if (
    Number(invoice.subtotal) === subtotal &&
    Number(invoice.discount) === discount &&
    Number(invoice.total) === total &&
    Number(invoice.amountPaid) === total &&
    invoice.status === status
  ) {
    return;
  }
  await tx.invoice.update({ where: { id: saleId }, data: { subtotal, discount, total, amountPaid: total, status } });
}

/**
 * Goods or services taken back from a patient. The money goes back, the stock returns to the
 * batch it was sold from, and the bill itself goes down by the same amount, so the patient's
 * ledger and every income report stay right without knowing about returns.
 */
export async function returnSale(input: SaleReturnInput, actor: ActorContext): Promise<SaleReturnResult> {
  if (!input.id) throw new Error('Return id is missing.');
  const reason = cleanText(input.reason);
  if (!reason) throw new Error('Write the reason for the return.');
  if (!PAYMENT_METHODS.some((m) => m.value === input.method)) throw new Error('Choose how the money is given back.');
  const wanted = (input.lines ?? []).filter((l) => Number(l.quantity) !== 0);
  if (wanted.length === 0) throw new Error('Enter the quantity to return.');
  if (new Set(wanted.map((l) => l.lineId)).size !== wanted.length) throw new Error('An item is listed twice.');

  return writeTx(async (tx) => {
    const sale = await tx.pharmacySale.findUnique({ where: { id: String(input.saleId ?? '') } });
    const invoice = sale && (await tx.invoice.findUnique({ where: { id: sale.id } }));
    if (!sale || !invoice || invoice.isDeleted) throw new Error('This is not a pharmacy bill.');
    const lines = await tx.pharmacySaleLine.findMany({ where: { saleId: sale.id } });
    const lineId = (soldId: string): string => stableId('sale-return', input.id, soldId);

    // Pressed twice, or sent again after the connection dropped: the first one counts.
    const done = lines.filter((l) => wanted.some((w) => l.id === lineId(w.lineId)));
    if (done.length > 0) {
      return { refund: roundMoney(done.reduce((sum, l) => sum + Number(l.lineTotal) - Number(l.discount), 0)) };
    }

    const back = returnedSoFar(lines);
    const now = new Date();
    let gross = 0;
    let refund = 0;
    for (const w of wanted) {
      const sold = lines.find((l) => l.id === w.lineId && l.kind === 'SALE');
      if (!sold) throw new Error('One of the items is not on this bill.');
      const quantity = requireInt(w.quantity, `${sold.name}: return quantity`, 1);
      const before = back.get(sold.id) ?? 0;
      if (before + quantity > sold.baseQuantity) {
        throw new Error(`${sold.name}: only ${sold.baseQuantity - before} can still be returned.`);
      }
      const share = returnShare(
        { sold: sold.baseQuantity, returned: before, lineTotal: Number(sold.lineTotal), discount: Number(sold.discount) },
        quantity,
      );
      gross = roundMoney(gross + share.gross);
      refund = roundMoney(refund + share.net);
      back.set(sold.id, before + quantity);

      const id = lineId(sold.id);
      const unitPrice = Number(sold.unitPrice) / sold.unitSize;
      await tx.pharmacySaleLine.create({
        data: {
          id,
          saleId: sale.id,
          kind: 'RETURN',
          returnOfLineId: sold.id,
          lineType: sold.lineType,
          medicineId: sold.medicineId,
          batchId: sold.batchId,
          labOrderId: sold.labOrderId,
          name: sold.name,
          unit: sold.unit,
          unitSize: 1,
          quantity,
          baseQuantity: quantity,
          unitPrice,
          discount: roundMoney(share.gross - share.net),
          unitCost: sold.unitCost,
          lineTotal: share.gross,
          reason,
          createdAt: now,
          ...actorFields(actor),
        },
      });
      await tx.invoiceItem.create({
        data: {
          invoiceId: sale.id,
          description: `Returned: ${sold.name}`,
          quantity: -quantity,
          unitPrice: roundUnitPrice(unitPrice),
          lineTotal: -share.gross,
          createdAt: now,
        },
      });
      if (sold.lineType !== 'MEDICINE' || !sold.medicineId || !sold.batchId) continue;
      const movement = {
        medicineId: sold.medicineId,
        batchId: sold.batchId,
        unitCost: sold.unitCost,
        saleLineId: id,
        reason,
        ...actorFields(actor),
      };
      await tx.pharmacyStockMovement.create({ data: { ...movement, kind: 'SALE_RETURN', quantity } });
      // Not fit to sell again: it came back, and was then written off.
      if (!w.restock) await tx.pharmacyStockMovement.create({ data: { ...movement, kind: 'DAMAGE', quantity: -quantity } });
    }

    const sold = lines.filter((l) => l.kind === 'SALE');
    const allBack = sold.every((l) => (back.get(l.id) ?? 0) >= l.baseQuantity);
    if (refund > 0) {
      await tx.payment.create({
        data: { id: input.id, invoiceId: sale.id, amount: -refund, method: input.method as never, notes: `Return: ${reason}`, paidAt: now },
      });
    }
    await tx.invoice.update({
      where: { id: sale.id },
      data: {
        subtotal: roundMoney(Number(invoice.subtotal) - gross),
        discount: roundMoney(Number(invoice.discount) - (gross - refund)),
        total: roundMoney(Number(invoice.total) - refund),
        amountPaid: roundMoney(Number(invoice.amountPaid) - refund),
        status: allBack ? 'REFUNDED' : 'PAID',
      },
    });

    // Everything came back, as after a wrong bill: the prescription can be billed again.
    if (sale.prescriptionId && allBack) {
      await tx.$executeRawUnsafe(
        `UPDATE "Prescription" SET pharmacyStatus = 'PENDING', dispensedAt = NULL, invoiceId = NULL, updatedAt = ? WHERE id = ? AND invoiceId = ?`,
        now.getTime(),
        sale.prescriptionId,
        sale.id,
      );
    }
    return { refund };
  });
}
