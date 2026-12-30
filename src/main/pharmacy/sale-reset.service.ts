import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import AdmZip from 'adm-zip';
import { app } from 'electron';
import { SALE_RESET_WORD, roundMoney, type SaleResetInfo } from '../../shared/pharmacy';
import { writeDatabaseZip } from '../backup/backup-zip';
import { allowSlowQueries, getPrisma } from '../database/client';
import { noteSaleReset } from '../database/sale-reset-note';
import type { ActorContext } from '../utils/audit';
import { settleBill } from './bills.service';
import { CASH_ID } from './cash.service';
import { readJson, writeRow } from './clinic-rows';
import { REAL, writeTx, type Tx } from './stock';
import { keepStockReset } from './stock-reset.service';

/**
 * Takes every pharmacy bill away and puts what was sold back into the stock.
 *
 * The pharmacy rows are emptied, not deleted: a deleted row would come back from the next PC or
 * from the cloud, while an emptied one travels like any other change, also to the phone app. Its
 * time becomes 1970, so it is in no report. The invoices themselves are really deleted; every PC
 * does that on its own as soon as the emptied bill arrives (finishSaleReset).
 */
export const SALE_RESET_ID = 'setting:saleReset';

interface LastReset {
  at: string;
  by: string;
  bills: number;
  total: number;
  backup: string;
}

type Reader = Pick<PrismaClient, '$queryRawUnsafe'>;
type Counted = number | bigint | null;

/** Refuses when there is nothing to reset, or not what the admin was shown. */
async function checkedSales(db: Reader, shown: { bills: number; total: number }): Promise<{ bills: number; total: number }> {
  const { bills, total } = await countSales(db);
  if (bills === 0) throw new Error('There are no bills to reset.');
  if (bills !== shown.bills || Math.abs(total - shown.total) > 0.004) {
    throw new Error('The sales have changed since you opened this window. Nothing was deleted. Please check the numbers again.');
  }
  return { bills, total };
}

/** Changes with every bill and every return. */
export async function fingerprint(db: Reader): Promise<string> {
  const rows = await db.$queryRawUnsafe<Array<Record<string, Counted>>>(
    `SELECT (SELECT COUNT(*) FROM "PharmacySale") AS a, (SELECT MAX("updatedAt") FROM "PharmacySale") AS b,
            (SELECT COUNT(*) FROM "PharmacySaleLine") AS c, (SELECT MAX("updatedAt") FROM "PharmacySaleLine") AS d,
            (SELECT ROUND(TOTAL("lineTotal"), 2) FROM "PharmacySaleLine") AS e, (SELECT COUNT(*) FROM "Payment") AS f,
            (SELECT TOTAL("quantity") FROM "PharmacyStockMovement") AS g, (SELECT COUNT(*) FROM "Invoice") AS h,
            (SELECT ROUND(TOTAL("amountPaid"), 2) FROM "Invoice") AS i`,
  );
  return Object.values(rows[0] ?? {}).map(Number).join(' ');
}

/** Bills with a lab test that was not given back. Their lab money stays. */
async function billsWithLab(db: Reader): Promise<string[]> {
  const rows = await db.$queryRawUnsafe<Array<{ saleId: string }>>(
    `SELECT "saleId" FROM "PharmacySaleLine" WHERE "labOrderId" IS NOT NULL AND "createdAt" > ${REAL}
      GROUP BY "saleId" HAVING SUM(CASE "kind" WHEN 'RETURN' THEN -"baseQuantity" ELSE "baseQuantity" END) > 0`,
  );
  return rows.map((r) => r.saleId);
}

/** What stays on a bill; the parameter is the list of billsWithLab as JSON. */
const STAYS = `("labOrderId" IS NOT NULL AND "saleId" IN (SELECT value FROM json_each(?)))`;

/** Bills of the simple Billing: from before the module, or made while it was off. Those in the recycle bin stay there. */
const OLD_BILLS = `(SELECT "id" FROM "Invoice" WHERE "isDeleted" = 0 AND "id" NOT IN (SELECT "id" FROM "PharmacySale"))`;

