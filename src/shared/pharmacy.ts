/** Types and pack / expiry rules shared by the pharmacy screens and the main process. */

/** One pack level of a product. Stock is always counted in the base unit (Tablet, Bottle…). */
export interface PackUnit {
  unit: string;
  /** Base units in one of this unit, e.g. 100 tablets in a box. */
  size: number;
}

const BASE_UNITS: Record<string, string> = {
  Tab: 'Tablet',
  Capsule: 'Capsule',
  Syrup: 'Bottle',
  Injection: 'Injection',
};

/** Smallest unit of a type, for products that do not name their own. */
export function baseUnitOf(type: string): string {
  return BASE_UNITS[type] ?? 'Piece';
}

/** The units column of a product holds its packs, and its own smallest unit as a pack of 1. */
export function writeUnits(type: string, baseUnit: string, packs: PackUnit[]): string {
  return JSON.stringify([...(baseUnit === baseUnitOf(type) ? [] : [{ unit: baseUnit, size: 1 }]), ...packs]);
}

/** The smallest unit a product names itself, if it does. */
export function ownBaseUnit(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const list = JSON.parse(raw) as PackUnit[];
    return Array.isArray(list) ? list.find((p) => p?.size === 1 && typeof p.unit === 'string')?.unit : undefined;
  } catch {
    return undefined;
  }
}
export const productBaseUnit = (type: string, raw: string | null | undefined): string => ownBaseUnit(raw) ?? baseUnitOf(type);

/** Strip and box sizes as pack levels, smallest first. A size of 1 means "no such pack". */
export function buildPacks(perStrip: number, stripsPerBox: number): PackUnit[] {
  const strip = Math.max(1, Math.round(perStrip) || 1);
  const box = strip * Math.max(1, Math.round(stripsPerBox) || 1);
  return [
    ...(strip > 1 ? [{ unit: 'Strip', size: strip }] : []),
    ...(box > strip ? [{ unit: 'Box', size: box }] : []),
  ];
}

export function parsePacks(raw: string | null | undefined): PackUnit[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as PackUnit[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => p && typeof p.unit === 'string' && Number.isInteger(p.size) && p.size > 1)
      .sort((a, b) => a.size - b.size);
  } catch {
    return [];
  }
}

/** Back to the two numbers of the product form. */
export function packSizes(packs: PackUnit[]): { perStrip: number; stripsPerBox: number } {
  const perStrip = packs.find((p) => p.unit === 'Strip')?.size ?? 1;
  const box = packs.find((p) => p.unit === 'Box')?.size ?? perStrip;
  return { perStrip, stripsPerBox: Math.max(1, Math.round(box / perStrip)) };
}

/** 235 → "2 Box 3 Strip 5 Tablet" */
export function formatStock(quantity: number, packs: PackUnit[], baseUnit: string): string {
  if (quantity <= 0 || packs.length === 0) return `${quantity} ${baseUnit}`;
  let rest = quantity;
  const parts: string[] = [];
  for (const pack of [...packs].sort((a, b) => b.size - a.size)) {
    const count = Math.floor(rest / pack.size);
    if (count > 0) parts.push(`${count} ${pack.unit}`);
    rest -= count * pack.size;
  }
  if (rest > 0) parts.push(`${rest} ${baseUnit}`);
  return parts.join(' ');
}

export const roundMoney = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
/** Price or cost of one base unit: a Rs. 100 strip of 30 needs more than two decimals. */
export const roundUnitPrice = (n: number): number => Math.round((Number(n) || 0) * 10000) / 10000;

