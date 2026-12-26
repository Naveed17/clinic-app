import { LAB_REPORT_FONT_CSS } from '@/features/lab/labReportFonts';
import { getCareflowLogoDataUrl } from '@/utils/careflowLogo';
import { escapeHtml } from '@/utils/printInvoiceReceipt';

export const cell = (v: string | number, right = false): string => `<td${right ? ' class="n"' : ''}>${escapeHtml(String(v))}</td>`;

const CSS = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #fff; color: #1f2937; font: 10.5px/1.45 'Inter', Arial, sans-serif; font-variant-numeric: tabular-nums; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 24px; padding-bottom: 12px; border-bottom: 2px solid #15803d; }
  .clinic { display: flex; align-items: center; gap: 12px; } .clinic img { width: 52px; height: 52px; object-fit: contain; }
  h1 { margin: 0; font-size: 19px; font-weight: 800; line-height: 1.2; color: #111827; } .soft { color: #6b7280; }
  .doc { text-align: right; } .doc b { display: block; font-size: 15px; font-weight: 800; color: #15803d; }
  h2 { font-size: 13px; font-weight: 700; margin: 18px 0 6px; color: #111827; } small { font-weight: 400; color: #6b7280; }
  table { width: 100%; border-collapse: collapse; }
  th { padding: 7px 8px; background: #ecfdf3; color: #166534; font-size: 9px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; text-align: left; white-space: nowrap; }
  td { padding: 7px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; } td b { font-weight: 600; color: #111827; }
  thead { display: table-header-group; } tr, .keep { break-inside: avoid; } .n { text-align: right; } .end td { font-weight: 700; }
  .facts { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 16px 0; }
  .facts section { border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 14px; }
  .label { font-size: 9px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: #15803d; margin-bottom: 4px; } .big { font-size: 14px; font-weight: 700; color: #111827; }
  .line { display: flex; justify-content: space-between; gap: 16px; padding: 1.5px 0; } .line span:first-child { color: #6b7280; } .line span:last-child { font-weight: 600; text-align: right; }
  .foot { display: flex; justify-content: space-between; gap: 32px; margin-top: 14px; } .sums { width: 250px; flex-shrink: 0; margin-left: auto; font-size: 11px; }
  .sums .total { margin-top: 6px; padding: 8px 12px; border-radius: 8px; background: #15803d; font-size: 14px; } .sums .total span { color: #fff; font-weight: 700; }
  .sign { display: flex; justify-content: space-between; gap: 48px; margin-top: 64px; } .sign div { width: 210px; padding-top: 6px; border-top: 1px solid #9ca3af; text-align: center; color: #6b7280; }
  @media screen { body { padding: 12mm; } }`;

/** Where people sign by hand. */
export const signatures = (...names: string[]): string => `<div class="sign keep">${names.map((n) => `<div>${n}</div>`).join('')}</div>`;

/** An A4 page with the letterhead of the clinic, shown in the print window. `body` is HTML. */
export async function printA4(title: string, sub: string, body: string): Promise<void> {
  const [clinic, logo] = await Promise.all([window.clinic.settings.get(), getCareflowLogoDataUrl().catch(() => '')]);
  const contact = [clinic.clinicAddress, clinic.clinicPhone].filter(Boolean).join(' · ');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(`${title} ${sub}`)}</title><style>${LAB_REPORT_FONT_CSS}${CSS}</style></head><body>
    <header>
      <div class="clinic">${logo && `<img src="${logo}" alt="">`}<div><h1>${escapeHtml(clinic.clinicName || 'Clinic')}</h1><div class="soft">${escapeHtml(contact)}</div></div></div>
      <div class="doc"><b>${escapeHtml(title)}</b><span class="soft">${escapeHtml(sub)}</span></div>
    </header>
    ${body}
  </body></html>`;
  const result = await window.clinic.print.html(html, { paper: 'A4' });
  if (!result.ok) throw new Error(result.error || 'The page could not be printed.');
}
