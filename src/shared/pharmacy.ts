/** Types and pack / expiry rules shared by the pharmacy screens and the main process. */

/** One pack level of a product. Stock is always counted in the base unit (Tablet, Bottle…). */
export interface PackUnit {
  unit: string;
  /** Base units in one of this unit, e.g. 100 tablets in a box. */
  size: number;
  /** Its own sale price. Without one it is the price of a single unit times `size`. */
  price?: number;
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

/* ── Expiry: a day, or the month and year of the pack: then the medicine is good until that month ends ── */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function readExpiry(raw: string): { month: string; day: number | null } | null {
  const text = raw.trim().toLowerCase();
  let year: number | undefined;
  let month: number | undefined;
  let day: string | undefined;
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[t ].*)?$/))) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = m[3];
  } else if ((m = text.match(/^(?:(\d{1,2})[-/. ])?([a-z]{3,9})[-/. ,]*(\d{4}|\d{2})$/))) {
    day = m[1];
    const name = m[2] ?? '';
    month = MONTHS.findIndex((x) => name.startsWith(x)) + 1;
    year = Number(m[3]);
  } else if ((m = text.match(/^(?:(\d{1,2})[-/.])?(\d{1,2})[-/.](\d{4}|\d{2})$/))) {
    day = m[1];
    month = Number(m[2]);
    year = Number(m[3]);
  }
  if (year === undefined || month === undefined) return null;
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || year < 2000 || year > 2090) return null;
  return { month: `${year}-${String(month).padStart(2, '0')}`, day: day === undefined ? null : Number(day) };
}

/** "05/2027", "May-27", "31/05/2027", "2027-05-31" → "2027-05". Null when it is not a date. */
export const parseExpiryMonth = (raw: string): string | null => readExpiry(raw)?.month ?? null;

/** "22/05/2027" → "2027-05-22", and "05/2027" → "2027-05-31", the last day of the month. */
export function parseExpiryDate(raw: string): string | null {
  const read = readExpiry(raw);
  if (!read) return null;
  const last = expiryDateOf(read.month).getUTCDate();
  const day = read.day ?? last;
  return day >= 1 && day <= last ? `${read.month}-${String(day).padStart(2, '0')}` : null;
}

/** "2027-05-22", or the last day of "2027-05", at noon UTC so every time zone reads the same day. */
export function expiryDateOf(date: string): Date {
  const [y = 0, m = 0, d] = date.split('-').map(Number);
  return new Date(d === undefined ? Date.UTC(y, m, 0, 12) : Date.UTC(y, m - 1, d, 12));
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
  barcode: string | null;
  /** Written in the register of controlled medicines. */
  controlled: boolean;
  minStock: number;
  /** Per base unit. */
  salePrice: number;
  /** Per base unit vendor tax (defaults to 0). */
  unitTax?: number;
  /** The smallest unit: what stock and prices are counted in. */
  baseUnit: string;
  packs: PackUnit[];
  isActive: boolean;
  /** Base units, expired batches included. */
  stock: number;
  /** False until something was bought or sold; opening stock may be added while false. */
  hasTrade: boolean;
  /** True if any stock movement, purchase item, or sale line exists for this product. */
  hasHistory?: boolean;
}