/* ── Expiry: packs print month and year, and the medicine is good until that month ends ── */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "05/2027", "May-27", "31/05/2027", "2027-05-31" → "2027-05". Null when it is not a date. */
export function parseExpiryMonth(raw: string): string | null {
  const text = raw.trim().toLowerCase();
  let year: number | undefined;
  let month: number | undefined;
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?(?:[t ].*)?$/))) {
    year = Number(m[1]);
    month = Number(m[2]);
  } else if ((m = text.match(/^(?:\d{1,2}[-/. ])?([a-z]{3,9})[-/. ,]*(\d{4}|\d{2})$/))) {
    const name = m[1] ?? '';
    month = MONTHS.findIndex((x) => name.startsWith(x)) + 1;
    year = Number(m[2]);
  } else if ((m = text.match(/^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](\d{4}|\d{2})$/))) {
    month = Number(m[1]);
    year = Number(m[2]);
  }
  if (year === undefined || month === undefined) return null;
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || year < 2000 || year > 2090) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Last day of the "2027-05" month, at noon UTC so every time zone reads the same day. */
export function expiryDateOf(month: string): Date {
  const [y = 0, m = 0] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0, 12));
}

/** Stored for goods that never expire, because MedicineBatch.expiryDate is required. */
export const NO_EXPIRY = new Date(Date.UTC(2099, 11, 31, 12));

export function hasExpiry(date: Date): boolean {
  return date.getTime() < NO_EXPIRY.getTime();
}

/** Expired once its last day is over (local time). */
export function isExpired(date: Date, now = new Date()): boolean {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end.getTime() < now.getTime();
}

/* ── Data ── */

export interface PharmacyProduct {
  id: string;
  name: string;
  mg: number | null;
  type: string;
  genericName: string | null;
  company: string | null;
  category: string | null;
  rack: string | null;
  minStock: number;
  /** Per base unit. */
  salePrice: number;
  /** The smallest unit: what stock and prices are counted in. */
  baseUnit: string;
  packs: PackUnit[];
  isActive: boolean;
  /** Base units, expired batches included. */
  stock: number;
  /** False until something was bought or sold; opening stock may be added while false. */
  hasTrade: boolean;
}

export interface ProductInput {
  name: string;
  mg?: number | null;
  type: string;
  genericName?: string | null;
  company?: string | null;
  category?: string | null;
  rack?: string | null;
  minStock: number;
  /** Per base unit. */
  salePrice: number;
  perStrip: number;
  stripsPerBox: number;
  /** Left out: the unit of the type. */
  baseUnit?: string;
  /** Left out: strip and box, from the two sizes above. */
  packs?: PackUnit[];
  isActive: boolean;
}

/** Its products are offered these units only. None chosen: the units of their type. */
export interface PharmacyCategory {
  name: string;
  units: string[];
}
/** "Antibiotic" and "antibiotic " are one category. */
export const categoryKey = (name: string | null | undefined): string => (name ?? '').trim().toLowerCase();

export interface OpeningStockInput {
  batchNumber?: string | null;
  /** "2027-05", or null for goods without an expiry. */
  expiry: string | null;
  /** Base units. */
  quantity: number;
  /** Per base unit. */
  unitCost: number;
}

/** One file row. Empty cells are left out, and never erase what an existing product has. */
export interface ImportRow {
  line: number;
  name: string;
  mg?: number | null;
  type?: string;
  genericName?: string;
  company?: string;
  category?: string;
  rack?: string;
  minStock?: number;
  salePrice?: number;
  perStrip?: number;
  stripsPerBox?: number;
  opening?: OpeningStockInput;
}

export interface ImportResult {
  created: number;
  updated: number;
  stockAdded: number;
  /** Rows whose product was saved, but whose opening stock was not. */
  stockSkipped: Array<{ line: number; name: string; reason: string }>;
  failed: Array<{ line: number; name: string; reason: string }>;
}

export interface StockBatch {
  batchId: string;
  medicineId: string;
  name: string;
  type: string;
  baseUnit: string;
  packs: PackUnit[];
  rack: string | null;
  batchNumber: string;
  /** ISO date, null when the goods have no expiry. */
  expiryDate: string | null;
  expired: boolean;
  quantity: number;
  unitCost: number;
  salePrice: number;
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  /** > 0: the clinic owes this. < 0: paid in advance. */
  balance: number;
}

