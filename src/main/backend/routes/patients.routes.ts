import { Router } from 'express';
import { createPatient, deletePatient, getPatient, listPatients, updatePatient, getDistinctAddresses, getDistinctPhones } from '../../patients/patient.service';
import type { PatientInput, PatientListInput } from '../../patients/patient.service';
import { asyncHandler } from '../utils/async-handler';
import { requireRole } from '../middleware/auth';
import { getPatientLedger } from '../../patients/ledger.service';
import { emitNotification, emitDataChange } from '../realtime';
import type { Server as SocketIOServer } from 'socket.io';
import { fullName } from '../../../shared/fullName';

export function createPatientsRouter(io: SocketIOServer): Router {
  const router = Router();

  router.get(
    '/',
    requireRole(['admin', 'doctor', 'receptionist', 'lab_technician']),
    asyncHandler(async (req, res) => {
      const input: PatientListInput = {
        page: Number(req.query.page ?? 1),
        pageSize: Number(req.query.pageSize ?? 10),
        search: typeof req.query.search === 'string' ? req.query.search : '',
        providerId: typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
      };
      res.json(await listPatients(input));
    }),
  );

  router.get(
    '/addresses',
    requireRole(['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist']),
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      res.json(await getDistinctAddresses(q));
    }),
  );

  router.get(
    '/phones',
    requireRole(['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist']),
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      res.json(await getDistinctPhones(q));
    }),
  );

  router.get(
    '/:id/ledger',
    requireRole(['admin', 'doctor', 'receptionist']),
    asyncHandler(async (req, res) => {
      res.json(await getPatientLedger(String(req.params.id)));
    }),
  );

  router.get(
    '/:id',
    requireRole(['admin', 'doctor', 'receptionist', 'lab_technician']),
    asyncHandler(async (req, res) => {
      const patient = await getPatient(String(req.params.id));
      if (!patient) {
        res.status(404).json({ error: 'Patient not found' });
        return;
      }
      res.json(patient);
    }),
  );

  router.post(
    '/',
    requireRole(['admin', 'doctor', 'receptionist', 'pharmacist']),
    asyncHandler(async (req, res) => {
      const patient = await createPatient(req.body as PatientInput);
      emitNotification(io, {
        kind: 'success',
        title: 'Patient added',
        message: `${fullName(patient)} was added to the clinic records.`,
        payload: { entity: 'patient', id: patient.id },
      });
      emitDataChange(io, 'patient', 'created');
      res.status(201).json(patient);
    }),
  );

  router.patch(
    '/:id',
    requireRole(['admin', 'doctor', 'receptionist']),
    asyncHandler(async (req, res) => {
      const patient = await updatePatient(String(req.params.id), req.body as PatientInput);
      emitNotification(io, {
        kind: 'info',
        title: 'Patient updated',
        message: `${fullName(patient)} was updated.`,
        payload: { entity: 'patient', id: patient.id },
      });
      emitDataChange(io, 'patient', 'updated');
      res.json(patient);
    }),
  );

  router.delete(
    '/:id',
    requireRole(['admin']),
    asyncHandler(async (req, res) => {
      await deletePatient(String(req.params.id));
      emitNotification(io, {
        kind: 'warning',
        title: 'Patient removed',
        message: 'A patient record was deleted.',
        payload: { entity: 'patient', id: req.params.id },
      });
      emitDataChange(io, 'patient', 'deleted');
      res.status(204).send();
    }),
  );

  return router;
}
