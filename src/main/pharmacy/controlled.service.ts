import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import { hasExpiry, productBaseUnit, type ControlledMedicine, type ControlledRegister } from '../../shared/pharmacy';
import { getPrisma } from '../database/client';
import { controlledIds, readLicence } from './clinic-rows';
import { boundsOf } from './reports.service';

const WHAT: Record<string, string> = {
  OPENING: 'Opening stock',
  PURCHASE: 'Received',
  SUPPLIER_RETURN: 'Sent back',
  SALE: 'Sold',
  SALE_RETURN: 'Returned',
  DAMAGE: 'Damaged',
  COUNT: 'Stock count', RESET: 'Stock reset',
};

const nameOf = (p: { firstName: string; lastName: string | null }): string => [p.firstName, p.lastName].filter(Boolean).join(' ');

/** SQLite takes a limited number of values in one statement. */
async function inParts<T>(ids: Array<string | null>, find: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const found: T[] = [];
  for (let i = 0; i < wanted.length; i += 500) found.push(...(await find(wanted.slice(i, i + 500))));
  return found;
}

/**
 * Every tablet of the controlled medicines: where it came from, who got it on whose prescription,
 * and what was left. It is read from the stock movements themselves, so it cannot differ from the
 * stock, and it also covers the time before a medicine was marked.
 */
export async function controlledRegister(range: { from: string; to: string }): Promise<ControlledRegister> {
  const { start, end } = boundsOf(range);
  const db = getPrisma();
  const ids = [...(await controlledIds(db))];
  const licence = await readLicence(db);
  if (ids.length === 0) return { licence, medicines: [] };

  const [medicines, details, before, movements] = await Promise.all([
    inParts(ids, (part) => db.medicine.findMany({ where: { id: { in: part } } })),
    inParts(ids, (part) => db.pharmacyProduct.findMany({ where: { id: { in: part } } })),
    inParts(ids, (part) =>
      db.pharmacyStockMovement.groupBy({ by: ['medicineId'], where: { medicineId: { in: part }, createdAt: { lt: start } }, _sum: { quantity: true } }),
    ),
    inParts(ids, (part) =>
      db.pharmacyStockMovement.findMany({ where: { medicineId: { in: part }, createdAt: { gte: start, lte: end }, quantity: { not: 0 } } }),
    ),
  ]);
  const [batches, lines, items] = await Promise.all([
    inParts(movements.map((m) => m.batchId), (part) => db.medicineBatch.findMany({ where: { id: { in: part } } })),
    inParts(movements.map((m) => m.saleLineId), (part) => db.pharmacySaleLine.findMany({ where: { id: { in: part } } })),
    inParts(movements.map((m) => m.purchaseItemId), (part) => db.pharmacyPurchaseItem.findMany({ where: { id: { in: part } } })),
  ]);
  const [soldLines, invoices, purchases] = await Promise.all([
    // The doctor is written on the sold line, not on the line of its return.
    inParts(lines.map((l) => l.returnOfLineId), (part) => db.pharmacySaleLine.findMany({ where: { id: { in: part } } })),
    inParts(lines.map((l) => l.saleId), (part) =>
      db.invoice.findMany({ where: { id: { in: part } }, select: { id: true, invoiceNumber: true, patient: true } }),
    ),
    inParts(items.map((i) => i.purchaseId), (part) => db.pharmacyPurchase.findMany({ where: { id: { in: part } } })),
  ]);
  const suppliers = await inParts(purchases.map((p) => p.supplierId), (part) => db.pharmacySupplier.findMany({ where: { id: { in: part } } }));

  const byId = <T extends { id: string }>(rows: T[]): Map<string, T> => new Map(rows.map((r) => [r.id, r]));
  const batchById = byId(batches);
  const lineById = byId([...lines, ...soldLines]);
  const itemById = byId(items);
  const invoiceById = byId(invoices);
  const purchaseById = byId(purchases);
  const supplierById = byId(suppliers);
  const unitsById = new Map(details.map((d) => [d.id, d.packUnits]));
  const openingById = new Map(before.map((b) => [b.medicineId, b._sum.quantity ?? 0]));

  const list = medicines.map((medicine): ControlledMedicine => {
    const opening = openingById.get(medicine.id) ?? 0;
    let balance = opening;
    const rows = movements
      .filter((m) => m.medicineId === medicine.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || b.quantity - a.quantity)
      .map((m): ControlledMedicine['rows'][number] => {
        balance += m.quantity;
        const line = lineById.get(m.saleLineId ?? '');
        const invoice = line && invoiceById.get(line.saleId);
        const purchase = purchaseById.get(itemById.get(m.purchaseItemId ?? '')?.purchaseId ?? '');
        const batch = batchById.get(m.batchId);
        const sold = line?.kind === 'RETURN' ? lineById.get(line.returnOfLineId ?? '') : line;
        return {
          id: m.id,
          at: m.createdAt.toISOString(),
          what: WHAT[m.kind] ?? m.kind,
          who: invoice ? nameOf(invoice.patient) : (supplierById.get(purchase?.supplierId ?? '')?.name ?? m.reason ?? ''),
          contact: invoice ? [invoice.patient.phone, invoice.patient.address].filter(Boolean).join(', ') : '',
          bill: invoice?.invoiceNumber ?? purchase?.supplierBillNumber ?? purchase?.purchaseNumber ?? '',
          doctor: sold?.reason ?? '',
          batchNumber: batch?.batchNumber ?? '',
          expiryDate: batch && hasExpiry(batch.expiryDate) ? batch.expiryDate.toISOString() : null,
          quantity: m.quantity,
          balance,
          by: m.createdByName,
        };
      });
    return {
      id: medicine.id,
      name: formatMedicineDisplayName(medicine.name, medicine.mg),
      unit: productBaseUnit(medicine.unit, unitsById.get(medicine.id)),
      opening,
      closing: balance,
      rows,
    };
  });
  return { licence, medicines: list.sort((a, b) => a.name.localeCompare(b.name)) };
}
