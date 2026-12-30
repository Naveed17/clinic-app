import { testTokenNumber } from '../../shared/clinicTests';
import { getPrisma } from '../database/client';

/** Loose on purpose: the same rule reads what a screen sent and what an HTTP request brought. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface ActivityRule {
  area: string;
  title: string;
  /** The words after the title. `args` are those of the IPC channel. */
  text?: (args: Any[], result: Any, before: string) => string | Promise<string>;
  /** Asked before the work is done, because the record is gone afterwards. */
  before?: (args: Any[]) => Promise<string>;
  id?: (args: Any[], result: Any) => unknown;
  /** Screens save these again and again while someone types: one entry in ten minutes is enough. */
  repeats?: boolean;
}

const words = (...parts: unknown[]): string => parts.filter((p) => p !== null && p !== undefined && p !== '' && p !== false).join(', ');
const rs = (amount: unknown): string => (Number.isFinite(Number(amount)) ? `Rs. ${Number(amount).toLocaleString('en-PK')}` : '');
const fullName = (p: Any): string => [p?.firstName, p?.lastName].filter(Boolean).join(' ');
const minus = (n: unknown): string => String(n ?? '').toLowerCase().replaceAll('_', ' ');

async function patient(id: unknown): Promise<string> {
  const p = await getPrisma().patient.findUnique({ where: { id: String(id ?? '') }, select: { firstName: true, lastName: true, mrNumber: true } });
  return p ? words(fullName(p), p.mrNumber) : '';
}
async function user(id: unknown): Promise<string> {
  const u = await getPrisma().user.findUnique({ where: { id: String(id ?? '') }, select: { firstName: true, lastName: true, role: true } });
  return u ? words(fullName(u), minus(u.role)) : '';
}
async function token(id: unknown): Promise<string> {
  const t = await getPrisma().token.findUnique({ where: { id: String(id ?? '') }, select: { tokenNumber: true, patientId: true } });
  return t ? words(`Token #${String(t.tokenNumber).padStart(3, '0')}`, await patient(t.patientId)) : '';
}
async function invoice(id: unknown): Promise<string> {
  const i = await getPrisma().invoice.findUnique({ where: { id: String(id ?? '') }, select: { invoiceNumber: true, patientId: true } });
  return i ? words(i.invoiceNumber, await patient(i.patientId)) : '';
}
async function appointment(id: unknown): Promise<string> {
  const a = await getPrisma().appointment.findUnique({ where: { id: String(id ?? '') }, select: { patientId: true, startsAt: true } });
  return a ? words(await patient(a.patientId), a.startsAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })) : '';
}
async function lab(id: unknown): Promise<string> {
  const l = await getPrisma().labOrder.findUnique({ where: { id: String(id ?? '') }, select: { test: true, patientId: true } });
  return l ? words(l.test, await patient(l.patientId)) : '';
}
async function medicine(id: unknown): Promise<string> {
  const m = await getPrisma().medicine.findUnique({ where: { id: String(id ?? '') }, select: { name: true } });
  return m?.name ?? '';
}
async function supplier(id: unknown): Promise<string> {
  const s = await getPrisma().pharmacySupplier.findUnique({ where: { id: String(id ?? '') }, select: { name: true } });
  return s?.name ?? '';
}
async function deleted(item: Any): Promise<string> {
  const names: Record<string, (id: unknown) => Promise<string>> = { patient, appointment, invoice, medicine };
  const kind = String(item?.entityType ?? '');
  return words(kind && kind[0].toUpperCase() + kind.slice(1), Object.hasOwn(names, kind) && (await names[kind](item?.id)));
}
const testToken = (r: Any): string =>
  words(testTokenNumber(Number(r?.tokenNumber)), r?.patient?.name, r?.items?.map((i: Any) => i.name).join(' + '), rs(r?.total));
const first = (args: Any[]): unknown => args[0];
const made = (_: Any[], result: Any): unknown => result?.id;
const setTo = (input: Any): string => words(input?.password && 'new password', input?.isActive === false && 'login turned off');

