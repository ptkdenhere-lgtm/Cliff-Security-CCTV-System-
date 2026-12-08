import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { Copy, Plus, Printer, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { BrandLogo } from '../components/BrandLogo';
import { useToast } from '../components/Toast';
import { addDaysIso, formatDateShort, makeId, todayIso } from '../lib/format';
import { logAudit } from '../lib/audit';
import type { RosterEntry, RosterStatus, ShiftType, Site, StaffMember } from '../types';

export function RosterPage() {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const [date, setDate] = useState(todayIso());
  const [tab, setTab] = useState<'roster' | 'coverage' | 'runsheets'>('roster');
  const [entries, setEntries] = useState<RosterEntry[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);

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

  const canEdit = effectiveRole === 'admin' || effectiveRole === 'controller';

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [rSnap, stSnap, siSnap] = await Promise.all([
        getDocs(query(collection(db, 'roster'), where('date', '==', date), limit(300))),
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      setEntries(
        rSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<RosterEntry, 'id'>) }))
          .sort((a, b) => a.siteName.localeCompare(b.siteName))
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
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Daily roster</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {formatDateShort(date)} · {entries.length} scheduled · {totalOt.toFixed(1)} overtime hrs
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
          {canEdit && (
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
                {tab === 'runsheets'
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
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit print-hidden">
        {(
          [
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

      {tab === 'roster' && (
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
      )}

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

      {/* Assign Guard Modal */}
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
                  {s.siteName} ({s.city})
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
