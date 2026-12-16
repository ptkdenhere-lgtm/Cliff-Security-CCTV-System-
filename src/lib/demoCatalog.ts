import type { ActiveRole } from '../types';

export interface DemoAccountTemplate {
  role: ActiveRole;
  label: string;
  username: string;
  displayName: string;
  defaultDemoPassword: string;
  defaultStaffId?: string;
  defaultStaffName?: string;
  allowedSummary: string;
  restrictedSummary: string;
}

export const DEMO_TEAM_TEMPLATES: DemoAccountTemplate[] = [
  {
    role: 'admin',
    label: 'Admin',
    username: 'admin.demo',
    displayName: 'Demo Administrator (MD / CEO)',
    defaultDemoPassword: 'CliffAdmin!2026',
    allowedSummary:
      'Full access to all modules, MD/CEO Document Approvals & Digital Signing, Document Vault folders, Audit Trail, and Users & Settings.',
    restrictedSummary: 'None (unrestricted executive/owner role).',
  },
  {
    role: 'controller',
    label: 'Controller',
    username: 'controller.demo',
    displayName: 'Demo Operations Controller',
    defaultDemoPassword: 'CliffCtrl!2026',
    allowedSummary:
      'Dashboard (ops only), Document Vault folders, Deployment Sheet, Controller OB & Roster, Sites & Transfers, Requests (submit), Daily Records.',
    restrictedSummary:
      'No Payroll, Billing/Quotes, Expenses, Stock, Staff register/pay, Audit, Settings, or MD signing.',
  },
  {
    role: 'hr',
    label: 'HR',
    username: 'hr.demo',
    displayName: 'Demo HR Officer',
    defaultDemoPassword: 'CliffHr!2026',
    allowedSummary:
      'Dashboard (ops only), Document Vault folders, Staff Register, Stock & Issuances, Requests (submit), Daily Records.',
    restrictedSummary:
      'No Sites, Roster, Payroll, Billing/Quotes, Expenses, Audit, Settings, or MD signing.',
  },
  {
    role: 'finance',
    label: 'Finance',
    username: 'finance.demo',
    displayName: 'Demo Finance Officer',
    defaultDemoPassword: 'CliffFin!2026',
    allowedSummary:
      'Dashboard (financials), Document Vault folders, Payroll, Billing & Quotes, Expenses, Requests (approve/decline), Daily Records, Settings (rates only).',
    restrictedSummary:
      'No Staff register, Sites, Roster, Stock, Audit Trail, User Management, or MD signing.',
  },
  {
    role: 'sheq',
    label: 'SHEQ',
    username: 'sheq.demo',
    displayName: 'Demo SHEQ & BizDev Officer',
    defaultDemoPassword: 'CliffSheq!2026',
    allowedSummary:
      'Dashboard (ops only), SHEQ & BizDev, Document Vault (store & send docs to MD/CEO/Admin for approval), Sites & Startups, Roster (read-only), Quotations, Requests (submit), Daily Records.',
    restrictedSummary:
      'Cannot self-approve/sign MD documents, issue Tax Invoices/Payments, run Payroll, edit Staff pay, or view Audit Trail/Settings.',
  },
];

export function getDemoEmail(username: string, domain?: string): string {
  const cleanDomain =
    (domain || 'cliffsecurity.co.zw').trim().toLowerCase().replace(/^@/, '') ||
    'cliffsecurity.co.zw';
  const cleanUser = String(username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60);
  return `${cleanUser}@${cleanDomain}`;
}
