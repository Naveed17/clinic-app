import { TEST_SYNC_LOG, TEST_TABLES } from '../database/test-token-schema';
import { writeTx, type Tx } from '../pharmacy/stock';
import { recordAuditLog } from '../utils/audit';
import {
  columnsOf, lastSeq, logState, newerOnly, readLog, rowsBy, syncLogWithCloud, syncLogWithLan, toMs, upsertRow,
  type Applied, type LogChunk, type LogPage, type LogPart, type LogState, type Row,
} from './log-sync';
import { applyIncomingChanges } from './sync.engine';

/** Sync of the test list, the test tokens and the doctors' requests (see log-sync.ts). */

type TestTable = (typeof TEST_TABLES)[number];
export type TestsChunk = LogChunk<TestTable>;

export const testsLogState = (): Promise<LogState> => logState(TEST_SYNC_LOG);

export async function readTestsChunk(since: number): Promise<LogPage> {
  const { rows, next, more } = await readLog(TEST_SYNC_LOG, TEST_TABLES, since);
  // A token always comes with its tests.
  if (rows.TestToken) {
    const items = await rowsBy('TestTokenItem', 'testTokenId', rows.TestToken.map((r) => r.id));
    rows.TestTokenItem = [...new Map([...(rows.TestTokenItem ?? []), ...items].map((r) => [r.id, r])).values()];
  }
  const patientIds = [...(rows.TestToken ?? []), ...(rows.TestRequest ?? [])].map((r) => r.patientId);
  return { rows, parents: { Patient: await rowsBy('Patient', 'id', patientIds) }, next, more };
}

type Renumbered = { id: string; date: string; oldToken: number; newToken: number };

/**
 * PCs that were offline may have used the same number on one day. The token made later gets the
 * next free one, and a time just after its last change, so that it goes back to its PC but never
 * hides a refund made there. Same rule as on the cloud server, so every PC ends with one answer.
 */
async function settleNumber(tx: Tx, row: Row, all: Row[]): Promise<Renumbered | null> {
  const [id, date, wanted] = [String(row.id), String(row.date), Number(row.tokenNumber)];
  const rows = await tx.testToken.findMany({ where: { OR: [{ id }, { date, tokenNumber: wanted }] } });
  const here = rows.find((r) => r.id === id);
  const other = rows.find((r) => r.id !== id);
  if (!other || (here && toMs(row.updatedAt) < here.updatedAt.getTime())) return null;

  const max = await tx.testToken.aggregate({ where: { date }, _max: { tokenNumber: true } });
  // Above the ones that came along too, so that only this token changes and not all after it.
  const free =
    Math.max(max._max.tokenNumber ?? 0, ...all.filter((r) => r.date === date).map((r) => Number(r.tokenNumber))) + 1;
  const later = toMs(row.createdAt) - other.createdAt.getTime() || (id > other.id ? 1 : -1);
  if (later > 0) {
    row.tokenNumber = here && here.tokenNumber !== wanted ? here.tokenNumber : free;
    row.updatedAt = toMs(row.updatedAt) + 1;
    return { id, date, oldToken: wanted, newToken: Number(row.tokenNumber) };
  }
  await tx.testToken.update({
    where: { id: other.id },
    data: { tokenNumber: free, updatedAt: new Date(other.updatedAt.getTime() + 1) },
  });
  return { id: other.id, date, oldToken: wanted, newToken: free };
}

async function saveChunk(chunk: LogChunk, peerHas?: (tx: Tx, a: Applied) => Promise<void>): Promise<Applied> {
  const patients = await newerOnly('Patient', chunk.parents?.Patient ?? []);
  if (patients.length > 0) await applyIncomingChanges({ Patient: patients }, []);

  const renumbered: Renumbered[] = [];
  const applied = await writeTx(async (tx) => {
    const before = await lastSeq(tx, TEST_SYNC_LOG);
    let changed = 0;
    for (const table of TEST_TABLES) {
      let rows = (chunk.rows?.[table] ?? []).filter((r) => r.id);
      if (rows.length === 0) continue;
      if (table === 'TestToken') {
        // First the ones known here: a new number of theirs makes room for a token that has the old one.
        const known = await tx.testToken.findMany({ where: { id: { in: rows.map((r) => String(r.id)) } }, select: { id: true } });
        const here = new Set<unknown>(known.map((t) => t.id));
        rows = [...rows.filter((r) => here.has(r.id)), ...rows.filter((r) => !here.has(r.id))];
      }
      const columns = await columnsOf(tx, table);
      for (const row of rows) {
        const moved = table === 'TestToken' ? await settleNumber(tx, row, rows) : null;
        if (moved) renumbered.push(moved);
        const orIf = table === 'TestToken' ? `excluded."tokenNumber" > "TestToken"."tokenNumber"` : undefined;
        changed += await upsertRow(tx, table, columns, row, orIf);
      }
    }
    const result: Applied = { changed, before, after: await lastSeq(tx, TEST_SYNC_LOG), corrected: renumbered.length };
    await peerHas?.(tx, result);
    return result;
  });
  for (const { id, ...details } of renumbered) {
    void recordAuditLog({ action: 'SYNC_TEST_TOKEN_RENUMBERED', entity: 'TestToken', entityId: id, details });
  }
  return { ...applied, changed: applied.changed + patients.length + renumbered.length };
}

/** Save rows another PC sent to this one. */
export const receiveTestsChunk = (chunk: TestsChunk): Promise<Applied> => saveChunk(chunk);

const tests: LogPart = {
  name: 'Test tokens',
  path: 'tests',
  prefix: 'tests:',
  log: TEST_SYNC_LOG,
  read: readTestsChunk,
  save: saveChunk,
};

export const syncTestsWithLan = (url: string, peer: LogState | undefined): Promise<{ received: number; note?: string }> =>
  syncLogWithLan(tests, url, peer);

export interface CloudTestsStatus {
  serverTime?: string;
  /** Missing on a server that does not know the test tables yet. */
  tests?: { latest: string | null };
}

export const syncTestsWithCloud = (
  status: CloudTestsStatus,
  opts: { all?: boolean } = {},
): Promise<{ sent: number; received: number; note?: string }> =>
  syncLogWithCloud(tests, { serverTime: status.serverTime, known: status.tests }, opts);
