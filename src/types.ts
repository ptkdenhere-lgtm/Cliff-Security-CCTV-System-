export type UserRole = 'admin' | 'controller' | 'hr' | 'finance' | 'sheq' | 'pending';
export type ActiveRole = 'admin' | 'controller' | 'hr' | 'finance' | 'sheq';
export type Currency = 'USD' | 'ZiG';

export type PageId =
  | 'dashboard'
  | 'chat'
  | 'sheq'
  | 'documents'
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
  necEmployeeRate?: number; // % e.g. 0.45
  necEmployerRate?: number; // % e.g. 0.45
  aidsLevyRate: number; // % e.g. 3
  vatRate: number; // % e.g. 15
  standardHoursPerMonth: number; // e.g. 208
  standardShiftHours?: number; // e.g. 12 hours per security shift before daily OT
  proratePayrollByHours?: boolean; // when true & staff has deployment shifts, prorate base salary by deployment hours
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
  necEmployeeRate: 0.45,
  necEmployerRate: 0.45,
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
  deductNssa?: boolean;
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
  dateOfBirth?: string;
  jobTitle?: string;
  employmentStatus?: 'Contract' | 'Permanent' | 'Probation';
  contractEndDate?: string;
  department?: string;
  grade?: string;
  leaveDue?: number;
  leaveTaken?: number;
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