/** What the log writes down, by IPC channel. Everything that is not here only reads, or is not worth a line. */
const CHANNELS: Record<string, ActivityRule> = {
  'auth:login': { area: 'Login', title: 'Logged in', id: made },
  'auth:login-failed': { area: 'Login', title: 'Wrong login', text: ([email]) => String(email ?? '') },
  'auth:change-password': { area: 'Login', title: 'Changed the own password', text: ([id]) => user(id), id: first },

  'patients:create': { area: 'Patients', title: 'Added a patient', text: (_, r) => patient(r?.id), id: made },
  'patients:update': { area: 'Patients', title: 'Changed a patient', text: ([id]) => patient(id), id: first },
  'patients:delete': { area: 'Patients', title: 'Deleted a patient', text: ([id]) => patient(id), id: first },
  'docs:patient:upload': { area: 'Patients', title: 'Added a document', text: ([id]) => patient(id), id: first },
  'docs:patient:delete': { area: 'Patients', title: 'Deleted a document', id: first },

  'appointments:create': { area: 'Appointments', title: 'Booked an appointment', text: (_, r) => appointment(r?.id), id: made },
  'appointments:update': { area: 'Appointments', title: 'Changed an appointment', text: ([id]) => appointment(id), id: first },
  'appointments:updateStatus': { area: 'Appointments', title: 'Changed an appointment', text: async ([id, status]) => words(await appointment(id), minus(status)), id: first },
  'appointments:cancel': { area: 'Appointments', title: 'Cancelled an appointment', text: ([id]) => appointment(id), id: first },
  'appointments:delete': { area: 'Appointments', title: 'Deleted an appointment', text: ([id]) => appointment(id), id: first },

  'tokens:create': { area: 'Tokens', title: 'Gave a token', text: (_, r) => token(r?.id), id: made },
  'tokens:upsert-prescription': { area: 'Tokens', title: 'Wrote a prescription', text: ([id]) => token(id), id: first, repeats: true },

  'invoices:create': { area: 'Billing', title: 'Made a bill', text: async (_, r) => words(await invoice(r?.id), rs(r?.total)), id: made },
  'invoices:update': { area: 'Billing', title: 'Changed a bill', text: async ([id], r) => words(await invoice(id), rs(r?.total)), id: first },
  'invoices:add-payment': { area: 'Billing', title: 'Received a payment', text: async ([id, amount]) => words(await invoice(id), rs(amount)), id: first },
  'invoices:refund': { area: 'Billing', title: 'Gave money back', text: async ([id, amount, , reason]) => words(await invoice(id), rs(amount), reason), id: first },
  'invoices:void': { area: 'Billing', title: 'Voided a bill', text: ([id]) => invoice(id), id: first },
  'invoices:delete': { area: 'Billing', title: 'Deleted a bill', text: ([id]) => invoice(id), id: first },

  'tests:list.save': { area: 'Tests', title: 'Saved a test', text: ([i]) => words(i?.name, rs(i?.price), i?.isActive === false && 'off'), id: made },
  'tests:tokens.create': { area: 'Tests', title: 'Gave a test token', text: (_, r) => testToken(r), id: made },
  'tests:tokens.refund': { area: 'Tests', title: 'Gave a test fee back', text: ([i], r) => words(testToken(r), `gave back ${rs(i?.amount)}`, i?.reason), id: made },
  'tests:tokens.cancel': { area: 'Tests', title: 'Cancelled a test token', text: ([i], r) => words(testToken(r), i?.reason), id: made },
  'tests:requests.create': { area: 'Tests', title: 'Sent a patient for a test', text: (_, r) => words(r?.patient?.name, r?.items?.map((i: Any) => i.name).join(' + ')) },
  'tests:requests.remove': { area: 'Tests', title: 'Removed an unpaid test', text: (_, r) => String(r?.text ?? '') },

  'lab:create': { area: 'Lab', title: 'Ordered a lab test', text: (_, r) => lab(r?.id), id: made },
  'lab:update-status': { area: 'Lab', title: 'Changed a lab test', text: async ([id, status]) => words(await lab(id), minus(status)), id: first },
  'lab:save-result': { area: 'Lab', title: 'Saved a lab result', text: ([id]) => lab(id), id: first, repeats: true },
  'lab:catalog-save': { area: 'Lab', title: 'Saved a lab price', text: ([i]) => words(i?.name, rs(i?.price)) },
  'lab:catalog-delete': { area: 'Lab', title: 'Deleted a lab price', id: first },
  'docs:lab:upload': { area: 'Lab', title: 'Added a lab report', text: ([id]) => lab(id), id: first },
  'docs:lab:delete': { area: 'Lab', title: 'Deleted a lab report', id: first },

  'medicines:create': { area: 'Medicines', title: 'Added a medicine', text: ([name, price]) => words(name, rs(price)), id: made },
  'medicines:update': { area: 'Medicines', title: 'Changed a medicine', text: ([, name, price]) => words(name, rs(price)), id: first },
  'medicines:update-price': { area: 'Medicines', title: 'Changed a price', text: async ([id, price]) => words(await medicine(id), rs(price)), id: first },
  'medicines:delete': { area: 'Medicines', title: 'Deleted a medicine', before: ([id]) => medicine(id), text: (_a, _r, before) => before, id: first },

  'users:create': { area: 'Users', title: 'Added a user', text: ([i]) => words(fullName(i), minus(i?.role)), id: made },
  'users:update': { area: 'Users', title: 'Changed a user', text: async ([id, i]) => words(await user(id), setTo(i)), id: first },
  'users:delete': { area: 'Users', title: 'Deleted a user', before: ([id]) => user(id), text: (_a, _r, before) => before, id: first },
  'doctors:create': { area: 'Users', title: 'Added a doctor', text: ([i]) => fullName(i), id: made },
  'doctors:update': { area: 'Users', title: 'Changed a doctor', text: async ([id, i]) => words(await user(id), setTo(i)), id: first },
  'doctors:delete': { area: 'Users', title: 'Deleted a doctor', before: ([id]) => user(id), text: (_a, _r, before) => before, id: first },
  'schedule:upsert': { area: 'Users', title: 'Changed a schedule', text: ([id]) => user(id), id: first },

  'recycle-bin:restore': { area: 'Recycle bin', title: 'Restored a deleted record', text: ([i]) => deleted(i), id: ([i]) => i?.id },
  'recycle-bin:purge': { area: 'Recycle bin', title: 'Deleted a record for good', before: ([i]) => deleted(i), text: (_a, _r, before) => before, id: ([i]) => i?.id },

  'settings:save': { area: 'Settings', title: 'Changed the settings', repeats: true },
  'license:activate': { area: 'Settings', title: 'Activated a license' },
  'backup:create': { area: 'Backup', title: 'Made a backup' },
  'backup:restore': { area: 'Backup', title: 'Restored a backup' },
  'backup:google-now': { area: 'Backup', title: 'Made a backup', text: () => 'In Google Drive' },
  'backup:google-restore': { area: 'Backup', title: 'Restored a backup', text: () => 'From Google Drive' },
  'backup:cloud-upload': { area: 'Backup', title: 'Made a backup', text: () => 'In the cloud' },
  'backup:cloud-restore': { area: 'Backup', title: 'Restored a backup', text: () => 'From the cloud' },
  'backup:cloud-delete': { area: 'Backup', title: 'Deleted a cloud backup' },
};

