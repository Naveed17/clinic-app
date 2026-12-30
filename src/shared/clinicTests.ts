import { roundMoney } from './tokenFee';

/**
 * Tests a clinic does itself without a laboratory, such as an ECG or an ultrasound. The admin keeps
 * a short list with prices; the desk takes the fee and gives a test token. Neither the lab queue
 * nor a doctor's token is involved, so an outside patient needs no doctor of the clinic.
 */

export interface ClinicTest {
  id: string;
  name: string;
  price: number;
  isActive: boolean;
}

/** OUTSIDE: written by a doctor who does not work here, or wanted by the patient. */
export type TestSource = 'OUTSIDE' | 'CLINIC';

export interface TestTokenRow {
  id: string;
  tokenNumber: number;
  /** YYYY-MM-DD */
  date: string;
  status: 'ACTIVE' | 'CANCELLED';
  patient: { name: string; mrNumber: string; phone: string | null; gender: string | null; age: string | null };
  source: TestSource;
  /** The clinic's doctor, or the name written for the outside one. */
  doctorName: string | null;
  items: Array<{ name: string; price: number }>;
  subtotal: number;
  discount: number;
  /** What the patient paid. The fee is always taken before the token is given. */
  total: number;
  refunded: number;
  method: string;
  cancelledReason: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface TestTokenInput {
  /** Made by the screen, so pressing Save twice gives one token. */
  id: string;
  patientId: string;
  testIds: string[];
  source: TestSource;
  doctorId?: string | null;
  outsideDoctor?: string | null;
  discount: number;
  /** The total on the screen: refused when a price was changed in the meantime. */
  total: number;
  method: string;
}

/** A test a doctor asked for: the desk takes the fee, and the token settles it. */
export interface TestRequest {
  id: string;
  testId: string;
  name: string;
  status: 'PENDING' | 'DONE' | 'REMOVED';
  /** Number of the token it was paid with. */
  tokenNumber: number | null;
  doctorId: string;
  createdAt: string;
}

/** What one doctor asked for one patient and is not paid yet. */
export interface DueTests {
  patient: { id: string; name: string; mrNumber: string; phone: string | null };
  doctorId: string;
  doctorName: string;
  sentAt: string;
  /** Price of today. Null: the admin has turned the test off. */
  items: Array<{ id: string; testId: string; name: string; price: number | null }>;
}

/** An unpaid request leaves the desk's list after this. */
export const TEST_REQUEST_DAYS = 7;

/** The test tokens of a period. Money given back is counted on the day of its token. */
export interface TestsReport {
  dateFrom: string;
  dateTo: string;
  /** The newest first. */
  rows: TestTokenRow[];
  /** Fees of the list, before discount. Cancelled tokens are left out of all figures but `cancelled`. */
  billed: number;
  discount: number;
  refunded: number;
  /** What stays with the clinic. */
  received: number;
  count: number;
  outside: number;
  cancelled: number;
  /** How often each test was done, with its fees before discount and refunds. */
  byTest: Array<{ name: string; count: number; billed: number }>;
}

/** Every operation with its input and output. */
export interface TestOperations {
  'list.get': { in: undefined; out: ClinicTest[] };
  'list.save': { in: { id?: string; name: string; price: number; isActive: boolean }; out: ClinicTest };
  'tokens.list': { in: { date: string }; out: TestTokenRow[] };
  /** With `doctorId` only what this doctor of the clinic asked for. */
  'report.get': { in: { dateFrom: string; dateTo: string; doctorId?: string }; out: TestsReport };
  'tokens.create': { in: TestTokenInput; out: TestTokenRow };
  'tokens.refund': { in: { id: string; amount: number; reason: string; method: string }; out: TestTokenRow };
  /** Gives back what is still held of the fee. */
  'tokens.cancel': { in: { id: string; reason: string; method: string }; out: TestTokenRow };
  'requests.create': { in: { patientId: string; testIds: string[] }; out: DueTests };
  'requests.forPatient': { in: { patientId: string }; out: TestRequest[] };
  'requests.due': { in: undefined; out: DueTests[] };
  'requests.remove': { in: { ids: string[] }; out: { removed: number; text: string } };
}
export type TestOp = keyof TestOperations;
export type TestOpInput<K extends TestOp> = TestOperations[K]['in'];
export type TestOpOutput<K extends TestOp> = TestOperations[K]['out'];

/** The T keeps it apart from the numbers of the doctors' tokens. */
export const testTokenNumber = (n: number): string => `T-${String(n).padStart(3, '0')}`;

export function summarizeTests(rows: TestTokenRow[]): Omit<TestsReport, 'dateFrom' | 'dateTo' | 'rows'> {
  const done = rows.filter((t) => t.status === 'ACTIVE');
  const sum = (of: (t: TestTokenRow) => number): number => roundMoney(done.reduce((total, t) => total + of(t), 0));
  const byTest = new Map<string, { name: string; count: number; billed: number }>();
  for (const item of done.flatMap((t) => t.items)) {
    const test = byTest.get(item.name) ?? { name: item.name, count: 0, billed: 0 };
    test.count += 1;
    test.billed = roundMoney(test.billed + item.price);
    byTest.set(item.name, test);
  }
  return {
    billed: sum((t) => t.subtotal),
    discount: sum((t) => t.discount),
    refunded: sum((t) => t.refunded),
    received: sum(testFeeHeld),
    count: done.length,
    outside: done.filter((t) => t.source === 'OUTSIDE').length,
    cancelled: rows.length - done.length,
    byTest: [...byTest.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** Money of the fee that is still with the clinic. */
export const testFeeHeld = (t: { total: number; refunded: number }): number => roundMoney(Math.max(0, t.total - t.refunded));
