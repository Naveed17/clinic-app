import type { PharmacyOp, PharmacyOpInput, PharmacyOpOutput } from '../../shared/pharmacy';
import type { AppRole } from '../backend/types';
import type { ActorContext } from '../utils/audit';
import { PHARMACY_ROLES } from './pharmacy-access';
import { getBill, listBills, returnSale } from './bills.service';
import { addCategory, assignCategory, listCategories, removeCategory, removeUnit, renameUnit, updateCategory } from './categories.service';
import { countStock } from './count.service';
import { getPharmacyOverview } from './overview.service';
import { addProductOpening, importProducts, listProducts, listStock, removeProduct, saveProduct } from './products.service';
import { getPurchase, lastPurchase, listPurchases, returnPurchase, savePurchase } from './purchases.service';
import { salesReport, taxReport } from './reports.service';
import { listPosProducts, listPrescriptions, listUnbilledLabOrders, saveSale } from './sales.service';
import {
  listSuppliers,
  paySupplier,
  removeSupplier,
  reversePayment,
  saveSupplier,
  supplierLedger,
} from './suppliers.service';
import { cashDay, saveCash } from './cash.service';
import { controlledRegister } from './controlled.service';
import { getLicence, saveLicence } from './licence.service';
import { resetSales, saleResetInfo } from './sale-reset.service';
import { resetStock, stockResetInfo } from './stock-reset.service';
import { readTaxRate, saveTaxRate } from './tax.service';

type Operation<K extends PharmacyOp> = {
  roles: AppRole[];
  /** Other screens and PCs reload after it. */
  writes?: boolean;
  run: (input: PharmacyOpInput<K>, actor: ActorContext) => Promise<PharmacyOpOutput<K>>;
};

const { overview, counter, manage, settings } = PHARMACY_ROLES;

/**
 * Every pharmacy operation with who may run it. IPC and the LAN API both go through this list,
 * so a role rule cannot be right on one and missing on the other.
 */
export const PHARMACY_OPERATIONS: { [K in PharmacyOp]: Operation<K> } = {
  overview: { roles: overview, run: () => getPharmacyOverview() },
  'products.list': { roles: manage, run: () => listProducts() },
  'products.save': { roles: manage, writes: true, run: saveProduct },
  'products.addOpening': { roles: manage, writes: true, run: addProductOpening },
  'products.import': { roles: manage, writes: true, run: (i, actor) => importProducts(i.rows, actor) },
  'products.remove': { roles: manage, writes: true, run: (i) => removeProduct(i.id) },
  'categories.list': { roles: manage, run: listCategories },
  'categories.add': { roles: manage, writes: true, run: addCategory },
  'categories.update': { roles: manage, writes: true, run: updateCategory },
  'categories.assign': { roles: manage, writes: true, run: assignCategory },
  'categories.remove': { roles: manage, writes: true, run: removeCategory },
  'units.rename': { roles: manage, writes: true, run: renameUnit },
  'units.remove': { roles: manage, writes: true, run: removeUnit },
  'tax.get': { roles: [...settings, ...counter], run: () => readTaxRate() },
  'tax.save': { roles: settings, writes: true, run: saveTaxRate },
  'licence.get': { roles: settings, run: () => getLicence() },
  'licence.save': { roles: settings, writes: true, run: saveLicence },
  'sales.resetInfo': { roles: settings, run: () => saleResetInfo() },
  'sales.reset': { roles: settings, writes: true, run: resetSales },
  'stock.resetInfo': { roles: settings, run: () => stockResetInfo() },
  'stock.reset': { roles: settings, writes: true, run: resetStock },
  'cash.day': { roles: [...settings, ...counter], run: cashDay },
  'cash.save': { roles: [...settings, ...counter], writes: true, run: saveCash },
  'pos.products': { roles: counter, run: () => listPosProducts() },
  'pos.labOrders': { roles: counter, run: (i) => listUnbilledLabOrders(i.patientId) },
  'pos.prescriptions': { roles: counter, run: (i) => listPrescriptions(i.date) },
  'pos.save': { roles: counter, writes: true, run: saveSale },
  'bills.list': { roles: counter, run: (i) => listBills(i.search) },
  'bills.get': { roles: counter, run: (i) => getBill(i.id) },
  'bills.return': { roles: counter, writes: true, run: returnSale },
  'stock.list': { roles: manage, run: () => listStock() },
  'stock.count': { roles: manage, writes: true, run: countStock },
  'reports.sales': { roles: overview, run: salesReport },
  'reports.controlled': { roles: overview, run: controlledRegister },
  // The admin sees it too: the clinic pays this money on.
  'reports.tax': { roles: overview, run: taxReport },
  'suppliers.list': { roles: manage, run: () => listSuppliers() },
  'suppliers.save': { roles: manage, writes: true, run: saveSupplier },
  'suppliers.remove': { roles: manage, writes: true, run: (i) => removeSupplier(i.id) },
  'suppliers.ledger': { roles: manage, run: (i) => supplierLedger(i.id) },
  'suppliers.pay': { roles: manage, writes: true, run: paySupplier },
  'suppliers.reversePayment': { roles: manage, writes: true, run: (i, actor) => reversePayment(i.entryId, i.reason, actor) },
  'purchases.list': { roles: manage, run: () => listPurchases() },
  'purchases.get': { roles: manage, run: (i) => getPurchase(i.id) },
  'purchases.last': { roles: manage, run: (i) => lastPurchase(i.medicineId) },
  'purchases.save': { roles: manage, writes: true, run: savePurchase },
  'purchases.return': { roles: manage, writes: true, run: returnPurchase },
};

export function findOperation(name: unknown): Operation<PharmacyOp> | null {
  if (typeof name !== 'string' || !Object.hasOwn(PHARMACY_OPERATIONS, name)) return null;
  return PHARMACY_OPERATIONS[name as PharmacyOp] as unknown as Operation<PharmacyOp>;
}
