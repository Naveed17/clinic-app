import { ipcMain } from 'electron';
import type { Server as SocketIOServer } from 'socket.io';
import { createPatient, deletePatient, getPatient, listPatients, updatePatient, getDistinctAddresses, getDistinctPhones } from './patient.service';
import { emitNotification } from '../backend/realtime';
import { getPatientLedger } from './ledger.service';
import { fullName } from '../../shared/fullName';

export function registerPatientIpc(io?: SocketIOServer): void {
  ipcMain.handle('patients:list', (_, input) => listPatients(input));
  ipcMain.handle('patients:get', (_, id: string) => getPatient(id));
  ipcMain.handle('patients:ledger', (_, id: string) => getPatientLedger(id));
  ipcMain.handle('patients:getAddresses', (_, query?: string) => getDistinctAddresses(query));
  ipcMain.handle('patients:getPhones', (_, query?: string) => getDistinctPhones(query));
  ipcMain.handle('patients:create', async (_, input) => {
    const patient = await createPatient(input);
    if (io) emitNotification(io, { kind: 'success', title: 'Patient added', message: `${fullName(patient)} was added.`, payload: { entity: 'patient', id: patient.id } });
    return patient;
  });
  ipcMain.handle('patients:update', async (_, id, input) => {
    const patient = await updatePatient(id, input);
    if (io) emitNotification(io, { kind: 'info', title: 'Patient updated', message: `${fullName(patient)} was updated.`, payload: { entity: 'patient', id: patient.id } });
    return patient;
  });
  ipcMain.handle('patients:delete', async (_, id) => {
    const result = await deletePatient(id);
    if (io) emitNotification(io, { kind: 'warning', title: 'Patient deleted', message: 'A patient record was deleted.', payload: { entity: 'patient' } });
    return result;
  });
}

