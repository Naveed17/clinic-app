export type LabOrderStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface LabOrder {
  id: string;
  patientId: string;
  orderedById: string;
  tokenId: string | null;
  tokenNumber: number | null;
  test: string;
  status: LabOrderStatus;
  result: string | null;
  notes: string | null;
  orderedAt: string;
  createdAt: string;
  updatedAt: string;
  patientName: string;
  orderedByName: string;
  patientMrNumber?: string | null;
  patientDob?: string | Date | null;
  patientPhone?: string | null;
  patientBloodGroup?: string | null;
}

/** Test in the clinic's price list (DB "LabTest"). */
export interface LabCatalogItem {
  id: string;
  key: string;
  name: string;
  category?: string | null;
  price: number | string;
  specimen?: string | null;
  isActive: boolean;
}

export interface LabIncomeReport {
  dateFrom: string;
  dateTo: string;
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  totalIncome: number;
  byTest: { test: string; count: number; totalIncome: number }[];
}
