import type { DocFolderCategory } from '../types';

export interface DefaultFolderSeed {
  id: string;
  name: string;
  description: string;
  category: DocFolderCategory;
  isSystem: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export function buildDefaultFolders(nowIso: string): DefaultFolderSeed[] {
  return [
    {
      id: 'fld_contracts',
      name: 'Service Contracts & SLAs',
      description: 'Client guarding contracts, service level agreements & renewals',
      category: 'contracts',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fld_tenders_praz',
      name: 'Tenders & PRAZ Compliance',
      description: 'Tender submissions, PRAZ certificates, ZIMRA ITF263, NSSA & CR6/CR14',
      category: 'tenders',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fld_sheq_safety',
      name: 'SHEQ, Drills & Risk Assessments',
      description: 'Safety talks, site risk assessments, fire drill logs & incident reports',
      category: 'sheq',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fld_quotations_proposals',
      name: 'Quotations & Proposals',
      description: 'Client security proposals, pricing schedules & upsell quotations',
      category: 'proposals',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fld_ops_audits',
      name: 'Operations, Fleet & Armory Audits',
      description: 'Monthly SHEQ reports, armory audits, vehicle fuel logs & site checklists',
      category: 'operations',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fld_hr_staff',
      name: 'HR & Staff Compliance',
      description: 'Guard vetting, police clearances, contracts & disciplinary records',
      category: 'hr',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fld_finance_approvals',
      name: 'Finance & Signed Approvals',
      description: 'MD/CEO signed authorizations, tax compliance & banking documents',
      category: 'finance',
      isSystem: true,
      createdBy: 'system',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}
