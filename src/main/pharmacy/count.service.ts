import { formatMedicineDisplayName } from '../../shared/medicineCatalog';
import type { StockCountInput } from '../../shared/pharmacy';
import type { ActorContext } from '../utils/audit';
import { actorFields, cleanText, requireInt, stableId, stockByBatch, writeTx } from './stock';

/**
 * Sets batches to what was counted on the shelf, all or none. A batch that was sold from since
 * the screen showed it is refused: nobody can tell whether the count was before or after.
 */
export async function countStock(input: StockCountInput, actor: ActorContext): Promise<{ changed: number }> {
  if (!input.id) throw new Error('Count id is missing.');
  const reason = cleanText(input.reason);
  if (!reason) throw new Error('Choose the reason.');
  const lines = input.lines ?? [];
  if (lines.length === 0) throw new Error('Enter at least one counted quantity.');
  if (new Set(lines.map((l) => l.batchId)).size !== lines.length) throw new Error('A batch is listed twice.');

  return writeTx(async (tx) => {
    const ids = lines.map((l) => stableId('count', input.id, l.batchId));
    const done = await tx.pharmacyStockMovement.findMany({ where: { id: { in: ids.slice(0, 1) } } });
    if (done.length > 0) return { changed: lines.filter((l) => l.counted !== l.expected).length };

    const stock = await stockByBatch(tx);
    let changed = 0;
    for (const [i, l] of lines.entries()) {
      const batch = await tx.medicineBatch.findUnique({ where: { id: String(l.batchId ?? '') }, include: { medicine: true } });
      if (!batch || !stock.has(batch.id)) throw new Error('One of the batches no longer exists.');
      const label = `${formatMedicineDisplayName(batch.medicine.name, batch.medicine.mg)}, batch ${batch.batchNumber}`;
      const counted = requireInt(l.counted, `${label}: counted quantity`);
      const current = stock.get(batch.id) ?? 0;
      if (current !== Number(l.expected)) {
        throw new Error(`${label}: the stock changed to ${current} while you were counting. Count this one again.`);
      }
      if (counted !== current) changed += 1;
      // Also written when nothing differs, as proof that it was counted.
      await tx.pharmacyStockMovement.create({
        data: {
          id: ids[i],
          medicineId: batch.medicineId,
          batchId: batch.id,
          kind: 'COUNT',
          quantity: counted - current,
          unitCost: batch.purchasePrice,
          reason,
          ...actorFields(actor),
        },
      });
    }
    return { changed };
  });
}
