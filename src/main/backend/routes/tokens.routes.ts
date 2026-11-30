import { Router } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { asyncHandler } from '../utils/async-handler';
import { emitDataChange, emitNotification } from '../realtime';
import { getPrisma } from '../../database/client';
import { requireRole } from '../middleware/auth';
import { todayPK } from '../../utils/date';
import { httpActor, TOKEN_ROLES } from '../../auth/ipc-guard';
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
} from '../../tokens/token.service';
import type { TokenStatus } from '@prisma/client';

export function createTokensRouter(io: SocketIOServer): Router {
  const router = Router();
  const readers = requireRole(['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist']);
  const deskStaff = requireRole(TOKEN_ROLES.deskStaff);
  const cashStaff = requireRole(TOKEN_ROLES.cashStaff);
  const prescribers = requireRole(TOKEN_ROLES.prescribers);

  router.get('/', readers, asyncHandler(async (req, res) => {
    const date = String(req.query.date ?? todayPK());
    res.json(await listTokens(date));
  }));
  router.get('/doctors', readers, asyncHandler(async (_req, res) => res.json(await listTokenDoctors())));
  router.get(
    '/patients',
    readers,
    asyncHandler(async (req, res) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const includePatientId = typeof req.query.includePatientId === 'string' ? req.query.includePatientId : undefined;
      res.json(await listTokenPatients(search, includePatientId));
    }),
  );
  router.get('/prescriptions', readers, asyncHandler(async (req, res) => {
    const date = String(req.query.date ?? todayPK());
    res.json(await listPrescriptionFeed(date));
  }));
  router.get('/prescriptions-by-patient', readers, asyncHandler(async (req, res) => {
    const patientId = String(req.query.patientId ?? '');
    res.json(await listPrescriptionsForPatient(patientId));
  }));
  router.get('/for-patient', readers, asyncHandler(async (req, res) => {
    const { patientId, date, doctorId } = req.query as { patientId: string; date: string; doctorId?: string };
    res.json(await getTokenForPatient(patientId, date, doctorId || undefined));
  }));
  router.get('/week-visits', readers, asyncHandler(async (req, res) => {
    const { patientId, doctorId, date } = req.query as { patientId?: string; doctorId?: string; date?: string };
    res.json(await countPriorVisitsThisWeek(String(patientId ?? ''), String(doctorId ?? ''), String(date ?? '')));
  }));
  router.get('/:id', readers, asyncHandler(async (req, res) => {
    const token = await getTokenById(String(req.params.id));
    if (!token) return res.status(404).json({ error: 'Token not found' });
    res.json(token);
  }));
  router.post('/', deskStaff, asyncHandler(async (req, res) => {
    const actor = await httpActor(req);
    const token = await createToken(req.body, actor);
    const patientName = `${token.patient.firstName} ${token.patient.lastName}`.trim();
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
    emitDataChange(io, 'token', 'created');
    res.status(201).json(token);
  }));
  router.patch('/:id/status', deskStaff, asyncHandler(async (req, res) => {
    const token = await updateTokenStatus(String(req.params.id), req.body.status);
    emitDataChange(io, 'token', 'updated');
    res.json(token);
  }));
  router.patch('/:id/priority', deskStaff, asyncHandler(async (req, res) => {
    const token = await updateTokenPriority(String(req.params.id), String(req.body.priority ?? 'NORMAL'));
    emitDataChange(io, 'token', 'updated');
    res.json(token);
  }));
  router.patch('/:id/vitals', deskStaff, asyncHandler(async (req, res) => {
    const token = await updateTokenVitals(String(req.params.id), req.body.vitals);
    emitDataChange(io, 'token', 'updated');
    res.json(token);
  }));
  router.delete('/:id', cashStaff, asyncHandler(async (req, res) => {
    const actor = await httpActor(req);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : typeof req.query?.reason === 'string' ? req.query.reason : undefined;
    const result = await deleteToken(String(req.params.id), reason, actor);
    emitDataChange(io, 'token', 'deleted');
    res.json(result);
  }));
  router.post('/:id/collect-fee', cashStaff, asyncHandler(async (req, res) => {
    const amount = req.body?.amount;
    const method = typeof req.body?.method === 'string' ? req.body.method : 'CASH';
    const actor = await httpActor(req);
    const token = await collectTokenFee(
      String(req.params.id),
      amount === undefined ? undefined : Number(amount),
      actor,
      method,
    );
    emitDataChange(io, 'token', 'updated');
    res.json(token);
  }));
  router.post('/:id/refund-fee', cashStaff, asyncHandler(async (req, res) => {
    const amount = req.body?.amount;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const method = typeof req.body?.method === 'string' ? req.body.method : 'CASH';
    const actor = await httpActor(req);
    const token = await refundTokenFee(
      String(req.params.id),
      amount === undefined ? undefined : Number(amount),
      reason,
      actor,
      method,
    );
    emitNotification(io, {
      kind: 'warning',
      title: 'Fee refunded',
      message: `Consultation fee refund recorded for token #${String(token?.tokenNumber).padStart(3, '0')}.`,
      payload: { entity: 'token', id: token?.id },
    });
    emitDataChange(io, 'token', 'updated');
    res.json(token);
  }));
  router.put('/:id/prescription', prescribers, asyncHandler(async (req, res) => {
    const tokenId = String(req.params.id);
    const id = await upsertPrescription(tokenId, req.body);
    const rows = await getPrisma().$queryRaw<
      Array<{ tokenNumber: number; firstName: string; lastName: string }>
    >`
      SELECT t.tokenNumber, p.firstName, p.lastName
      FROM "Token" t
      JOIN "Patient" p ON p.id = t.patientId
      WHERE t.id = ${tokenId}
      LIMIT 1
    `;
    if (rows[0]) {
      const row = rows[0];
      emitNotification(io, {
        kind: 'success',
        title: 'Prescription Added',
        message: `Prescription written for ${row.firstName} ${row.lastName} (Token #${String(row.tokenNumber).padStart(3, '0')}).`,
        payload: { entity: 'prescription', tokenId },
      });
    }
    emitDataChange(io, 'prescription', 'upserted');
    res.json({ id });
  }));
  return router;
}