export interface SupplierInput {
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  /** Only when creating: what the clinic already owes. */
  openingBalance?: number;
}

export type LedgerKind = 'OPENING' | 'PURCHASE' | 'RETURN' | 'PAYMENT' | 'REVERSAL';

export interface LedgerEntry {
  id: string;
  kind: LedgerKind;
  amount: number;
  balanceAfter: number;
  purchaseId: string | null;
  purchaseNumber: string | null;
  method: string | null;
  reference: string | null;
  notes: string | null;
  entryAt: string;
  createdByName: string | null;
  reversed: boolean;
}

export const PAYMENT_METHODS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer' },
  { value: 'MOBILE_WALLET', label: 'Mobile wallet' },
  { value: 'CARD', label: 'Card' },
] as const;

export interface SupplierPaymentInput {
  /** Made by the screen, so pressing Save twice records one payment. */
  id: string;
  supplierId: string;
  amount: number;
  method: string;
  reference?: string | null;
  notes?: string | null;
}

export interface PurchaseLineInput {
  medicineId: string;
  batchNumber?: string | null;
  expiry: string | null;
  /** Base units in the unit the line is entered in: 1, a strip or a box. */
  unitSize: number;
  quantity: number;
  freeQuantity: number;
  /** Per entered unit, before the bill's discount and tax. */
  unitCost: number;
  /** New sale price per entered unit. 0 keeps the current price. */
  salePrice: number;
}

export interface PurchaseInput {
  /** Made by the screen, so pressing Save twice records one purchase. */
  id: string;
  supplierId: string;
  supplierBillNumber?: string | null;
  /** YYYY-MM-DD */
  purchasedOn: string;
  discount: number;
  tax: number;
  paid: number;
  method: string;
  notes?: string | null;
  lines: PurchaseLineInput[];
}

/** What was paid for a medicine the last time it was bought. */
export interface LastPurchase {
  unit: string;
  unitCost: number;
  supplierName: string;
}

export interface PurchaseReturnInput {
  id: string;
  purchaseId: string;
  reason: string;
  /** Base units per purchase item. */
  lines: Array<{ itemId: string; quantity: number }>;
}

export interface PurchaseSummary {
  id: string;
  purchaseNumber: string;
  kind: 'PURCHASE' | 'RETURN';
  supplierId: string;
  supplierName: string;
  supplierBillNumber: string | null;
  purchasedAt: string;
  total: number;
  itemCount: number;
  createdByName: string | null;
}

export interface PurchaseDetail extends PurchaseSummary {
  subtotal: number;
  discount: number;
  tax: number;
  notes: string | null;
  items: Array<{
    id: string;
    name: string;
    batchNumber: string;
    expiryDate: string | null;
    unit: string;
    unitSize: number;
    quantity: number;
    freeQuantity: number;
    baseQuantity: number;
    unitCost: number;
    lineTotal: number;
    /** What one base unit really cost, after discount, tax and free goods. */
    baseCost: number;
    /** Base units that can still go back: not returned yet and still in stock. */
    returnable: number;
  }>;
}

/** Bill totals: the same sums on the screen and when saving. */
export function purchaseTotals(
  lines: Array<{ quantity: number; unitCost: number }>,
  discount: number,
  tax: number,
): { subtotal: number; total: number } {
  const subtotal = roundMoney(lines.reduce((sum, l) => sum + roundMoney(l.quantity * l.unitCost), 0));
  return { subtotal, total: roundMoney(subtotal - discount + tax) };
}

