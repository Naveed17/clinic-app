import { testTokenNumber, type TestTokenRow } from '@shared/clinicTests';
import { buildSlipHtml, escapeHtml, printSlip, type TokenClinicInfo } from './printTokenSlip';

const rs = (v: number): string => `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(v)}`;

/** What the slip says, on paper and on screen: label and value. */
export function testSlipRows(token: TestTokenRow): Array<[string, string]> {
  const at = new Date(token.createdAt);
  const rows: Array<[string, string | null | undefined]> = [
    ['MR #', token.patient.mrNumber],
    ['Patient', token.patient.name],
    ['Age', token.patient.age],
    ['Gender', token.patient.gender],
    ['Referred by', token.doctorName ?? (token.source === 'OUTSIDE' ? 'Outside' : null)],
    ...token.items.map((i): [string, string] => [i.name, rs(i.price)]),
    ['Discount', token.discount > 0 ? `- ${rs(token.discount)}` : null],
    ['Paid', rs(token.total)],
    ['Given back', token.refunded > 0 ? rs(token.refunded) : null],
    ['CANCELLED', token.status === 'CANCELLED' ? (token.cancelledReason ?? 'Cancelled') : null],
    ['Date', at.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })],
    ['Time', at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })],
  ];
  return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

export function buildTestTokenSlipHtml(token: TestTokenRow, clinic: TokenClinicInfo, logoSrc = ''): string {
  // A long test name wraps instead of pushing its price off the paper.
  const rows = testSlipRows(token).map(
    ([label, value]) =>
      `<div class="row"><div class="lbl" style="max-width:68%">${escapeHtml(label)}</div><div class="val">${escapeHtml(value)}</div></div>`,
  );
  return buildSlipHtml({ title: 'TEST TOKEN', number: testTokenNumber(token.tokenNumber), rows: rows.join('\n  ') }, clinic, logoSrc);
}

export const printTestTokenSlip = (token: TestTokenRow): Promise<void> =>
  printSlip((clinic, logoSrc) => buildTestTokenSlipHtml(token, clinic, logoSrc));
