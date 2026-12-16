import { db, doc, handleFirestoreError, OperationType, writeBatch } from './dataClient';
import { DEFAULT_SETTINGS } from '../types';
import { buildDefaultSites } from './defaultSites';
import { buildDefaultFolders } from './defaultFolders';
import { addDaysIso, currentMonthIso, todayIso } from './format';

export async function loadSampleZimbabweData(actorName: string, actorUid: string) {
  const now = new Date().toISOString();
  const today = todayIso();
  const month = currentMonthIso();
  const batch = writeBatch(db);

  // Company Settings
  batch.set(doc(db, 'settings', 'company'), {
    ...DEFAULT_SETTINGS,
    updatedAt: now,
    updatedBy: actorUid,
  });

  // Sites (shared default Zimbabwe catalog)
  const sites = buildDefaultSites(now);
  for (const s of sites) {
    const { id, ...data } = s;
    batch.set(doc(db, 'sites', id), data);
  }

  // 6 Staff (Harare pool guards, Fixed out-of-town site-rate guard, Driver, Manager)
  const staff = [
    {
      id: 'stf_001',
      employeeCode: 'CS-0101',
      fullName: 'Tinashe Moyo',
      nationalId: '63-2048192-A-42',
      nssaNumber: 'NS-882014K',
      tinNumber: '104829101',
      phone: '+263 77 241 8812',
      staffType: 'guard',
      deployment: 'harare_pool',
      siteId: '',
      siteName: '',
      payMode: 'personal',
      baseUsd: 240,
      baseZig: 2650,
      allowanceUsd: 25,
      allowanceZig: 0,
      bankDetails: 'EcoCash 0772418812',
      startDate: '2024-03-01',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'stf_002',
      employeeCode: 'CS-0102',
      fullName: 'Farai Chikwanda',
      nationalId: '63-1982341-B-18',
      nssaNumber: 'NS-882019M',
      tinNumber: '104829102',
      phone: '+263 77 389 4401',
      staffType: 'guard',
      deployment: 'harare_pool',
      siteId: '',
      siteName: '',
      payMode: 'personal',
      baseUsd: 230,
      baseZig: 2500,
      allowanceUsd: 20,
      allowanceZig: 0,
      bankDetails: 'EcoCash 0773894401',
      startDate: '2024-06-15',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'stf_003',
      employeeCode: 'CS-0103',
      fullName: 'Nqobile Ndlovu',
      nationalId: '08-2190442-C-24',
      nssaNumber: 'NS-904112P',
      tinNumber: '104829103',
      phone: '+263 71 512 9033',
      staffType: 'guard',
      deployment: 'fixed',
      siteId: 'site_byo_warehouse',
      siteName: 'Belmont Distribution Yard',
      payMode: 'site',
      baseUsd: 0,
      baseZig: 0,
      allowanceUsd: 15,
      allowanceZig: 0,
      bankDetails: 'CBZ 012284910023',
      startDate: '2025-01-10',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'stf_004',
      employeeCode: 'CS-0104',
      fullName: 'Rumbidzai Mutasa',
      nationalId: '63-2481022-D-75',
      nssaNumber: 'NS-912480R',
      tinNumber: '104829104',
      phone: '+263 77 812 6640',
      staffType: 'guard',
      deployment: 'fixed',
      siteId: 'site_borrowdale_office',
      siteName: 'Highlands Clinic Complex',
      payMode: 'site',
      baseUsd: 0,
      baseZig: 0,
      allowanceUsd: 20,
      allowanceZig: 0,
      bankDetails: 'Steward 1004829102',
      startDate: '2024-11-01',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'stf_005',
      employeeCode: 'CS-0201',
      fullName: 'Blessing Gumbo',
      nationalId: '63-1672910-E-14',
      nssaNumber: 'NS-773190T',
      tinNumber: '104829201',
      phone: '+263 77 290 1184',
      staffType: 'driver',
      deployment: 'harare_pool',
      siteId: '',
      siteName: '',
      payMode: 'personal',
      baseUsd: 340,
      baseZig: 3200,
      allowanceUsd: 40,
      allowanceZig: 0,
      bankDetails: 'Stanbic 91400284122',
      startDate: '2023-05-01',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'stf_006',
      employeeCode: 'CS-0301',
      fullName: 'Kudzai Makoni',
      nationalId: '63-1420918-F-38',
      nssaNumber: 'NS-610294W',
      tinNumber: '104829301',
      phone: '+263 77 104 9920',
      staffType: 'manager',
      deployment: 'harare_pool',
      siteId: '',
      siteName: '',
      payMode: 'personal',
      baseUsd: 780,
      baseZig: 6500,
      allowanceUsd: 100,
      allowanceZig: 0,
      bankDetails: 'Stanbic 91400192831',
      startDate: '2022-02-01',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const m of staff) {
    const { id, ...data } = m;
    batch.set(doc(db, 'staff', id), data);
  }

  // Stock Items (1 low stock to show Dashboard alert)
  const stock = [
    {
      id: 'stk_uniform_shirt',
      sku: 'UNI-001',
      name: 'Navy Tactical Guard Shirt (Long Sleeve)',
      category: 'uniform',
      unit: 'pcs',
      quantity: 28,
      reorderLevel: 15,
      unitCostUsd: 14.5,
      updatedAt: now,
    },
    {
      id: 'stk_boots',
      sku: 'UNI-002',
      name: 'Steel-Toe Combat Boots',
      category: 'uniform',
      unit: 'pairs',
      quantity: 4,
      reorderLevel: 10,
      unitCostUsd: 32.0,
      updatedAt: now,
    },
    {
      id: 'stk_baton',
      sku: 'EQP-001',
      name: 'Polycarbonate Tonfa Baton',
      category: 'equipment',
      unit: 'pcs',
      quantity: 18,
      reorderLevel: 8,
      unitCostUsd: 12.0,
      updatedAt: now,
    },
    {
      id: 'stk_rations',
      sku: 'RAT-001',
      name: 'Night Shift Ration Pack (2L Maheu + Biscuits)',
      category: 'rations',
      unit: 'packs',
      quantity: 9,
      reorderLevel: 12,
      unitCostUsd: 3.5,
      updatedAt: now,
    },
  ];
  for (const item of stock) {
    const { id, ...data } = item;
    batch.set(doc(db, 'stockItems', id), data);
  }

  // Daily Roster sample for today
  batch.set(doc(db, 'roster', `rst_${today}_stf_001`), {
    date: today,
    month,
    staffId: 'stf_001',
    staffName: 'Tinashe Moyo',
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    shift: 'day',
    driverId: 'stf_005',
    driverName: 'Blessing Gumbo',
    overtimeHours: 2,
    holidayOvertimeHours: 0,
    status: 'present',
    notes: 'Gate 1 main checkpoint',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'roster', `rst_${today}_stf_002`), {
    date: today,
    month,
    staffId: 'stf_002',
    staffName: 'Farai Chikwanda',
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    shift: 'night',
    driverId: 'stf_005',
    driverName: 'Blessing Gumbo',
    overtimeHours: 0,
    holidayOvertimeHours: 0,
    status: 'present',
    notes: 'Perimeter patrol',
    createdAt: now,
    updatedAt: now,
  });

  // Sample Invoices (1 paid, 1 overdue to trigger alert)
  batch.set(doc(db, 'invoices', 'inv_sample_001'), {
    docNumber: 'INV-2026-001',
    docType: 'invoice',
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    clientName: 'ZimGrain Logistics (Pvt) Ltd',
    clientEmail: 'finance@zimgrain.co.zw',
    clientAddress: '28 Steven Drive, Msasa, Harare',
    issueDate: `${month}-01`,
    dueDate: addDaysIso(today, 14),
    month,
    currency: 'USD',
    exchangeRateAtIssue: 26.5,
    items: [
      {
        description: `Monthly Guarding Services — Msasa Grain Depot (3 Day / 4 Night) · ${month}`,
        quantity: 1,
        unitPrice: 2450,
        amount: 2450,
      },
    ],
    subtotal: 2450,
    vatRate: 15,
    vatAmount: 367.5,
    total: 2817.5,
    paidAmount: 2817.5,
    exchangeVarianceUsd: 0,
    status: 'paid',
    notes: 'Thank you for your business.',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'invoices', 'inv_sample_002'), {
    docNumber: 'INV-2026-002',
    docType: 'invoice',
    siteId: 'site_borrowdale_office',
    siteName: 'Highlands Clinic Complex',
    clientName: 'Highlands Medical Centre',
    clientEmail: 'accounts@highlandsmed.co.zw',
    clientAddress: '112 Enterprise Road, Highlands, Harare',
    issueDate: addDaysIso(today, -35),
    dueDate: addDaysIso(today, -5),
    month,
    currency: 'USD',
    exchangeRateAtIssue: 26.2,
    items: [
      {
        description: 'Monthly Guarding Services — Highlands Clinic Complex (2 Day / 2 Night)',
        quantity: 1,
        unitPrice: 1680,
        amount: 1680,
      },
    ],
    subtotal: 1680,
    vatRate: 15,
    vatAmount: 252,
    total: 1932,
    paidAmount: 0,
    exchangeVarianceUsd: 0,
    status: 'overdue',
    notes: 'Payment due within 30 days.',
    createdAt: now,
    updatedAt: now,
  });

  // Sample Expenses
  batch.set(doc(db, 'expenses', 'exp_sample_001'), {
    date: today,
    month,
    category: 'Fuel & Transport',
    currency: 'USD',
    amount: 185,
    description: 'Diesel coupons — Harare shift drop-off vehicle (AFD 4921)',
    reference: 'ZU-88412',
    siteName: 'Harare Pool',
    recordedBy: actorName,
    createdAt: now,
  });

  batch.set(doc(db, 'expenses', 'exp_sample_002'), {
    date: today,
    month,
    category: 'Communications & Radios',
    currency: 'ZiG',
    amount: 4200,
    description: 'Two-way radio battery pack replacement & airtime',
    reference: 'POT-1042',
    siteName: 'Head Office',
    recordedBy: actorName,
    createdAt: now,
  });

  // Sample Pending Money Request
  batch.set(doc(db, 'moneyRequests', 'req_sample_001'), {
    date: today,
    title: 'Emergency Combat Boots Restock (12 pairs)',
    category: 'Uniforms & Boots',
    currency: 'USD',
    amount: 384,
    neededBy: addDaysIso(today, 3),
    justification: 'Stock below reorder level (4 pairs remaining) ahead of new Msasa relief intake.',
    requestedByUid: actorUid,
    requestedByName: actorName,
    requestedByRole: 'hr',
    status: 'pending',
    loggedAsExpense: false,
    createdAt: now,
    updatedAt: now,
  });

  // Sample BizDev Leads & Site Mobilization
  batch.set(doc(db, 'bizLeads', 'lead_sample_001'), {
    clientName: 'ZimPlastics Packaging (Pvt) Ltd',
    contactPerson: 'Tendai Chivasa (Operations Director)',
    phone: '+263 77 410 8821',
    email: 'tchivasa@zimplastics.co.zw',
    siteName: 'Graniteside Packaging Plant',
    city: 'Harare',
    serviceScope: '3 Day / 4 Night guards + rapid response upsell + access control',
    currency: 'USD',
    estimatedMonthlyUsd: 2650,
    estimatedMonthlyZig: 0,
    stage: 'mobilizing',
    marketingNotes: 'Delivered corporate capability deck & site security proposal.',
    contractNotes: '24-month SLA drafted and signed; startup handover scheduled.',
    mobilizationChecklist: {
      siteSurvey: true,
      postOrders: true,
      guardsAssigned: true,
      ppeIssued: false,
      handedOver: false,
    },
    nextFollowUp: addDaysIso(today, 2),
    ownerName: actorName,
    createdAt: now,
    updatedAt: now,
  });

  // Sample Tenders & PRAZ Registration
  batch.set(doc(db, 'tenders', 'tnd_praz_2026'), {
    kind: 'praz_compliance',
    referenceNo: 'PRAZ-SEC-2026-0418',
    procuringEntity: 'Procurement Regulatory Authority of Zimbabwe (PRAZ)',
    title: 'Annual Guarding & Cash-in-Transit Category S/002 Registration',
    briefingDate: `${month}-01`,
    submissionDeadline: addDaysIso(today, 180),
    currency: 'USD',
    bidValueUsd: 0,
    bidValueZig: 0,
    complianceDocs: {
      prazCert: true,
      zimraItf263: true,
      nssaClearance: true,
      cr6Cr14: true,
      companyProfile: true,
      insurance: true,
    },
    status: 'valid',
    notes: 'All statutory compliance papers current and filed for public tenders.',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'tenders', 'tnd_sample_001'), {
    kind: 'tender',
    referenceNo: 'COH/SEC/09/2026',
    procuringEntity: 'City of Harare',
    title: 'Provision of 24-Hour Physical Guarding Services — Municipal Depots',
    briefingDate: addDaysIso(today, 3),
    submissionDeadline: addDaysIso(today, 16),
    currency: 'USD',
    bidValueUsd: 18500,
    bidValueZig: 0,
    complianceDocs: {
      prazCert: true,
      zimraItf263: true,
      nssaClearance: true,
      cr6Cr14: true,
      companyProfile: true,
      insurance: true,
    },
    status: 'preparing_docs',
    notes: 'Attending mandatory site briefing; compliance pack verified.',
    createdAt: now,
    updatedAt: now,
  });

  // Sample SHEQ Events (Risk Assessment, Safety Talk, Fire Drill, PPE Check)
  batch.set(doc(db, 'sheqEvents', 'shq_sample_001'), {
    kind: 'risk_assessment',
    date: today,
    month,
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    title: 'Weekly Perimeter Lighting & Gate Security Risk Assessment',
    severityOrRating: 'medium',
    participantsCount: 6,
    findings: 'North fence floodlight intermittent; blind spot near loading bay 3.',
    correctiveAction: 'Issued maintenance request to client; added torch patrol hourly check.',
    conductedBy: actorName,
    status: 'open',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'sheqEvents', 'shq_sample_002'), {
    kind: 'fire_drill',
    date: today,
    month,
    siteId: 'site_borrowdale_office',
    siteName: 'Highlands Clinic Complex',
    title: 'Emergency Evacuation & Fire Extinguisher Response Drill',
    severityOrRating: 'pass',
    participantsCount: 8,
    findings: 'Muster point assembly completed in 2m 40s; alarm bell audible at all posts.',
    correctiveAction: 'Refresh night relief guards on CO2 extinguisher pin check.',
    conductedBy: actorName,
    status: 'closed',
    createdAt: now,
    updatedAt: now,
  });

  // Sample VIP Client Care & Complaint
  batch.set(doc(db, 'clientFeedback', 'fbk_sample_001'), {
    kind: 'vip_care',
    date: today,
    month,
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    clientName: 'ZimGrain Logistics (Pvt) Ltd',
    isVip: true,
    rating: 5,
    delegatedTo: 'Kudzai Makoni',
    summary: 'Monthly VIP key-account review — client satisfied with gate visitor register.',
    resolutionNotes: 'Shared weekly patrol summary with Depot Manager.',
    status: 'resolved',
    resolvedDate: today,
    recordedBy: actorName,
    createdAt: now,
    updatedAt: now,
  });

  // Sample Ops Audits (Vehicle Fuel, Armory Audit, Guard Inspection)
  batch.set(doc(db, 'sheqOpsLogs', 'sop_sample_001'), {
    kind: 'vehicle_fuel',
    date: today,
    month,
    siteId: '',
    siteName: 'Harare Pool',
    staffId: 'stf_005',
    staffName: 'Blessing Gumbo',
    vehicleReg: 'AFD 4921',
    odometerStart: 142180,
    odometerEnd: 142315,
    fuelLitres: 14.5,
    scoreOrCount: 0,
    title: 'Harare Shift Drop-Off & Patrol Run Fuel Check',
    details: 'Diesel coupon ZU-88412 reconciled against logbook mileage (135 km).',
    status: 'completed',
    recordedBy: actorName,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'sheqOpsLogs', 'sop_sample_002'), {
    kind: 'armory_audit',
    date: today,
    month,
    siteId: '',
    siteName: 'Head Office Armory',
    staffId: 'stf_006',
    staffName: 'Kudzai Makoni',
    vehicleReg: '',
    odometerStart: 0,
    odometerEnd: 0,
    fuelLitres: 0,
    scoreOrCount: 18,
    title: 'Weekly Armory, Radios & Guard Equipment Count',
    details: 'All serialized batons, handheld VHF radios, torches & panic fobs verified.',
    status: 'completed',
    recordedBy: actorName,
    createdAt: now,
    updatedAt: now,
  });

  // Document Vault Folders & Sample Approval Documents
  for (const fld of buildDefaultFolders(now)) {
    const { id, ...fldData } = fld;
    batch.set(doc(db, 'docFolders', id), fldData);
  }

  batch.set(doc(db, 'documents', 'doc_sample_001'), {
    docNumber: 'DOC-260401',
    title: 'ZimPlastics Packaging — 24-Month Guarding Service Contract & SLA',
    folderId: 'fld_contracts',
    folderName: 'Service Contracts & SLAs',
    docCategory: 'contract',
    summary:
      'Service Level Agreement covering 3 Day / 4 Night guards, access control, and rapid response upsell at Graniteside Packaging Plant ($2,650/month). Submitted for MD / CEO counter-signature.',
    siteId: 'site_msasa_depot',
    siteName: 'Graniteside Packaging Plant',
    clientName: 'ZimPlastics Packaging (Pvt) Ltd',
    sourceRef: 'lead_sample_001',
    approvalStatus: 'pending_md_approval',
    approvalUrgency: 'urgent',
    approvalNote: 'Client startup handover scheduled in 48 hours — requires MD / CEO signature.',
    submittedForApprovalByUid: actorUid,
    submittedForApprovalByName: 'Rumbidzai Moyo (SHEQ & BizDev)',
    submittedForApprovalByRole: 'sheq',
    submittedAt: now,
    uploadedByUid: actorUid,
    uploadedByName: 'Rumbidzai Moyo (SHEQ & BizDev)',
    uploadedByRole: 'sheq',
    date: today,
    month,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'documents', 'doc_sample_002'), {
    docNumber: 'DOC-260402',
    title: 'City of Harare Tender COH/SEC/09/2026 — Bid & Compliance Submission Pack',
    folderId: 'fld_tenders_praz',
    folderName: 'Tenders & PRAZ Compliance',
    docCategory: 'tender_pack',
    summary:
      'Completed tender bid ($18,500/month) with PRAZ registration, ZIMRA ITF263, NSSA Clearance, CR6/CR14, Company Profile, and Public Liability Insurance ready for MD / CEO authorization.',
    siteName: 'City of Harare Depots',
    clientName: 'City of Harare',
    sourceRef: 'COH/SEC/09/2026',
    approvalStatus: 'pending_md_approval',
    approvalUrgency: 'standard',
    approvalNote: 'All 6 statutory compliance papers verified; ready for executive sign-off.',
    submittedForApprovalByUid: actorUid,
    submittedForApprovalByName: 'Rumbidzai Moyo (SHEQ & BizDev)',
    submittedForApprovalByRole: 'sheq',
    submittedAt: now,
    uploadedByUid: actorUid,
    uploadedByName: 'Rumbidzai Moyo (SHEQ & BizDev)',
    uploadedByRole: 'sheq',
    date: today,
    month,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'documents', 'doc_sample_003'), {
    docNumber: 'DOC-260403',
    title: 'Quarterly Fire Drill & Emergency Preparedness Sign-Off',
    folderId: 'fld_sheq_safety',
    folderName: 'SHEQ, Drills & Risk Assessments',
    docCategory: 'sheq_report',
    summary:
      'Highlands Clinic Complex evacuation drill completed in 2m 40s with 8 guards participating. No safety non-conformances.',
    siteId: 'site_borrowdale_office',
    siteName: 'Highlands Clinic Complex',
    clientName: 'Highlands Medical Centre',
    sourceRef: 'shq_sample_002',
    approvalStatus: 'approved_signed',
    approvalUrgency: 'standard',
    approvalNote: 'Submitted after emergency evacuation drill verification.',
    submittedForApprovalByUid: actorUid,
    submittedForApprovalByName: 'Rumbidzai Moyo (SHEQ & BizDev)',
    submittedForApprovalByRole: 'sheq',
    submittedAt: now,
    signedByUid: actorUid,
    signedByName: actorName,
    signedByTitle: 'Managing Director / CEO',
    signedAt: now,
    signatureType: 'typed',
    signatureTypedName: actorName,
    decisionNotes: 'Approved and filed in SHEQ compliance folder.',
    uploadedByUid: actorUid,
    uploadedByName: 'Rumbidzai Moyo (SHEQ & BizDev)',
    uploadedByRole: 'sheq',
    date: today,
    month,
    createdAt: now,
    updatedAt: now,
  });

  // Sample Deployment Sheets (automatically flow into payroll)
  batch.set(doc(db, 'deploymentSheets', `dep_${today}_stf_001_day`), {
    date: today,
    month,
    shift: 'day',
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    staffId: 'stf_001',
    staffName: 'Tinashe Moyo',
    employeeCode: 'CS-0101',
    driverId: 'stf_005',
    driverName: 'Blessing Gumbo',
    controllerUid: actorUid,
    controllerName: 'Takudzwa Ncube (Controller)',
    hoursAssigned: 12,
    overtimeHours: 2,
    holidayOvertimeHours: 0,
    notes: 'Gate 1 checkpoint — included in payroll.',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'deploymentSheets', `dep_${addDaysIso(today, 1)}_stf_001_night`), {
    date: addDaysIso(today, 1),
    month: addDaysIso(today, 1).slice(0, 7),
    shift: 'night',
    siteId: 'site_borrowdale_office',
    siteName: 'Highlands Clinic Complex',
    staffId: 'stf_001',
    staffName: 'Tinashe Moyo',
    employeeCode: 'CS-0101',
    driverId: 'stf_005',
    driverName: 'Blessing Gumbo',
    controllerUid: actorUid,
    controllerName: 'Takudzwa Ncube (Controller)',
    hoursAssigned: 12,
    overtimeHours: 0,
    holidayOvertimeHours: 0,
    notes: 'Night relief post.',
    createdAt: now,
    updatedAt: now,
  });

  // Sample Controller Occurrence Book (OB) Entries
  batch.set(doc(db, 'occurrenceBook', 'ob_sample_001'), {
    entryNumber: `OB-${today.replace(/-/g, '').slice(2)}-01`,
    date: today,
    month,
    time: '06:00',
    siteId: 'site_msasa_depot',
    siteName: 'Msasa Grain Depot',
    description:
      'Morning parade & radio check completed. Dispatched Harare Pool guards via Blessing Gumbo (AFD 4921); Tinashe Moyo confirmed day shift at Gate 1.',
    controllerUid: actorUid,
    controllerName: 'Takudzwa Ncube (Controller)',
    signatureType: 'typed',
    signatureTypedName: 'Takudzwa Ncube',
    remark: 'All posts manned on schedule; handheld radios on Channel 3.',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'occurrenceBook', 'ob_sample_002'), {
    entryNumber: `OB-${today.replace(/-/g, '').slice(2)}-02`,
    date: today,
    month,
    time: '18:00',
    siteId: '',
    siteName: 'Control Room',
    description:
      'Evening shift handover completed. Night deployment sheet issued and verified with active patrol units.',
    controllerUid: actorUid,
    controllerName: 'Takudzwa Ncube (Controller)',
    signatureType: 'typed',
    signatureTypedName: 'Takudzwa Ncube',
    remark: 'No adverse incidents reported during day shift.',
    createdAt: now,
    updatedAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch/sample-data');
  }
}
