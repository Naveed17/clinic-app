import { testTokenNumber, type TestTokenRow } from '@shared/clinicTests';
import { buildSlipHtml, escapeHtml, printSlip, type TokenClinicInfo } from './printTokenSlip';

const rs = (v: number): string => `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(v)}`;
const row = (label: string, value: string | null | undefined): string =>
  value ? `<div class="row"><div class="lbl">${escapeHtml(label)}</div><div class="val">${escapeHtml(value)}</div></div>` : '';

export function buildTestTokenSlipHtml(token: TestTokenRow, clinic: TokenClinicInfo, logoSrc = ''): string {
  const at = new Date(token.createdAt);
  const rows = [
    row('MR #', token.patient.mrNumber),
    row('Patient', token.patient.name),
    row('Age', token.patient.age),
    row('Gender', token.patient.gender),
    row('Referred by', token.doctorName ?? (token.source === 'OUTSIDE' ? 'Outside' : null)),
    ...token.items.map((i) => row(i.name, rs(i.price))),
    token.discount > 0 ? row('Discount', `- ${rs(token.discount)}`) : '',
    row('Paid', rs(token.total)),
    token.refunded > 0 ? row('Given back', rs(token.refunded)) : '',
    token.status === 'CANCELLED' ? row('CANCELLED', token.cancelledReason ?? 'Cancelled') : '',
    row('Date', at.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })),
    row('Time', at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
  ];
  return buildSlipHtml(
    { title: 'TEST TOKEN', number: testTokenNumber(token.tokenNumber), rows: rows.filter(Boolean).join('\n  ') },
    clinic,
    logoSrc,
  );
}

export const printTestTokenSlip = (token: TestTokenRow): Promise<void> =>
  printSlip((clinic, logoSrc) => buildTestTokenSlipHtml(token, clinic, logoSrc));