async function countSales(db: Reader): Promise<Omit<SaleResetInfo, 'last'>> {
  const lab = JSON.stringify(await billsWithLab(db));
  const [row] = await db.$queryRawUnsafe<Array<Record<'bills' | 'total' | 'labBills', Counted>>>(
    `SELECT COUNT(DISTINCT "saleId") AS bills,
            TOTAL((CASE "kind" WHEN 'RETURN' THEN -1 ELSE 1 END) * ("lineTotal" - "discount")) AS total,
            COUNT(DISTINCT CASE WHEN "saleId" IN (SELECT value FROM json_each(?)) THEN "saleId" END) AS labBills
       FROM "PharmacySaleLine" WHERE "createdAt" > ${REAL} AND NOT ${STAYS}`,
    lab,
    lab,
  );
  const [old] = await db.$queryRawUnsafe<Array<Record<'bills' | 'paid', Counted>>>(
    `SELECT COUNT(*) AS bills, TOTAL(CASE "status" WHEN 'VOID' THEN 0 ELSE "amountPaid" END) AS paid FROM "Invoice" WHERE "id" IN ${OLD_BILLS}`,
  );
  const oldBills = Number(old?.bills ?? 0);
  return {
    bills: Number(row?.bills ?? 0) + oldBills,
    total: roundMoney(Number(row?.total ?? 0) + Number(old?.paid ?? 0)),
    labBills: Number(row?.labBills ?? 0),
    oldBills,
  };
}

export async function saleResetInfo(): Promise<SaleResetInfo> {
  const db = getPrisma();
  const row = await db.pharmacyProduct.findUnique({ where: { id: SALE_RESET_ID } });
  const last = readJson<LastReset>(row?.packUnits);
  return {
    ...(await countSales(db as unknown as Reader)),
    last: last.at ? { at: last.at, by: last.by ?? '', bills: last.bills ?? 0, backup: last.backup ?? '' } : null,
  };
}