const pharmacy = (title: string, text?: ActivityRule['text'], more?: Partial<ActivityRule>): ActivityRule => ({ area: 'Pharmacy', title, text, ...more });

/** The pharmacy has one channel for all its operations: `args` is only the input. */
const PHARMACY: Record<string, ActivityRule> = {
  'products.save': pharmacy('Saved a product', ([i]) => words(i?.input?.name), { id: made }),
  'products.addOpening': pharmacy('Entered opening stock', async ([i]) => words(await medicine(i?.id), i?.opening?.quantity)),
  'products.remove': pharmacy('Deleted a product', (_a, _r, before) => before, { before: ([i]) => medicine(i?.id), id: ([i]) => i?.id }),
  'products.import': pharmacy('Imported products', (_, r) => words(`${r?.created ?? 0} new`, `${r?.updated ?? 0} updated`)),
  'categories.add': pharmacy('Added a category', ([i]) => String(i?.name ?? '')),
  'categories.update': pharmacy('Changed a category', ([i]) => String(i?.name ?? '')),
  'categories.assign': pharmacy('Changed the medicines of a category', ([i]) => String(i?.name ?? '')),
  'categories.remove': pharmacy('Deleted a category', ([i]) => String(i?.name ?? '')),
  'units.rename': pharmacy('Renamed a unit', ([i]) => `${i?.from ?? ''} → ${i?.to ?? ''}`),
  'units.remove': pharmacy('Deleted a unit', ([i]) => String(i?.name ?? '')),
  'tax.save': pharmacy('Changed the sales tax', ([i]) => `${Number(i?.rate) || 0}%`),
  'licence.save': pharmacy('Changed the drug licence', ([i]) => String(i?.number ?? '')),
  'cash.save': pharmacy('Counted the cash', async ([i]) => words(i?.date, await user(i?.userId), i?.counted !== null && rs(i?.counted))),
  'pos.save': pharmacy('Made a pharmacy bill', async (_, r) => {
    const bill = await getPrisma().invoice.findUnique({ where: { id: String(r?.id ?? '') }, select: { total: true } });
    return words(await invoice(r?.id), bill && rs(bill.total));
  }, { id: made }),
  'bills.return': pharmacy('Took medicines back', async ([i]) => words(await invoice(i?.saleId), i?.reason), { id: ([i]) => i?.saleId }),
  'stock.count': pharmacy('Corrected the stock', ([i], r) => words(`${r?.changed ?? 0} changed`, i?.reason)),
  'suppliers.save': pharmacy('Saved a supplier', ([i]) => String(i?.input?.name ?? '')),
  'suppliers.remove': pharmacy('Deleted a supplier', (_a, _r, before) => before, { before: ([i]) => supplier(i?.id) }),
  'suppliers.pay': pharmacy('Paid a supplier', async ([i]) => words(await supplier(i?.supplierId), rs(i?.amount))),
  'suppliers.reversePayment': pharmacy('Cancelled a supplier payment', ([i]) => String(i?.reason ?? '')),
  'purchases.save': pharmacy('Entered a delivery', async ([i], r) => words(r?.purchaseNumber, await supplier(i?.supplierId)), { id: made }),
  'purchases.return': pharmacy('Returned goods to a supplier', ([i], r) => words(r?.purchaseNumber, i?.reason)),
};

