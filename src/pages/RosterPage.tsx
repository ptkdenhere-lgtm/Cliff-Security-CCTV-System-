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
  where,
  writeBatch,
} from '../lib/dataClient';
import {
  BookOpen,
  ClipboardList,
  Copy,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { BrandLogo } from '../components/BrandLogo';
import { SignaturePad, type SignatureValue } from '../components/SignaturePad';
import { useToast } from '../components/Toast';
import { addDaysIso, formatDateShort, makeId, todayIso } from '../lib/format';
import { logAudit } from '../lib/audit';
import type {
  DeploymentSheetEntry,
  OccurrenceBookEntry,
  RosterEntry,
  RosterStatus,
  ShiftType,
  Site,
  StaffMember,
} from '../types';

type RosterTab = 'deployment' | 'ob' | 'roster' | 'coverage' | 'runsheets';

function currentTimeHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function RosterPage() {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const [date, setDate] = useState(todayIso());
  const [tab, setTab] = useState<RosterTab>('deployment');
  const [entries, setEntries] = useState<RosterEntry[]>([]);
  const [deployments, setDeployments] = useState<DeploymentSheetEntry[]>([]);
  const [obEntries, setObEntries] = useState<OccurrenceBookEntry[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);

  // Roster modal
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    staffId: '',
    siteId: '',
    shift: 'day' as ShiftType,
    driverId: '',
    overtimeHours: 0,
    holidayOvertimeHours: 0,
    status: 'present' as RosterStatus,
    notes: '',
  });

  // Deployment Sheet modal
  const [deployModalOpen, setDeployModalOpen] = useState(false);
  const [deployForm, setDeployForm] = useState({
    date: todayIso(),
    shift: 'day' as ShiftType,
    staffId: '',
    siteId: '',
    driverId: '',
    overtimeHours: 0,
    holidayOvertimeHours: 0,
    notes: '',
  });

  // Controller OB modal
  const [obModalOpen, setObModalOpen] = useState(false);
  const [obSessionKey, setObSessionKey] = useState('init');
  const [obForm, setObForm] = useState({
    date: todayIso(),
    time: currentTimeHHMM(),
    siteId: '',
    description: '',
    remark: '',
  });
  const [obSignature, setObSignature] = useState<SignatureValue>({
    mode: 'drawn',
    dataUrl: '',
    typedName: '',
    hasDrawn: false,
  });

  const canEdit = effectiveRole === 'admin' || effectiveRole === 'controller';
  const isAdmin = effectiveRole === 'admin';

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const month = date.slice(0, 7);
      const [rSnap, depSnap, obSnap, stSnap, siSnap] = await Promise.all([
        getDocs(query(collection(db, 'roster'), where('date', '==', date), limit(300))),
        getDocs(query(collection(db, 'deploymentSheets'), where('date', '==', date), limit(300))),
        getDocs(query(collection(db, 'occurrenceBook'), where('month', '==', month), limit(300))),
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      setEntries(
        rSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<RosterEntry, 'id'>) }))
          .sort((a, b) => a.siteName.localeCompare(b.siteName))
      );
      setDeployments(
        depSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<DeploymentSheetEntry, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
      setObEntries(
        obSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<OccurrenceBookEntry, 'id'>) }))
          .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time))
      );
      setStaff(
        stSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .filter((s) => s.status === 'active')
      );
      setSites(
        siSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .filter((s) => s.status === 'active')
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'roster');
    } finally {
      setLoading(false);
    }
  }, [user, date]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const poolStaff = useMemo(
    () => staff.filter((s) => s.staffType === 'guard' && s.deployment === 'harare_pool'),
    [staff]
  );
  const allGuards = useMemo(() => staff.filter((s) => s.staffType === 'guard'), [staff]);
  const drivers = useMemo(() => staff.filter((s) => s.staffType === 'driver'), [staff]);

  const obForSelectedDate = useMemo(
    () => obEntries.filter((o) => o.date === date),
    [obEntries, date]
  );

  // Roster Add
  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const guard = allGuards.find((g) => g.id === form.staffId);
    const site = sites.find((s) => s.id === form.siteId);
    const driver = drivers.find((d) => d.id === form.driverId);
    if (!guard || !site) {
      notify('Select a guard and site.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = makeId('rst');
      await setDoc(doc(db, 'roster', id), {
        date,
        month: date.slice(0, 7),
        staffId: guard.id,
        staffName: guard.fullName,
        siteId: site.id,
        siteName: site.siteName,
        shift: form.shift,
        driverId: driver ? driver.id : '',
        driverName: driver ? driver.fullName : 'Self-report',
        overtimeHours: Math.max(0, Math.min(24, Number(form.overtimeHours) || 0)),
        holidayOvertimeHours: Math.max(0, Math.min(24, Number(form.holidayOvertimeHours) || 0)),
        status: form.status,
        notes: form.notes.trim().slice(0, 300),
        createdAt: now,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'roster',
        action: 'create',
        summary: `Rostered ${guard.fullName} at ${site.siteName} (${form.shift} shift) on ${date}.`,
        targetId: id,
      });
      notify('Roster assignment added.');
      setModalOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'roster');
    } finally {
      setSaving(false);
    }
  };

  // Deployment Sheet Create
  const handleCreateDeployment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !canEdit) return;
    const guard = allGuards.find((g) => g.id === deployForm.staffId);
    const site = sites.find((s) => s.id === deployForm.siteId);
    const driver = drivers.find((d) => d.id === deployForm.driverId);
    if (!guard || !site || !deployForm.date) {
      notify('Select date, guard, and site.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = makeId('dep');
      const baseShiftHours = settings.standardShiftHours || 12;
      const hoursAssigned = deployForm.shift === 'double' ? baseShiftHours * 2 : baseShiftHours;

      await setDoc(doc(db, 'deploymentSheets', id), {
        date: deployForm.date,
        month: deployForm.date.slice(0, 7),
        shift: deployForm.shift,
        siteId: site.id,
        siteName: site.siteName,
        staffId: guard.id,
        staffName: guard.fullName,
        employeeCode: guard.employeeCode,
        driverId: driver ? driver.id : '',
        driverName: driver ? driver.fullName : 'Self-report',
        controllerUid: user.uid,
        controllerName: profile.displayName,
        hoursAssigned,
        overtimeHours: Math.max(0, Math.min(24, Number(deployForm.overtimeHours) || 0)),
        holidayOvertimeHours: Math.max(
          0,
          Math.min(24, Number(deployForm.holidayOvertimeHours) || 0)
        ),
        notes: deployForm.notes.trim().slice(0, 300),
        createdAt: now,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'deployment_sheet',
        action: 'create',
        summary: `Assigned ${guard.fullName} (${deployForm.shift} shift) to ${site.siteName} on ${deployForm.date}.`,
        targetId: id,
      });
      notify(`Deployment assigned to ${guard.fullName} and added to payroll.`);
      setDeployModalOpen(false);
      if (deployForm.date !== date) {
        setDate(deployForm.date);
      } else {
        await loadData();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'deploymentSheets');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDeployment = async (entry: DeploymentSheetEntry) => {
    if (!profile || !canEdit) return;
    try {
      await deleteDoc(doc(db, 'deploymentSheets', entry.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'deployment_sheet',
        action: 'delete',
        summary: `Removed deployment assignment for ${entry.staffName} (${entry.date}).`,
        targetId: entry.id,
      });
      notify('Deployment assignment removed.');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `deploymentSheets/${entry.id}`);
    }
  };

  // Controller OB Create
  const handleCreateOb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !canEdit) return;
    const desc = obForm.description.trim();
    if (!desc || !obForm.date || !obForm.time) {
      notify('Date, time, and entry description are required.', 'error');
      return;
    }
    if (obSignature.mode === 'drawn' && (!obSignature.hasDrawn || !obSignature.dataUrl)) {
      notify('Please draw your Controller signature in the signature pad.', 'error');
      return;
    }
    if (obSignature.mode === 'typed' && !obSignature.typedName.trim()) {
      notify('Please type your Controller signature name.', 'error');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = makeId('ob');
      const site = sites.find((s) => s.id === obForm.siteId);
      const compactDate = obForm.date.replace(/-/g, '').slice(2);
      const seq = String(obEntries.filter((o) => o.date === obForm.date).length + 1).padStart(
        2,
        '0'
      );
      const entryNumber = `OB-${compactDate}-${seq}`;

      await setDoc(doc(db, 'occurrenceBook', id), {
        entryNumber,
        date: obForm.date,
        month: obForm.date.slice(0, 7),
        time: obForm.time,
        siteId: site?.id || '',
        siteName: site?.siteName || 'Control Room',
        description: desc.slice(0, 1000),
        controllerUid: user.uid,
        controllerName: profile.displayName,
        signatureType: obSignature.mode,
        signatureDataUrl: obSignature.mode === 'drawn' ? obSignature.dataUrl : undefined,
        signatureTypedName:
          obSignature.mode === 'typed' ? obSignature.typedName.trim().slice(0, 100) : undefined,
        remark: obForm.remark.trim().slice(0, 500),
        createdAt: now,
        updatedAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'occurrence_book',
        action: 'create',
        summary: `Logged Controller OB entry ${entryNumber} at ${obForm.time} on ${obForm.date}.`,
        targetId: id,
      });
      notify(`Occurrence Book entry ${entryNumber} signed & recorded.`);
      setObModalOpen(false);
      if (obForm.date !== date) {
        setDate(obForm.date);
      } else {
        await loadData();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'occurrenceBook');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOb = async (entry: OccurrenceBookEntry) => {
    if (!profile || !isAdmin) return;
    try {
      await deleteDoc(doc(db, 'occurrenceBook', entry.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'occurrence_book',
        action: 'delete',
        summary: `Deleted OB entry ${entry.entryNumber}.`,
        targetId: entry.id,
      });
      notify(`Deleted ${entry.entryNumber}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `occurrenceBook/${entry.id}`);
    }
  };

  const handleCopyPreviousDay = async () => {
    if (!profile || !canEdit) return;
    const prevDate = addDaysIso(date, -1);
    try {
      const snap = await getDocs(
        query(collection(db, 'roster'), where('date', '==', prevDate), limit(300))
      );
      if (snap.empty) {
        notify(`No roster entries found for ${prevDate}.`, 'error');
        return;
      }
      const now = new Date().toISOString();
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        const data = d.data() as Omit<RosterEntry, 'id'>;
        const newId = makeId('rst');
        batch.set(doc(db, 'roster', newId), {
          ...data,
          date,
          month: date.slice(0, 7),
          overtimeHours: 0,
          holidayOvertimeHours: 0,
          status: 'present',
          createdAt: now,
          updatedAt: now,
        });
      }
      await batch.commit();
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'roster',
        action: 'create',
        summary: `Copied ${snap.size} roster assignment(s) from ${prevDate} to ${date}.`,
      });
      notify(`Copied ${snap.size} entries from ${formatDateShort(prevDate)}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'roster/copy');
    }
  };

  const handleDelete = async (entry: RosterEntry) => {
    if (!profile || !canEdit) return;
    try {
      await deleteDoc(doc(db, 'roster', entry.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'roster',
        action: 'delete',
        summary: `Removed ${entry.staffName} from ${entry.siteName} roster on ${entry.date}.`,
        targetId: entry.id,
      });
      notify('Roster entry removed.');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `roster/${entry.id}`);
    }
  };

  // Coverage check per active site
  const coverageRows = useMemo(() => {
    return sites.map((site) => {
      const fixedCount = staff.filter(
        (s) => s.staffType === 'guard' && s.deployment === 'fixed' && s.siteId === site.id
      ).length;
      const activeEntries = entries.filter(
        (e) => e.siteId === site.id && e.status !== 'absent'
      );
      const dayPool = activeEntries.filter((e) => e.shift === 'day' || e.shift === 'double').length;
      const nightPool = activeEntries.filter(
        (e) => e.shift === 'night' || e.shift === 'double'
      ).length;
      const required = site.requiredDay + site.requiredNight;
      const covered = fixedCount + dayPool + nightPool;
      const diff = covered - required;
      return { site, fixedCount, dayPool, nightPool, required, covered, diff };
    });
  }, [sites, staff, entries]);

  // Driver run sheets grouping
  const driverGroups = useMemo(() => {
    const map = new Map<string, RosterEntry[]>();
    for (const e of entries) {
      const key = e.driverName || 'Self-report';
      const arr = map.get(key) || [];
      arr.push(e);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [entries]);

  const totalOt = entries.reduce((a, e) => a + e.overtimeHours + e.holidayOvertimeHours, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 print-hidden">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
            Roster, Deployment Sheet &amp; OB
          </h1>
          <p className="text-sm text-slate-500 mt-0.5 tabular-nums">
            {formatDateShort(date)} · {deployments.length} deployment
            {deployments.length === 1 ? '' : 's'} · {obEntries.length} OB entries this month
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Roster date"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
          />
          {canEdit && tab === 'deployment' && (
            <button
              type="button"
              onClick={() => {
                setDeployForm({
                  date,
                  shift: 'day',
                  staffId: poolStaff[0]?.id || allGuards[0]?.id || '',
                  siteId: sites[0]?.id || '',
                  driverId: drivers[0]?.id || '',
                  overtimeHours: 0,
                  holidayOvertimeHours: 0,
                  notes: '',
                });
                setDeployModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Assign deployment
            </button>
          )}
          {canEdit && tab === 'ob' && (
            <button
              type="button"
              onClick={() => {
                setObForm({
                  date,
                  time: currentTimeHHMM(),
                  siteId: '',
                  description: '',
                  remark: '',
                });
                setObSessionKey(String(Date.now()));
                setObModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Write OB entry
            </button>
          )}
          {canEdit && (tab === 'roster' || tab === 'coverage' || tab === 'runsheets') && (
            <>
              <button
                type="button"
                onClick={() => void handleCopyPreviousDay()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Copy className="w-4 h-4" />
                Copy yesterday
              </button>
              <button
                type="button"
                onClick={() => {
                  setForm({
                    staffId: poolStaff[0]?.id || allGuards[0]?.id || '',
                    siteId: sites[0]?.id || '',
                    shift: 'day',
                    driverId: drivers[0]?.id || '',
                    overtimeHours: 0,
                    holidayOvertimeHours: 0,
                    status: 'present',
                    notes: '',
                  });
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Assign guard
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print
          </button>
        </div>
      </div>

      {/* Print Header */}
      <div className="print-only mb-6 border-b border-slate-300 pb-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" />
            <div>
              <h1 className="text-lg font-bold text-navy-900">{settings.companyName}</h1>
              <p className="text-xs text-slate-600">
                {tab === 'deployment'
                  ? 'Daily Guard Deployment Sheet'
                  : tab === 'ob'
                  ? 'Controller Occurrence Book (OB)'
                  : tab === 'runsheets'
                  ? 'Driver Run Sheets'
                  : tab === 'coverage'
                  ? 'Daily Site Coverage Check'
                  : 'Harare Pool Daily Roster'}{' '}
                · {formatDateShort(date)}
              </p>
            </div>
          </div>
          <p className="text-xs font-mono text-slate-500">Printed {todayIso()}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit print-hidden">
        {(
          [
            ['deployment', `Deployment Sheet (${deployments.length})`],
            ['ob', `Controller OB (${obEntries.length})`],
            ['roster', `Assignments (${entries.length})`],
            ['coverage', 'Coverage check'],
            ['runsheets', `Driver run sheets (${driverGroups.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === k ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: DEPLOYMENT SHEET */}
      {tab === 'deployment' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Shift &amp; Site</th>
                    <th className="px-4 py-3 font-medium">Guard Assigned</th>
                    <th className="px-4 py-3 font-medium">Controller Assigning</th>
                    <th className="px-4 py-3 font-medium text-right">Hrs / OT</th>
                    <th className="px-4 py-3 font-medium">Payroll</th>
                    {canEdit && (
                      <th className="px-4 py-3 font-medium text-right print-hidden">Action</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                        Loading deployment sheet...
                      </td>
                    </tr>
                  ) : deployments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        No deployment sheet entries for {formatDateShort(date)}.
                        {canEdit ? ' Click "Assign deployment" to dispatch a guard.' : ''}
                      </td>
                    </tr>
                  ) : (
                    deployments.map((d) => {
                      const ot = d.overtimeHours + d.holidayOvertimeHours;
                      return (
                        <tr key={d.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                            {formatDateShort(d.date)}
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-900">{d.siteName}</p>
                            <p className="text-xs text-slate-500 capitalize">
                              {d.shift} shift{d.driverName ? ` · Driver: ${d.driverName}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-900">{d.staffName}</p>
                            <p className="text-[11px] font-mono text-slate-500">{d.employeeCode}</p>
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="text-slate-800 text-xs font-medium">{d.controllerName}</p>
                            {d.notes && (
                              <p className="text-[11px] text-slate-500 truncate max-w-[200px]">
                                {d.notes}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                            <span className="text-navy-900 font-medium">{d.hoursAssigned}h</span>
                            {ot > 0 && (
                              <span className="block text-[11px] text-slate-500">+{ot}h OT</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-xs">
                            <span className="font-medium text-emerald-700">Included in Payroll</span>
                          </td>
                          {canEdit && (
                            <td className="px-4 py-2.5 text-right print-hidden">
                              <button
                                type="button"
                                onClick={() => void handleDeleteDeployment(d)}
                                className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                                title="Remove deployment"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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
        </div>
      )}

      {/* TAB 2: CONTROLLER OB (OCCURRENCE BOOK) */}
      {tab === 'ob' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print-hidden">
            <div className="flex items-start gap-3">
              <BookOpen className="w-5 h-5 text-navy-900 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-navy-900">
                  Controller Occurrence Book (OB)
                </h2>
                <p className="text-xs text-slate-500">
                  Official control-room log recording Date, Time, Entry Description, signed Controller
                  Signature, and Remarks. Showing {date.slice(0, 7)} ({obForSelectedDate.length} on{' '}
                  {formatDateShort(date)}).
                </p>
              </div>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setObForm({
                    date,
                    time: currentTimeHHMM(),
                    siteId: '',
                    description: '',
                    remark: '',
                  });
                  setObSessionKey(String(Date.now()));
                  setObModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer w-fit"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                New OB entry
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">OB Ref / Date</th>
                    <th className="px-4 py-3 font-medium">Time</th>
                    <th className="px-4 py-3 font-medium">Time Entry Description</th>
                    <th className="px-4 py-3 font-medium">Controller Signature</th>
                    <th className="px-4 py-3 font-medium">Remark</th>
                    {isAdmin && (
                      <th className="px-4 py-3 font-medium text-right print-hidden">Action</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                        Loading Occurrence Book...
                      </td>
                    </tr>
                  ) : obEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        No Occurrence Book entries logged for {date.slice(0, 7)}.
                      </td>
                    </tr>
                  ) : (
                    obEntries.map((o) => (
                      <tr key={o.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-mono text-xs font-semibold text-navy-900">
                            {o.entryNumber}
                          </p>
                          <p className="font-mono text-xs tabular-nums text-slate-500">
                            {formatDateShort(o.date)}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap">
                          {o.time}
                        </td>
                        <td className="px-4 py-3 min-w-[260px]">
                          <p className="text-xs font-medium text-slate-500 mb-0.5">
                            {o.siteName || 'Control Room'} · Logged by {o.controllerName}
                          </p>
                          <p className="text-sm text-slate-900 whitespace-pre-wrap">
                            {o.description}
                          </p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {o.signatureType === 'drawn' && o.signatureDataUrl ? (
                            <div className="border border-slate-200 rounded bg-white p-1 inline-block">
                              <img
                                src={o.signatureDataUrl}
                                alt={`Signature of ${o.controllerName}`}
                                className="h-10 w-28 object-contain"
                              />
                            </div>
                          ) : (
                            <div className="border border-slate-200 rounded bg-slate-50 px-2.5 py-1.5 inline-block">
                              <p className="text-sm italic font-serif text-navy-900">
                                {o.signatureTypedName || o.controllerName}
                              </p>
                            </div>
                          )}
                          <p className="text-[11px] text-slate-500 mt-1">{o.controllerName}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 min-w-[180px]">
                          {o.remark || '—'}
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3 text-right print-hidden">
                            <button
                              type="button"
                              onClick={() => void handleDeleteOb(o)}
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                              title="Delete OB entry (Admin)"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ROSTER ASSIGNMENTS */}
      {tab === 'roster' && (
        <div className="space-y-2">
          <p className="text-xs text-slate-500 tabular-nums print-hidden">
            Daily pool roster: {entries.length} scheduled · {totalOt.toFixed(1)} overtime hrs
          </p>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Guard</th>
                    <th className="px-4 py-3 font-medium">Site</th>
                    <th className="px-4 py-3 font-medium">Shift</th>
                    <th className="px-4 py-3 font-medium">Driver</th>
                    <th className="px-4 py-3 font-medium text-right">OT hrs</th>
                    <th className="px-4 py-3 font-medium text-right">Hol OT</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Notes</th>
                    {canEdit && (
                      <th className="px-4 py-3 font-medium text-right print-hidden">Action</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                        Loading daily roster...
                      </td>
                    </tr>
                  ) : entries.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                        No roster assignments for {formatDateShort(date)}.
                      </td>
                    </tr>
                  ) : (
                    entries.map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">{e.staffName}</td>
                        <td className="px-4 py-2.5 text-slate-700">{e.siteName}</td>
                        <td className="px-4 py-2.5 capitalize text-slate-700">{e.shift}</td>
                        <td className="px-4 py-2.5 text-slate-600">{e.driverName || 'Self-report'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {e.overtimeHours.toFixed(1)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {e.holidayOvertimeHours.toFixed(1)}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium capitalize">
                          <span
                            className={
                              e.status === 'present' || e.status === 'relief'
                                ? 'text-emerald-700'
                                : e.status === 'late'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }
                          >
                            {e.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{e.notes || '—'}</td>
                        {canEdit && (
                          <td className="px-4 py-2.5 text-right print-hidden">
                            <button
                              type="button"
                              onClick={() => void handleDelete(e)}
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                              title="Remove"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: COVERAGE */}
      {tab === 'coverage' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Site</th>
                  <th className="px-4 py-3 font-medium text-right">Required (D/N)</th>
                  <th className="px-4 py-3 font-medium text-right">Fixed guards</th>
                  <th className="px-4 py-3 font-medium text-right">Pool day</th>
                  <th className="px-4 py-3 font-medium text-right">Pool night</th>
                  <th className="px-4 py-3 font-medium text-right">Total covered</th>
                  <th className="px-4 py-3 font-medium">Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {coverageRows.map((row) => (
                  <tr key={row.site.id}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-slate-900">{row.site.siteName}</p>
                      <p className="text-xs text-slate-500">{row.site.city}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {row.required} ({row.site.requiredDay}/{row.site.requiredNight})
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {row.fixedCount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {row.dayPool}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                      {row.nightPool}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium">
                      {row.covered}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-medium">
                      {row.diff < 0 ? (
                        <span className="text-red-700">Short by {Math.abs(row.diff)}</span>
                      ) : row.diff === 0 ? (
                        <span className="text-emerald-700">Fully covered</span>
                      ) : (
                        <span className="text-navy-900">+{row.diff} relief</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: DRIVER RUN SHEETS */}
      {tab === 'runsheets' && (
        <div className="space-y-6">
          {driverGroups.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
              No driver runs scheduled for {formatDateShort(date)}.
            </div>
          ) : (
            driverGroups.map(([driverName, list]) => (
              <div
                key={driverName}
                className="bg-white border border-slate-200 rounded-lg p-5 print-avoid-break"
              >
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-base font-semibold text-navy-900">Driver: {driverName}</h3>
                    <p className="text-xs text-slate-500">
                      Date: {formatDateShort(date)} · {list.length} guard drop-off(s)
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500">
                    Sign-off: ______________________
                  </span>
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-2 font-medium">#</th>
                      <th className="py-2 font-medium">Site</th>
                      <th className="py-2 font-medium">Guard</th>
                      <th className="py-2 font-medium">Shift</th>
                      <th className="py-2 font-medium">Notes</th>
                      <th className="py-2 font-medium text-right">Guard Signature</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {list.map((item, idx) => (
                      <tr key={item.id}>
                        <td className="py-2.5 font-mono text-slate-500">{idx + 1}</td>
                        <td className="py-2.5 font-medium text-slate-900">{item.siteName}</td>
                        <td className="py-2.5 text-slate-800">{item.staffName}</td>
                        <td className="py-2.5 capitalize">{item.shift}</td>
                        <td className="py-2.5 text-slate-500">{item.notes || '—'}</td>
                        <td className="py-2.5 text-right text-slate-400">__________________</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      )}

      {/* Assign Deployment Modal */}
      <Modal
        open={deployModalOpen}
        onClose={() => setDeployModalOpen(false)}
        title="Assign Guard Deployment Sheet"
        subtitle="Shifts assigned here feed directly into monthly payroll."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleCreateDeployment(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
              <input
                type="date"
                required
                value={deployForm.date}
                onChange={(e) => setDeployForm({ ...deployForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Shift *</label>
              <select
                value={deployForm.shift}
                onChange={(e) =>
                  setDeployForm({ ...deployForm, shift: e.target.value as ShiftType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="day">Day shift ({settings.standardShiftHours || 12}h)</option>
                <option value="night">Night shift ({settings.standardShiftHours || 12}h)</option>
                <option value="double">
                  Double shift ({(settings.standardShiftHours || 12) * 2}h)
                </option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Guard to deploy *
            </label>
            <select
              required
              value={deployForm.staffId}
              onChange={(e) => setDeployForm({ ...deployForm, staffId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select guard...</option>
              {allGuards.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.employeeCode} · {g.fullName} (
                  {g.deployment === 'harare_pool' ? 'Harare Pool' : g.siteName || 'Fixed'})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site *</label>
              <select
                required
                value={deployForm.siteId}
                onChange={(e) => setDeployForm({ ...deployForm, siteId: e.target.value })}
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Driver</label>
              <select
                value={deployForm.driverId}
                onChange={(e) => setDeployForm({ ...deployForm, driverId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Self-report</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Authorized Normal OT hrs
              </label>
              <input
                type="number"
                min={0}
                max={24}
                step="0.5"
                value={deployForm.overtimeHours}
                onChange={(e) =>
                  setDeployForm({ ...deployForm, overtimeHours: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Sun/Holiday OT hrs
              </label>
              <input
                type="number"
                min={0}
                max={24}
                step="0.5"
                value={deployForm.holidayOvertimeHours}
                onChange={(e) =>
                  setDeployForm({ ...deployForm, holidayOvertimeHours: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs flex items-center justify-between">
            <span className="text-slate-500">Controller assigning</span>
            <span className="font-semibold text-navy-900">{profile?.displayName}</span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Deployment instructions / post notes
            </label>
            <input
              type="text"
              maxLength={300}
              value={deployForm.notes}
              onChange={(e) => setDeployForm({ ...deployForm, notes: e.target.value })}
              placeholder="Gate post, radio channel, pickup point..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setDeployModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {saving ? 'Assigning...' : 'Save & dispatch to guard'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Write Controller OB Modal */}
      <Modal
        open={obModalOpen}
        onClose={() => setObModalOpen(false)}
        title="Write Controller Occurrence Book (OB) Entry"
        subtitle="Record Date, Time, Entry Description, Controller Signature, and Remark."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleCreateOb(e)} className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
              <input
                type="date"
                required
                value={obForm.date}
                onChange={(e) => setObForm({ ...obForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Time *</label>
              <input
                type="time"
                required
                value={obForm.time}
                onChange={(e) => setObForm({ ...obForm, time: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Site (optional)
              </label>
              <select
                value={obForm.siteId}
                onChange={(e) => setObForm({ ...obForm, siteId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Control Room</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} · {s.siteName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Time entry description *
            </label>
            <textarea
              required
              rows={3}
              maxLength={1000}
              value={obForm.description}
              onChange={(e) => setObForm({ ...obForm, description: e.target.value })}
              placeholder="Detail radio check, shift handover, deployment change, patrol dispatch, or incident reported..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <SignaturePad
            label="Controller signature"
            defaultName={profile?.displayName || ''}
            valueKey={obSessionKey}
            onChange={setObSignature}
          />

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remark</label>
            <input
              type="text"
              maxLength={500}
              value={obForm.remark}
              onChange={(e) => setObForm({ ...obForm, remark: e.target.value })}
              placeholder="Follow-up action, supervisor notified, all clear..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setObModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {saving ? 'Signing & saving...' : 'Sign & record OB entry'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Assign Guard Roster Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={`Assign guard · ${formatDateShort(date)}`}
        subtitle="Overtime logged here feeds directly into the monthly payroll calculation."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleAdd(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Guard *</label>
            <select
              required
              value={form.staffId}
              onChange={(e) => setForm({ ...form, staffId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select guard...</option>
              {allGuards.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.employeeCode} · {g.fullName} (
                  {g.deployment === 'harare_pool' ? 'Harare Pool' : g.siteName || 'Fixed'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Site *</label>
            <select
              required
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

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Shift</label>
              <select
                value={form.shift}
                onChange={(e) => setForm({ ...form, shift: e.target.value as ShiftType })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="day">Day</option>
                <option value="night">Night</option>
                <option value="double">Double</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Driver</label>
              <select
                value={form.driverId}
                onChange={(e) => setForm({ ...form, driverId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Self-report</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Normal OT hrs</label>
              <input
                type="number"
                min={0}
                max={24}
                step="0.5"
                value={form.overtimeHours}
                onChange={(e) => setForm({ ...form, overtimeHours: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Sun/Hol OT hrs
              </label>
              <input
                type="number"
                min={0}
                max={24}
                step="0.5"
                value={form.holidayOvertimeHours}
                onChange={(e) => setForm({ ...form, holidayOvertimeHours: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as RosterStatus })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="present">Present</option>
                <option value="relief">Relief</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              maxLength={300}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Post assignment, radio channel, pickup point..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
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
              {saving ? 'Saving...' : 'Save assignment'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