export interface DeploymentSheetEntry {
  id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  shift: ShiftType;
  siteId: string;
  siteName: string;
  staffId: string;
  staffName: string;
  employeeCode: string;
  driverId?: string;
  driverName?: string;
  controllerUid: string;
  controllerName: string;
  hoursAssigned: number;
  overtimeHours: number;
  holidayOvertimeHours: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OccurrenceBookEntry {
  id: string;
  entryNumber: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  time: string; // HH:mm
  siteId?: string;
  siteName?: string;
  description: string;
  controllerUid: string;
  controllerName: string;
  signatureType: 'drawn' | 'typed';
  signatureDataUrl?: string;
  signatureTypedName?: string;
  remark: string;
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
  deductNssa?: boolean;
  tinNumber?: string;
  staffType?: string;
  siteName?: string;
  paySource: PayMode;
  loggedHours?: number;
  clockInSessions?: number;
  deploymentShifts?: number;
  deploymentHours?: number;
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
  dateOfBirth?: string;
  jobTitle?: string;
  employmentStatus?: string;
  startDate?: string;
  contractEndDate?: string;
  department?: string;
  grade?: string;
  leaveDue?: number;
  leaveTaken?: number;
  hourlyRateUsd?: number;
  hourlyRateZig?: number;
  shortTimeUsd?: number;
  shortTimeZig?: number;
  necEmpUsd?: number;
  necEmprUsd?: number;
  necEmpZig?: number;
  necEmprZig?: number;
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

export type BizLeadStage =
  | 'prospect'
  | 'presentation'
  | 'quoted'
  | 'contract_drafting'
  | 'mobilizing'
  | 'won'
  | 'lost';

export interface MobilizationChecklist {
  siteSurvey: boolean;
  postOrders: boolean;
  guardsAssigned: boolean;
  ppeIssued: boolean;
  handedOver: boolean;
}

export interface BizLead {
  id: string;
  clientName: string;
  contactPerson: string;
  phone?: string;
  email?: string;
  siteName: string;
  city: string;
  serviceScope: string;
  currency: Currency;
  estimatedMonthlyUsd: number;
  estimatedMonthlyZig: number;
  stage: BizLeadStage;
  marketingNotes?: string;
  contractNotes?: string;
  mobilizationChecklist: MobilizationChecklist;
  nextFollowUp?: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenderComplianceDocs {
  prazCert: boolean;
  zimraItf263: boolean;
  nssaClearance: boolean;
  cr6Cr14: boolean;
  companyProfile: boolean;
  insurance: boolean;
}

export type TenderStatus =
  | 'monitoring'
  | 'briefing_attended'
  | 'preparing_docs'
  | 'submitted'
  | 'awarded'
  | 'unsuccessful'
  | 'valid'
  | 'expiring';

export interface TenderRecord {
  id: string;
  kind: 'tender' | 'praz_compliance';
  referenceNo: string;
  procuringEntity: string;
  title: string;
  briefingDate?: string;
  submissionDeadline?: string;
  currency: Currency;
  bidValueUsd: number;
  bidValueZig: number;
  complianceDocs: TenderComplianceDocs;
  status: TenderStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type SheqEventKind =
  | 'risk_assessment'
  | 'safety_talk'
  | 'incident'
  | 'fire_drill'
  | 'ppe_welfare';

export interface SheqEvent {
  id: string;
  kind: SheqEventKind;
  date: string;
  month: string;
  siteId?: string;
  siteName: string;
  title: string;
  severityOrRating: 'low' | 'medium' | 'high' | 'critical' | 'pass' | 'needs_action';
  participantsCount: number;
  findings: string;
  correctiveAction?: string;
  conductedBy: string;
  status: 'open' | 'investigating' | 'closed';
  createdAt: string;
  updatedAt: string;
}

export interface ClientFeedback {
  id: string;
  kind: 'vip_care' | 'feedback' | 'complaint';
  date: string;
  month: string;
  siteId?: string;
  siteName: string;
  clientName: string;
  isVip: boolean;
  rating: number; // 1-5
  delegatedTo?: string;
  summary: string;
  resolutionNotes?: string;
  status: 'open' | 'in_progress' | 'resolved';
  resolvedDate?: string;
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type SheqOpsKind =
  | 'inspection_roster'
  | 'armory_audit'
  | 'vehicle_fuel'
  | 'appraisal';

export interface SheqOpsLog {
  id: string;
  kind: SheqOpsKind;
  date: string;
  month: string;
  siteId?: string;
  siteName?: string;
  staffId?: string;
  staffName?: string;
  vehicleReg?: string;
  odometerStart?: number;
  odometerEnd?: number;
  fuelLitres?: number;
  scoreOrCount?: number;
  title: string;
  details: string;
  status: 'scheduled' | 'completed' | 'action_required';
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type DocFolderCategory =
  | 'contracts'
  | 'tenders'
  | 'sheq'
  | 'proposals'
  | 'hr'
  | 'finance'
  | 'operations'
  | 'general';

export interface DocumentFolder {
  id: string;
  name: string;
  description: string;
  category: DocFolderCategory;
  isSystem?: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type DocumentCategory =
  | 'contract'
  | 'tender_pack'
  | 'praz_compliance'
  | 'quotation'
  | 'sheq_report'
  | 'audit_report'
  | 'policy'
  | 'other';

export type DocApprovalStatus =
  | 'stored'
  | 'pending_md_approval'
  | 'approved_signed'
  | 'declined';

export interface CompanyDocument {
  id: string;
  docNumber: string;
  title: string;
  folderId: string;
  folderName: string;
  docCategory: DocumentCategory;
  summary: string;
  siteId?: string;
  siteName?: string;
  clientName?: string;
  sourceRef?: string;
  fileId?: string;
  fileName?: string;
  fileMime?: string;
  fileSizeBytes?: number;
  approvalStatus: DocApprovalStatus;
  approvalUrgency?: 'standard' | 'urgent';
  approvalNote?: string;
  submittedForApprovalByUid?: string;
  submittedForApprovalByName?: string;
  submittedForApprovalByRole?: string;
  submittedAt?: string;
  signedByUid?: string;
  signedByName?: string;
  signedByTitle?: string;
  signedAt?: string;
  signatureType?: 'drawn' | 'typed';
  signatureDataUrl?: string;
  signatureTypedName?: string;
  decisionNotes?: string;
  uploadedByUid: string;
  uploadedByName: string;
  uploadedByRole: string;
  date: string;
  month: string;
  createdAt: string;
  updatedAt: string;
}

export type ChatMessageKind = 'text' | 'ai_reply' | 'system';

export interface ChatChannelInfo {
  id: string;
  name: string;
  description: string;
  officeOnly?: boolean;
  isAi?: boolean;
}

export interface ChatColleague {
  uid: string;
  displayName: string;
  username: string;
  email: string;
  role: ActiveRole;
  online: boolean;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  senderUid: string;
  senderName: string;
  senderRole: ActiveRole;
  recipientUid?: string;
  recipientName?: string;
  body: string;
  kind: ChatMessageKind;
  replyToId?: string;
  replyToSenderName?: string;
  replyToExcerpt?: string;
  reservedByUids: string[];
  isTeamReserved: boolean;
  reservedNote?: string;
  scheduledFor?: string;
  deliveryStatus: 'sent' | 'reserved_draft';
  createdAt: string;
  updatedAt: string;
}

export interface ChatNotification {
  id: string;
  recipientUid: string;
  senderUid: string;
  senderName: string;
  senderRole: ActiveRole;
  channelId: string;
  channelLabel: string;
  messageId: string;
  excerpt: string;
  kind: 'reply' | 'direct' | 'channel' | 'mention' | 'reserved' | 'request' | 'approval';
  read: boolean;
  createdAt: string;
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

export const LOGO_URL = '/assets/aistudio/WhatsApp_Image_2026-12-16_at_13.22.48__1__6b93908d.jpeg';
export const BOOTSTRAP_ADMIN_EMAIL = 'ptkdenhere@gmail.com';