/** Written by the services themselves, with more than the screen knows. `details` is what they saved. */
const WRITTEN: Record<string, { area: string; title: string; text: (details: Any) => string }> = {
  FEE_COLLECTED: { area: 'Tokens', title: 'Received a fee', text: (d) => rs(d?.amount) },
  FEE_REFUNDED: { area: 'Tokens', title: 'Gave a fee back', text: (d) => words(rs(d?.amount), d?.reason) },
  TOKEN_CANCELLED: { area: 'Tokens', title: 'Cancelled a token', text: (d) => words(d?.tokenNumber && `Token #${String(d.tokenNumber).padStart(3, '0')}`, d?.date, d?.reason) },
  RESET_PHARMACY_STOCK: { area: 'Pharmacy', title: 'Reset the stock', text: (d) => words(`${d?.batches ?? 0} batches`, rs(d?.value), d?.purchases ? `${d.purchases} Stock In bills` : '', d?.backup) },
  RESET_PHARMACY_SALES: { area: 'Pharmacy', title: 'Reset the sale data', text: (d) => words(`${d?.bills ?? 0} bills`, rs(d?.total), d?.backup) },
  SYNC_MR_RENUMBERED: { area: 'Sync', title: 'Gave a patient a new MR number', text: (d) => `${d?.oldMr} is now ${d?.newMr}` },
  SYNC_TEST_TOKEN_RENUMBERED: { area: 'Sync', title: 'Gave a test token a new number', text: (d) => words(d?.date, `${testTokenNumber(Number(d?.oldToken))} is now ${testTokenNumber(Number(d?.newToken))}`) },
  SYNC_TOKEN_RENUMBERED: { area: 'Sync', title: 'Gave a token a new number', text: (d) => words(d?.date, `${d?.oldToken} is now ${d?.newToken}`) },
};

