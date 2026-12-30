import type { UserRole } from '@/features/auth/AuthContext';
import type { LicenseModules } from '@/features/auth/LicenseModulesContext';

/** All app routes that have access control */
export type AppRoute =
  | '/dashboard'
  | '/patients'
  | '/patients/:id'
  | '/appointments'
  | '/tokens'
  | '/test-tokens'
  | '/waiting-room'
  | '/billing'
  | '/opd-reports'
  | '/medicines'
  | '/pharmacy/dashboard'
  | '/pharmacy/pos'
  | '/pharmacy/prescriptions'
  | '/pharmacy/bills'
  | '/pharmacy/products'
  | '/pharmacy/categories'
  | '/pharmacy/stock-in'
  | '/pharmacy/stock'
  | '/pharmacy/suppliers'
  | '/pharmacy/reports'
  | '/pharmacy/tax'
  | '/pharmacy/cash'
  | '/pharmacy/controlled'
  | '/lab'
  | '/lab-prices'
  | '/statistics'
  | '/users'
  | '/activity-log'
  | '/doctors'
  | '/schedule'
  | '/chat'
  | '/settings'
  | '/consultation/:id';

/** Which roles can access each route */
export const ROUTE_ACCESS: Record<AppRoute, UserRole[]> = {
  '/dashboard':    ['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist'],
  '/patients':     ['doctor', 'receptionist'],
  '/patients/:id': ['doctor', 'receptionist'],
  '/appointments': ['doctor', 'receptionist'],
  '/consultation/:id': ['doctor'],
  '/tokens':       ['receptionist'],
  '/test-tokens':  ['receptionist'],
  '/waiting-room': ['doctor', 'receptionist', 'admin'],
  '/billing':      ['receptionist'],
  '/opd-reports':  ['admin', 'receptionist'],
  '/medicines':    ['receptionist'],
  // The pharmacist's own dashboard is /dashboard; this one is the admin's view-only page.
  '/pharmacy/dashboard':     ['admin'],
  '/pharmacy/pos':           ['pharmacist', 'receptionist'],
  '/pharmacy/prescriptions': ['pharmacist'],
  '/pharmacy/bills':         ['pharmacist', 'receptionist'],
  '/pharmacy/products':      ['pharmacist'],
  '/pharmacy/categories':    ['pharmacist'],
  '/pharmacy/stock-in':      ['pharmacist'],
  '/pharmacy/stock':         ['pharmacist'],
  '/pharmacy/suppliers':     ['pharmacist'],
  '/pharmacy/reports':       ['pharmacist', 'admin'],
  '/pharmacy/tax':           ['pharmacist', 'admin'],
  '/pharmacy/cash':          ['pharmacist', 'receptionist', 'admin'],
  '/pharmacy/controlled':    ['pharmacist', 'admin'],
  '/lab':          ['lab_technician'],
  '/lab-prices':   ['lab_technician'],
  '/statistics':   ['admin'],
  '/users':        ['admin'],
  '/activity-log': ['admin'],
  '/doctors':      ['admin'],
  '/schedule':     ['admin'],
  '/chat':         ['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist'],
  '/settings':     ['admin', 'doctor', 'receptionist', 'lab_technician', 'pharmacist'],
};

/**
 * Which module key gates each route.
 * Routes not listed here are always accessible (no module gate).
 * `/waiting-room` is core doctor queue (not the Token System add-on).
 * `/tokens` (reception desk) stays gated by `tokens`.
 */
export const ROUTE_MODULE: Partial<Record<AppRoute, keyof LicenseModules>> = {
  '/billing':    'billing',
  '/medicines':  'manageMedicines',
  '/pharmacy/dashboard':     'pharmacy',
  '/pharmacy/pos':           'pharmacy',
  '/pharmacy/prescriptions': 'pharmacy',
  '/pharmacy/bills':         'pharmacy',
  '/pharmacy/products':      'pharmacy',
  '/pharmacy/categories':    'pharmacy',
  '/pharmacy/stock-in':      'pharmacy',
  '/pharmacy/stock':         'pharmacy',
  '/pharmacy/suppliers':     'pharmacy',
  '/pharmacy/reports':       'pharmacy',
  '/pharmacy/tax':           'pharmacy',
  '/pharmacy/cash':          'pharmacy',
  '/pharmacy/controlled':    'pharmacy',
  '/lab':        'labDashboard',
  '/lab-prices': 'labDashboard',
  '/statistics': 'statistics',
  '/tokens':     'tokens',
  '/test-tokens': 'testTokens',
  '/doctors':    'manageDoctors',
  '/schedule':   'manageDoctors',
  '/patients/:id': 'managePatients',
  '/chat':       'chat',
  '/opd-reports': 'opdReports',
};

/** Screens the Pharmacy module replaces: hidden while it is on, back when it is off. */
const REPLACED_BY_PHARMACY: AppRoute[] = ['/billing', '/medicines'];

/** First route a role lands on after login */
export const ROLE_HOME: Record<UserRole, AppRoute> = {
  admin:          '/dashboard',
  doctor:         '/dashboard',
  receptionist:   '/dashboard',
  lab_technician: '/lab',
  pharmacist:     '/dashboard',
};

export function canAccess(role: UserRole, route: AppRoute): boolean {
  return ROUTE_ACCESS[route]?.includes(role) ?? false;
}

/** License flag must be explicitly true. */
export function isLicensed(
  modules: LicenseModules | undefined,
  key: keyof LicenseModules,
): boolean {
  return modules?.[key] === true;
}

export function isModuleEnabled(
  modules: LicenseModules | undefined,
  route: AppRoute,
  _role?: UserRole,
): boolean {
  if (!modules) return true;
  if (modules.pharmacy === true && REPLACED_BY_PHARMACY.includes(route)) return false;
  const key = ROUTE_MODULE[route];
  if (!key) return true;
  return isLicensed(modules, key);
}

/** Where bills are listed: the pharmacy's Bills & Returns when the module is on, else Billing. */
export function billsRoute(modules: LicenseModules): AppRoute {
  return modules.pharmacy === true ? '/pharmacy/bills' : '/billing';
}
