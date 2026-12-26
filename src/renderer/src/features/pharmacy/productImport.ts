import { DEFAULT_MEDICINE_TYPE, MEDICINE_TYPES, medicineTypeUsesMg } from '@shared/medicineTypes';
import { cleanBarcode, isExpired, expiryDateOf, parseExpiryMonth, roundUnitPrice, type ImportRow } from '@shared/pharmacy';
import type { SheetRow } from './readSheet';

export type ImportField =
  | 'name' | 'mg' | 'type' | 'genericName' | 'company' | 'category' | 'rack'
  | 'perStrip' | 'stripsPerBox' | 'salePrice' | 'costPrice' | 'minStock'
  | 'quantity' | 'batchNumber' | 'expiry' | 'barcode';

/** Label in the template, and other headings that mean the same. */
export const IMPORT_FIELDS: Array<{ key: ImportField; label: string; also: string[] }> = [
  { key: 'name', label: 'Medicine Name', also: ['name', 'medicine', 'product', 'productname', 'item', 'itemname', 'brand', 'brandname', 'description'] },
  { key: 'mg', label: 'Strength (mg)', also: ['mg', 'strength', 'strengthmg', 'dose', 'potency'] },
  { key: 'type', label: 'Type', also: ['form', 'dosageform'] },
  { key: 'genericName', label: 'Generic Name', also: ['generic', 'formula', 'salt', 'composition'] },
  { key: 'company', label: 'Company', also: ['manufacturer', 'mfg', 'companyname'] },
  { key: 'category', label: 'Category', also: ['group'] },
  { key: 'rack', label: 'Rack', also: ['racknumber', 'rackno', 'shelf', 'location'] },
  { key: 'perStrip', label: 'Units per Strip', also: ['unitsperstrip', 'tabletsperstrip', 'perstrip', 'stripsize'] },
  { key: 'stripsPerBox', label: 'Strips per Box', also: ['stripsperpack', 'stripsinbox'] },
  { key: 'salePrice', label: 'Sale Price', also: ['price', 'retail', 'retailprice', 'mrp', 'tp', 'saleprice', 'sellingprice'] },
  { key: 'costPrice', label: 'Cost Price', also: ['cost', 'purchaseprice', 'purchaserate', 'buyingprice'] },
  { key: 'minStock', label: 'Low Stock Limit', also: ['minstock', 'reorderlevel', 'minimumstock', 'lowstock'] },
  { key: 'quantity', label: 'Stock Quantity', also: ['quantity', 'qty', 'stock', 'openingstock', 'currentstock', 'balance'] },
  { key: 'batchNumber', label: 'Batch Number', also: ['batch', 'batchno', 'lot', 'lotno'] },
  { key: 'expiry', label: 'Expiry', also: ['expirydate', 'exp', 'expdate', 'expiredate'] },
  { key: 'barcode', label: 'Barcode', also: ['barcodeno', 'barcodenumber', 'ean', 'ean13', 'upc', 'gtin'] },
];

export type ColumnMap = Partial<Record<ImportField, number>>;
export type FileUnit = 'base' | 'strip' | 'box';

const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function guessColumns(header: string[]): ColumnMap {
  const map: ColumnMap = {};
  const used = new Set<number>();
  for (const f of IMPORT_FIELDS) {
    const names = [plain(f.label), ...f.also];
    const index = header.findIndex((h, i) => !used.has(i) && names.includes(plain(h)));
    if (index >= 0) {
      map[f.key] = index;
      used.add(index);
    }
  }
  return map;
}

const TYPE_WORDS: Array<[RegExp, (typeof MEDICINE_TYPES)[number]]> = [
  [/^tab/, 'Tab'],
  [/^cap/, 'Capsule'],
  [/^(syp|syr|susp|bottle)/, 'Syrup'],
  [/^(inj|amp|vial)/, 'Injection'],
];

function readType(text: string): string | null {
  const exact = MEDICINE_TYPES.find((t) => t.toLowerCase() === text.toLowerCase());
  return exact ?? TYPE_WORDS.find(([re]) => re.test(text.toLowerCase()))?.[1] ?? null;
}

/** Excel stores a date as the number of days since 1900. */
function readExpiry(text: string): string | null {
  const serial = Number(text);
  if (Number.isFinite(serial) && serial > 36_500 && serial < 73_000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 7);
  }
  return parseExpiryMonth(text);
}

/** Excel shortens a long number to "8.964E+12": digits it left out cannot be found again. */
function readBarcode(text: string): string | null {
  const short = /^\d(?:\.(\d+))?e\+?\d+$/i.exec(text);
  if (!short) return cleanBarcode(text);
  return (short[1] ?? '').length < 9 ? null : String(Number(text));
}

export interface ReadRow {
  line: number;
  name: string;
  row?: ImportRow;
  problems: string[];
}

