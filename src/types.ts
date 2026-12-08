export type UserRole = 'admin' | 'controller' | 'hr' | 'finance' | 'guard' | 'pending';
export type ActiveRole = 'admin' | 'controller' | 'hr' | 'finance' | 'guard';
export type Currency = 'USD' | 'ZiG';

export type PageId =
  | 'dashboard'
  | 'clock_in'
  | 'staff'
  | 'sites'
  | 'roster'
  | 'payroll'
  | 'billing'
  | 'expenses_stock'
  | 'requests'
  | 'records'
  | 'audit'
  | 'settings';

export interface UserProfile {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  staffId?: string;
  staffName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoleInvite {
  id: string;
  email: string;
  role: ActiveRole;
  invitedBy: string;
  createdAt: string;
}

export interface CompanySettings {
  companyName: string;
  companyEmailDomain?: string;
  address: string;
  phone: string;
  email: string;
  tinNumber: string;
  vatNumber: string;
  nssaSsrNumber: string;
  bankUsdDetails: string;
  bankZigDetails: string;
  exchangeRate: number; // ZiG per 1 USD
  nssaEmployeeRate: number; // % e.g. 4.5
  nssaEmployerRate: number; // % e.g. 4.5
  nssaCeilingUsd: number; // e.g. 700
  nssaCeilingZig: number; // e.g. 18550
  aidsLevyRate: number; // % e.g. 3
  vatRate: number; // % e.g. 15
  standardHoursPerMonth: number; // e.g. 208
  standardShiftHours?: number; // e.g. 12 hours per security shift before daily OT
  proratePayrollByHours?: boolean; // when true & guard has GPS logs, prorate base salary by loggedHours
  overtimeMultiplier: number; // e.g. 1.5
  holidayOvertimeMultiplier: number; // e.g. 2.0
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_SETTINGS: CompanySettings = {
  companyName: 'Cliff Security (Pvt) Ltd',
  companyEmailDomain: 'cliffsecurity.co.zw',
  address: '14 Samora Machel Avenue, Harare, Zimbabwe',
  phone: '+263 24 270 4412',
  email: 'accounts@cliffsecurity.co.zw',
  tinNumber: '2000481920',
  vatNumber: '10049281',
  nssaSsrNumber: 'SSR-0048291B',
  bankUsdDetails: 'Stanbic Bank Zimbabwe · Nelson Mandela Branch · USD FCA: 9140004829104',
  bankZigDetails: 'CBZ Bank · Kwame Nkrumah Branch · ZiG Account: 01124892010018',
  exchangeRate: 26.5,
  nssaEmployeeRate: 4.5,
  nssaEmployerRate: 4.5,
  nssaCeilingUsd: 700,
  nssaCeilingZig: 18550,
  aidsLevyRate: 3,
  vatRate: 15,
  standardHoursPerMonth: 208,
  standardShiftHours: 12,
  proratePayrollByHours: false,
  overtimeMultiplier: 1.5,
  holidayOvertimeMultiplier: 2.0,
  updatedAt: new Date().toISOString(),
  updatedBy: 'system',
};

export type StaffType = 'guard' | 'driver' | 'manager';
export type DeploymentType = 'fixed' | 'harare_pool';
export type PayMode = 'personal' | 'site';
export type StaffStatus = 'active' | 'suspended' | 'terminated';

export interface StaffMember {
  id: string;
  employeeCode: string;
  fullName: string;
  companyEmail?: string;
  username?: string;
  nationalId?: string;
  nssaNumber?: string;
  tinNumber?: string;
  phone?: string;
  staffType: StaffType;
  deployment: DeploymentType;
  siteId?: string;
  siteName?: string;
  payMode: PayMode;
  baseUsd: number;
  baseZig: number;
  allowanceUsd?: number;
  allowanceZig?: number;
  bankDetails?: string;
  startDate?: string;
  status: StaffStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Site {
  id: string;
  siteCode: string;
  clientName: string;
  clientEmail?: string;
  clientPhone?: string;
  clientAddress?: string;
  siteName: string;
  city: string;
  isOutOfTown: boolean;
  latitude?: number;
  longitude?: number;
  geofenceRadiusMeters?: number;
  requiredDay: number;
  requiredNight: number;
  billingCurrency: Currency;
  contractRateUsd: number;
  contractRateZig: number;
  guardRateUsd: number;
  guardRateZig: number;
  chargeVat?: boolean;
  status: 'active' | 'paused' | 'ended';
  createdAt: string;
  updatedAt: string;
}

export type GeofenceStatus = 'inside' | 'outside' | 'no_site_gps';

export interface TimeLog {
  id: string;
  userUid: string;
  staffId: string;
  staffName: string;
  employeeCode: string;
  siteId: string;
  siteName: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  shift: ShiftType;
  isHoliday: boolean;
  clockInAt: string; // ISO
  clockInLat: number;
  clockInLng: number;
  clockInAccuracy: number;
  clockInDistanceM: number; // -1 if site has no GPS
  geofenceStatus: GeofenceStatus;
  clockOutAt?: string;
  clockOutLat?: number;
  clockOutLng?: number;
  clockOutAccuracy?: number;
  hoursWorked: number;
  regularHours: number;
  overtimeHours: number;
  holidayOvertimeHours: number;
  status: 'active' | 'completed' | 'approved' | 'rejected';
  notes?: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GuardTransfer {
  id: string;
  date: string;
  staffId: string;
  staffName: string;
  fromLabel: string;
  toLabel: string;
  toDeployment: DeploymentType;
  toSiteId?: string;
  reason: string;
  recordedBy: string;
  createdAt: string;
}

export type ShiftType = 'day' | 'night' | 'double';
export type RosterStatus = 'present' | 'absent' | 'relief' | 'late';

export interface RosterEntry {
  id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  staffId: string;
  staffName: string;
  siteId: string;
  siteName: string;
  shift: ShiftType;
  driverId?: string;
  driverName?: string;
  overtimeHours: number;
  holidayOvertimeHours: number;
  status: RosterStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollRun {
  id: string;
  month: string; // YYYY-MM
  exchangeRate: number;
  staffCount: number;
  totalGrossUsd: number;
  totalGrossZig: number;
  totalNssaEmpUsd: number;
  totalNssaEmpZig: number;
  totalPayeUsd: number;
  totalPayeZig: number;
  totalAidsLevyUsd: number;
  totalAidsLevyZig: number;
  totalNetUsd: number;
  totalNetZig: number;
  status: 'draft' | 'finalized';
  calculatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollEntry {
  id: string;
  month: string;
  staffId: string;
  employeeCode: string;
  fullName: string;
  nationalId?: string;
  nssaNumber?: string;
  tinNumber?: string;
  staffType?: string;
  siteName?: string;
  paySource: PayMode;
  loggedHours?: number;
  clockInSessions?: number;
  overtimeHours: number;
  holidayOvertimeHours: number;
  basicUsd: number;
  overtimeUsd: number;
  allowanceUsd: number;
  grossUsd: number;
  nssaEmpUsd: number;
  nssaEmprUsd: number;
  taxableUsd: number;
  payeUsd: number;
  aidsLevyUsd: number;
  otherDeductionsUsd: number;
  netUsd: number;
  basicZig: number;
  overtimeZig: number;
  allowanceZig: number;
  grossZig: number;
  nssaEmpZig: number;
  nssaEmprZig: number;
  taxableZig: number;
  payeZig: number;
  aidsLevyZig: number;
  otherDeductionsZig: number;
  netZig: number;
  bankDetails?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export type InvoiceStatus = 'draft' | 'sent' | 'partial' | 'paid' | 'overdue' | 'accepted' | 'declined';

export interface InvoiceDoc {
  id: string;
  docNumber: string;
  docType: 'invoice' | 'quote';
  siteId?: string;
  siteName?: string;
  clientName: string;
  clientEmail?: string;
  clientAddress?: string;
  issueDate: string;
  dueDate: string;
  month: string;
  currency: Currency;
  exchangeRateAtIssue: number;
  items: InvoiceLineItem[];
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  total: number;
  paidAmount: number;
  exchangeVarianceUsd: number;
  status: InvoiceStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
  date: string;
  paidCurrency: Currency;
  paidAmount: number;
  paymentRate: number;
  invoiceCurrency: Currency;
  appliedInvoiceAmount: number;
  varianceUsd: number;
  method: string;
  reference?: string;
  recordedBy: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  date: string;
  month: string;
  category: string;
  currency: Currency;
  amount: number;
  description: string;
  reference?: string;
  siteName?: string;
  recordedBy: string;
  createdAt: string;
}

export type StockCategory = 'uniform' | 'equipment' | 'rations';

export interface StockItem {
  id: string;
  sku: string;
  name: string;
  category: StockCategory;
  unit: string;
  quantity: number;
  reorderLevel: number;
  unitCostUsd: number;
  updatedAt: string;
}

export interface StockIssuance {
  id: string;
  date: string;
  itemId: string;
  itemName: string;
  category: StockCategory;
  action: 'issue' | 'return' | 'restock';
  quantity: number;
  staffId?: string;
  staffName?: string;
  notes?: string;
  recordedBy: string;
  createdAt: string;
}

export interface MoneyRequest {
  id: string;
  date: string;
  title: string;
  category: string;
  currency: Currency;
  amount: number;
  neededBy?: string;
  justification: string;
  requestedByUid: string;
  requestedByName: string;
  requestedByRole: string;
  status: 'pending' | 'approved' | 'declined';
  decidedByName?: string;
  decisionNotes?: string;
  decidedAt?: string;
  loggedAsExpense?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  date: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  module: string;
  action: string;
  summary: string;
  targetId?: string;
}

export const EXPENSE_CATEGORIES = [
  'Fuel & Transport',
  'Vehicle Maintenance',
  'Uniforms & Boots',
  'Security Equipment',
  'Guard Rations',
  'Communications & Radios',
  'Office Rent & Utilities',
  'Licences & Compliance',
  'Medical & Welfare',
  'Sundries',
] as const;

export const LOGO_URL = '/src/assets/images/cliff_security_logo_1796635260856.jpg';
export const BOOTSTRAP_ADMIN_EMAIL = 'ptkdenhere@gmail.com';
