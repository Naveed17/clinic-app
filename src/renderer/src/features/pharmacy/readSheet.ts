import { strFromU8, unzipSync } from 'fflate';

export interface SheetRow {
  /** Row number as Excel shows it. */
  line: number;
  cells: string[];
}

/** The rows that hold something, from a CSV or an .xlsx file (its first sheet). */
export async function readSheet(file: File): Promise<SheetRow[]> {
  if (file.size > 15 * 1024 * 1024) throw new Error('This file is too big.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOldExcel = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (isOldExcel) throw new Error('This is an old Excel file (.xls). Open it in Excel and save it as .xlsx.');
  const rows = isZip ? readXlsx(bytes) : readCsv(decodeText(bytes));
  return Array.from(rows, (r, i) => ({ line: i + 1, cells: (r ?? []).map((c) => c.trim()) })).filter((r) => r.cells.some(Boolean));
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function readCsv(text: string): string[][] {
  const firstLine = text.slice(0, text.search(/\r|\n|$/));
  const count = (s: string): number => firstLine.split(s).length;
  const separator = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

const byTag = (node: Document | Element, tag: string): Element[] => [...node.getElementsByTagNameNS('*', tag)];

/** Text of a cell or shared string, without the reading hints of East Asian files. */
function textOf(node: Element): string {
  return byTag(node, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('');
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const c of ref.replace(/\d+$/, '')) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

function readXlsx(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => /\.(xml|rels)$/.test(f.name) && f.originalSize < 200_000_000 });
  } catch {
    throw new Error('This Excel file could not be opened. It may be damaged or locked with a password.');
  }
  const xml = (path: string): Document | null => {
    const data = files[path];
    return data ? new DOMParser().parseFromString(strFromU8(data), 'application/xml') : null;
  };
  const book = xml('xl/workbook.xml');
  const sheet = book && byTag(book, 'sheet')[0];
  if (!sheet) throw new Error('This is not an Excel file.');
  const relId = [...sheet.attributes].find((a) => a.localName === 'id' && a.name.includes(':'))?.value;
  const rels = xml('xl/_rels/workbook.xml.rels');
  const target = rels && byTag(rels, 'Relationship').find((r) => r.getAttribute('Id') === relId)?.getAttribute('Target');
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const doc = xml(path);
  if (!doc) throw new Error('The first sheet of this Excel file could not be read.');
  const strings = xml('xl/sharedStrings.xml');
  const shared = strings ? byTag(strings, 'si').map(textOf) : [];

  const rows: string[][] = [];
  byTag(doc, 'row').forEach((row, n) => {
    const cells: string[] = [];
    byTag(row, 'c').forEach((c, i) => {
      const ref = c.getAttribute('r');
      const type = c.getAttribute('t');
      const value = byTag(c, 'v')[0]?.textContent ?? '';
      const text = type === 's' ? (shared[Number(value)] ?? '') : type === 'inlineStr' ? textOf(c) : type === 'e' ? '' : value;
      cells[ref ? columnIndex(ref) : i] = text;
    });
    rows[Number(row.getAttribute('r') ?? n + 1) - 1] = Array.from(cells, (c) => c ?? '');
  });
  return rows;
}
