import { hasExpiry } from '../../shared/pharmacy';
import { getPrisma } from '../database/client';
import { readLicence, writeLicence } from './clinic-rows';
import { writeTx } from './stock';
import { isTaxLine } from './tax.service';

export const getLicence = (): Promise<string> => readLicence(getPrisma());

export async function saveLicence(input: { number: string }): Promise<{ ok: true }> {
  const number = String(input.number ?? '').trim();
  if (number.length > 60) throw new Error('The licence number is too long.');
  await writeTx((tx) => writeLicence(tx, number));
  return { ok: true };
}

/** Numbers the app gave to goods that were entered without one: they are on no pack. */
const NOT_ON_PACK = /^(NO-BATCH|DEFAULT|EXP-\d{4}-\d{2}(-\d{2})?)$/;

/**
 * What a printed pharmacy bill needs besides its amounts: the licence number, and for each item the
 * batches it was taken from. An item and its sale lines were saved with the same time.
 */
export async function billPrintDetails(saleId: string): Promise<{ drugLicence: string; batchesAt: Map<number, string> }> {
  const db = getPrisma();
  const lines = (await db.pharmacySaleLine.findMany({ where: { saleId, kind: 'SALE', batchId: { not: null } } })).filter((l) => !isTaxLine(l));
  const batches = await db.medicineBatch.findMany({
    where: { id: { in: lines.flatMap((l) => (l.batchId ? [l.batchId] : [])) } },
    select: { id: true, batchNumber: true, expiryDate: true },
  });
  const batchesAt = new Map<number, string>();
  for (const l of lines) {
    const batch = batches.find((b) => b.id === l.batchId);
    if (!batch) continue;
    const day = batch.expiryDate.toISOString();
    const text = [
      !NOT_ON_PACK.test(batch.batchNumber) && `Batch ${batch.batchNumber}`,
      hasExpiry(batch.expiryDate) && `Exp ${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`,
    ].filter(Boolean).join(', ');
    if (!text) continue;
    const at = l.createdAt.getTime();
    batchesAt.set(at, [batchesAt.get(at), text].filter(Boolean).join(' / '));
  }
  return { drugLicence: await getLicence(), batchesAt };
}
