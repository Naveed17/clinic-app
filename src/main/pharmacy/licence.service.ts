import { getPrisma } from '../database/client';
import { readLicence, writeLicence } from './clinic-rows';
import { writeTx } from './stock';

export const getLicence = (): Promise<string> => readLicence(getPrisma());

export async function saveLicence(input: { number: string }): Promise<{ ok: true }> {
  const number = String(input.number ?? '').trim();
  if (number.length > 60) throw new Error('The licence number is too long.');
  await writeTx((tx) => writeLicence(tx, number));
  return { ok: true };
}
