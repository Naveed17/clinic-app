/** Doctor consultation fee helpers — gross, follow-up discount, refund, net. */

export function roundMoney(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function mapTokenFee(value: unknown): number {
  const n = roundMoney(value);
  return n < 0 ? 0 : n;
}

export function clampFeeDiscount(discount: unknown, consultationFee: number): number {
  return Math.min(mapTokenFee(discount), mapTokenFee(consultationFee));
}

/** Amount charged at the counter after discount. */
export function tokenChargedFee(consultationFee: unknown, feeDiscount: unknown): number {
  return Math.max(0, mapTokenFee(consultationFee) - mapTokenFee(feeDiscount));
}

/** Amount still held after discount and refunds. */
export function tokenNetFee(
  consultationFee: unknown,
  feeDiscount: unknown,
  feeRefunded: unknown,
): number {
  return Math.max(0, tokenChargedFee(consultationFee, feeDiscount) - mapTokenFee(feeRefunded));
}

export interface TokenFeeParts {
  consultationFee?: unknown;
  feeDiscount?: unknown;
  feeRefunded?: unknown;
  /** Received when the token was issued. NULL = paid in full; 0 = pay later. */
  feePaid?: unknown;
  /** Received later. */
  feeCollected?: unknown;
}

/**
 * What has really been received for a token and what is still owed.
 * payable = fee after discount and refunds; paid = money still held (received − refunded); due = payable − paid.
 */
export function tokenFeeStatus(t: TokenFeeParts): { payable: number; paidAtVisit: number; paid: number; due: number } {
  const charged = tokenChargedFee(t.consultationFee, t.feeDiscount);
  const payable = roundMoney(tokenNetFee(t.consultationFee, t.feeDiscount, t.feeRefunded));
  const atVisit = t.feePaid === null || t.feePaid === undefined ? charged : Math.min(charged, mapTokenFee(t.feePaid));
  const received = Math.min(charged, atVisit + mapTokenFee(t.feeCollected));
  const paid = roundMoney(Math.max(0, received - mapTokenFee(t.feeRefunded)));
  return { payable, paidAtVisit: roundMoney(Math.min(paid, atVisit)), paid, due: roundMoney(Math.max(0, payable - paid)) };
}

/** Inclusive start of the rolling 7-day window for a visit date (YYYY-MM-DD). */
export function weekVisitFromDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y || 1970, (m || 1) - 1, (d || 1) - 6);
  return [
    dt.getFullYear(),
    String(dt.getMonth() + 1).padStart(2, '0'),
    String(dt.getDate()).padStart(2, '0'),
  ].join('-');
}
