import { escapeHtml } from '@/utils/printInvoiceReceipt';
import { formatTableDate } from '@/utils/formatDate';
import { formatExpiry, money, pharmacyCall } from './pharmacyApi';
import { cell, printA4, signatures } from './printA4';

const line = (label: string, value: string | null, className = ''): string =>
  value ? `<div class="line ${className}"><span>${label}</span><span>${escapeHtml(value)}</span></div>` : '';

/** The receiving note of a delivery, or the note that goes with goods sent back. */
export async function printPurchase(id: string): Promise<void> {
  const [p, suppliers] = await Promise.all([pharmacyCall('purchases.get', { id }), pharmacyCall('suppliers.list', undefined)]);
  const back = p.kind === 'RETURN';
  const supplier = suppliers.find((s) => s.id === p.supplierId);
  const contact = [supplier?.contactPerson, supplier?.phone, supplier?.address].filter(Boolean).join(' · ');
  const free = p.items.some((i) => i.freeQuantity > 0);
  const rows = p.items.map((i, n) => `<tr>
    ${cell(n + 1)}<td><b>${escapeHtml(i.name)}</b></td>${cell(i.batchNumber)}${cell(formatExpiry(i.expiryDate))}
    ${cell(`${i.quantity} ${i.unit}`, true)}${free ? cell(i.freeQuantity || '—', true) : ''}${cell(money(i.unitCost), true)}<td class="n"><b>${money(i.lineTotal)}</b></td>
  </tr>`).join('');
  await printA4(back ? 'Goods Returned Note' : 'Goods Received Note', p.purchaseNumber, `
    <div class="facts">
      <section><div class="label">Supplier</div><div class="big">${escapeHtml(p.supplierName)}</div><div class="soft">${escapeHtml(contact)}</div></section>
      <section>
        ${line('Date', formatTableDate(p.purchasedAt))}${line("Supplier's bill", p.supplierBillNumber)}
        ${line('Medicines', String(p.items.length))}${line(back ? 'Returned by' : 'Received by', p.createdByName)}
      </section>
    </div>
    <table>
      <thead><tr><th>#</th><th>Medicine</th><th>Batch</th><th>Expiry</th><th class="n">Quantity</th>${free ? '<th class="n">Free</th>' : ''}<th class="n">Cost</th><th class="n">Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="foot keep">
      ${p.notes ? `<div><div class="label">${back ? 'Reason' : 'Notes'}</div>${escapeHtml(p.notes)}</div>` : ''}
      <div class="sums">
        ${p.total === p.subtotal ? '' : line('Subtotal', money(p.subtotal))}${p.discount > 0 ? line('Discount', money(-p.discount)) : ''}${p.tax > 0 ? line('Tax, charges', money(p.tax)) : ''}
        ${line('Total', money(p.total), 'total')}
      </div>
    </div>
    ${back ? signatures('Returned by', 'Received by supplier') : signatures('Received by', 'Checked by')}`);
}
