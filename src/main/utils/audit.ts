import { randomUUID } from 'node:crypto';
import { getPrisma } from '../database/client';

export interface ActorContext {
  userId?: string | null;
  userName?: string | null;
}

export async function recordCashTransaction(input: {
  tokenId?: string | null;
  invoiceId?: string | null;
  type: 'COLLECTION' | 'REFUND';
  amount: number;
  method?: string;
  reason?: string | null;
  actor?: ActorContext;
}): Promise<void> {
  try {
    const db = getPrisma();
    await db.$executeRawUnsafe(
      `INSERT INTO "CashTransaction" ("id", "tokenId", "invoiceId", "type", "amount", "method", "reason", "userId", "userName", "createdAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      input.tokenId ?? null,
      input.invoiceId ?? null,
      input.type,
      input.amount,
      input.method || 'CASH',
      input.reason ?? null,
      input.actor?.userId ?? null,
      input.actor?.userName ?? null,
      Date.now(),
    );
  } catch (err) {
    console.warn('[CashTransaction] Failed to record transaction:', err);
  }
}

export async function recordAuditLog(input: {
  action: string;
  entity: string;
  entityId: string;
  details?: Record<string, unknown> | string | null;
  actor?: ActorContext;
}): Promise<void> {
  try {
    const db = getPrisma();
    const detailsStr =
      input.details == null
        ? null
        : typeof input.details === 'string'
          ? input.details
          : JSON.stringify(input.details);
    await db.$executeRawUnsafe(
      `INSERT INTO "AuditLog" ("id", "action", "entity", "entityId", "userId", "userName", "details", "createdAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      input.action,
      input.entity,
      input.entityId,
      input.actor?.userId ?? null,
      input.actor?.userName ?? null,
      detailsStr,
      Date.now(),
    );
  } catch (err) {
    console.warn('[AuditLog] Failed to record audit log:', err);
  }
}