/** `name` is an IPC channel, or `pharmacy:` with the operation. */
export function ruleOf(name: string): ActivityRule | undefined {
  const [table, key] = name.startsWith('pharmacy:') ? [PHARMACY, name.slice('pharmacy:'.length)] : [CHANNELS, name];
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

export function readEntry(action: string, details: string | null): { area: string; title: string; text: string } {
  let saved: Any = {};
  try {
    saved = JSON.parse(details ?? '{}') ?? {};
  } catch {
    saved = { text: details };
  }
  const written = Object.hasOwn(WRITTEN, action) ? WRITTEN[action] : undefined;
  if (written) return { area: written.area, title: written.title, text: written.text(saved) };
  const rule = ruleOf(action);
  return { area: rule?.area ?? 'Other', title: rule?.title ?? minus(action), text: String(saved.text ?? '') };
}

/** Every action with its area and title, to filter and to search. */
export const ACTIONS: Array<{ action: string; area: string; title: string }> = [
  ...Object.entries(CHANNELS).map(([action, r]) => ({ action, area: r.area, title: r.title })),
  ...Object.entries(PHARMACY).map(([key, r]) => ({ action: `pharmacy:${key}`, area: r.area, title: r.title })),
  ...Object.entries(WRITTEN).map(([action, r]) => ({ action, area: r.area, title: r.title })),
];

type Route = [method: string, path: RegExp, channel: string, args: (ids: string[], body: Any) => Any[]];
const id = '([^/]+)';
const withBody = ([a]: string[], body: Any): Any[] => [a, body];
const bodyOnly = (_: string[], body: Any): Any[] => [body];

/** The same work asked for by another PC over HTTP. */
const ROUTES: Route[] = [
  ['POST', /^\/api\/auth\/login$/, 'auth:login', (_, b) => [b?.email]],
  ['POST', /^\/api\/auth\/change-password$/, 'auth:change-password', (_, b) => [b?.userId]],
  ['POST', /^\/api\/patients$/, 'patients:create', bodyOnly],
  ['PATCH', RegExp(`^/api/patients/${id}$`), 'patients:update', withBody],
  ['DELETE', RegExp(`^/api/patients/${id}$`), 'patients:delete', withBody],
  ['POST', /^\/api\/appointments$/, 'appointments:create', bodyOnly],
  ['PATCH', RegExp(`^/api/appointments/${id}$`), 'appointments:update', withBody],
  ['PATCH', RegExp(`^/api/appointments/${id}/status$`), 'appointments:updateStatus', ([a], b) => [a, b?.status]],
  ['POST', RegExp(`^/api/appointments/${id}/cancel$`), 'appointments:cancel', withBody],
  ['DELETE', RegExp(`^/api/appointments/${id}$`), 'appointments:delete', withBody],
  ['POST', /^\/api\/tokens$/, 'tokens:create', bodyOnly],
  ['PUT', RegExp(`^/api/tokens/${id}/prescription$`), 'tokens:upsert-prescription', withBody],
  ['POST', /^\/api\/invoices$/, 'invoices:create', bodyOnly],
  ['PUT', RegExp(`^/api/invoices/${id}$`), 'invoices:update', withBody],
  ['POST', RegExp(`^/api/invoices/${id}/payment$`), 'invoices:add-payment', ([a], b) => [a, b?.amount]],
  ['POST', RegExp(`^/api/invoices/${id}/refund$`), 'invoices:refund', ([a], b) => [a, b?.amount, b?.method, b?.reason]],
  ['POST', RegExp(`^/api/invoices/${id}/void$`), 'invoices:void', withBody],
  ['DELETE', RegExp(`^/api/invoices/${id}$`), 'invoices:delete', withBody],
  ['POST', /^\/api\/lab$/, 'lab:create', bodyOnly],
  ['PATCH', RegExp(`^/api/lab/${id}/status$`), 'lab:update-status', ([a], b) => [a, b?.status]],
  ['PATCH', RegExp(`^/api/lab/${id}/result$`), 'lab:save-result', withBody],
  ['POST', /^\/api\/lab\/catalog$/, 'lab:catalog-save', bodyOnly],
  ['DELETE', RegExp(`^/api/lab/catalog/${id}$`), 'lab:catalog-delete', withBody],
  ['POST', /^\/api\/medicines$/, 'medicines:create', (_, b) => [b?.name, b?.price]],
  ['PUT', RegExp(`^/api/medicines/${id}$`), 'medicines:update', ([a], b) => [a, b?.name, b?.price]],
  ['PUT', RegExp(`^/api/medicines/${id}/price$`), 'medicines:update-price', ([a], b) => [a, b?.price]],
  ['DELETE', RegExp(`^/api/medicines/${id}$`), 'medicines:delete', withBody],
  ['POST', /^\/api\/doctors$/, 'doctors:create', bodyOnly],
  ['PATCH', RegExp(`^/api/doctors/${id}$`), 'doctors:update', withBody],
  ['DELETE', RegExp(`^/api/doctors/${id}$`), 'doctors:delete', withBody],
  ['PUT', RegExp(`^/api/schedule/${id}$`), 'schedule:upsert', withBody],
  ['POST', /^\/api\/recycle-bin\/restore$/, 'recycle-bin:restore', bodyOnly],
  ['POST', /^\/api\/recycle-bin\/purge$/, 'recycle-bin:purge', bodyOnly],
];

export function matchRequest(method: string, path: string, body: Any): { name: string; args: Any[] } | null {
  const operation = method === 'POST' && /^\/api\/(pharmacy|tests)\/([\w.]+)$/.exec(path);
  if (operation) return { name: `${operation[1]}:${operation[2]}`, args: [body] };
  for (const [m, pattern, name, args] of ROUTES) {
    const found = m === method ? pattern.exec(path) : null;
    if (found) return { name, args: args(found.slice(1).map(decodeURIComponent), body) };
  }
  return null;
}
