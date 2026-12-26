import { ipcMain } from 'electron';
import { ipcActor } from '../auth/ipc-guard';
import { createInvoice, invoicePatients, listInvoices, listInvoicesByPatient, getInvoice, addPayment, refundPayment, voidInvoice, deleteInvoice, getPayments, updateInvoice } from './invoice.service';

export function registerInvoiceIpc(): void {
  ipcMain.handle('invoices:list', (_, limit?: number) => listInvoices(limit));
  ipcMain.handle('invoices:list-by-patient', (_, patientId: string) => listInvoicesByPatient(patientId));
  ipcMain.handle('invoices:get', (_, id: string) => getInvoice(id));
  ipcMain.handle('invoices:patients', (_, search?: string) => invoicePatients(search));
  ipcMain.handle('invoices:create', async (_, input) => {
    try { return await createInvoice(input); }
    catch (error) { throw new Error(error instanceof Error ? error.message : 'Unable to create the invoice.'); }
  });
  ipcMain.handle('invoices:update', async (_, id: string, input) => {
    try { return await updateInvoice(id, input); }
    catch (error) { throw new Error(error instanceof Error ? error.message : 'Unable to update the invoice.'); }
  });
  ipcMain.handle('invoices:add-payment', async (_, invoiceId, amount, method, reference, token?: string) =>
    addPayment(invoiceId, amount, method, reference, await ipcActor(token, ['admin', 'receptionist', 'pharmacist']).catch(() => undefined)),
  );
  ipcMain.handle('invoices:refund', async (_, invoiceId, amount, method, reason) =>
    refundPayment(invoiceId, amount, method, reason),
  );
  ipcMain.handle('invoices:void', (_, id: string) => voidInvoice(id));
  ipcMain.handle('invoices:delete', (_, id: string) => deleteInvoice(id));
  ipcMain.handle('invoices:payments', async (_, invoiceId: string) => getPayments(invoiceId));
}
