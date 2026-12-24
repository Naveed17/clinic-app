import { ipcMain } from 'electron';
import type { Server as SocketIOServer } from 'socket.io';
import type { TokenStatus } from '@prisma/client';
import { getPrisma } from '../database/client';
import {
  createToken,
  deleteToken,
  getTokenById,
  getTokenForPatient,
  listTokenDoctors,
  listTokenPatients,
  listPrescriptionFeed,
  listPrescriptionsForPatient,
  listTokens,
  updateTokenStatus,
  updateTokenPriority,
  updateTokenVitals,
  upsertPrescription,
  refundTokenFee,
  collectTokenFee,
  countPriorVisitsThisWeek,
} from './token.service';
import { emitNotification, emitDataChange } from '../backend/realtime';
import { ipcActor, TOKEN_ROLES } from '../auth/ipc-guard';
import { fullName } from '../../shared/fullName';

export function registerTokenIpc(io?: SocketIOServer): void {
  ipcMain.handle('tokens:get-for-patient', (_, patientId: string, date: string, doctorId?: string) =>
    getTokenForPatient(patientId, date, doctorId)
  );
  ipcMain.handle('tokens:list', (_, date: string) => listTokens(date));
  ipcMain.handle('tokens:get-by-id', (_, tokenId: string) => getTokenById(tokenId));
  ipcMain.handle('tokens:list-prescriptions', (_, date: string) => listPrescriptionFeed(date));
  ipcMain.handle('tokens:prescriptions-by-patient', (_, patientId: string) =>
    listPrescriptionsForPatient(patientId)
  );
  ipcMain.handle('tokens:doctors', () => listTokenDoctors());
  ipcMain.handle('tokens:patients', (_, search?: string, includePatientId?: string) =>
    listTokenPatients(search, includePatientId),
  );
  ipcMain.handle('tokens:week-visits', (_, patientId: string, doctorId: string, date: string) =>
    countPriorVisitsThisWeek(patientId, doctorId, date),
  );
  ipcMain.handle('tokens:create', async (_, input, authToken?: string) => {
    const actor = await ipcActor(authToken, TOKEN_ROLES.deskStaff);
    const token = await createToken(input, actor);
    if (io) {
      const patientName = [token.patient.firstName, token.patient.lastName].filter(Boolean).join(' ').trim();
      const doctorName = token.doctor
        ? `${token.doctor.firstName} ${token.doctor.lastName}`.trim()
        : '';
      emitNotification(io, {
        kind: 'success',
        title: 'New patient in queue',
        message: doctorName
          ? `Token #${String(token.tokenNumber).padStart(3, '0')} — ${patientName} for Dr. ${doctorName}.`
          : `Token #${String(token.tokenNumber).padStart(3, '0')} issued for ${patientName}.`,
        payload: {
          entity: 'token',
          id: token.id,
          doctorId: token.doctorId,
          patientId: token.patientId,
        },
      });
    }
    return token;
  });
  ipcMain.handle('tokens:update-status', async (_, id: string, status: string, authToken?: string) => {
    await ipcActor(authToken, TOKEN_ROLES.deskStaff);
    return updateTokenStatus(id, status);
  });
  ipcMain.handle('tokens:update-priority', async (_, id: string, priority: string, authToken?: string) => {
    await ipcActor(authToken, TOKEN_ROLES.deskStaff);
    return updateTokenPriority(id, priority);
  });
  ipcMain.handle('tokens:update-vitals', async (_, id: string, vitals: unknown, authToken?: string) => {
    await ipcActor(authToken, TOKEN_ROLES.deskStaff);
    return updateTokenVitals(id, vitals);
  });
  ipcMain.handle('tokens:delete', async (_, id: string, reason?: string, authToken?: string) => {
    const actor = await ipcActor(authToken, TOKEN_ROLES.cashStaff);
    return deleteToken(id, reason, actor);
  });
  ipcMain.handle('tokens:refund-fee', async (_, id: string, amount?: number, reason?: string, authToken?: string) => {
    const actor = await ipcActor(authToken, TOKEN_ROLES.cashStaff);
    return refundTokenFee(id, amount, reason, actor);
  });
  ipcMain.handle('tokens:collect-fee', async (_, id: string, amount?: number, authToken?: string) => {
    const actor = await ipcActor(authToken, TOKEN_ROLES.cashStaff);
    const token = await collectTokenFee(id, amount, actor);
    if (io) emitDataChange(io, 'token', 'updated');
    return token;
  });
  ipcMain.handle('tokens:upsert-prescription', async (_, tokenId: string, input, authToken?: string) => {
    await ipcActor(authToken, TOKEN_ROLES.prescribers);
    const result = await upsertPrescription(tokenId, input);
    if (io) {
      const db = getPrisma();
      const rows = await db.$queryRaw<
        Array<{ tokenNumber: number; firstName: string; lastName: string }>
      >`
        SELECT t.tokenNumber, p.firstName, p.lastName
        FROM "Token" t
        JOIN "Patient" p ON p.id = t.patientId
        WHERE t.id = ${tokenId}
        LIMIT 1
      `;

      if (rows[0]) {
        const r = rows[0];
        emitNotification(io, {
          kind: 'success',
          title: 'Prescription Added',
          message: `Prescription written for ${fullName(r)} (Token #${String(r.tokenNumber).padStart(3, '0')}).`,
          payload: { entity: 'prescription', tokenId },
        });
      }
    }
    return result;
  });
}
