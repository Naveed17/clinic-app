import type { RequestHandler } from 'express';
import type { Prisma } from '@prisma/client';
import { ipcActor } from '../auth/ipc-guard';
import { requireRole } from '../backend/middleware/auth';
import type { AppRole } from '../backend/types';
import { isLicenseModuleEnabled } from '../license/license.ipc';
import type { ActorContext } from '../utils/audit';

/** Who may do what in the pharmacy (same rules on IPC and HTTP). */
export const PHARMACY_ROLES = {
  /** Dashboard figures. Admin only looks. */
  overview: ['admin', 'pharmacist'] as AppRole[],
  /** The counter: new bills, the prescriptions waiting for them, and returns. */
  counter: ['pharmacist', 'receptionist'] as AppRole[],
  /** Products, stock, purchases and suppliers. */
  manage: ['pharmacist'] as AppRole[],
  /** Rules of the clinic, such as the sales tax. */
  settings: ['admin'] as AppRole[],
};

const OFF_MESSAGE = 'The Pharmacy module is not enabled for this clinic.';

export function isPharmacyOn(): boolean {
  return isLicenseModuleEnabled('pharmacy');
}

/** IPC: license + login + role. Call this first in every pharmacy handler. */
export async function pharmacyActor(token: unknown, roles: AppRole[]): Promise<ActorContext> {
  if (!isPharmacyOn()) throw new Error(OFF_MESSAGE);
  return ipcActor(token, roles);
}

/** HTTP: the same license + role check, after `authenticate`. */
export function requirePharmacy(roles: AppRole[]): RequestHandler {
  const checkRole = requireRole(roles);
  return (req, res, next) => {
    if (!isPharmacyOn()) {
      res.status(403).json({ message: OFF_MESSAGE });
      return;
    }
    checkRole(req, res, next);
  };
}

/** A pharmacist's login stops working as soon as the module is turned off. */
export const blockDisabledPharmacist: RequestHandler = (req, res, next) => {
  if (req.user?.role === 'pharmacist' && !isPharmacyOn()) {
    res.status(403).json({ message: OFF_MESSAGE });
    return;
  }
  next();
};

/** The simple Billing screens' write paths. With the pharmacy on, bills are made in the POS. */
export function assertSimpleBilling(): void {
  if (isPharmacyOn()) {
    throw new Error('Billing is handled by the Pharmacy module. Please use Pharmacy POS or Bills & Returns.');
  }
}

/** The simple Medicines screen's write paths. With the pharmacy on, products own the catalog. */
export function assertSimpleMedicines(): void {
  if (isPharmacyOn()) {
    throw new Error('Medicines are managed in the Pharmacy module.');
  }
}

/**
 * A pharmacy bill also moved stock, so the simple Billing screens may show and print it but
 * must not change it, even after the module is turned off.
 */
export async function assertNotPharmacyBill(tx: Prisma.TransactionClient, invoiceId: string): Promise<void> {
  if (await tx.pharmacySale.findUnique({ where: { id: invoiceId }, select: { id: true } })) {
    throw new Error('This is a pharmacy bill. It can only be viewed and printed here.');
  }
}