/** Saves the backup, then opens the saved file again and compares it. Returns its path and content mark. */
export async function backUp(name = 'sale-reset'): Promise<{ path: string; mark: string }> {
  const now = new Date();
  const two = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const file = join(app.getPath('documents'), 'CareFlow Backups', `careflow-before-${name}-${stamp}`);
  // Never over an earlier backup: a second try in the same second would replace the good one.
  let path = `${file}.zip`;
  for (let n = 2; existsSync(path); n++) path = `${file}-${n}.zip`;
  await writeDatabaseZip(path);
  if (!existsSync(path) || statSync(path).size === 0) throw new Error('the file was not written');

  const folder = mkdtempSync(join(tmpdir(), 'careflow-check-'));
  let copy: PrismaClient | undefined;
  try {
    if (!new AdmZip(path).extractEntryTo('clinic.db', folder, false, true)) throw new Error('the file cannot be read');
    copy = new PrismaClient({ datasources: { db: { url: `file:${join(folder, 'clinic.db').replaceAll('\\', '/')}` } } });
    const check = await copy.$queryRawUnsafe<Array<{ quick_check: string }>>('PRAGMA quick_check');
    if (check[0]?.quick_check !== 'ok') throw new Error('the saved copy is damaged');
    return { path, mark: await fingerprint(copy) };
  } finally {
    await copy?.$disconnect().catch(() => {});
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const EMPTY_LINE = `"quantity" = 0, "baseQuantity" = 0, "unitPrice" = 0, "discount" = 0, "unitCost" = 0, "lineTotal" = 0, "createdAt" = 0`;

/** Empties the lines that match, and gives back the stock they moved. */
async function emptyLines(tx: Tx, where: string, params: unknown[], now: number): Promise<void> {
  const moved = await tx.$queryRawUnsafe<Array<{ batchId: string; quantity: number | bigint; createdAt: Date | number | bigint | string }>>(
    `SELECT "batchId", "quantity", "createdAt" FROM "PharmacyStockMovement"
      WHERE "quantity" <> 0 AND "saleLineId" IN (SELECT "id" FROM "PharmacySaleLine" WHERE "createdAt" > ${REAL} AND ${where})`,
    ...params,
  );
  await keepStockReset(tx, moved.map((m) => ({
    batchId: m.batchId,
    quantity: Number(m.quantity),
    createdAt: new Date(typeof m.createdAt === 'bigint' ? Number(m.createdAt) : m.createdAt),
  })));
  await tx.$executeRawUnsafe(
    `UPDATE "PharmacyStockMovement" SET "quantity" = 0, "updatedAt" = MAX(?, "updatedAt" + 1)
      WHERE "quantity" <> 0 AND "saleLineId" IN (SELECT "id" FROM "PharmacySaleLine" WHERE "createdAt" > ${REAL} AND ${where})`,
    now,
    ...params,
  );
  await tx.$executeRawUnsafe(
    `UPDATE "PharmacySaleLine" SET ${EMPTY_LINE}, "updatedAt" = MAX(?, "updatedAt" + 1) WHERE "createdAt" > ${REAL} AND ${where}`,
    now,
    ...params,
  );
}

/** The prescription of a bill that is gone can be billed again. */
const FREE_PRESCRIPTION = `UPDATE "Prescription" SET "pharmacyStatus" = 'PENDING', "dispensedAt" = NULL, "invoiceId" = NULL, "updatedAt" = ?`;

/**
 * The part every PC does on its own once emptied rows are there: deletes the invoices of the bills
 * that are gone, and brings a bill down to its lab tests where those stayed. Safe to repeat.
 */
export async function finishSaleReset(tx: Tx, saleIds: string[]): Promise<void> {
  if (saleIds.length === 0) return;
  const now = Date.now();
  const ids = JSON.stringify(saleIds);
  const gone = `(SELECT "id" FROM "PharmacySale" WHERE "createdAt" < ${REAL} AND "id" IN (SELECT value FROM json_each(?)))`;
  // Goods taken back on another PC that did not know of the reset yet.
  await emptyLines(tx, `"saleId" IN ${gone}`, [ids], now);
  await tx.$executeRawUnsafe(`${FREE_PRESCRIPTION} WHERE "invoiceId" IN ${gone}`, now, ids);
  await tx.$executeRawUnsafe(`DELETE FROM "Payment" WHERE "invoiceId" IN ${gone}`, ids);
  await tx.$executeRawUnsafe(`DELETE FROM "InvoiceItem" WHERE "invoiceId" IN ${gone}`, ids);
  await tx.$executeRawUnsafe(`DELETE FROM "Invoice" WHERE "id" IN ${gone}`, ids);

  const kept = await tx.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT "id" FROM "PharmacySale" WHERE "createdAt" > ${REAL} AND "id" IN (SELECT value FROM json_each(?))
        AND EXISTS (SELECT 1 FROM "PharmacySaleLine" l WHERE l."saleId" = "PharmacySale"."id" AND l."createdAt" < ${REAL})`,
    ids,
  );
  for (const { id } of kept) {
    await settleBill(tx, id);
    const invoice = await tx.invoice.findUnique({ where: { id }, include: { items: true, payments: { orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] } } });
    if (!invoice) continue;
    // An item of the bill was saved with the name and the time of its line.
    const lines = (await tx.pharmacySaleLine.findMany({ where: { saleId: id } })).filter((l) => l.createdAt.getTime() > REAL);
    const stays = (i: (typeof invoice.items)[number]): boolean =>
      lines.some((l) => l.createdAt.getTime() === i.createdAt.getTime() && i.description === (l.kind === 'RETURN' ? `Returned: ${l.name}` : l.name));
    await tx.invoiceItem.deleteMany({ where: { id: { in: invoice.items.filter((i) => !stays(i)).map((i) => i.id) } } });
    const total = Number(invoice.total);
    const paid = total > 0 ? invoice.payments.find((p) => Number(p.amount) > 0) : undefined;
    await tx.payment.deleteMany({ where: { invoiceId: id, ...(paid ? { id: { not: paid.id } } : {}) } });
    if (paid && Number(paid.amount) !== total) await tx.payment.update({ where: { id: paid.id }, data: { amount: total } });
  }
  await noteExactTimes(tx, now);
}

/** Takes away the bills of the simple Billing. They moved no stock. The other PCs hear of it like of any deletion. */
async function deleteOldBills(tx: Tx, now: number): Promise<void> {
  const ids = JSON.stringify((await tx.$queryRawUnsafe<Array<{ id: string }>>(`SELECT "id" FROM "Invoice" WHERE "id" IN ${OLD_BILLS}`)).map((r) => r.id));
  const these = '(SELECT value FROM json_each(?))';
  await tx.$executeRawUnsafe(`${FREE_PRESCRIPTION} WHERE "invoiceId" IN ${these}`, now, ids);
  for (const table of ['CashTransaction', 'Payment', 'InvoiceItem']) {
    await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "invoiceId" IN ${these}`, ids);
  }
  await tx.$executeRawUnsafe(`DELETE FROM "Invoice" WHERE "id" IN ${these}`, ids);
  await noteExactTimes(tx, now);
}