export interface PharmacyOverview {
  today: { bills: number; net: number; profit: number; services: number; returns: number };
  month: { bills: number; net: number; profit: number };
  /** The last days, today last. */
  trend: Array<{ date: string; net: number; profit: number }>;
  /** Best selling medicines of the month by money, the best first. */
  topMedicines: Array<{ id: string; name: string; net: number }>;
  recentSales: Array<{ id: string; invoiceNumber: string; patientName: string; items: string; total: number; status: string; at: string }>;
  stockValue: number;
  supplierDues: number;
  lowStock: number;
  outOfStock: number;
  /** The worst ones only. */
  lowStockItems: Array<{ id: string; name: string; type: string; baseUnit: string; packs: PackUnit[]; stock: number; minStock: number }>;
  expiring: number;
  expired: number;
  expiringItems: Array<{
    id: string; name: string; type: string; baseUnit: string; packs: PackUnit[]; batchNumber: string; expiryDate: string | null; expired: boolean; quantity: number;
  }>;
  /** Bills made in simple Billing while the module was off, since the last stock count. */
  billsWhileOff: number;
}

/** One line of a pharmacy bill, in single units. */
export interface BillLine {
  id: string;
  name: string;
  type: 'MEDICINE' | 'SERVICE';
  unit: string;
  batchNumber: string | null;
  sold: number;
  returned: number;
  /** Of the whole line, before its share of the bill's discount. */
  lineTotal: number;
  discount: number;
}

export interface BillDetail {
  soldBy: string | null;
  lines: BillLine[];
  returns: Array<{ at: string; by: string | null; reason: string; amount: number; items: string[] }>;
}

export interface SaleReturnInput {
  /** Made by the screen, so pressing Save twice makes one return. */
  id: string;
  saleId: string;
  reason: string;
  method: string;
  /** Single units. `restock` false: it came back but cannot be sold again. */
  lines: Array<{ lineId: string; quantity: number; restock: boolean }>;
}

export interface SaleReturnResult {
  refund: number;
}

/**
 * Money for the next `quantity` units coming back: what the patient paid for them after the
 * discount. Worked out from the running total, so all parts together are exactly the line.
 */
export function returnShare(
  line: { sold: number; returned: number; lineTotal: number; discount: number },
  quantity: number,
): { gross: number; net: number } {
  const upTo = (amount: number, units: number): number => roundMoney((amount * units) / line.sold);
  const part = (amount: number): number =>
    roundMoney(upTo(amount, line.returned + quantity) - upTo(amount, line.returned));
  return { gross: part(line.lineTotal), net: part(roundMoney(line.lineTotal - line.discount)) };
}

export const COUNT_REASONS = [
  'Stock count',
  'Broken or damaged',
  'Lost',
  'Expired, thrown away',
  'Other',
] as const;

export interface StockCountInput {
  id: string;
  reason: string;
  /** Single units. `expected` is what the screen showed as in stock. */
  lines: Array<{ batchId: string; expected: number; counted: number }>;
}

export interface ReportDay {
  date: string;
  bills: number;
  /** Medicines after discount, before returns. */
  sales: number;
  returns: number;
  net: number;
  cost: number;
  profit: number;
  /** Service and lab money, less what was given back. */
  services: number;
  /** Cost of stock counted short, damaged or thrown away, less what was counted over. */
  losses: number;
}

export interface SalesReport {
  /** `noCost`: sold lines without a cost, which make the profit look too high. */
  totals: Omit<ReportDay, 'date'> & { noCost: number };
  days: ReportDay[];
  medicines: Array<{ id: string; name: string; unit: string; quantity: number; net: number; cost: number; profit: number }>;
  /** Money received less money given back. */
  payments: Array<{ method: string; amount: number }>;
  returns: Array<{ at: string; invoiceNumber: string; patientName: string; items: string; reason: string; by: string | null; amount: number }>;
  adjustments: Array<{
    id: string; at: string; name: string; unit: string; batchNumber: string; quantity: number; value: number; reason: string; by: string | null;
  }>;
}