export function readRows(
  body: SheetRow[],
  columns: ColumnMap,
  priceUnit: FileUnit,
  quantityUnit: FileUnit,
): ReadRow[] {
  const seen = new Map<string, number>();
  return body.map(({ line, cells }) => {
    const problems: string[] = [];
    const cell = (key: ImportField): string => {
      const index = columns[key];
      return index === undefined ? '' : (cells[index] ?? '').trim();
    };
    const number = (key: ImportField, label: string, whole: boolean, min = 0): number | undefined => {
      const text = cell(key).replace(/^rs\.?\s*/i, '').replace(/,/g, '');
      if (!text) return undefined;
      const n = key === 'mg' ? parseFloat(text) : Number(text);
      if (!Number.isFinite(n) || n < min || (whole && !Number.isInteger(n))) {
        problems.push(`${label} "${cell(key)}" is not valid`);
        return undefined;
      }
      return n;
    };

    const name = cell('name');
    if (!name) problems.push('No medicine name');
    const typeText = cell('type');
    const type = typeText ? readType(typeText) : null;
    if (typeText && !type) problems.push(`Type "${typeText}" is not known (use ${MEDICINE_TYPES.join(', ')})`);
    const mg = number('mg', 'Strength', true, 1);
    const perStrip = number('perStrip', 'Units per strip', true, 1);
    const stripsPerBox = number('stripsPerBox', 'Strips per box', true, 1);
    const minStock = number('minStock', 'Low stock limit', true);
    const salePrice = number('salePrice', 'Sale price', false);
    const costPrice = number('costPrice', 'Cost price', false);
    const quantity = number('quantity', 'Stock quantity', true);

    const barcode = readBarcode(cell('barcode'));
    if (barcode === null) problems.push(`Barcode "${cell('barcode')}" is cut short (make the column Text in Excel)`);

    // Without the pack size a strip price would be taken for the price of one tablet.
    const packed = ['Tab', 'Capsule'].includes(type ?? DEFAULT_MEDICINE_TYPE);
    const needs = (unit: FileUnit, used: unknown): boolean =>
      packed && Boolean(used) && ((unit !== 'base' && perStrip === undefined) || (unit === 'box' && stripsPerBox === undefined));
    if (needs(priceUnit, salePrice ?? costPrice) || needs(quantityUnit, quantity)) {
      problems.push('Units per strip (and strips per box) are needed');
    }
    const sizeOf = (unit: FileUnit): number =>
      unit === 'base' ? 1 : (perStrip ?? 1) * (unit === 'box' ? (stripsPerBox ?? 1) : 1);
    const row: ImportRow = {
      line,
      name,
      ...(type ? { type } : {}),
      ...(mg !== undefined && medicineTypeUsesMg(type ?? DEFAULT_MEDICINE_TYPE) ? { mg } : {}),
      ...(cell('genericName') ? { genericName: cell('genericName') } : {}),
      ...(cell('company') ? { company: cell('company') } : {}),
      ...(cell('category') ? { category: cell('category') } : {}),
      ...(cell('rack') ? { rack: cell('rack') } : {}),
      ...(barcode ? { barcode } : {}),
      ...(minStock !== undefined ? { minStock } : {}),
      ...(perStrip !== undefined ? { perStrip } : {}),
      ...(stripsPerBox !== undefined ? { stripsPerBox } : {}),
      ...(salePrice !== undefined ? { salePrice: roundUnitPrice(salePrice / sizeOf(priceUnit)) } : {}),
    };

    if (quantity) {
      const text = cell('expiry');
      const none = /^(none|no expiry|n\/?a|-)$/i.test(text);
      const expiry = none ? null : readExpiry(text);
      if (!text) problems.push('Stock needs an expiry (write "None" if it has none)');
      else if (!none && !expiry) problems.push(`Expiry "${text}" is not valid (use MM/YYYY)`);
      else if (expiry && isExpired(expiryDateOf(expiry))) problems.push('This stock is already expired');
      if (!costPrice) problems.push('Stock needs a cost price');
      row.opening = {
        batchNumber: cell('batchNumber') || null,
        expiry,
        quantity: quantity * sizeOf(quantityUnit),
        unitCost: roundUnitPrice((costPrice ?? 0) / sizeOf(priceUnit)),
      };
    }

    // One medicine may take several rows, one per batch. The same row twice is a mistake.
    const batch = row.opening ? `${row.opening.batchNumber ?? ''}|${row.opening.expiry ?? ''}` : '';
    const key = `${name.toLowerCase()}|${row.mg ?? ''}|${batch.toLowerCase()}`;
    const before = seen.get(key);
    if (name && before) problems.push(`Same as row ${before}`);
    else seen.set(key, line);
    return problems.length ? { line, name, problems } : { line, name, row, problems };
  });
}

export function templateCsv(): string {
  const rows = [
    IMPORT_FIELDS.map((f) => f.label),
    ['Panadol', '500', 'Tab', 'Paracetamol', 'GSK', 'Painkiller', 'A1', '10', '20', '3', '2.5', '100', '400', 'PN123', '05/2028', '8964000112233'],
    ['Brufen Syrup', '', 'Syrup', 'Ibuprofen', 'Abbott', 'Painkiller', 'B2', '1', '1', '120', '95', '10', '24', 'BR77', '11/2027', ''],
  ];
  return `\uFEFF${rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n')}`;
}
