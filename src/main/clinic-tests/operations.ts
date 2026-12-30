import type { Server as SocketIOServer } from 'socket.io';
import type { TestOp, TestOpInput, TestOpOutput } from '../../shared/clinicTests';
import { emitDataChange, emitNotification } from '../backend/realtime';
import type { AppRole } from '../backend/types';
import { isLicenseModuleEnabled } from '../license/license.ipc';
import type { ActorContext } from '../utils/audit';
import { listDueTests, listPatientRequests, removeTestRequests, requestTests } from './requests.service';
import { cancelTestToken, createTestToken, listTests, listTestTokens, refundTestToken, saveTest, testsReport } from './tests.service';

type Operation<K extends TestOp> = {
  roles: AppRole[];
  /** Other screens and PCs reload after it. */
  writes?: boolean;
  /** Said aloud at the desk. */
  notify?: (result: TestOpOutput<K>) => { title: string; message: string };
  run: (input: TestOpInput<K>, actor: ActorContext) => Promise<TestOpOutput<K>>;
};

/** Every operation with who may run it. IPC and the LAN API both go through this list. */
const OPERATIONS: { [K in TestOp]: Operation<K> } = {
  'list.get': { roles: ['admin', 'receptionist', 'doctor'], run: () => listTests() },
  'list.save': { roles: ['admin'], writes: true, run: saveTest },
  'tokens.list': { roles: ['receptionist'], run: listTestTokens },
  'report.get': { roles: ['admin', 'receptionist'], run: testsReport },
  'tokens.create': { roles: ['receptionist'], writes: true, run: createTestToken },
  'tokens.refund': { roles: ['receptionist'], writes: true, run: refundTestToken },
  'tokens.cancel': { roles: ['receptionist'], writes: true, run: cancelTestToken },
  'requests.create': {
    roles: ['doctor'],
    writes: true,
    run: requestTests,
    notify: (r) => ({ title: 'Test fee to take', message: `${r.patient.name} — ${r.items.map((i) => i.name).join(' + ')} · ${r.doctorName}` }),
  },
  'requests.forPatient': { roles: ['doctor'], run: listPatientRequests },
  'requests.due': { roles: ['receptionist'], run: () => listDueTests() },
  'requests.remove': { roles: ['receptionist', 'doctor'], writes: true, run: removeTestRequests },
};

/** After an operation: the other screens and PCs reload, and the desk hears of a new request. */
export function announceTestOperation(io: SocketIOServer | undefined, operation: Operation<TestOp>, result: unknown): void {
  if (!io || !operation.writes) return;
  emitDataChange(io, 'tests', 'updated');
  const note = operation.notify?.(result as never);
  if (note) emitNotification(io, { kind: 'info', ...note, payload: { entity: 'tests' } });
}

/** Throws when the clinic does not have the module or the operation is unknown. */
export function findTestOperation(name: unknown): Operation<TestOp> {
  if (!isLicenseModuleEnabled('testTokens')) throw new Error('Test tokens are not enabled for this clinic.');
  if (typeof name !== 'string' || !Object.hasOwn(OPERATIONS, name)) throw new Error('Unknown test operation.');
  return OPERATIONS[name as TestOp] as unknown as Operation<TestOp>;
}