/** What the counter sees of a product: no cost. */
export interface PosProduct {
  id: string;
  /** With the strength, "Panadol 500mg". */
  name: string;
  mg: number | null;
  type: string;
  genericName: string | null;
  company: string | null;
  category: string | null;
  rack: string | null;
  /** Per base unit. */
  salePrice: number;
  /** The smallest unit: what stock and prices are counted in. */
  baseUnit: string;
  packs: PackUnit[];
  /** Base units that may be sold: expired batches are left out. */
  stock: number;
  nextExpiry: string | null;
}

/** A lab order of the patient that is not on any bill yet. */
export interface PosServiceOrder {
  id: string;
  name: string;
  price: number;
  orderedAt: string;
}

export interface PrescriptionItem {
  prescriptionId: string;
  tokenNumber: number;
  date: string;
  patientId: string;
  patientName: string;
  patientMrNumber: string | null;
  doctorName: string;
  diagnosis: string;
  medicines: Array<{ name: string; dosage: string; duration: string; instructions: string }>;
  pharmacyStatus: 'PENDING' | 'DISPENSED';
  invoiceId: string | null;
}

export type SaleLineInput =
  | {
      type: 'MEDICINE';
      medicineId: string;
      unitSize: number;
      quantity: number;
      /** The price on the screen. Saving stops when the product's price has changed since. */
      unitPrice: number;
    }
  | { type: 'SERVICE'; name: string; labOrderId?: string | null; quantity: number; unitPrice: number };

export interface SaleInput {
  /** Made by the screen, so pressing Save twice makes one bill. */
  id: string;
  patientId: string;
  prescriptionId?: string | null;
  discount: number;
  notes?: string | null;
  lines: SaleLineInput[];
  /** Must add up to the bill exactly. */
  payments: Array<{ method: string; amount: number; reference?: string | null }>;
  /** The user has seen the shortage and sells anyway. */
  allowShort?: boolean;
}

export interface SaleShortage {
  medicineId: string;
  name: string;
  unit: string;
  available: number;
  wanted: number;
}

export type SaleResult = { ok: true; id: string; invoiceNumber: string } | { ok: false; short: SaleShortage[] };

/** Price of a pack of `size` when one base unit costs `perBase`. */
export const packPrice = (perBase: number, size: number): number => roundMoney(perBase * size);

/** Bill totals: the same sums on the screen and when saving. */
export function saleTotals(
  lines: Array<{ quantity: number; unitPrice: number }>,
  discount: number,
): { subtotal: number; total: number } {
  const subtotal = roundMoney(lines.reduce((sum, l) => sum + roundMoney(l.quantity * l.unitPrice), 0));
  return { subtotal, total: roundMoney(subtotal - discount) };
}

/** Share an amount by weight, to the paisa: the parts always add up to the whole. */
export function splitAmount(amount: number, weights: number[]): number[] {
  const all = weights.reduce((a, b) => a + b, 0);
  let weight = 0;
  let given = 0;
  return weights.map((w) => {
    weight += w;
    const upTo = all > 0 ? roundMoney((amount * weight) / all) : 0;
    const part = roundMoney(upTo - given);
    given = upTo;
    return part;
  });
}

/**
 * Tablets for "1-0-1" over "5 Days". Null when the doctor's words cannot be read safely; the
 * counter then types the quantity.
 */
export function prescribedQuantity(dosage: string, duration: string): number | null {
  const time = duration.trim().toLowerCase().match(/^(?:for )?(\d+)\s*(day|week|month)s?$/);
  if (!time) return null;
  const days = Number(time[1]) * (time[2] === 'week' ? 7 : time[2] === 'month' ? 30 : 1);
  const dose = dosage.trim().toLowerCase();
  let perDay: number | null = null;
  if (/^\d+(\s*[-+]\s*\d+){1,3}$/.test(dose)) {
    perDay = dose.split(/[-+]/).reduce((sum, n) => sum + Number(n), 0);
  } else {
    const word = dose.match(/^(\d+)?\s*(?:tabs?|tablets?|caps?|capsules?)?\.?\s*(od|bd|bid|tds|tid|qid)$/);
    const times: Record<string, number> = { od: 1, bd: 2, bid: 2, tds: 3, tid: 3, qid: 4 };
    if (word) perDay = Number(word[1] ?? 1) * (times[word[2] ?? ''] ?? 0);
  }
  const quantity = (perDay ?? 0) * days;
  return quantity > 0 && quantity <= 1000 ? quantity : null;
}

