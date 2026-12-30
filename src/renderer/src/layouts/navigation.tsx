import ConfirmationNumberOutlinedIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import MeetingRoomOutlinedIcon from '@mui/icons-material/MeetingRoomOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import BarChartOutlinedIcon from '@mui/icons-material/BarChartOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import BiotechOutlinedIcon from '@mui/icons-material/BiotechOutlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import LocalHospitalOutlinedIcon from '@mui/icons-material/LocalHospitalOutlined';
import EventAvailableOutlinedIcon from '@mui/icons-material/EventAvailableOutlined';
import ChatOutlinedIcon from '@mui/icons-material/ChatOutlined';
import LocalPharmacyOutlinedIcon from '@mui/icons-material/LocalPharmacyOutlined';
import PointOfSaleOutlinedIcon from '@mui/icons-material/PointOfSaleOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import AddShoppingCartOutlinedIcon from '@mui/icons-material/AddShoppingCartOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import PercentOutlinedIcon from '@mui/icons-material/PercentOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import type { ReactNode } from 'react';
import type { UserRole } from '@/features/auth/AuthContext';
import type { AppRoute } from '@/app/access';
import { canAccess, isModuleEnabled } from '@/app/access';
import type { LicenseModules } from '@/features/auth/LicenseModulesContext';

export interface NavigationItem {
  label: string;
  path: AppRoute;
  icon: ReactNode;
  /** Shorter label for the pharmacist, whose whole menu is the pharmacy. */
  pharmacistLabel?: string;
}

const ALL_NAV_ITEMS: NavigationItem[] = [
  { label: 'Dashboard',    path: '/dashboard',    icon: <DashboardOutlinedIcon /> },
  { label: 'Pharmacy', path: '/pharmacy/dashboard', icon: <LocalPharmacyOutlinedIcon /> },
  { label: 'Waiting Room', path: '/waiting-room', icon: <MeetingRoomOutlinedIcon /> },
  { label: 'Patients',     path: '/patients',     icon: <GroupOutlinedIcon /> },
  { label: 'Appointments', path: '/appointments', icon: <CalendarMonthOutlinedIcon /> },
  { label: 'Tokens',       path: '/tokens',       icon: <ConfirmationNumberOutlinedIcon /> },
  { label: 'Test Tokens',  path: '/test-tokens',  icon: <MonitorHeartOutlinedIcon /> },
  { label: 'Billing',      path: '/billing',      icon: <PaymentsOutlinedIcon /> },
  { label: 'Pharmacy POS', pharmacistLabel: 'POS', path: '/pharmacy/pos', icon: <PointOfSaleOutlinedIcon /> },
  { label: 'Prescriptions',   path: '/pharmacy/prescriptions', icon: <AssignmentOutlinedIcon /> },
  { label: 'Bills & Returns', path: '/pharmacy/bills',     icon: <ReceiptLongOutlinedIcon /> },
  { label: 'Products',        path: '/pharmacy/products',  icon: <MedicationOutlinedIcon /> },
  { label: 'Categories',      path: '/pharmacy/categories', icon: <CategoryOutlinedIcon /> },
  { label: 'Stock In',        path: '/pharmacy/stock-in',  icon: <AddShoppingCartOutlinedIcon /> },
  { label: 'Stock',           path: '/pharmacy/stock',     icon: <Inventory2OutlinedIcon /> },
  { label: 'Suppliers',       path: '/pharmacy/suppliers', icon: <LocalShippingOutlinedIcon /> },
  { label: 'Pharmacy Reports', pharmacistLabel: 'Reports', path: '/pharmacy/reports',   icon: <AssessmentOutlinedIcon /> },
  { label: 'Sales Tax',       path: '/pharmacy/tax',       icon: <PercentOutlinedIcon /> },
  { label: 'Daily Cash',      path: '/pharmacy/cash',      icon: <PaymentsOutlinedIcon /> },
  { label: 'Controlled Register', path: '/pharmacy/controlled', icon: <FactCheckOutlinedIcon /> },
  { label: 'OPD Reports',  path: '/opd-reports',  icon: <AssessmentOutlinedIcon /> },
  { label: 'Medicines',    path: '/medicines',    icon: <MedicationOutlinedIcon /> },
  { label: 'Lab',          path: '/lab',          icon: <BiotechOutlinedIcon /> },
  { label: 'Prices & income', path: '/lab-prices', icon: <PaymentsOutlinedIcon /> },
  { label: 'Statistics',   path: '/statistics',   icon: <BarChartOutlinedIcon /> },
  { label: 'Doctors',      path: '/doctors',      icon: <LocalHospitalOutlinedIcon /> },
  { label: 'Schedule',     path: '/schedule',     icon: <EventAvailableOutlinedIcon /> },
  { label: 'Users',        path: '/users',        icon: <ManageAccountsOutlinedIcon /> },
  { label: 'Activity Log', path: '/activity-log', icon: <HistoryOutlinedIcon /> },
  { label: 'Chat',         path: '/chat',         icon: <ChatOutlinedIcon /> },
];

export function getNavItems(role: UserRole, modules: LicenseModules | undefined): NavigationItem[] {
  return ALL_NAV_ITEMS.filter(
    (item) => canAccess(role, item.path) && isModuleEnabled(modules, item.path, role),
  ).map((item) =>
    role === 'pharmacist' && item.pharmacistLabel ? { ...item, label: item.pharmacistLabel } : item,
  );
}

// kept for non-role contexts (topbar indicator count etc.)
export const navigationItems = ALL_NAV_ITEMS;
