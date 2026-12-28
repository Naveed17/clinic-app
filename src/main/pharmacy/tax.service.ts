import { TAX_UNIT, requireTaxRate } from '../../shared/pharmacy';
import { getPrisma } from '../database/client';
import { writeTx, type Tx } from './stock';

/**
 * The clinic's sales tax, set by the admin. Like a category it is a PharmacyProduct row without a
 * medicine, so it reaches every PC over the sync that is already there. Settings of the app itself
 * stay on one PC and would not do.
 */
const TAX_ID = 'setting:tax';

/** Global percentage tax is disabled; per-item vendor tax (unitTax) is used instead. */
export async function readTaxRate(_tx?: Pick<Tx, 'pharmacyProduct'>): Promise<number> {
  return 0;
}

export async function saveTaxRate(input: { rate: number }): Promise<{ ok: true }> {
  const packUnits = JSON.stringify({ rate: requireTaxRate(input.rate) });
  await writeTx((tx) => tx.pharmacyProduct.upsert({ where: { id: TAX_ID }, create: { id: TAX_ID, packUnits }, update: { packUnits } }));
  return { ok: true };
}

/**
 * The tax of a bill is a line of its own, kept as a service so that versions without tax still
 * add up the bill to the right amount.
 */
export const isTaxLine = (line: { unit: string | null }): boolean => line.unit === TAX_UNIT;