/** Every pharmacy operation: name → [input, output]. Used by the screens, IPC and the LAN API. */
export interface PharmacyOps {
  overview: [undefined, PharmacyOverview];
  'products.list': [undefined, PharmacyProduct[]];
  'products.save': [{ id?: string; input: ProductInput; opening?: OpeningStockInput | null }, { id: string }];
  'products.addOpening': [{ id: string; opening: OpeningStockInput }, { ok: true }];
  'products.import': [{ rows: ImportRow[] }, ImportResult];
  /** Also those without medicines. */
  'categories.list': [undefined, PharmacyCategory[]];
  'categories.add': [PharmacyCategory, { ok: true }];
  'categories.update': [PharmacyCategory & { from: string }, { ok: true }];
  'categories.assign': [{ name: string; add: string[]; remove: string[] }, { ok: true }];
  /** The medicines go to `moveTo`, or are left without a category. */
  'categories.remove': [{ name: string; moveTo: string | null }, { ok: true }];
  'pos.products': [undefined, PosProduct[]];
  'pos.labOrders': [{ patientId: string }, PosServiceOrder[]];
  'pos.prescriptions': [{ date: string }, PrescriptionItem[]];
  'pos.save': [SaleInput, SaleResult];
  /** Rows of the invoice list; the screen knows their type. */
  'bills.list': [{ search?: string }, unknown[]];
  'bills.get': [{ id: string }, BillDetail | null];
  'bills.return': [SaleReturnInput, SaleReturnResult];
  'stock.list': [undefined, StockBatch[]];
  'stock.count': [StockCountInput, { changed: number }];
  'reports.sales': [{ from: string; to: string }, SalesReport];
  'suppliers.list': [undefined, Supplier[]];
  'suppliers.save': [{ id?: string; input: SupplierInput }, { id: string }];
  'suppliers.remove': [{ id: string }, { ok: true }];
  'suppliers.ledger': [{ id: string }, LedgerEntry[]];
  'suppliers.pay': [SupplierPaymentInput, { ok: true }];
  'suppliers.reversePayment': [{ entryId: string; reason: string }, { ok: true }];
  'purchases.list': [undefined, PurchaseSummary[]];
  'purchases.get': [{ id: string }, PurchaseDetail];
  'purchases.last': [{ medicineId: string }, LastPurchase | null];
  'purchases.save': [PurchaseInput, { id: string; purchaseNumber: string }];
  'purchases.return': [PurchaseReturnInput, { id: string; purchaseNumber: string }];
}
export type PharmacyOp = keyof PharmacyOps;
export type PharmacyOpInput<K extends PharmacyOp> = PharmacyOps[K][0];
export type PharmacyOpOutput<K extends PharmacyOp> = PharmacyOps[K][1];

/** A product is low when it is active and at or under its limit. */
export function isLowStock(p: Pick<PharmacyProduct, 'isActive' | 'stock' | 'minStock'>): boolean {
  return p.isActive && p.stock <= p.minStock;
}
/** Days before expiry when a batch starts to show as "expiring soon". */
export const EXPIRY_WARNING_DAYS = 90;
export function expiresSoon(date: Date, now = new Date()): boolean {
  return !isExpired(date, now) && date.getTime() - now.getTime() <= EXPIRY_WARNING_DAYS * 86_400_000;
}