/** The last digit of a product number is worked out from the others. */
function hasCheckDigit(digits: string): boolean {
  const sum = [...digits].reverse().reduce((total, d, i) => total + Number(d) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

/**
 * A barcode as it is kept and compared. The square codes on medicine boxes also hold the batch and
 * the expiry, so only the product number is taken: it is the same on every box.
 */
export function cleanBarcode(text: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  const code = String(text ?? '').replace(/[\s\u0000-\u001f]/g, '').replace(/^\][A-Za-z]\d/, '');
  const square = /^(?:\(01\)|01)(\d{14})/.exec(code)?.[1];
  const product = square && hasCheckDigit(square) ? square : code;
  // The same number is written with 13 digits under the bars.
  return (/^0\d{13}$/.test(product) ? product.slice(1) : product).toUpperCase();
}

export interface ProductInput {
  name: string;
  mg?: number | null;
  type: string;
  genericName?: string | null;
  company?: string | null;
  category?: string | null;
  rack?: string | null;
  /** Left out: it stays as it is. */
  barcode?: string | null;
  /** Left out: it stays as it is. */
  controlled?: boolean;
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

/** Units that usually hold several of a smaller one. */
export const PACK_UNITS = ['Strip', 'Roll', 'Bag', 'Pack', 'Box', 'Carton'];
/** The units every clinic has. Smallest first: the first one a category has is offered as the smallest unit of its products. */
export const UNITS = ['Tablet', 'Capsule', 'Piece', 'Bottle', 'Injection', 'Vial', 'Ampoule', 'Tube', 'Sachet', ...PACK_UNITS];
export const sameUnit = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Its products are offered these units only. None chosen: the units of their type. */
export interface PharmacyCategory {
  name: string;
  units: string[];
  /** Gloves, syringes and other goods that are no medicine. Left out when saving: it stays as it is. */
  surgical?: boolean;
}
/** "Antibiotic" and "antibiotic " are one category. */
export const categoryKey = (name: string | null | undefined): string => (name ?? '').trim().toLowerCase();

export interface OpeningStockInput {
  batchNumber?: string | null;
  /** "2027-05-22", or "2027-05" for the whole month; null for goods without an expiry. */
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
  barcode?: string;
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
  /** Per base unit vendor tax (optional, defaults to 0). */
  unitTax?: number;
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
    unitTax?: number;
    lineTotal: number;
    /** What was paid for one base unit, after discount, tax and free goods. */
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

/** The unit of the line that holds the tax of a bill. */
export const TAX_UNIT = 'TAX';

export function requireTaxRate(value: unknown): number {
  const rate = Number(value);
  if (!(rate >= 0 && rate <= 100)) throw new Error('The tax must be between 0 and 100 percent.');
  return Math.round(rate * 100) / 100;
}

/**
 * Tax of a bill and what of it was given back. `net`: money of the items, after discount.
 * `paid`: what the patient paid for the tax, which brings the bill to whole rupees.
 */
export interface BillTax {
  net: number;
  tax: number;
  paid: number;
  netBack: number;
  taxBack: number;
  paidBack: number;
}

/**
 * Part of the bill's tax that belongs to what came back, with `returned` counting this return too.
 * Undefined when the bill does not say the tax of each line: it is from before that was kept.
 */
export function returnedTaxShare(lines: Array<{ sold: number; returned: number; tax?: number | null }>): number | undefined {
  let all = 0;
  let back = 0;
  for (const l of lines) {
    if (l.tax === null || l.tax === undefined) return undefined;
    all += l.tax;
    back += (l.tax * l.returned) / l.sold;
  }
  return all > 0 ? back / all : undefined;
}

/**
 * Tax that goes back with `refund` of the items: `taxShare` of it, or by the money of the items
 * when that is not known. Worked out from the running total, so all returns together give back
 * exactly the tax of the bill.
 */
export function returnTax(bill: BillTax, refund: number, taxShare?: number): { tax: number; paid: number } {
  if (taxShare === undefined && bill.net <= 0) return { tax: 0, paid: 0 };
  // Bills from before whole rupees are given back to the paisa.
  const round = Number.isInteger(bill.paid) ? Math.round : roundMoney;
  const share = taxShare ?? (bill.netBack + refund) / bill.net;
  return {
    tax: Math.max(0, roundMoney(roundMoney(bill.tax * share) - bill.taxBack)),
    paid: Math.max(0, roundMoney(round(bill.paid * share) - bill.paidBack)),
  };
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
  /** Item tax of the whole line. Null on a bill from before it was kept. */
  tax?: number | null;
}

export interface BillDetail {
  soldBy: string | null;
  lines: BillLine[];
  tax: BillTax;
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
  // Bills from before whole rupees are given back to the paisa.
  const round = Number.isInteger(line.lineTotal) && Number.isInteger(line.discount) ? Math.round : roundMoney;
  const upTo = (amount: number, units: number): number => round((amount * units) / line.sold);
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
  /** Sales tax, less what was given back. In none of the other figures. */
  tax: number;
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

/** The sales tax of a period, newest first. Lines of a return are below zero. */
export interface TaxReport {
  collected: number;
  givenBack: number;
  due: number;
  /** Money of the items the tax was on, after discount and returns. */
  net: number;
  rows: Array<{
    id: string; at: string; returned: boolean; invoiceNumber: string; patientName: string; net: number;
    /** Percent, null when the bill does not say it. */
    rate: number | null;
    tax: number;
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
  barcode: string | null;
  /** Sold only with the name of the doctor who prescribed it. */
  controlled: boolean;
  /** Per base unit. */
  salePrice: number;
  /** Per base unit vendor tax of the batch that is sold first. */
  unitTax?: number;
  /** The batches in the order they are sold, each with its own tax. Missing from an older main PC. */
  taxBatches?: TaxBatch[];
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
  /** The percent on the screen. Saving stops when the admin has changed it since. */
  taxRate?: number;
  /** The item tax on the screen. Saving stops when it has changed since. */
  itemTax?: number;
  notes?: string | null;
  /** Who prescribed the controlled medicines of the bill. */
  doctor?: string | null;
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
/** Sale price of the unit with this size: the one set for the pack, or the one that follows from a single unit. */
export function unitPriceOf(product: { salePrice: number; packs: PackUnit[] }, size: number): number {
  const own = Number(product.packs.find((p) => p.size === size)?.price);
  return own > 0 ? roundMoney(own) : packPrice(product.salePrice, size);
}

/** A bill has no paisa: every line of it is in whole rupees, and never free by rounding. */
export function lineAmount(quantity: number, unitPrice: number): number {
  const exact = roundMoney(quantity * unitPrice);
  return exact > 0 ? Math.max(1, Math.round(exact)) : 0;
}

/** Bill totals: the same sums on the screen and when saving. The tax is exact, what is paid is in whole rupees. */
export function saleTotals(
  lines: Array<{ quantity: number; unitPrice: number }>,
  discount: number,
  taxRate = 0,
): { subtotal: number; tax: number; total: number } {
  const subtotal = lines.reduce((sum, l) => sum + lineAmount(l.quantity, l.unitPrice), 0);
  const tax = roundMoney((Math.max(0, subtotal - discount) * taxRate) / 100);
  return { subtotal, tax, total: Math.round(roundMoney(subtotal - discount + tax)) };
}

/** Base units of a batch on the shelf, and the tax on each of them. */
export interface TaxBatch {
  quantity: number;
  unitTax: number;
}

/**
 * Item tax of every line: the same sums on the screen and when saving. The batches are used up in
 * the order they are sold, over all lines of the bill, and each has its own tax. What the shelf
 * does not cover is taken from the last batch.
 */
export function itemTaxes(
  lines: Array<{ medicineId: string | null; baseQuantity: number }>,
  batchesOf: (medicineId: string) => TaxBatch[],
): number[] {
  const shelves = new Map<string, TaxBatch[]>();
  return lines.map(({ medicineId, baseQuantity }) => {
    if (!medicineId || !(baseQuantity > 0)) return 0;
    const shelf = shelves.get(medicineId) ?? batchesOf(medicineId).map((b) => ({ ...b }));
    shelves.set(medicineId, shelf);
    let rest = baseQuantity;
    let tax = 0;
    for (const b of shelf) {
      const take = Math.min(rest, Math.max(0, b.quantity));
      tax += take * b.unitTax;
      b.quantity -= take;
      rest -= take;
    }
    return roundMoney(tax + rest * (shelf.at(-1)?.unitTax ?? 0));
  });
}

/** Share whole rupees by weight: the parts are whole too and always add up to the amount. */
export function splitAmount(amount: number, weights: number[]): number[] {
  const all = weights.reduce((a, b) => a + b, 0);
  let weight = 0;
  let given = 0;
  return weights.map((w) => {
    weight += w;
    const upTo = all > 0 ? Math.round((amount * weight) / all) : 0;
    const part = upTo - given;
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
/** The cash of one person on one day. */
export interface CashPerson {
  /** Empty when it was not recorded who took the money. */
  userId: string;
  name: string;
  /** Cash of the POS bills. */
  sales: number;
  /** Consultation fees and old balances. */
  fees: number;
  /** Fees of the test tokens, such as an ECG. */
  tests: number;
  /** Given back to patients. */
  returns: number;
  /** Paid to suppliers. */
  suppliers: number;
  /** Card, bank and wallet: not in the drawer. */
  notCash: number;
  opening: number;
  /** Null until the cash was counted. */
  counted: number | null;
  note: string;
  countedAt: string | null;
  countedBy: string | null;
  /** What should be in the drawer. */
  expected: number;
}
export interface CashDay {
  people: CashPerson[];
}

export interface ControlledMedicine {
  id: string;
  name: string;
  unit: string;
  /** Left before and after the period, in single units. */
  opening: number;
  closing: number;
  /** The oldest first. */
  rows: Array<{
    id: string;
    at: string;
    /** "Received", "Sold"… */
    what: string;
    /** Patient or supplier, or the reason of a correction. */
    who: string;
    contact: string;
    bill: string;
    doctor: string;
    batchNumber: string;
    expiryDate: string | null;
    /** Minus when it went out. */
    quantity: number;
    balance: number;
    by: string | null;
  }>;
}
export interface ControlledRegister {
  licence: string;
  medicines: ControlledMedicine[];
}

export interface PharmacyOps {
  overview: [undefined, PharmacyOverview];
  'products.list': [undefined, PharmacyProduct[]];
  'products.save': [{ id?: string; input: ProductInput; opening?: OpeningStockInput | null }, { id: string }];
  'products.addOpening': [{ id: string; opening: OpeningStockInput }, { ok: true }];
  'products.import': [{ rows: ImportRow[] }, ImportResult];
  'products.remove': [{ id: string }, { ok: true }];
  /** Also those without medicines. */
  'categories.list': [undefined, PharmacyCategory[]];
  'categories.add': [PharmacyCategory, { ok: true }];
  'categories.update': [PharmacyCategory & { from: string }, { ok: true }];
  'categories.assign': [{ name: string; add: string[]; remove: string[] }, { ok: true }];
  /** The medicines go to `moveTo`, or are left without a category. */
  'categories.remove': [{ name: string; moveTo: string | null }, { ok: true }];
  /** A unit the clinic added itself, in every category and product that has it. */
  'units.rename': [{ from: string; to: string }, { ok: true }];
  'units.remove': [{ name: string }, { ok: true }];
  /** Percent added to every new bill, 0 for none. */
  'tax.get': [undefined, number];
  'tax.save': [{ rate: number }, { ok: true }];
  /** Number of the drug sale licence, printed on the bills. */
  'licence.get': [undefined, string];
  'licence.save': [{ number: string }, { ok: true }];
  /** What a reset of the pharmacy sales would take away. */
  'sales.resetInfo': [undefined, SaleResetInfo];
  /** Backup first, then every pharmacy bill goes. The numbers are the ones the admin saw. */
  'sales.reset': [{ word: string; bills: number; total: number }, { bills: number; total: number; backup: string }];
  /** What a reset of the stock would take away. */
  'stock.resetInfo': [undefined, StockResetInfo];
  /** Backup first, then every batch goes to 0. The numbers are the ones the admin saw. */
  'stock.reset': [StockResetInput, { batches: number; value: number; purchases: number; backup: string }];
  'cash.day': [{ date: string }, CashDay];
  'cash.save': [{ date: string; userId: string; opening: number; counted: number | null; note?: string }, { ok: true }];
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
  'reports.controlled': [{ from: string; to: string }, ControlledRegister];
  'reports.tax': [{ from: string; to: string }, TaxReport];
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

// ── Reset of the sales ──

/** The admin types this to confirm. */
export const SALE_RESET_WORD = 'RESET';

export interface SaleResetInfo {
  bills: number;
  /** Money of what goes, less what was given back. */
  total: number;
  /** Of these bills, the ones that stay with their lab tests only. */
  labBills: number;
  /** Of these bills, the ones made in the simple Billing. They go completely. */
  oldBills: number;
  last: { at: string; by: string; bills: number; backup: string } | null;
}

// ── Reset of the stock ──

/** Not the word of the sale reset, so that one is not started for the other. */
export const STOCK_RESET_WORD = 'RESET STOCK';

export interface StockResetInfo {
  /** Batches that are not at 0. */
  batches: number;
  /** What they cost, like on the Stock page. */
  value: number;
  /** Bills of Stock In, with the goods sent back. */
  purchases: number;
  /** What the clinic owes all suppliers together. */
  owed: number;
  last: { at: string; by: string; batches: number; backup: string } | null;
}

export interface StockResetInput {
  word: string;
  batches: number;
  value: number;
  /** Also take away the bills of Stock In and the accounts of the suppliers: what the admin saw of them. */
  purchases?: { count: number; owed: number };
}
