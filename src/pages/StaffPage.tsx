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
  writeBatch,
} from '../lib/dataClient';
import * as XLSX from 'xlsx';
import { Download, Plus, Search, Trash2, Upload, Edit3 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { formatUsd, formatZig, makeId, stripUndefined, todayIso } from '../lib/format';
import { logAudit } from '../lib/audit';
import type {
  DeploymentType,
  PayMode,
  Site,
  StaffMember,
  StaffStatus,
  StaffType,
} from '../types';

interface ParsedImportRow {
  employeeCode: string;
  fullName: string;
  nationalId: string;
  nssaNumber: string;
  deductNssa: boolean;
  tinNumber: string;
  phone: string;
  staffType: StaffType;
  deployment: DeploymentType;
  siteName: string;
  payMode: PayMode;
  baseUsd: number;
  baseZig: number;
  allowanceUsd: number;
  allowanceZig: number;
  bankDetails: string;
  error?: string;
}

const BLANK_FORM = {
  employeeCode: '',
  fullName: '',
  companyEmail: '',
  username: '',
  nationalId: '',
  nssaNumber: '',
  deductNssa: true,
  tinNumber: '',
  phone: '',
  staffType: 'guard' as StaffType,
  deployment: 'harare_pool' as DeploymentType,
  siteId: '',
  payMode: 'personal' as PayMode,
  baseUsd: 230,
  baseZig: 0,
  allowanceUsd: 0,
  allowanceZig: 0,
  bankDetails: '',
  startDate: todayIso(),
  dateOfBirth: '',
  jobTitle: '',
  employmentStatus: 'Contract' as 'Contract' | 'Permanent' | 'Probation',
  contractEndDate: '',
  department: 'Operations',
  grade: 'Grade 1A',
  leaveDue: 2.5,
  leaveTaken: 0,
  status: 'active' as StaffStatus,
};

export function StaffPage() {
  const { user, profile, effectiveRole } = useAuth();
  const { notify } = useToast();

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | StaffType>('all');
  const [deployFilter, setDeployFilter] = useState<'all' | DeploymentType>('all');
  const [siteFilter, setSiteFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [form, setForm] = useState(BLANK_FORM);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([]);
  const [importing, setImporting] = useState(false);

  const canEdit = effectiveRole === 'admin' || effectiveRole === 'hr';
  const canDelete = effectiveRole === 'admin';

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [stSnap, siSnap] = await Promise.all([
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      const stList = stSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
      setStaff(stList);
      setSites(
        siSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .sort((a, b) => a.siteName.localeCompare(b.siteName))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'staff');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter((s) => {
      if (typeFilter !== 'all' && s.staffType !== typeFilter) return false;
      if (deployFilter !== 'all' && s.deployment !== deployFilter) return false;
      if (siteFilter === 'harare_pool' && s.deployment !== 'harare_pool') return false;
      if (siteFilter !== 'all' && siteFilter !== 'harare_pool' && s.siteId !== siteFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.employeeCode.toLowerCase().includes(q) ||
        (s.nationalId || '').toLowerCase().includes(q) ||
        (s.siteName || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q)
      );
    });
  }, [staff, search, typeFilter, deployFilter, siteFilter]);

  const openAdd = () => {
    setEditing(null);
    const nextCode = `CS-${String(staff.length + 101).padStart(4, '0')}`;
    setForm({ ...BLANK_FORM, employeeCode: nextCode, startDate: todayIso() });
    setModalOpen(true);
  };

  const openEdit = (m: StaffMember) => {
    setEditing(m);
    setForm({
      employeeCode: m.employeeCode,
      fullName: m.fullName,
      companyEmail: m.companyEmail || '',
      username: m.username || '',
      nationalId: m.nationalId || '',
      nssaNumber: m.nssaNumber || '',
      deductNssa: m.deductNssa !== false,
      tinNumber: m.tinNumber || '',
      phone: m.phone || '',
      staffType: m.staffType,
      deployment: m.deployment,
      siteId: m.siteId || '',
      payMode: m.payMode,
      baseUsd: m.baseUsd,
      baseZig: m.baseZig,
      allowanceUsd: m.allowanceUsd ?? 0,
      allowanceZig: m.allowanceZig ?? 0,
      bankDetails: m.bankDetails || '',
      startDate: m.startDate || todayIso(),
      dateOfBirth: m.dateOfBirth || '',
      jobTitle: m.jobTitle || '',
      employmentStatus: m.employmentStatus || 'Contract',
      contractEndDate: m.contractEndDate || '',
      department: m.department || 'Operations',
      grade: m.grade || 'Grade 1A',
      leaveDue: m.leaveDue ?? 2.5,
      leaveTaken: m.leaveTaken ?? 0,
      status: m.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!form.employeeCode.trim() || !form.fullName.trim()) {
      notify('Employee code and full name are required.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editing ? editing.id : makeId('stf');
      const selectedSite = form.deployment === 'fixed' && form.siteId ? siteMap.get(form.siteId) : undefined;
      const payload = stripUndefined({
        employeeCode: form.employeeCode.trim().slice(0, 40),
        fullName: form.fullName.trim().slice(0, 120),
        companyEmail: form.companyEmail.trim().toLowerCase().slice(0, 200),
        username: form.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 60),
        nationalId: form.nationalId.trim().slice(0, 40),
        nssaNumber: form.nssaNumber.trim().slice(0, 40),
        deductNssa: Boolean(form.deductNssa),
        tinNumber: form.tinNumber.trim().slice(0, 40),
        phone: form.phone.trim().slice(0, 40),
        staffType: form.staffType,
        deployment: form.deployment,
        siteId: selectedSite ? selectedSite.id : '',
        siteName: selectedSite ? selectedSite.siteName : '',
        payMode: form.payMode,
        baseUsd: Math.max(0, Number(form.baseUsd) || 0),
        baseZig: Math.max(0, Number(form.baseZig) || 0),
        allowanceUsd: Math.max(0, Number(form.allowanceUsd) || 0),
        allowanceZig: Math.max(0, Number(form.allowanceZig) || 0),
        bankDetails: form.bankDetails.trim().slice(0, 160),
        startDate: form.startDate.slice(0, 20),
        dateOfBirth: form.dateOfBirth.slice(0, 20),
        jobTitle: form.jobTitle.trim().slice(0, 80),
        employmentStatus: form.employmentStatus,
        contractEndDate: form.contractEndDate.slice(0, 20),
        department: form.department.trim().slice(0, 80) || 'Operations',
        grade: form.grade.trim().slice(0, 40) || 'Grade 1A',
        leaveDue: Math.max(0, Number(form.leaveDue) || 0),
        leaveTaken: Math.max(0, Number(form.leaveTaken) || 0),
        status: form.status,
        createdAt: editing ? editing.createdAt : now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'staff', id), payload);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'staff',
        action: editing ? 'update' : 'create',
        summary: `${editing ? 'Updated' : 'Registered'} ${payload.staffType} ${payload.fullName} (${payload.employeeCode}).`,
        targetId: id,
      });
      notify(editing ? 'Staff member updated.' : 'Staff member registered.');
      setModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, editing ? OperationType.UPDATE : OperationType.CREATE, 'staff');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (m: StaffMember) => {
    if (!profile || !canDelete) return;
    try {
      await deleteDoc(doc(db, 'staff', m.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'staff',
        action: 'delete',
        summary: `Removed staff record ${m.fullName} (${m.employeeCode}).`,
        targetId: m.id,
      });
      notify(`Removed ${m.fullName}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `staff/${m.id}`);
    }
  };

  const normalizeRow = (raw: Record<string, unknown>, idx: number): ParsedImportRow => {
    const get = (keys: string[]) => {
      for (const k of Object.keys(raw)) {
        const clean = k.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (keys.includes(clean)) return String(raw[k] ?? '').trim();
      }
      return '';
    };

    const fullName = get(['fullname', 'name', 'employeename', 'guardname']);
    const employeeCode =
      get(['employeecode', 'code', 'ecno', 'ecnumber', 'ec']) ||
      `CS-${String(staff.length + idx + 201).padStart(4, '0')}`;
    const rawType = get(['type', 'role', 'stafftype', 'position']).toLowerCase();
    const staffType: StaffType = rawType.includes('driv')
      ? 'driver'
      : rawType.includes('manag') || rawType.includes('super')
      ? 'manager'
      : 'guard';
    const rawDeploy = get(['deployment', 'pool', 'assignment']).toLowerCase();
    const deployment: DeploymentType =
      rawDeploy.includes('fix') || rawDeploy.includes('site') ? 'fixed' : 'harare_pool';
    const rawPay = get(['paymode', 'paysource', 'ratetype']).toLowerCase();
    const payMode: PayMode = rawPay.includes('site') ? 'site' : 'personal';

    const num = (s: string) => {
      const n = parseFloat(s.replace(/[^0-9.-]/g, ''));
      return Number.isFinite(n) && n >= 0 ? n : 0;
    };

    return {
      employeeCode: employeeCode.slice(0, 40),
      fullName: fullName.slice(0, 120),
      nationalId: get(['nationalid', 'idnumber', 'id']).slice(0, 40),
      nssaNumber: get(['nssanumber', 'nssa', 'nssano']).slice(0, 40),
      deductNssa: !/^(no|false|0|exempt|none)$/i.test(
        get(['deductnssa', 'nssaexempt', 'nssaapplicable'])
      ),
      tinNumber: get(['tinnumber', 'tin', 'tinno']).slice(0, 40),
      phone: get(['phone', 'mobile', 'cell', 'tel']).slice(0, 40),
      staffType,
      deployment,
      siteName: get(['site', 'sitename', 'location']).slice(0, 120),
      payMode,
      baseUsd: num(get(['baseusd', 'salaryusd', 'usd', 'payusd'])),
      baseZig: num(get(['basezig', 'salaryzig', 'zig', 'payzig'])),
      allowanceUsd: num(get(['allowanceusd', 'allowusd'])),
      allowanceZig: num(get(['allowancezig', 'allowzig'])),
      bankDetails: get(['bank', 'bankdetails', 'ecocash', 'account']).slice(0, 160),
      error: !fullName ? 'Missing full name' : undefined,
    };
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      setParsedRows(rows.slice(0, 200).map((r, i) => normalizeRow(r, i)));
    } catch {
      notify('Could not parse file. Use .xlsx, .xls, or .csv.', 'error');
    }
  };

  const handleParsePaste = () => {
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setParsedRows([]);
      return;
    }
    const delimiter = lines[0].includes('\t') ? '\t' : ',';
    const firstCols = lines[0].split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));
    const hasHeader = firstCols.some((c) => /name|code|salary|usd|phone/i.test(c));

    const defaultHeaders = [
      'employeeCode',
      'fullName',
      'staffType',
      'deployment',
      'siteName',
      'payMode',
      'baseUsd',
      'baseZig',
      'phone',
      'nationalId',
      'nssaNumber',
      'bankDetails',
    ];
    const headers = hasHeader ? firstCols : defaultHeaders;
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const mapped = dataLines.slice(0, 200).map((line, i) => {
      const cols = line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        obj[h] = cols[idx] ?? '';
      });
      return normalizeRow(obj, i);
    });
    setParsedRows(mapped);
  };

  const handleCommitImport = async () => {
    if (!profile) return;
    const valid = parsedRows.filter((r) => !r.error);
    if (valid.length === 0) {
      notify('No valid rows to import.', 'error');
      return;
    }
    setImporting(true);
    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);
      for (const row of valid) {
        const matchedSite = row.siteName
          ? sites.find((s) => s.siteName.toLowerCase() === row.siteName.toLowerCase())
          : undefined;
        const id = makeId('stf');
        batch.set(doc(db, 'staff', id), {
          employeeCode: row.employeeCode,
          fullName: row.fullName,
          nationalId: row.nationalId,
          nssaNumber: row.nssaNumber,
          deductNssa: row.deductNssa,
          tinNumber: row.tinNumber,
          phone: row.phone,
          staffType: row.staffType,
          deployment: matchedSite ? 'fixed' : row.deployment,
          siteId: matchedSite ? matchedSite.id : '',
          siteName: matchedSite ? matchedSite.siteName : row.siteName,
          payMode: row.payMode,
          baseUsd: row.baseUsd,
          baseZig: row.baseZig,
          allowanceUsd: row.allowanceUsd,
          allowanceZig: row.allowanceZig,
          bankDetails: row.bankDetails,
          startDate: todayIso(),
          status: 'active',
          createdAt: now,
          updatedAt: now,
        });
      }
      await batch.commit();
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'staff',
        action: 'create',
        summary: `Bulk imported ${valid.length} staff member(s).`,
      });
      notify(`Imported ${valid.length} staff member(s).`);
      setImportOpen(false);
      setPasteText('');
      setParsedRows([]);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'staff/bulk-import');
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.json_to_sheet([
      {
        employeeCode: 'CS-0150',
        fullName: 'Tendai Sibanda',
        staffType: 'guard',
        deployment: 'harare_pool',
        siteName: '',
        payMode: 'personal',
        baseUsd: 230,
        baseZig: 2500,
        allowanceUsd: 20,
        allowanceZig: 0,
        phone: '+263 77 200 1122',
        nationalId: '63-1234567-A-42',
        nssaNumber: 'NS-123456K',
        deductNssa: 'yes',
        tinNumber: '104829999',
        bankDetails: 'EcoCash 0772001122',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'StaffTemplate');
    XLSX.writeFile(wb, 'CliffSecurity_Staff_Import_Template.xlsx');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Staff register</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {staff.length} total · {staff.filter((s) => s.status === 'active').length} active
            guards, drivers, and managers
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setParsedRows([]);
                setPasteText('');
                setImportOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Bulk import
            </button>
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add staff
            </button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, EC no, National ID, site, phone..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-navy-900/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-md">
            {(['all', 'guard', 'driver', 'manager'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors capitalize cursor-pointer whitespace-nowrap ${
                  typeFilter === t ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t === 'all' ? 'All roles' : `${t}s`}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-md">
            {(
              [
                ['all', 'All'],
                ['harare_pool', 'Harare pool'],
                ['fixed', 'Fixed site'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setDeployFilter(k)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  deployFilter === k ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={siteFilter}
            onChange={(e) => setSiteFilter(e.target.value)}
            aria-label="Filter by site"
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All sites</option>
            <option value="harare_pool">Harare pool</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.siteCode} · {s.siteName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">EC No</th>
                <th className="px-4 py-3 font-medium">Name &amp; ID</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Deployment</th>
                <th className="px-4 py-3 font-medium">Pay mode</th>
                <th className="px-4 py-3 font-medium text-right">Base USD</th>
                <th className="px-4 py-3 font-medium text-right">Base ZiG</th>
                <th className="px-4 py-3 font-medium">Status</th>
                {canEdit && <th className="px-4 py-3 font-medium text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-400">
                    Loading staff register...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-500">
                    No staff records match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((m) => {
                  const assignedSite = m.siteId ? siteMap.get(m.siteId) : undefined;
                  const effectiveUsd = m.payMode === 'site' && assignedSite ? assignedSite.guardRateUsd : m.baseUsd;
                  const effectiveZig = m.payMode === 'site' && assignedSite ? assignedSite.guardRateZig : m.baseZig;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {m.employeeCode}
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-900">{m.fullName}</p>
                        <p className="text-xs text-slate-500 font-mono">
                          {m.nationalId || 'No ID'} · {m.phone || 'No phone'}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 capitalize text-slate-700">{m.staffType}</td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {m.deployment === 'fixed' ? (
                          <span>Fixed · {assignedSite?.siteName || m.siteName || 'Unassigned'}</span>
                        ) : (
                          <span>Harare pool</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        <span>{m.payMode === 'site' ? 'Site rate' : 'Personal'}</span>
                        {m.deductNssa === false && (
                          <span className="block text-[11px] font-medium text-amber-700">
                            NSSA exempt
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {formatUsd(effectiveUsd)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {formatZig(effectiveZig)}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium capitalize">
                        <span
                          className={
                            m.status === 'active'
                              ? 'text-emerald-700'
                              : m.status === 'suspended'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }
                        >
                          {m.status}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEdit(m)}
                            className="p-1.5 text-slate-500 hover:text-navy-900 rounded cursor-pointer"
                            title="Edit"
                            aria-label={`Edit ${m.fullName}`}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(m)}
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer ml-1"
                              title="Delete"
                              aria-label={`Delete ${m.fullName}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Staff Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.fullName}` : 'Register staff member'}
        subtitle="Configure personal details, deployment (Fixed or Harare Pool), and pay source."
      >
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Employee code *</label>
              <input
                type="text"
                required
                maxLength={40}
                value={form.employeeCode}
                onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Full name *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Company email
              </label>
              <input
                type="email"
                maxLength={200}
                placeholder="name@cliffsecurity.co.zw"
                value={form.companyEmail}
                onChange={(e) => setForm({ ...form, companyEmail: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Login username
              </label>
              <input
                type="text"
                maxLength={60}
                placeholder="e.g. tmoyo"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">National ID</label>
              <input
                type="text"
                maxLength={40}
                placeholder="63-1234567-A-42"
                value={form.nationalId}
                onChange={(e) => setForm({ ...form, nationalId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">NSSA number</label>
              <input
                type="text"
                maxLength={40}
                value={form.nssaNumber}
                onChange={(e) => setForm({ ...form, nssaNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ZIMRA TIN</label>
              <input
                type="text"
                maxLength={40}
                value={form.tinNumber}
                onChange={(e) => setForm({ ...form, tinNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.deductNssa}
                onChange={(e) => setForm({ ...form, deductNssa: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-navy-900/20"
              />
              <span>Deduct NSSA from monthly payroll</span>
            </label>
            <p className="text-[11px] text-slate-500 mt-0.5 ml-6">
              Uncheck for employees who do not need NSSA deducted from their pay.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                maxLength={40}
                placeholder="+263 77 ..."
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Staff type</label>
              <select
                value={form.staffType}
                onChange={(e) => setForm({ ...form, staffType: e.target.value as StaffType })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="guard">Guard</option>
                <option value="driver">Driver</option>
                <option value="manager">Manager</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as StaffStatus })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="terminated">Terminated</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Deployment</label>
              <select
                value={form.deployment}
                onChange={(e) =>
                  setForm({ ...form, deployment: e.target.value as DeploymentType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="harare_pool">Harare pool (daily roster)</option>
                <option value="fixed">Fixed to a site</option>
              </select>
            </div>
            {form.deployment === 'fixed' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Assigned site</label>
                <select
                  value={form.siteId}
                  onChange={(e) => setForm({ ...form, siteId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select site...</option>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.siteCode} · {s.siteName} ({s.city})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Pay mode</label>
              <select
                value={form.payMode}
                onChange={(e) => setForm({ ...form, payMode: e.target.value as PayMode })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="personal">Personal rate</option>
                <option value="site">From site rate</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Base pay USD</label>
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={form.payMode === 'site'}
                value={form.baseUsd}
                onChange={(e) => setForm({ ...form, baseUsd: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Base pay ZiG</label>
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={form.payMode === 'site'}
                value={form.baseZig}
                onChange={(e) => setForm({ ...form, baseZig: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono disabled:bg-slate-100"
              />
            </div>
          </div>

          {form.payMode === 'site' && (
            <p className="text-xs text-slate-500">
              Payroll will automatically pull the assigned site&apos;s guard rate (ideal for
              out-of-town guards).
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Monthly allowance USD
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.allowanceUsd}
                onChange={(e) => setForm({ ...form, allowanceUsd: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Monthly allowance ZiG
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.allowanceZig}
                onChange={(e) => setForm({ ...form, allowanceZig: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bank / EcoCash details
              </label>
              <input
                type="text"
                maxLength={160}
                value={form.bankDetails}
                onChange={(e) => setForm({ ...form, bankDetails: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start / joined date</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-3">
            <p className="text-xs font-semibold text-navy-900">Payslip &amp; contract profile</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date of birth</label>
                <input
                  type="date"
                  value={form.dateOfBirth}
                  onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Job title</label>
                <input
                  type="text"
                  maxLength={80}
                  placeholder="e.g. Guard / Supervisor"
                  value={form.jobTitle}
                  onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Emp status</label>
                <select
                  value={form.employmentStatus}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      employmentStatus: e.target.value as 'Contract' | 'Permanent' | 'Probation',
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="Contract">Contract</option>
                  <option value="Permanent">Permanent</option>
                  <option value="Probation">Probation</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">End contract</label>
                <input
                  type="date"
                  value={form.contractEndDate}
                  onChange={(e) => setForm({ ...form, contractEndDate: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                <input
                  type="text"
                  maxLength={80}
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Grade</label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="Grade 1A"
                  value={form.grade}
                  onChange={(e) => setForm({ ...form, grade: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Leave due (days)</label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={form.leaveDue}
                  onChange={(e) => setForm({ ...form, leaveDue: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Leave taken</label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={form.leaveTaken}
                  onChange={(e) => setForm({ ...form, leaveTaken: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : editing ? 'Save changes' : 'Register staff'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk Import Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Bulk import staff"
        subtitle="Upload an Excel (.xlsx/.xls) or CSV file, or paste tab/comma-separated rows."
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-md">
            <div>
              <p className="text-xs font-medium text-slate-800">Upload spreadsheet</p>
              <p className="text-xs text-slate-500">Supports .xlsx, .xls, and .csv files (up to 200 rows).</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={downloadTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Template
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Choose file
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Or paste rows from Excel / CSV
            </label>
            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="CS-0151, Tendai Sibanda, guard, harare_pool, , personal, 230, 2500, +263772001122, 63-1234567-A-42"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={handleParsePaste}
                className="px-3 py-1.5 text-xs font-medium text-navy-900 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Preview pasted rows
              </button>
            </div>
          </div>

          {parsedRows.length > 0 && (
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 flex justify-between">
                <span>
                  Preview: <strong>{parsedRows.filter((r) => !r.error).length}</strong> valid of{' '}
                  {parsedRows.length} rows
                </span>
              </div>
              <div className="max-h-56 overflow-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-white border-b border-slate-200 text-left text-slate-500">
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Role</th>
                      <th className="px-3 py-2">Deploy</th>
                      <th className="px-3 py-2">Pay</th>
                      <th className="px-3 py-2 text-right">USD</th>
                      <th className="px-3 py-2 text-right">ZiG</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedRows.map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 font-mono">{r.employeeCode}</td>
                        <td className="px-3 py-1.5">{r.fullName || '—'}</td>
                        <td className="px-3 py-1.5 capitalize">{r.staffType}</td>
                        <td className="px-3 py-1.5">{r.deployment === 'fixed' ? `Fixed (${r.siteName || '—'})` : 'Pool'}</td>
                        <td className="px-3 py-1.5">{r.payMode}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.baseUsd.toFixed(2)}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.baseZig.toFixed(2)}</td>
                        <td className="px-3 py-1.5">
                          {r.error ? (
                            <span className="text-red-700">{r.error}</span>
                          ) : (
                            <span className="text-emerald-700">Ready</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={importing || parsedRows.filter((r) => !r.error).length === 0}
              onClick={() => void handleCommitImport()}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-50 rounded-md cursor-pointer"
            >
              {importing
                ? 'Importing...'
                : `Import ${parsedRows.filter((r) => !r.error).length} staff`}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