async function noteExactTimes(tx: Tx, now: number): Promise<void> {
  // The database notes a deletion in whole seconds. One in the second of the last sync would look
  // older than that sync and never be sent, so the exact time is
  // written, once: a time that is exact already (with a T) is left alone.
  await tx.$executeRawUnsafe(
    `UPDATE "_DeletedRecord" SET "deletedAt" = ?
      WHERE "tableName" IN ('Invoice', 'InvoiceItem', 'Payment') AND "deletedAt" LIKE '____-__-__ %' AND "deletedAt" >= datetime(? / 1000, 'unixepoch')`,
    new Date().toISOString(),
    now,
  );
}

/** The daily counts of the drawer. The fees in them belong to the consultations and tests and stay. */
async function clearCashCounts(tx: Tx): Promise<void> {
  const rows = await tx.pharmacyProduct.findMany({ where: { id: { startsWith: CASH_ID }, packUnits: { not: null } } });
  for (const row of rows) {
    const saved = readJson<{ fees: number; tests: number }>(row.packUnits);
    const fees = Number(saved.fees ?? 0);
    const tests = Number(saved.tests ?? 0);
    await tx.pharmacyProduct.update({ where: { id: row.id }, data: { packUnits: fees || tests ? JSON.stringify({ fees, tests }) : null } });
  }
}

let running = false;

export async function resetSales(
  input: { word: string; bills: number; total: number },
  actor: ActorContext,
): Promise<{ bills: number; total: number; backup: string }> {
  if (String(input.word ?? '').trim().toUpperCase() !== SALE_RESET_WORD) throw new Error(`Type ${SALE_RESET_WORD} to confirm.`);
  if (running) throw new Error('A reset is already running.');
  running = true;
  try {
    return await allowSlowQueries(async () => {
      await checkedSales(getPrisma() as unknown as Reader, input);
      const backup = await backUp().catch((err: unknown) => {
        throw new Error(`Nothing was deleted, because the backup failed: ${err instanceof Error ? err.message : String(err)}`);
      });
      return writeTx(async (tx) => {
        if ((await fingerprint(tx)) !== backup.mark) throw new Error('A bill was saved while the backup was made. Nothing was deleted. Please try again.');
        const { bills, total } = await checkedSales(tx, input);
        const now = Date.now();
        const all = (await tx.pharmacySale.findMany({ where: { createdAt: { gt: new Date(REAL) } }, select: { id: true } })).map((s) => s.id);
        const lab = JSON.stringify(await billsWithLab(tx));
        await emptyLines(tx, `NOT ${STAYS}`, [lab], now);
        await tx.$executeRawUnsafe(`${FREE_PRESCRIPTION} WHERE "invoiceId" IN (SELECT value FROM json_each(?))`, now, lab);
        await tx.$executeRawUnsafe(
          `UPDATE "PharmacySale" SET "createdAt" = 0, "updatedAt" = MAX(?, "updatedAt" + 1)
            WHERE "createdAt" > ${REAL} AND "id" NOT IN (SELECT value FROM json_each(?))`,
          now,
          lab,
        );
        await finishSaleReset(tx, all);
        await deleteOldBills(tx, now);
        await clearCashCounts(tx);

        const at = new Date(now).toISOString();
        const done: LastReset = { at, by: actor.userName ?? '', bills, total, backup: backup.path };
        await writeRow(tx, SALE_RESET_ID, done);
        await tx.auditLog.create({
          data: {
            id: randomUUID(), action: 'RESET_PHARMACY_SALES', entity: 'PharmacySale', entityId: 'all',
            userId: actor.userId ?? null, userName: actor.userName ?? null, details: JSON.stringify(done),
          },
        });
        // Last, and inside: without this note a restored backup would be emptied again by the next sync.
        noteSaleReset(at);
        return { bills, total, backup: backup.path };
      }, 180_000);
    });
  } finally {
    running = false;
  }
}

/** After a sync: `rows` are the pharmacy rows that came in. */
export async function applyIncomingReset(tx: Tx, rows: Partial<Record<string, Array<Record<string, unknown>>>>): Promise<void> {
  const ids = new Set([...(rows.PharmacySale ?? []).map((r) => String(r.id)), ...(rows.PharmacySaleLine ?? []).map((r) => String(r.saleId))]);
  await finishSaleReset(tx, [...ids]);
  const mark = (rows.PharmacyProduct ?? []).find((r) => r.id === SALE_RESET_ID);
  const at = readJson<LastReset>(mark?.packUnits as string | undefined).at;
  if (at) noteSaleReset(at);
}
