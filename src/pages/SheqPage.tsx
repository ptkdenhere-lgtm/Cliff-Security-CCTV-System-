import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  db,
  deleteDoc,
  doc,
  getDocs,
  handleFirestoreError,
  limit,
  OperationType,
  query,
  setDoc,
  updateDoc,
} from '../lib/dataClient';
import {
  AlertTriangle,
  Briefcase,
  ClipboardCheck,
  Edit3,
  FileCheck2,
  FilePlus2,
  HeartHandshake,
  Plus,
  Printer,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { BrandLogo } from '../components/BrandLogo';
import { useToast } from '../components/Toast';
import {
  addDaysIso,
  currentMonthIso,
  formatDateShort,
  formatMonthLabel,
  formatUsd,
  formatZig,
  makeId,
  round2,
  todayIso,
} from '../lib/format';
import { logAudit } from '../lib/audit';
import type {
  BizLead,
  BizLeadStage,
  ClientFeedback,
  CompanyDocument,
  Currency,
  DocumentCategory,
  PageId,
  SheqEvent,
  SheqEventKind,
  SheqOpsKind,
  SheqOpsLog,
  Site,
  StaffMember,
  TenderRecord,
  TenderStatus,
} from '../types';

type SheqTab = 'bizdev' | 'sheq_events' | 'client_care' | 'ops_audits' | 'monthly_report';

const LEAD_STAGE_LABELS: Record<BizLeadStage, string> = {
  prospect: 'Prospecting',
  presentation: 'Presentation & Marketing',
  quoted: 'Quoted / Upsell',
  contract_drafting: 'Contract Drafting',
  mobilizing: 'Startup & Mobilization',
  won: 'Won / Active',
  lost: 'Lost',
};

const TENDER_STATUS_LABELS: Record<TenderStatus, string> = {
  monitoring: 'Monitoring',
  briefing_attended: 'Briefing Attended',
  preparing_docs: 'Preparing Docs',
  submitted: 'Submitted',
  awarded: 'Awarded',
  unsuccessful: 'Unsuccessful',
  valid: 'PRAZ Valid',
  expiring: 'Expiring Soon',
};

const SHEQ_KIND_LABELS: Record<SheqEventKind, string> = {
  risk_assessment: 'Weekly Risk Assessment',
  safety_talk: 'Guard Safety Talk',
  incident: 'Incident & Investigation',
  fire_drill: 'Emergency & Fire Drill',
  ppe_welfare: 'PPE & Welfare Check',
};

const OPS_KIND_LABELS: Record<SheqOpsKind, string> = {
  inspection_roster: 'Guard Inspection & Field Report',
  vehicle_fuel: 'Vehicle & Fuel Control',
  armory_audit: 'Equipment & Armory Audit',
  appraisal: 'Subordinate Appraisal',
};

const COMPLIANCE_DOC_KEYS: Array<{ key: keyof TenderRecord['complianceDocs']; label: string }> = [
  { key: 'prazCert', label: 'PRAZ Registration' },
  { key: 'zimraItf263', label: 'ZIMRA ITF263' },
  { key: 'nssaClearance', label: 'NSSA Clearance' },
  { key: 'cr6Cr14', label: 'CR6 / CR14' },
  { key: 'companyProfile', label: 'Company Profile' },
  { key: 'insurance', label: 'Public Liability Insurance' },
];

const MOBILIZATION_KEYS: Array<{ key: keyof BizLead['mobilizationChecklist']; label: string }> = [
  { key: 'siteSurvey', label: 'Site Risk Survey' },
  { key: 'postOrders', label: 'Post Orders & Contract' },
  { key: 'guardsAssigned', label: 'Guards Assigned' },
  { key: 'ppeIssued', label: 'PPE & Equipment Issued' },
  { key: 'handedOver', label: 'Client Handover Complete' },
];

interface SheqPageProps {
  onNavigate?: (page: PageId) => void;
}

export function SheqPage({ onNavigate }: SheqPageProps) {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const canEdit = effectiveRole === 'admin' || effectiveRole === 'sheq';

  const [tab, setTab] = useState<SheqTab>('bizdev');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [reportMonth, setReportMonth] = useState(currentMonthIso());

  const [leads, setLeads] = useState<BizLead[]>([]);
  const [tenders, setTenders] = useState<TenderRecord[]>([]);
  const [events, setEvents] = useState<SheqEvent[]>([]);
  const [feedbackList, setFeedbackList] = useState<ClientFeedback[]>([]);
  const [opsLogs, setOpsLogs] = useState<SheqOpsLog[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);

  const [eventFilter, setEventFilter] = useState<'all' | SheqEventKind>('all');
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | ClientFeedback['kind']>('all');
  const [opsFilter, setOpsFilter] = useState<'all' | SheqOpsKind>('all');

  // Modals
  const [saving, setSaving] = useState(false);
  const [sendingDocKey, setSendingDocKey] = useState<string | null>(null);

  // BizLead modal
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<BizLead | null>(null);
  const [leadForm, setLeadForm] = useState({
    clientName: '',
    contactPerson: '',
    phone: '',
    email: '',
    siteName: '',
    city: 'Harare',
    serviceScope: '',
    currency: 'USD' as Currency,
    estimatedMonthlyUsd: 1600,
    estimatedMonthlyZig: 0,
    stage: 'prospect' as BizLeadStage,
    marketingNotes: '',
    contractNotes: '',
    nextFollowUp: addDaysIso(todayIso(), 5),
    mobilizationChecklist: {
      siteSurvey: false,
      postOrders: false,
      guardsAssigned: false,
      ppeIssued: false,
      handedOver: false,
    },
  });

  // Tender modal
  const [tenderModalOpen, setTenderModalOpen] = useState(false);
  const [editingTender, setEditingTender] = useState<TenderRecord | null>(null);
  const [tenderForm, setTenderForm] = useState({
    kind: 'tender' as 'tender' | 'praz_compliance',
    referenceNo: '',
    procuringEntity: '',
    title: '',
    briefingDate: todayIso(),
    submissionDeadline: addDaysIso(todayIso(), 14),
    currency: 'USD' as Currency,
    bidValueUsd: 0,
    bidValueZig: 0,
    status: 'monitoring' as TenderStatus,
    notes: '',
    complianceDocs: {
      prazCert: true,
      zimraItf263: true,
      nssaClearance: true,
      cr6Cr14: true,
      companyProfile: true,
      insurance: true,
    },
  });

  // SHEQ Event modal
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<SheqEvent | null>(null);
  const [eventForm, setEventForm] = useState({
    kind: 'risk_assessment' as SheqEventKind,
    date: todayIso(),
    siteId: '',
    siteName: '',
    title: '',
    severityOrRating: 'low' as SheqEvent['severityOrRating'],
    participantsCount: 4,
    findings: '',
    correctiveAction: '',
    status: 'open' as SheqEvent['status'],
  });

  // Client Care / Feedback / Complaint modal
  const [fbModalOpen, setFbModalOpen] = useState(false);
  const [editingFb, setEditingFb] = useState<ClientFeedback | null>(null);
  const [fbForm, setFbForm] = useState({
    kind: 'complaint' as ClientFeedback['kind'],
    date: todayIso(),
    siteId: '',
    siteName: '',
    clientName: '',
    isVip: false,
    rating: 4,
    delegatedTo: '',
    summary: '',
    resolutionNotes: '',
    status: 'open' as ClientFeedback['status'],
  });

  // Ops / Fleet / Armory / Appraisal modal
  const [opsModalOpen, setOpsModalOpen] = useState(false);
  const [editingOps, setEditingOps] = useState<SheqOpsLog | null>(null);
  const [opsForm, setOpsForm] = useState({
    kind: 'inspection_roster' as SheqOpsKind,
    date: todayIso(),
    siteId: '',
    siteName: '',
    staffId: '',
    staffName: '',
    vehicleReg: '',
    odometerStart: 0,
    odometerEnd: 0,
    fuelLitres: 0,
    scoreOrCount: 90,
    title: '',
    details: '',
    status: 'completed' as SheqOpsLog['status'],
  });

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [ldSnap, tnSnap, evSnap, fbSnap, opSnap, siSnap, stSnap] = await Promise.all([
        getDocs(query(collection(db, 'bizLeads'), limit(300))),
        getDocs(query(collection(db, 'tenders'), limit(200))),
        getDocs(query(collection(db, 'sheqEvents'), limit(400))),
        getDocs(query(collection(db, 'clientFeedback'), limit(400))),
        getDocs(query(collection(db, 'sheqOpsLogs'), limit(400))),
        getDocs(query(collection(db, 'sites'), limit(200))),
        getDocs(query(collection(db, 'staff'), limit(500))),
      ]);
      setLeads(
        ldSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<BizLead, 'id'>) }))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setTenders(
        tnSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TenderRecord, 'id'>) }))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setEvents(
        evSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SheqEvent, 'id'>) }))
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      );
      setFeedbackList(
        fbSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ClientFeedback, 'id'>) }))
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      );
      setOpsLogs(
        opSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SheqOpsLog, 'id'>) }))
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      );
      setSites(
        siSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .sort((a, b) => a.siteName.localeCompare(b.siteName))
      );
      setStaff(
        stSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .filter((s) => s.status === 'active')
          .sort((a, b) => a.fullName.localeCompare(b.fullName))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'sheq');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // --- BizLead Handlers ---
  const openLeadModal = (lead?: BizLead) => {
    if (lead) {
      setEditingLead(lead);
      setLeadForm({
        clientName: lead.clientName,
        contactPerson: lead.contactPerson,
        phone: lead.phone || '',
        email: lead.email || '',
        siteName: lead.siteName,
        city: lead.city || 'Harare',
        serviceScope: lead.serviceScope,
        currency: lead.currency,
        estimatedMonthlyUsd: lead.estimatedMonthlyUsd,
        estimatedMonthlyZig: lead.estimatedMonthlyZig,
        stage: lead.stage,
        marketingNotes: lead.marketingNotes || '',
        contractNotes: lead.contractNotes || '',
        nextFollowUp: lead.nextFollowUp || todayIso(),
        mobilizationChecklist: { ...lead.mobilizationChecklist },
      });
    } else {
      setEditingLead(null);
      setLeadForm({
        clientName: '',
        contactPerson: '',
        phone: '',
        email: '',
        siteName: '',
        city: 'Harare',
        serviceScope: '2 Day / 2 Night uniformed guards + patrol supervision',
        currency: 'USD',
        estimatedMonthlyUsd: 1600,
        estimatedMonthlyZig: 0,
        stage: 'prospect',
        marketingNotes: '',
        contractNotes: '',
        nextFollowUp: addDaysIso(todayIso(), 5),
        mobilizationChecklist: {
          siteSurvey: false,
          postOrders: false,
          guardsAssigned: false,
          ppeIssued: false,
          handedOver: false,
        },
      });
    }
    setLeadModalOpen(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editingLead ? editingLead.id : makeId('lead');
      const payload: Omit<BizLead, 'id'> = {
        clientName: leadForm.clientName.trim().slice(0, 120),
        contactPerson: leadForm.contactPerson.trim().slice(0, 100),
        phone: leadForm.phone.trim().slice(0, 40),
        email: leadForm.email.trim().slice(0, 120),
        siteName: leadForm.siteName.trim().slice(0, 120),
        city: leadForm.city.trim().slice(0, 60) || 'Harare',
        serviceScope: leadForm.serviceScope.trim().slice(0, 300),
        currency: leadForm.currency,
        estimatedMonthlyUsd: round2(Number(leadForm.estimatedMonthlyUsd) || 0),
        estimatedMonthlyZig: round2(Number(leadForm.estimatedMonthlyZig) || 0),
        stage: leadForm.stage,
        marketingNotes: leadForm.marketingNotes.trim().slice(0, 500),
        contractNotes: leadForm.contractNotes.trim().slice(0, 500),
        mobilizationChecklist: leadForm.mobilizationChecklist,
        nextFollowUp: leadForm.nextFollowUp,
        ownerName: editingLead?.ownerName || profile.displayName,
        createdAt: editingLead?.createdAt || now,
        updatedAt: now,
      };
      if (editingLead) {
        await updateDoc(doc(db, 'bizLeads', id), payload);
      } else {
        await setDoc(doc(db, 'bizLeads', id), payload);
      }
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: editingLead ? 'update' : 'create',
        summary: `${editingLead ? 'Updated' : 'Created'} client lead ${payload.clientName} (${LEAD_STAGE_LABELS[payload.stage]}).`,
        targetId: id,
      });
      notify(editingLead ? 'Client opportunity updated.' : 'Client opportunity added.');
      setLeadModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'bizLeads');
    } finally {
      setSaving(false);
    }
  };

  const handleMobilizeLeadToSite = async (lead: BizLead) => {
    if (!profile || !canEdit) return;
    const alreadyExists = sites.some(
      (s) => s.siteName.toLowerCase() === lead.siteName.trim().toLowerCase()
    );
    if (alreadyExists) {
      notify(`Site "${lead.siteName}" is already in the Sites register.`);
      return;
    }
    try {
      const now = new Date().toISOString();
      const siteId = makeId('site');
      const codePrefix = lead.city.toLowerCase().includes('bulawayo')
        ? 'BYO'
        : lead.city.toLowerCase().includes('gweru')
        ? 'GWE'
        : 'HRE';
      const siteCode = `${codePrefix}-${String(sites.length + 1).padStart(3, '0')}`;
      await setDoc(doc(db, 'sites', siteId), {
        siteCode,
        clientName: lead.clientName,
        clientEmail: lead.email || '',
        clientPhone: lead.phone || '',
        clientAddress: `${lead.siteName}, ${lead.city}`,
        siteName: lead.siteName,
        city: lead.city,
        isOutOfTown: lead.city.toLowerCase() !== 'harare',
        requiredDay: 2,
        requiredNight: 2,
        billingCurrency: lead.currency,
        contractRateUsd: lead.estimatedMonthlyUsd,
        contractRateZig: lead.estimatedMonthlyZig,
        guardRateUsd: 220,
        guardRateZig: 0,
        chargeVat: true,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
      await updateDoc(doc(db, 'bizLeads', lead.id), {
        stage: 'won',
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: 'create',
        summary: `Mobilized lead ${lead.clientName} into active site ${lead.siteName} (${siteCode}).`,
        targetId: siteId,
      });
      notify(`Created active site ${lead.siteName} (${siteCode}) from pipeline.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'sites');
    }
  };

  // --- Tender & PRAZ Handlers ---
  const openTenderModal = (tender?: TenderRecord) => {
    if (tender) {
      setEditingTender(tender);
      setTenderForm({
        kind: tender.kind,
        referenceNo: tender.referenceNo,
        procuringEntity: tender.procuringEntity,
        title: tender.title,
        briefingDate: tender.briefingDate || todayIso(),
        submissionDeadline: tender.submissionDeadline || addDaysIso(todayIso(), 14),
        currency: tender.currency,
        bidValueUsd: tender.bidValueUsd,
        bidValueZig: tender.bidValueZig,
        status: tender.status,
        notes: tender.notes || '',
        complianceDocs: { ...tender.complianceDocs },
      });
    } else {
      setEditingTender(null);
      setTenderForm({
        kind: 'tender',
        referenceNo: '',
        procuringEntity: '',
        title: '',
        briefingDate: todayIso(),
        submissionDeadline: addDaysIso(todayIso(), 14),
        currency: 'USD',
        bidValueUsd: 12000,
        bidValueZig: 0,
        status: 'monitoring',
        notes: '',
        complianceDocs: {
          prazCert: true,
          zimraItf263: true,
          nssaClearance: true,
          cr6Cr14: true,
          companyProfile: true,
          insurance: true,
        },
      });
    }
    setTenderModalOpen(true);
  };

  const handleSaveTender = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editingTender ? editingTender.id : makeId('tnd');
      const payload: Omit<TenderRecord, 'id'> = {
        kind: tenderForm.kind,
        referenceNo: tenderForm.referenceNo.trim().slice(0, 60),
        procuringEntity: tenderForm.procuringEntity.trim().slice(0, 140),
        title: tenderForm.title.trim().slice(0, 180),
        briefingDate: tenderForm.briefingDate,
        submissionDeadline: tenderForm.submissionDeadline,
        currency: tenderForm.currency,
        bidValueUsd: round2(Number(tenderForm.bidValueUsd) || 0),
        bidValueZig: round2(Number(tenderForm.bidValueZig) || 0),
        complianceDocs: tenderForm.complianceDocs,
        status: tenderForm.status,
        notes: tenderForm.notes.trim().slice(0, 500),
        createdAt: editingTender?.createdAt || now,
        updatedAt: now,
      };
      if (editingTender) {
        await updateDoc(doc(db, 'tenders', id), payload);
      } else {
        await setDoc(doc(db, 'tenders', id), payload);
      }
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: editingTender ? 'update' : 'create',
        summary: `${editingTender ? 'Updated' : 'Recorded'} ${payload.kind === 'praz_compliance' ? 'PRAZ compliance' : 'tender'} ${payload.referenceNo} (${payload.procuringEntity}).`,
        targetId: id,
      });
      notify('Tender / PRAZ compliance record saved.');
      setTenderModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'tenders');
    } finally {
      setSaving(false);
    }
  };

  const handleSendDocToMd = async (params: {
    key: string;
    title: string;
    folderId: string;
    folderName: string;
    docCategory: DocumentCategory;
    clientName?: string;
    siteName?: string;
    summary: string;
    sourceRef?: string;
  }) => {
    if (!user || !profile || !canEdit) return;
    setSendingDocKey(params.key);
    try {
      const now = new Date().toISOString();
      const id = makeId('doc');
      const docNumber = `DOC-${String(Date.now()).slice(-6)}`;
      const payload: Omit<CompanyDocument, 'id'> = {
        docNumber,
        title: params.title.slice(0, 180),
        folderId: params.folderId,
        folderName: params.folderName,
        docCategory: params.docCategory,
        summary: params.summary.slice(0, 1200),
        clientName: params.clientName || '',
        siteName: params.siteName || '',
        sourceRef: params.sourceRef || '',
        approvalStatus: 'pending_md_approval',
        approvalUrgency: 'standard',
        approvalNote:
          'Submitted from SHEQ & Business Development for MD / CEO review and signature.',
        submittedForApprovalByUid: user.uid,
        submittedForApprovalByName: profile.displayName,
        submittedForApprovalByRole: profile.role,
        submittedAt: now,
        uploadedByUid: user.uid,
        uploadedByName: profile.displayName,
        uploadedByRole: profile.role,
        date: todayIso(),
        month: currentMonthIso(),
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'documents', id), payload);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: 'submit',
        summary: `Submitted ${docNumber} (${payload.title}) to MD / CEO for approval & signature.`,
        targetId: id,
      });
      notify(`Sent "${payload.title}" to MD / CEO & Document Vault for signature.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'documents');
    } finally {
      setSendingDocKey(null);
    }
  };

  // --- SHEQ Events Handlers ---
  const openEventModal = (ev?: SheqEvent) => {
    if (ev) {
      setEditingEvent(ev);
      setEventForm({
        kind: ev.kind,
        date: ev.date,
        siteId: ev.siteId || '',
        siteName: ev.siteName,
        title: ev.title,
        severityOrRating: ev.severityOrRating,
        participantsCount: ev.participantsCount,
        findings: ev.findings,
        correctiveAction: ev.correctiveAction || '',
        status: ev.status,
      });
    } else {
      const firstSite = sites[0];
      setEditingEvent(null);
      setEventForm({
        kind: 'risk_assessment',
        date: todayIso(),
        siteId: firstSite?.id || '',
        siteName: firstSite?.siteName || 'Head Office',
        title: '',
        severityOrRating: 'low',
        participantsCount: 4,
        findings: '',
        correctiveAction: '',
        status: 'open',
      });
    }
    setEventModalOpen(true);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editingEvent ? editingEvent.id : makeId('shq');
      const selectedSite = sites.find((s) => s.id === eventForm.siteId);
      const siteName = selectedSite ? selectedSite.siteName : eventForm.siteName || 'Head Office';
      const payload: Omit<SheqEvent, 'id'> = {
        kind: eventForm.kind,
        date: eventForm.date,
        month: eventForm.date.slice(0, 7),
        siteId: eventForm.siteId,
        siteName,
        title: eventForm.title.trim().slice(0, 160),
        severityOrRating: eventForm.severityOrRating,
        participantsCount: Math.max(0, Number(eventForm.participantsCount) || 0),
        findings: eventForm.findings.trim().slice(0, 600),
        correctiveAction: eventForm.correctiveAction.trim().slice(0, 500),
        conductedBy: editingEvent?.conductedBy || profile.displayName,
        status: eventForm.status,
        createdAt: editingEvent?.createdAt || now,
        updatedAt: now,
      };
      if (editingEvent) {
        await updateDoc(doc(db, 'sheqEvents', id), payload);
      } else {
        await setDoc(doc(db, 'sheqEvents', id), payload);
      }
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: editingEvent ? 'update' : 'create',
        summary: `${SHEQ_KIND_LABELS[payload.kind]} at ${siteName}: ${payload.title}.`,
        targetId: id,
      });
      notify('SHEQ safety record saved.');
      setEventModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'sheqEvents');
    } finally {
      setSaving(false);
    }
  };

  // --- Client Feedback & Complaints Handlers ---
  const openFbModal = (fb?: ClientFeedback) => {
    if (fb) {
      setEditingFb(fb);
      setFbForm({
        kind: fb.kind,
        date: fb.date,
        siteId: fb.siteId || '',
        siteName: fb.siteName,
        clientName: fb.clientName,
        isVip: fb.isVip,
        rating: fb.rating,
        delegatedTo: fb.delegatedTo || '',
        summary: fb.summary,
        resolutionNotes: fb.resolutionNotes || '',
        status: fb.status,
      });
    } else {
      const firstSite = sites[0];
      setEditingFb(null);
      setFbForm({
        kind: 'complaint',
        date: todayIso(),
        siteId: firstSite?.id || '',
        siteName: firstSite?.siteName || '',
        clientName: firstSite?.clientName || '',
        isVip: false,
        rating: 4,
        delegatedTo: profile?.displayName || '',
        summary: '',
        resolutionNotes: '',
        status: 'open',
      });
    }
    setFbModalOpen(true);
  };

  const handleSaveFb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editingFb ? editingFb.id : makeId('fbk');
      const selectedSite = sites.find((s) => s.id === fbForm.siteId);
      const siteName = selectedSite ? selectedSite.siteName : fbForm.siteName || 'Client Site';
      const payload: Omit<ClientFeedback, 'id'> = {
        kind: fbForm.kind,
        date: fbForm.date,
        month: fbForm.date.slice(0, 7),
        siteId: fbForm.siteId,
        siteName,
        clientName: (fbForm.clientName || selectedSite?.clientName || 'Client').trim().slice(0, 120),
        isVip: fbForm.isVip,
        rating: Math.min(5, Math.max(1, Number(fbForm.rating) || 4)),
        delegatedTo: fbForm.delegatedTo.trim().slice(0, 100),
        summary: fbForm.summary.trim().slice(0, 600),
        resolutionNotes: fbForm.resolutionNotes.trim().slice(0, 500),
        status: fbForm.status,
        resolvedDate:
          fbForm.status === 'resolved' ? editingFb?.resolvedDate || todayIso() : undefined,
        recordedBy: editingFb?.recordedBy || profile.displayName,
        createdAt: editingFb?.createdAt || now,
        updatedAt: now,
      };
      if (editingFb) {
        await updateDoc(doc(db, 'clientFeedback', id), payload);
      } else {
        await setDoc(doc(db, 'clientFeedback', id), payload);
      }
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: editingFb ? 'update' : 'create',
        summary: `Client ${payload.kind} for ${payload.clientName} (${payload.status}).`,
        targetId: id,
      });
      notify('Client relations record saved.');
      setFbModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'clientFeedback');
    } finally {
      setSaving(false);
    }
  };

  // --- Ops, Fleet, Armory & Appraisals Handlers ---
  const openOpsModal = (op?: SheqOpsLog) => {
    if (op) {
      setEditingOps(op);
      setOpsForm({
        kind: op.kind,
        date: op.date,
        siteId: op.siteId || '',
        siteName: op.siteName || '',
        staffId: op.staffId || '',
        staffName: op.staffName || '',
        vehicleReg: op.vehicleReg || '',
        odometerStart: op.odometerStart || 0,
        odometerEnd: op.odometerEnd || 0,
        fuelLitres: op.fuelLitres || 0,
        scoreOrCount: op.scoreOrCount || 0,
        title: op.title,
        details: op.details,
        status: op.status,
      });
    } else {
      const firstSite = sites[0];
      const firstStaff = staff[0];
      setEditingOps(null);
      setOpsForm({
        kind: 'inspection_roster',
        date: todayIso(),
        siteId: firstSite?.id || '',
        siteName: firstSite?.siteName || '',
        staffId: firstStaff?.id || '',
        staffName: firstStaff?.fullName || '',
        vehicleReg: 'AFD 4921',
        odometerStart: 0,
        odometerEnd: 0,
        fuelLitres: 0,
        scoreOrCount: 90,
        title: '',
        details: '',
        status: 'completed',
      });
    }
    setOpsModalOpen(true);
  };

  const handleSaveOps = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editingOps ? editingOps.id : makeId('sop');
      const selectedSite = sites.find((s) => s.id === opsForm.siteId);
      const selectedStaff = staff.find((s) => s.id === opsForm.staffId);
      const payload: Omit<SheqOpsLog, 'id'> = {
        kind: opsForm.kind,
        date: opsForm.date,
        month: opsForm.date.slice(0, 7),
        siteId: opsForm.siteId,
        siteName: selectedSite ? selectedSite.siteName : opsForm.siteName || 'Head Office',
        staffId: opsForm.staffId,
        staffName: selectedStaff ? selectedStaff.fullName : opsForm.staffName,
        vehicleReg: opsForm.vehicleReg.trim().toUpperCase().slice(0, 30),
        odometerStart: Number(opsForm.odometerStart) || 0,
        odometerEnd: Number(opsForm.odometerEnd) || 0,
        fuelLitres: round2(Number(opsForm.fuelLitres) || 0),
        scoreOrCount: Number(opsForm.scoreOrCount) || 0,
        title: opsForm.title.trim().slice(0, 160),
        details: opsForm.details.trim().slice(0, 600),
        status: opsForm.status,
        recordedBy: editingOps?.recordedBy || profile.displayName,
        createdAt: editingOps?.createdAt || now,
        updatedAt: now,
      };
      if (editingOps) {
        await updateDoc(doc(db, 'sheqOpsLogs', id), payload);
      } else {
        await setDoc(doc(db, 'sheqOpsLogs', id), payload);
      }
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: editingOps ? 'update' : 'create',
        summary: `${OPS_KIND_LABELS[payload.kind]}: ${payload.title}.`,
        targetId: id,
      });
      notify('Operations & audit log saved.');
      setOpsModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'sheqOpsLogs');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecord = async (colName: string, id: string, label: string) => {
    if (!profile || !canEdit) return;
    try {
      await deleteDoc(doc(db, colName, id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sheq',
        action: 'delete',
        summary: `Deleted ${label}.`,
        targetId: id,
      });
      notify(`Deleted ${label}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `${colName}/${id}`);
    }
  };

  // --- Computed Metrics ---
  const activePipelineUsd = useMemo(
    () =>
      leads
        .filter((l) => l.stage !== 'lost')
        .reduce(
          (acc, l) =>
            acc +
            (l.currency === 'USD'
              ? l.estimatedMonthlyUsd
              : l.estimatedMonthlyZig / (settings.exchangeRate || 1)),
          0
        ),
    [leads, settings.exchangeRate]
  );

  const openIncidentsCount = events.filter(
    (e) => e.kind === 'incident' && e.status !== 'closed'
  ).length;
  const openComplaintsCount = feedbackList.filter(
    (f) => f.kind === 'complaint' && f.status !== 'resolved'
  ).length;
  const activeTendersCount = tenders.filter(
    (t) =>
      t.kind === 'tender' &&
      ['monitoring', 'briefing_attended', 'preparing_docs', 'submitted'].includes(t.status)
  ).length;

  const q = search.trim().toLowerCase();

  const filteredLeads = useMemo(
    () =>
      leads.filter(
        (l) =>
          !q ||
          l.clientName.toLowerCase().includes(q) ||
          l.siteName.toLowerCase().includes(q) ||
          l.city.toLowerCase().includes(q)
      ),
    [leads, q]
  );

  const filteredTenders = useMemo(
    () =>
      tenders.filter(
        (t) =>
          !q ||
          t.referenceNo.toLowerCase().includes(q) ||
          t.procuringEntity.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q)
      ),
    [tenders, q]
  );

  const filteredEvents = useMemo(
    () =>
      events.filter((e) => {
        if (eventFilter !== 'all' && e.kind !== eventFilter) return false;
        if (!q) return true;
        return (
          e.title.toLowerCase().includes(q) ||
          e.siteName.toLowerCase().includes(q) ||
          e.findings.toLowerCase().includes(q)
        );
      }),
    [events, eventFilter, q]
  );

  const filteredFeedback = useMemo(
    () =>
      feedbackList.filter((f) => {
        if (feedbackFilter !== 'all' && f.kind !== feedbackFilter) return false;
        if (!q) return true;
        return (
          f.clientName.toLowerCase().includes(q) ||
          f.siteName.toLowerCase().includes(q) ||
          f.summary.toLowerCase().includes(q)
        );
      }),
    [feedbackList, feedbackFilter, q]
  );

  const filteredOps = useMemo(
    () =>
      opsLogs.filter((o) => {
        if (opsFilter !== 'all' && o.kind !== opsFilter) return false;
        if (!q) return true;
        return (
          o.title.toLowerCase().includes(q) ||
          (o.siteName || '').toLowerCase().includes(q) ||
          (o.staffName || '').toLowerCase().includes(q) ||
          (o.vehicleReg || '').toLowerCase().includes(q)
        );
      }),
    [opsLogs, opsFilter, q]
  );

  // Monthly Report Aggregates
  const monthEvents = events.filter((e) => e.month === reportMonth);
  const monthFeedback = feedbackList.filter((f) => f.month === reportMonth);
  const monthOps = opsLogs.filter((o) => o.month === reportMonth);
  const monthFuelLogs = monthOps.filter((o) => o.kind === 'vehicle_fuel');
  const monthFuelLitres = round2(monthFuelLogs.reduce((a, b) => a + (b.fuelLitres || 0), 0));
  const monthDistanceKm = monthFuelLogs.reduce(
    (a, b) => a + Math.max(0, (b.odometerEnd || 0) - (b.odometerStart || 0)),
    0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print-hidden">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
            SHEQ, Business Development &amp; Audits
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Tenders &amp; PRAZ compliance, client pipeline &amp; site mobilization, safety drills,
            VIP care, complaints, fleet fuel &amp; armory audits
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter client, site, ref..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-48"
            />
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Prepare quote
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 print-hidden">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Monthly pipeline value</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {formatUsd(activePipelineUsd)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost').length} active leads ·{' '}
            {leads.filter((l) => l.stage === 'mobilizing').length} mobilizing
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Active tenders &amp; PRAZ</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {activeTendersCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {tenders.filter((t) => t.kind === 'praz_compliance').length} compliance files tracked
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Safety &amp; open incidents</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              openIncidentsCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {openIncidentsCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {events.filter((e) => e.month === currentMonthIso()).length} SHEQ activities this month
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Open client complaints</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              openComplaintsCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {openComplaintsCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {feedbackList.filter((f) => f.isVip).length} VIP client care touchpoints
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit max-w-full overflow-x-auto print-hidden">
        {(
          [
            ['bizdev', 'Tenders & BizDev', Briefcase],
            ['sheq_events', 'SHEQ, Drills & PPE', ShieldAlert],
            ['client_care', 'VIP Care & Complaints', HeartHandshake],
            ['ops_audits', 'Inspections, Fleet & Armory', Truck],
            ['monthly_report', 'Monthly Report', ClipboardCheck],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === k ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-400">
          Loading SHEQ &amp; Business Development workspace...
        </div>
      ) : null}

      {/* TAB 1: TENDERS & BUSINESS DEVELOPMENT */}
      {!loading && tab === 'bizdev' && (
        <div className="space-y-6">
          {/* Client Pipeline & Site Mobilization */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-navy-900">
                  Client Acquisition, Contracts &amp; Site Startup Mobilization
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Prospecting, presentations, upselling quotes, service contracts &amp; startup
                  mobilization checklists
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openLeadModal()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New client lead
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Client &amp; Site</th>
                    <th className="px-4 py-3 font-medium">Scope &amp; Notes</th>
                    <th className="px-4 py-3 font-medium text-right">Est. Monthly</th>
                    <th className="px-4 py-3 font-medium">Stage &amp; Mobilization</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLeads.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                        No business development leads recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredLeads.map((l) => {
                      const doneMob = MOBILIZATION_KEYS.filter(
                        (m) => l.mobilizationChecklist?.[m.key]
                      ).length;
                      return (
                        <tr key={l.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 align-top">
                            <p className="font-medium text-slate-900">{l.clientName}</p>
                            <p className="text-xs text-slate-600">
                              {l.siteName} · {l.city}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {l.contactPerson}
                              {l.phone ? ` · ${l.phone}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 align-top max-w-xs">
                            <p className="text-xs text-slate-800">{l.serviceScope}</p>
                            {l.marketingNotes && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Marketing: {l.marketingNotes}
                              </p>
                            )}
                            {l.contractNotes && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Contract: {l.contractNotes}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
                            {l.currency === 'USD'
                              ? formatUsd(l.estimatedMonthlyUsd)
                              : formatZig(l.estimatedMonthlyZig)}
                          </td>
                          <td className="px-4 py-3 align-top">
                            <p
                              className={`text-xs font-medium ${
                                l.stage === 'won'
                                  ? 'text-emerald-700'
                                  : l.stage === 'lost'
                                  ? 'text-red-700'
                                  : l.stage === 'mobilizing'
                                  ? 'text-amber-700'
                                  : 'text-navy-900'
                              }`}
                            >
                              {LEAD_STAGE_LABELS[l.stage]}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                              Mobilization: {doneMob}/5 steps
                            </p>
                            {l.nextFollowUp && (
                              <p className="text-[11px] text-slate-400 font-mono">
                                Follow-up: {formatDateShort(l.nextFollowUp)}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                            {canEdit && l.stage !== 'won' && l.stage !== 'lost' && (
                              <button
                                type="button"
                                onClick={() => void handleMobilizeLeadToSite(l)}
                                className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                              >
                                Activate site
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                disabled={sendingDocKey === l.id}
                                onClick={() =>
                                  void handleSendDocToMd({
                                    key: l.id,
                                    title: `${l.clientName} — Service Contract & Mobilization Pack`,
                                    folderId: 'fld_contracts',
                                    folderName: 'Service Contracts & SLAs',
                                    docCategory: 'contract',
                                    clientName: l.clientName,
                                    siteName: l.siteName,
                                    summary: `Scope: ${l.serviceScope}. Stage: ${LEAD_STAGE_LABELS[l.stage]}. Est. monthly: ${l.currency === 'USD' ? formatUsd(l.estimatedMonthlyUsd) : formatZig(l.estimatedMonthlyZig)}. ${l.contractNotes || ''}`.trim(),
                                    sourceRef: l.id,
                                  })
                                }
                                className="text-xs font-medium text-amber-700 hover:underline disabled:opacity-50 cursor-pointer"
                                title="Send contract pack to MD / CEO for approval & signature"
                              >
                                {sendingDocKey === l.id ? 'Sending...' : 'Send to MD'}
                              </button>
                            )}
                            {onNavigate && (
                              <button
                                type="button"
                                onClick={() => onNavigate('billing')}
                                className="text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                              >
                                Quote
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openLeadModal(l)}
                                className="text-slate-500 hover:text-navy-900 cursor-pointer"
                                title="Edit lead"
                              >
                                <Edit3 className="w-3.5 h-3.5 inline" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteRecord('bizLeads', l.id, l.clientName)}
                                className="text-slate-400 hover:text-red-700 cursor-pointer"
                                title="Delete lead"
                              >
                                <Trash2 className="w-3.5 h-3.5 inline" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tenders & PRAZ Compliance */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-navy-900">
                  Tender Opportunities, Briefings &amp; PRAZ Compliance Papers
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track PRAZ registration, briefings, compliance documents (ITF263, NSSA, CR6/CR14)
                  &amp; tender submissions
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openTenderModal()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add tender / PRAZ
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Ref &amp; Entity</th>
                    <th className="px-4 py-3 font-medium">Title &amp; Compliance Pack</th>
                    <th className="px-4 py-3 font-medium">Briefing / Deadline</th>
                    <th className="px-4 py-3 font-medium text-right">Bid Value</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTenders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        No tender or PRAZ registration records yet.
                      </td>
                    </tr>
                  ) : (
                    filteredTenders.map((t) => {
                      const readyDocs = COMPLIANCE_DOC_KEYS.filter(
                        (d) => t.complianceDocs?.[d.key]
                      ).length;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 align-top">
                            <p className="font-mono text-xs font-semibold text-navy-900">
                              {t.referenceNo}
                            </p>
                            <p className="text-xs text-slate-600">{t.procuringEntity}</p>
                            <p className="text-[11px] text-slate-400">
                              {t.kind === 'praz_compliance' ? 'PRAZ Registration' : 'Tender Bid'}
                            </p>
                          </td>
                          <td className="px-4 py-3 align-top max-w-sm">
                            <p className="font-medium text-slate-900 text-xs">{t.title}</p>
                            <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                              Compliance papers ready: {readyDocs}/6
                            </p>
                            {t.notes && (
                              <p className="text-[11px] text-slate-500 mt-0.5">{t.notes}</p>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 align-top whitespace-nowrap">
                            {t.briefingDate ? `B: ${formatDateShort(t.briefingDate)}` : '—'}
                            <br />
                            {t.submissionDeadline
                              ? `D: ${formatDateShort(t.submissionDeadline)}`
                              : '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums align-top whitespace-nowrap">
                            {t.kind === 'praz_compliance'
                              ? '—'
                              : t.currency === 'USD'
                              ? formatUsd(t.bidValueUsd)
                              : formatZig(t.bidValueZig)}
                          </td>
                          <td className="px-4 py-3 text-xs font-medium align-top">
                            <span
                              className={
                                t.status === 'awarded' || t.status === 'valid'
                                  ? 'text-emerald-700'
                                  : t.status === 'unsuccessful' || t.status === 'expiring'
                                  ? 'text-red-700'
                                  : t.status === 'submitted'
                                  ? 'text-navy-900'
                                  : 'text-amber-700'
                              }
                            >
                              {TENDER_STATUS_LABELS[t.status]}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                            {canEdit && (
                              <button
                                type="button"
                                disabled={sendingDocKey === t.id}
                                onClick={() =>
                                  void handleSendDocToMd({
                                    key: t.id,
                                    title: `${t.referenceNo} — ${t.procuringEntity} (${t.kind === 'praz_compliance' ? 'PRAZ Compliance' : 'Tender Submission'})`,
                                    folderId: 'fld_tenders_praz',
                                    folderName: 'Tenders & PRAZ Compliance',
                                    docCategory:
                                      t.kind === 'praz_compliance'
                                        ? 'praz_compliance'
                                        : 'tender_pack',
                                    clientName: t.procuringEntity,
                                    summary: `${t.title}. Submission deadline: ${t.submissionDeadline || 'N/A'}. Compliance papers ready: ${readyDocs}/6. ${t.notes || ''}`.trim(),
                                    sourceRef: t.referenceNo,
                                  })
                                }
                                className="text-xs font-medium text-amber-700 hover:underline disabled:opacity-50 cursor-pointer"
                                title="Send tender / compliance pack to MD / CEO for approval & signature"
                              >
                                {sendingDocKey === t.id ? 'Sending...' : 'Send to MD'}
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openTenderModal(t)}
                                className="text-slate-500 hover:text-navy-900 cursor-pointer"
                                title="Edit tender"
                              >
                                <Edit3 className="w-3.5 h-3.5 inline" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDeleteRecord('tenders', t.id, t.referenceNo)
                                }
                                className="text-slate-400 hover:text-red-700 cursor-pointer"
                                title="Delete tender"
                              >
                                <Trash2 className="w-3.5 h-3.5 inline" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SHEQ, DRILLS & PPE */}
      {!loading && tab === 'sheq_events' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <h2 className="text-sm font-semibold text-navy-900">
                  Risk Assessments, Safety Talks, Incidents, Fire Drills &amp; PPE Checks
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Weekly risk reviews, guard toolbox talks, emergency drills, hygiene &amp; incident
                  investigations
                </p>
              </div>
              <select
                value={eventFilter}
                onChange={(e) => setEventFilter(e.target.value as 'all' | SheqEventKind)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All SHEQ types</option>
                <option value="risk_assessment">Weekly Risk Assessments</option>
                <option value="safety_talk">Guard Safety Talks</option>
                <option value="incident">Incidents &amp; Investigations</option>
                <option value="fire_drill">Emergency &amp; Fire Drills</option>
                <option value="ppe_welfare">PPE &amp; Welfare / Hygiene</option>
              </select>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => openEventModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log SHEQ activity
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date &amp; Type</th>
                  <th className="px-4 py-3 font-medium">Site &amp; Title</th>
                  <th className="px-4 py-3 font-medium">Findings &amp; Corrective Action</th>
                  <th className="px-4 py-3 font-medium text-right">Guards</th>
                  <th className="px-4 py-3 font-medium">Rating / Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No SHEQ events logged for this filter.
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <p className="font-mono text-xs text-slate-700">{formatDateShort(ev.date)}</p>
                        <p className="text-[11px] font-medium text-navy-900 mt-0.5">
                          {SHEQ_KIND_LABELS[ev.kind]}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-medium text-slate-900 text-xs">{ev.title}</p>
                        <p className="text-[11px] text-slate-500">
                          {ev.siteName} · By {ev.conductedBy}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top max-w-sm">
                        <p className="text-xs text-slate-700">{ev.findings}</p>
                        {ev.correctiveAction && (
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Action: {ev.correctiveAction}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs align-top">
                        {ev.participantsCount}
                      </td>
                      <td className="px-4 py-3 text-xs align-top whitespace-nowrap">
                        <p
                          className={`font-medium capitalize ${
                            ev.severityOrRating === 'critical' || ev.severityOrRating === 'high'
                              ? 'text-red-700'
                              : ev.severityOrRating === 'needs_action' ||
                                ev.severityOrRating === 'medium'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {ev.severityOrRating.replace('_', ' ')}
                        </p>
                        <p className="text-[11px] text-slate-500 capitalize">{ev.status}</p>
                      </td>
                      <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEventModal(ev)}
                            className="text-slate-500 hover:text-navy-900 cursor-pointer"
                            title="Edit record"
                          >
                            <Edit3 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteRecord('sheqEvents', ev.id, ev.title)}
                            className="text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Delete record"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: VIP CARE & CLIENT COMPLAINTS */}
      {!loading && tab === 'client_care' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <h2 className="text-sm font-semibold text-navy-900">
                  VIP Client Care, Customer Feedback &amp; Complaint Resolution
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Delegate feedback collection, track VIP account visits &amp; resolve client
                  complaints promptly
                </p>
              </div>
              <select
                value={feedbackFilter}
                onChange={(e) =>
                  setFeedbackFilter(e.target.value as 'all' | ClientFeedback['kind'])
                }
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All records</option>
                <option value="vip_care">VIP Client Care</option>
                <option value="feedback">Customer Feedback</option>
                <option value="complaint">Client Complaints</option>
              </select>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => openFbModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log client feedback / complaint
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date &amp; Type</th>
                  <th className="px-4 py-3 font-medium">Client &amp; Site</th>
                  <th className="px-4 py-3 font-medium">Summary &amp; Resolution</th>
                  <th className="px-4 py-3 font-medium">Delegated To</th>
                  <th className="px-4 py-3 font-medium text-right">Rating</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFeedback.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No VIP care, feedback, or complaint records logged.
                    </td>
                  </tr>
                ) : (
                  filteredFeedback.map((fb) => (
                    <tr key={fb.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <p className="font-mono text-xs text-slate-700">{formatDateShort(fb.date)}</p>
                        <p className="text-[11px] font-medium text-navy-900 mt-0.5">
                          {fb.kind === 'vip_care'
                            ? 'VIP Care'
                            : fb.kind === 'feedback'
                            ? 'Feedback'
                            : 'Complaint'}
                          {fb.isVip ? ' · VIP' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-medium text-slate-900 text-xs">{fb.clientName}</p>
                        <p className="text-[11px] text-slate-500">{fb.siteName}</p>
                      </td>
                      <td className="px-4 py-3 align-top max-w-sm">
                        <p className="text-xs text-slate-700">{fb.summary}</p>
                        {fb.resolutionNotes && (
                          <p className="text-[11px] text-emerald-700 mt-0.5">
                            Resolution: {fb.resolutionNotes}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 align-top">
                        {fb.delegatedTo || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs align-top">
                        {fb.rating}/5
                      </td>
                      <td className="px-4 py-3 text-xs font-medium capitalize align-top">
                        <span
                          className={
                            fb.status === 'resolved'
                              ? 'text-emerald-700'
                              : fb.status === 'open'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }
                        >
                          {fb.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openFbModal(fb)}
                            className="text-slate-500 hover:text-navy-900 cursor-pointer"
                            title="Update record"
                          >
                            <Edit3 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleDeleteRecord('clientFeedback', fb.id, fb.clientName)
                            }
                            className="text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Delete record"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: INSPECTIONS, FLEET FUEL, ARMORY AUDITS & APPRAISALS */}
      {!loading && tab === 'ops_audits' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <h2 className="text-sm font-semibold text-navy-900">
                  Guard Inspection Rosters, Vehicle Fuel, Armory Audits &amp; Appraisals
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Field reports, fleet fuel consumption control, armory/equipment counts &amp;
                  subordinate appraisals
                </p>
              </div>
              <select
                value={opsFilter}
                onChange={(e) => setOpsFilter(e.target.value as 'all' | SheqOpsKind)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All audit &amp; ops logs</option>
                <option value="inspection_roster">Guard Inspections &amp; Field Reports</option>
                <option value="vehicle_fuel">Vehicle Usage &amp; Fuel Control</option>
                <option value="armory_audit">Equipment &amp; Armory Audits</option>
                <option value="appraisal">Subordinate Appraisals</option>
              </select>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => openOpsModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log audit / inspection
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date &amp; Category</th>
                  <th className="px-4 py-3 font-medium">Subject / Site / Staff</th>
                  <th className="px-4 py-3 font-medium">Findings &amp; Notes</th>
                  <th className="px-4 py-3 font-medium text-right">Metric</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOps.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No operational audits, fuel logs, or appraisals recorded.
                    </td>
                  </tr>
                ) : (
                  filteredOps.map((op) => {
                    const km = Math.max(0, (op.odometerEnd || 0) - (op.odometerStart || 0));
                    const metric =
                      op.kind === 'vehicle_fuel'
                        ? `${km} km · ${(op.fuelLitres || 0).toFixed(1)} L`
                        : op.kind === 'appraisal'
                        ? `${op.scoreOrCount || 0}%`
                        : op.scoreOrCount !== undefined
                        ? `${op.scoreOrCount} items`
                        : '—';
                    return (
                      <tr key={op.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 align-top whitespace-nowrap">
                          <p className="font-mono text-xs text-slate-700">
                            {formatDateShort(op.date)}
                          </p>
                          <p className="text-[11px] font-medium text-navy-900 mt-0.5">
                            {OPS_KIND_LABELS[op.kind]}
                          </p>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <p className="font-medium text-slate-900 text-xs">{op.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {op.siteName || 'Head Office'}
                            {op.staffName ? ` · Staff: ${op.staffName}` : ''}
                            {op.vehicleReg ? ` · Reg: ${op.vehicleReg}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 align-top max-w-sm text-xs text-slate-700">
                          {op.details}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs align-top whitespace-nowrap">
                          {metric}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium capitalize align-top">
                          <span
                            className={
                              op.status === 'completed'
                                ? 'text-emerald-700'
                                : op.status === 'action_required'
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }
                          >
                            {op.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openOpsModal(op)}
                              className="text-slate-500 hover:text-navy-900 cursor-pointer"
                              title="Edit log"
                            >
                              <Edit3 className="w-3.5 h-3.5 inline" />
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteRecord('sheqOpsLogs', op.id, op.title)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              title="Delete log"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: MONTHLY EXECUTIVE REPORT (PRINTABLE PDF) */}
      {!loading && tab === 'monthly_report' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 print-hidden">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-600">Reporting month:</label>
              <input
                type="month"
                value={reportMonth}
                onChange={(e) => setReportMonth(e.target.value)}
                className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <button
                  type="button"
                  disabled={sendingDocKey === `report_${reportMonth}`}
                  onClick={() =>
                    void handleSendDocToMd({
                      key: `report_${reportMonth}`,
                      title: `Monthly SHEQ, BizDev & Ops Report — ${formatMonthLabel(reportMonth)}`,
                      folderId: 'fld_ops_audits',
                      folderName: 'Operations, Fleet & Armory Audits',
                      docCategory: 'sheq_report',
                      siteName: 'All Operations',
                      summary: `Pipeline: ${formatUsd(activePipelineUsd)}/mo across ${leads.length} leads (${tenders.length} tenders/PRAZ files). Month SHEQ activities: ${monthEvents.length} (${monthEvents.filter((e) => e.kind === 'incident').length} incidents). VIP care & complaints: ${monthFeedback.length}. Fleet fuel: ${monthFuelLitres.toFixed(1)} L over ${monthDistanceKm} km.`,
                      sourceRef: reportMonth,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingDocKey === `report_${reportMonth}`
                    ? 'Sending...'
                    : 'Send Monthly Report to MD / CEO'}
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print / Save PDF Report
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 lg:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <BrandLogo size="md" />
                <div>
                  <h2 className="text-lg font-bold text-navy-900">{settings.companyName}</h2>
                  <p className="text-xs text-slate-500">
                    Monthly SHEQ, Business Development &amp; Operations Audit Report
                  </p>
                </div>
              </div>
              <div className="text-left sm:text-right text-xs text-slate-600">
                <p className="font-semibold text-navy-900 text-sm">
                  {formatMonthLabel(reportMonth)}
                </p>
                <p>Compiled by: {profile?.displayName}</p>
                <p className="font-mono">Printed: {formatDateShort(todayIso())}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="border border-slate-200 rounded-md p-4 space-y-2">
                <div className="flex items-center gap-2 text-navy-900">
                  <Briefcase className="w-4 h-4" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide">
                    1. Tender &amp; Business Development
                  </h3>
                </div>
                <div className="text-xs space-y-1 text-slate-700 font-mono tabular-nums">
                  <p>Active pipeline: {formatUsd(activePipelineUsd)}/mo</p>
                  <p>Client leads tracked: {leads.length}</p>
                  <p>Sites mobilizing / won: {leads.filter((l) => l.stage === 'mobilizing' || l.stage === 'won').length}</p>
                  <p>Active tenders &amp; PRAZ files: {tenders.length}</p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-md p-4 space-y-2">
                <div className="flex items-center gap-2 text-navy-900">
                  <AlertTriangle className="w-4 h-4" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide">
                    2. SHEQ &amp; Client Relations
                  </h3>
                </div>
                <div className="text-xs space-y-1 text-slate-700 font-mono tabular-nums">
                  <p>
                    Risk assessments &amp; talks:{' '}
                    {
                      monthEvents.filter(
                        (e) => e.kind === 'risk_assessment' || e.kind === 'safety_talk'
                      ).length
                    }
                  </p>
                  <p>
                    Fire drills &amp; PPE checks:{' '}
                    {
                      monthEvents.filter(
                        (e) => e.kind === 'fire_drill' || e.kind === 'ppe_welfare'
                      ).length
                    }
                  </p>
                  <p>
                    Incidents this month:{' '}
                    {monthEvents.filter((e) => e.kind === 'incident').length}
                  </p>
                  <p>
                    VIP care &amp; complaints: {monthFeedback.length} (
                    {monthFeedback.filter((f) => f.status === 'resolved').length} resolved)
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-md p-4 space-y-2">
                <div className="flex items-center gap-2 text-navy-900">
                  <FileCheck2 className="w-4 h-4" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide">
                    3. Operations, Fleet &amp; Audits
                  </h3>
                </div>
                <div className="text-xs space-y-1 text-slate-700 font-mono tabular-nums">
                  <p>
                    Guard field inspections:{' '}
                    {monthOps.filter((o) => o.kind === 'inspection_roster').length}
                  </p>
                  <p>
                    Armory &amp; equip. audits:{' '}
                    {monthOps.filter((o) => o.kind === 'armory_audit').length}
                  </p>
                  <p>
                    Fleet distance / fuel: {monthDistanceKm} km · {monthFuelLitres} L
                  </p>
                  <p>
                    Subordinate appraisals:{' '}
                    {monthOps.filter((o) => o.kind === 'appraisal').length}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-navy-900">
                Activity Log for {formatMonthLabel(reportMonth)}
              </h3>
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Area</th>
                      <th className="px-3 py-2 font-medium">Site / Client</th>
                      <th className="px-3 py-2 font-medium">Summary</th>
                      <th className="px-3 py-2 font-medium">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthEvents.length + monthFeedback.length + monthOps.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                          No SHEQ, client care, or audit entries recorded in{' '}
                          {formatMonthLabel(reportMonth)}.
                        </td>
                      </tr>
                    ) : (
                      <>
                        {monthEvents.map((e) => (
                          <tr key={e.id}>
                            <td className="px-3 py-2 font-mono">{formatDateShort(e.date)}</td>
                            <td className="px-3 py-2 font-medium text-navy-900">
                              {SHEQ_KIND_LABELS[e.kind]}
                            </td>
                            <td className="px-3 py-2">{e.siteName}</td>
                            <td className="px-3 py-2">{e.title}</td>
                            <td className="px-3 py-2 capitalize">{e.status}</td>
                          </tr>
                        ))}
                        {monthFeedback.map((f) => (
                          <tr key={f.id}>
                            <td className="px-3 py-2 font-mono">{formatDateShort(f.date)}</td>
                            <td className="px-3 py-2 font-medium text-navy-900">
                              Client {f.kind.replace('_', ' ')}
                            </td>
                            <td className="px-3 py-2">
                              {f.clientName} ({f.siteName})
                            </td>
                            <td className="px-3 py-2">{f.summary}</td>
                            <td className="px-3 py-2 capitalize">{f.status.replace('_', ' ')}</td>
                          </tr>
                        ))}
                        {monthOps.map((o) => (
                          <tr key={o.id}>
                            <td className="px-3 py-2 font-mono">{formatDateShort(o.date)}</td>
                            <td className="px-3 py-2 font-medium text-navy-900">
                              {OPS_KIND_LABELS[o.kind]}
                            </td>
                            <td className="px-3 py-2">{o.siteName || o.staffName || 'Fleet'}</td>
                            <td className="px-3 py-2">{o.title}</td>
                            <td className="px-3 py-2 capitalize">{o.status.replace('_', ' ')}</td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CLIENT LEAD & MOBILIZATION */}
      <Modal
        open={leadModalOpen}
        title={editingLead ? 'Edit client opportunity' : 'New client opportunity & mobilization'}
        onClose={() => setLeadModalOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={(e) => void handleSaveLead(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client name</label>
              <input
                type="text"
                required
                value={leadForm.clientName}
                onChange={(e) => setLeadForm({ ...leadForm, clientName: e.target.value })}
                placeholder="e.g. ZimPlastics (Pvt) Ltd"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Proposed site name
              </label>
              <input
                type="text"
                required
                value={leadForm.siteName}
                onChange={(e) => setLeadForm({ ...leadForm, siteName: e.target.value })}
                placeholder="e.g. Graniteside Packaging Plant"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Contact person</label>
              <input
                type="text"
                required
                value={leadForm.contactPerson}
                onChange={(e) => setLeadForm({ ...leadForm, contactPerson: e.target.value })}
                placeholder="Name & designation"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City / Region</label>
              <input
                type="text"
                required
                value={leadForm.city}
                onChange={(e) => setLeadForm({ ...leadForm, city: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={leadForm.phone}
                onChange={(e) => setLeadForm({ ...leadForm, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={leadForm.email}
                onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Pipeline stage</label>
              <select
                value={leadForm.stage}
                onChange={(e) =>
                  setLeadForm({ ...leadForm, stage: e.target.value as BizLeadStage })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {Object.entries(LEAD_STAGE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                <select
                  value={leadForm.currency}
                  onChange={(e) =>
                    setLeadForm({ ...leadForm, currency: e.target.value as Currency })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="USD">USD</option>
                  <option value="ZiG">ZiG</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Est. monthly</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={
                    leadForm.currency === 'USD'
                      ? leadForm.estimatedMonthlyUsd
                      : leadForm.estimatedMonthlyZig
                  }
                  onChange={(e) =>
                    setLeadForm(
                      leadForm.currency === 'USD'
                        ? { ...leadForm, estimatedMonthlyUsd: Number(e.target.value) }
                        : { ...leadForm, estimatedMonthlyZig: Number(e.target.value) }
                    )
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Security scope &amp; upsell services
            </label>
            <input
              type="text"
              required
              value={leadForm.serviceScope}
              onChange={(e) => setLeadForm({ ...leadForm, serviceScope: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Presentation &amp; marketing notes
              </label>
              <textarea
                rows={2}
                value={leadForm.marketingNotes}
                onChange={(e) => setLeadForm({ ...leadForm, marketingNotes: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Service contract &amp; retention notes
              </label>
              <textarea
                rows={2}
                value={leadForm.contractNotes}
                onChange={(e) => setLeadForm({ ...leadForm, contractNotes: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-2">
            <p className="text-xs font-semibold text-navy-900">
              Site Startup &amp; Mobilization Checklist
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {MOBILIZATION_KEYS.map((m) => (
                <label key={m.key} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={leadForm.mobilizationChecklist[m.key]}
                    onChange={(e) =>
                      setLeadForm({
                        ...leadForm,
                        mobilizationChecklist: {
                          ...leadForm.mobilizationChecklist,
                          [m.key]: e.target.checked,
                        },
                      })
                    }
                  />
                  {m.label}
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setLeadModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save client lead'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: TENDER & PRAZ */}
      <Modal
        open={tenderModalOpen}
        title={editingTender ? 'Edit tender / PRAZ record' : 'New tender or PRAZ registration'}
        onClose={() => setTenderModalOpen(false)}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={(e) => void handleSaveTender(e)} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Record type</label>
              <select
                value={tenderForm.kind}
                onChange={(e) =>
                  setTenderForm({
                    ...tenderForm,
                    kind: e.target.value as 'tender' | 'praz_compliance',
                    status: e.target.value === 'praz_compliance' ? 'valid' : 'monitoring',
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="tender">Tender Bid / Briefing</option>
                <option value="praz_compliance">PRAZ Registration &amp; Compliance</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reference number
              </label>
              <input
                type="text"
                required
                value={tenderForm.referenceNo}
                onChange={(e) => setTenderForm({ ...tenderForm, referenceNo: e.target.value })}
                placeholder="e.g. ZPC/HO/SEC/04/2026"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Procuring entity / Authority
              </label>
              <input
                type="text"
                required
                value={tenderForm.procuringEntity}
                onChange={(e) => setTenderForm({ ...tenderForm, procuringEntity: e.target.value })}
                placeholder="e.g. PRAZ / City of Harare"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={tenderForm.status}
                onChange={(e) =>
                  setTenderForm({ ...tenderForm, status: e.target.value as TenderStatus })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {Object.entries(TENDER_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Tender or registration title
            </label>
            <input
              type="text"
              required
              value={tenderForm.title}
              onChange={(e) => setTenderForm({ ...tenderForm, title: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Briefing date</label>
              <input
                type="date"
                value={tenderForm.briefingDate}
                onChange={(e) => setTenderForm({ ...tenderForm, briefingDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Deadline / Expiry
              </label>
              <input
                type="date"
                value={tenderForm.submissionDeadline}
                onChange={(e) =>
                  setTenderForm({ ...tenderForm, submissionDeadline: e.target.value })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bid value ({tenderForm.currency})
              </label>
              <input
                type="number"
                min={0}
                value={
                  tenderForm.currency === 'USD' ? tenderForm.bidValueUsd : tenderForm.bidValueZig
                }
                onChange={(e) =>
                  setTenderForm(
                    tenderForm.currency === 'USD'
                      ? { ...tenderForm, bidValueUsd: Number(e.target.value) }
                      : { ...tenderForm, bidValueZig: Number(e.target.value) }
                  )
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-2">
            <p className="text-xs font-semibold text-navy-900">Compliance Papers Checklist</p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {COMPLIANCE_DOC_KEYS.map((d) => (
                <label key={d.key} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tenderForm.complianceDocs[d.key]}
                    onChange={(e) =>
                      setTenderForm({
                        ...tenderForm,
                        complianceDocs: {
                          ...tenderForm.complianceDocs,
                          [d.key]: e.target.checked,
                        },
                      })
                    }
                  />
                  {d.label}
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <textarea
              rows={2}
              value={tenderForm.notes}
              onChange={(e) => setTenderForm({ ...tenderForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTenderModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: SHEQ EVENT */}
      <Modal
        open={eventModalOpen}
        title={editingEvent ? 'Edit SHEQ activity' : 'Log SHEQ safety, drill, PPE or incident'}
        onClose={() => setEventModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSaveEvent(e)} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Activity type</label>
              <select
                value={eventForm.kind}
                onChange={(e) =>
                  setEventForm({ ...eventForm, kind: e.target.value as SheqEventKind })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {Object.entries(SHEQ_KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={eventForm.date}
                onChange={(e) => setEventForm({ ...eventForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site</label>
              <select
                value={eventForm.siteId}
                onChange={(e) => {
                  const s = sites.find((x) => x.id === e.target.value);
                  setEventForm({
                    ...eventForm,
                    siteId: e.target.value,
                    siteName: s ? s.siteName : 'Head Office',
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Head Office / Pool</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} · {s.siteName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Guards / Participants
              </label>
              <input
                type="number"
                min={0}
                value={eventForm.participantsCount}
                onChange={(e) =>
                  setEventForm({ ...eventForm, participantsCount: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Title / Topic</label>
            <input
              type="text"
              required
              value={eventForm.title}
              onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
              placeholder="e.g. Weekly perimeter lighting & fire extinguisher drill"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Risk / Check Rating
              </label>
              <select
                value={eventForm.severityOrRating}
                onChange={(e) =>
                  setEventForm({
                    ...eventForm,
                    severityOrRating: e.target.value as SheqEvent['severityOrRating'],
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="pass">Pass (Compliant)</option>
                <option value="low">Low Risk</option>
                <option value="medium">Medium Risk</option>
                <option value="needs_action">Needs Corrective Action</option>
                <option value="high">High Risk</option>
                <option value="critical">Critical Incident</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={eventForm.status}
                onChange={(e) =>
                  setEventForm({
                    ...eventForm,
                    status: e.target.value as SheqEvent['status'],
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="closed">Closed</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Observations / Investigation findings
            </label>
            <textarea
              rows={2}
              required
              value={eventForm.findings}
              onChange={(e) => setEventForm({ ...eventForm, findings: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Corrective action (PPE, welfare, training or hazard fix)
            </label>
            <input
              type="text"
              value={eventForm.correctiveAction}
              onChange={(e) => setEventForm({ ...eventForm, correctiveAction: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEventModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save SHEQ log'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: CLIENT CARE & COMPLAINTS */}
      <Modal
        open={fbModalOpen}
        title={editingFb ? 'Update client care / complaint' : 'Log VIP care, feedback or complaint'}
        onClose={() => setFbModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSaveFb(e)} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={fbForm.kind}
                onChange={(e) =>
                  setFbForm({ ...fbForm, kind: e.target.value as ClientFeedback['kind'] })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="vip_care">VIP Client Care</option>
                <option value="feedback">Customer Feedback</option>
                <option value="complaint">Client Complaint</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={fbForm.date}
                onChange={(e) => setFbForm({ ...fbForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site</label>
              <select
                value={fbForm.siteId}
                onChange={(e) => {
                  const s = sites.find((x) => x.id === e.target.value);
                  setFbForm({
                    ...fbForm,
                    siteId: e.target.value,
                    siteName: s ? s.siteName : '',
                    clientName: s ? s.clientName : fbForm.clientName,
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select site...</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} · {s.siteName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client name</label>
              <input
                type="text"
                required
                value={fbForm.clientName}
                onChange={(e) => setFbForm({ ...fbForm, clientName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Delegated collector / Owner
              </label>
              <input
                type="text"
                value={fbForm.delegatedTo}
                onChange={(e) => setFbForm({ ...fbForm, delegatedTo: e.target.value })}
                placeholder="Supervisor or Controller name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Rating (1-5)</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={fbForm.rating}
                  onChange={(e) => setFbForm({ ...fbForm, rating: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={fbForm.status}
                  onChange={(e) =>
                    setFbForm({ ...fbForm, status: e.target.value as ClientFeedback['status'] })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={fbForm.isVip}
              onChange={(e) => setFbForm({ ...fbForm, isVip: e.target.checked })}
            />
            Priority VIP client account
          </label>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Feedback or complaint details
            </label>
            <textarea
              rows={2}
              required
              value={fbForm.summary}
              onChange={(e) => setFbForm({ ...fbForm, summary: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Resolution / follow-up notes
            </label>
            <textarea
              rows={2}
              value={fbForm.resolutionNotes}
              onChange={(e) => setFbForm({ ...fbForm, resolutionNotes: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFbModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: OPS, FLEET, ARMORY & APPRAISALS */}
      <Modal
        open={opsModalOpen}
        title={
          editingOps
            ? 'Edit inspection, fleet, armory or appraisal log'
            : 'Log inspection, vehicle fuel, armory audit or appraisal'
        }
        onClose={() => setOpsModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSaveOps(e)} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Log category</label>
              <select
                value={opsForm.kind}
                onChange={(e) => setOpsForm({ ...opsForm, kind: e.target.value as SheqOpsKind })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {Object.entries(OPS_KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={opsForm.date}
                onChange={(e) => setOpsForm({ ...opsForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site</label>
              <select
                value={opsForm.siteId}
                onChange={(e) => {
                  const s = sites.find((x) => x.id === e.target.value);
                  setOpsForm({
                    ...opsForm,
                    siteId: e.target.value,
                    siteName: s ? s.siteName : 'Head Office',
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Head Office / Armory</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} · {s.siteName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Staff / Driver / Subordinate
              </label>
              <select
                value={opsForm.staffId}
                onChange={(e) => {
                  const m = staff.find((x) => x.id === e.target.value);
                  setOpsForm({
                    ...opsForm,
                    staffId: e.target.value,
                    staffName: m ? m.fullName : '',
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Optional / Multiple</option>
                {staff.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.employeeCode} · {m.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
            <input
              type="text"
              required
              value={opsForm.title}
              onChange={(e) => setOpsForm({ ...opsForm, title: e.target.value })}
              placeholder="e.g. Night shift spot inspection / Armory firearm & radio count"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          {opsForm.kind === 'vehicle_fuel' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle reg</label>
                  <input
                    type="text"
                    value={opsForm.vehicleReg}
                    onChange={(e) => setOpsForm({ ...opsForm, vehicleReg: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Odo start</label>
                  <input
                    type="number"
                    min={0}
                    value={opsForm.odometerStart}
                    onChange={(e) =>
                      setOpsForm({ ...opsForm, odometerStart: Number(e.target.value) })
                    }
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Odo end</label>
                  <input
                    type="number"
                    min={0}
                    value={opsForm.odometerEnd}
                    onChange={(e) => setOpsForm({ ...opsForm, odometerEnd: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Fuel (L)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={opsForm.fuelLitres}
                    onChange={(e) => setOpsForm({ ...opsForm, fuelLitres: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={opsForm.status}
                  onChange={(e) =>
                    setOpsForm({ ...opsForm, status: e.target.value as SheqOpsLog['status'] })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="scheduled">Scheduled</option>
                  <option value="completed">Completed</option>
                  <option value="action_required">Action Required</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {opsForm.kind === 'appraisal' ? 'Appraisal score (%)' : 'Items / Posts checked'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={opsForm.scoreOrCount}
                  onChange={(e) =>
                    setOpsForm({ ...opsForm, scoreOrCount: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={opsForm.status}
                  onChange={(e) =>
                    setOpsForm({ ...opsForm, status: e.target.value as SheqOpsLog['status'] })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="scheduled">Scheduled</option>
                  <option value="completed">Completed</option>
                  <option value="action_required">Action Required</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Audit / Inspection / Appraisal details
            </label>
            <textarea
              rows={3}
              required
              value={opsForm.details}
              onChange={(e) => setOpsForm({ ...opsForm, details: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOpsModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save log'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
