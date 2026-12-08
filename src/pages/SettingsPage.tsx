import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Save } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { normalizeUsername } from '../lib/geo';
import { logAudit } from '../lib/audit';
import type { CompanySettings, StaffMember, UserProfile, UserRole } from '../types';

export function SettingsPage() {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const isAdmin = effectiveRole === 'admin';
  const [tab, setTab] = useState<'rates' | 'users'>('rates');
  const [form, setForm] = useState<CompanySettings>(settings);
  const [saving, setSaving] = useState(false);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [usernameDrafts, setUsernameDrafts] = useState<Record<string, string>>({});
  const [loadingUsers, setLoadingUsers] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadUsers = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoadingUsers(true);
    try {
      const [uSnap, sSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(200))),
        getDocs(query(collection(db, 'staff'), limit(500))),
      ]);
      const list = uSnap.docs
        .map((d) => d.data() as UserProfile)
        .sort((a, b) => a.email.localeCompare(b.email));
      setUsers(list);
      const drafts: Record<string, string> = {};
      list.forEach((u) => {
        drafts[u.uid] = u.username || '';
      });
      setUsernameDrafts(drafts);
      setStaffList(
        sSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .sort((a, b) => a.fullName.localeCompare(b.fullName))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    } finally {
      setLoadingUsers(false);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    if (isAdmin && tab === 'users') {
      void loadUsers();
    }
  }, [isAdmin, tab, loadUsers]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const payload: CompanySettings = {
        companyName: form.companyName.trim().slice(0, 120),
        companyEmailDomain: (form.companyEmailDomain || 'cliffsecurity.co.zw')
          .trim()
          .toLowerCase()
          .replace(/^@/, '')
          .slice(0, 120),
        address: (form.address || '').trim().slice(0, 250),
        phone: (form.phone || '').trim().slice(0, 60),
        email: (form.email || '').trim().slice(0, 200),
        tinNumber: (form.tinNumber || '').trim().slice(0, 60),
        vatNumber: (form.vatNumber || '').trim().slice(0, 60),
        nssaSsrNumber: (form.nssaSsrNumber || '').trim().slice(0, 60),
        bankUsdDetails: (form.bankUsdDetails || '').trim().slice(0, 300),
        bankZigDetails: (form.bankZigDetails || '').trim().slice(0, 300),
        exchangeRate: Math.max(0.01, Number(form.exchangeRate) || 26.5),
        nssaEmployeeRate: Math.max(0, Math.min(50, Number(form.nssaEmployeeRate) || 4.5)),
        nssaEmployerRate: Math.max(0, Math.min(50, Number(form.nssaEmployerRate) || 4.5)),
        nssaCeilingUsd: Math.max(0, Number(form.nssaCeilingUsd) || 700),
        nssaCeilingZig: Math.max(0, Number(form.nssaCeilingZig) || 18550),
        aidsLevyRate: Math.max(0, Math.min(20, Number(form.aidsLevyRate) || 3)),
        vatRate: Math.max(0, Math.min(50, Number(form.vatRate) || 15)),
        standardHoursPerMonth: Math.max(1, Number(form.standardHoursPerMonth) || 208),
        standardShiftHours: Math.max(1, Math.min(24, Number(form.standardShiftHours) || 12)),
        proratePayrollByHours: Boolean(form.proratePayrollByHours),
        overtimeMultiplier: Math.max(1, Number(form.overtimeMultiplier) || 1.5),
        holidayOvertimeMultiplier: Math.max(1, Number(form.holidayOvertimeMultiplier) || 2.0),
        updatedAt: now,
        updatedBy: user.uid,
      };
      await setDoc(doc(db, 'settings', 'company'), payload);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'settings',
        action: 'update',
        summary: `Updated settings. Rate: 1 USD = ${payload.exchangeRate.toFixed(2)} ZiG, domain: @${payload.companyEmailDomain}, shift: ${payload.standardShiftHours}h.`,
        targetId: 'company',
      });
      notify('Settings saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/company');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateUser = async (
    target: UserProfile,
    patch: { role?: UserRole; active?: boolean; staffId?: string; staffName?: string }
  ) => {
    if (!profile || !isAdmin) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'users', target.uid), {
        ...patch,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'users',
        action: 'update',
        summary: `Updated account ${target.email}: ${JSON.stringify(patch)}`,
        targetId: target.uid,
      });
      notify(`Updated ${target.email}.`);
      await loadUsers();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const handleSaveUsername = async (target: UserProfile) => {
    if (!profile || !isAdmin) return;
    const clean = normalizeUsername(usernameDrafts[target.uid] || '');
    if (clean.length < 2) {
      notify('Username must be at least 2 letters or numbers.', 'error');
      return;
    }
    try {
      const now = new Date().toISOString();
      if (target.username && target.username !== clean) {
        try {
          await deleteDoc(doc(db, 'usernames', target.username));
        } catch {
          // Ignore if old lookup doc didn't exist
        }
      }
      await setDoc(doc(db, 'usernames', clean), {
        username: clean,
        email: target.email.toLowerCase(),
        uid: target.uid,
        updatedAt: now,
      });
      await updateDoc(doc(db, 'users', target.uid), {
        username: clean,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'users',
        action: 'update',
        summary: `Linked username "${clean}" to ${target.email}.`,
        targetId: target.uid,
      });
      notify(`Linked username "${clean}" to ${target.email}.`);
      await loadUsers();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `usernames/${clean}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
          {isAdmin ? 'Users & settings' : 'Settings'}
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Exchange rate, NSSA limits, shift &amp; overtime rules, company email domain
          {isAdmin ? ', and user/guard account linking' : ''}
        </p>
      </div>

      {isAdmin && (
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          <button
            type="button"
            onClick={() => setTab('rates')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              tab === 'rates'
                ? 'bg-white text-navy-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Rates &amp; company
          </button>
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              tab === 'users'
                ? 'bg-white text-navy-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            User accounts
          </button>
        </div>
      )}

      {tab === 'rates' ? (
        <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-6 max-w-4xl">
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-navy-900">
              Exchange rate &amp; statutory payroll rules
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Exchange rate (ZiG per 1 USD)
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={form.exchangeRate}
                  onChange={(e) => {
                    const rate = Number(e.target.value);
                    setForm({
                      ...form,
                      exchangeRate: rate,
                      nssaCeilingZig: Math.round(form.nssaCeilingUsd * rate * 100) / 100,
                    });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  AIDS levy (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step="0.1"
                  value={form.aidsLevyRate}
                  onChange={(e) => setForm({ ...form, aidsLevyRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ZIMRA VAT (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step="0.1"
                  value={form.vatRate}
                  onChange={(e) => setForm({ ...form, vatRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NSSA employee (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step="0.1"
                  value={form.nssaEmployeeRate}
                  onChange={(e) => setForm({ ...form, nssaEmployeeRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NSSA employer (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step="0.1"
                  value={form.nssaEmployerRate}
                  onChange={(e) => setForm({ ...form, nssaEmployerRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NSSA ceiling USD
                </label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={form.nssaCeilingUsd}
                  onChange={(e) => setForm({ ...form, nssaCeilingUsd: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NSSA ceiling ZiG
                </label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={form.nssaCeilingZig}
                  onChange={(e) => setForm({ ...form, nssaCeilingZig: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Std hours / month
                </label>
                <input
                  type="number"
                  min={1}
                  value={form.standardHoursPerMonth}
                  onChange={(e) =>
                    setForm({ ...form, standardHoursPerMonth: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Std shift hrs / day
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  step="0.5"
                  value={form.standardShiftHours ?? 12}
                  onChange={(e) =>
                    setForm({ ...form, standardShiftHours: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Normal OT (×)
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.1"
                  value={form.overtimeMultiplier}
                  onChange={(e) => setForm({ ...form, overtimeMultiplier: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sun / Holiday OT (×)
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.1"
                  value={form.holidayOvertimeMultiplier}
                  onChange={(e) =>
                    setForm({ ...form, holidayOvertimeMultiplier: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <label className="inline-flex items-start gap-2.5 text-xs text-slate-700 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.proratePayrollByHours)}
                onChange={(e) => setForm({ ...form, proratePayrollByHours: e.target.checked })}
                className="mt-0.5"
              />
              <span>
                <strong>Pro-rate basic salary by GPS logged hours</strong> — when checked, staff who
                have GPS clock-in sessions in a month will have basic pay scaled by{' '}
                <span className="font-mono">logged regular hours ÷ standard hours/month</span> (plus
                overtime). When unchecked, full monthly basic pay is kept and GPS overtime is added.
              </span>
            </label>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-navy-900">
              Company, email domain &amp; banking details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Company name
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Company email domain
                </label>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="cliffsecurity.co.zw"
                  value={form.companyEmailDomain || ''}
                  onChange={(e) => setForm({ ...form, companyEmailDomain: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Billing email
                </label>
                <input
                  type="email"
                  maxLength={200}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  maxLength={250}
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="text"
                  maxLength={60}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ZIMRA TIN</label>
                <input
                  type="text"
                  maxLength={60}
                  value={form.tinNumber}
                  onChange={(e) => setForm({ ...form, tinNumber: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">VAT number</label>
                <input
                  type="text"
                  maxLength={60}
                  value={form.vatNumber}
                  onChange={(e) => setForm({ ...form, vatNumber: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NSSA SSR number
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={form.nssaSsrNumber}
                  onChange={(e) => setForm({ ...form, nssaSsrNumber: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  USD FCA bank details
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={form.bankUsdDetails}
                  onChange={(e) => setForm({ ...form, bankUsdDetails: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ZiG bank details
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={form.bankZigDetails}
                  onChange={(e) => setForm({ ...form, bankZigDetails: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 text-xs text-slate-600 leading-relaxed">
              Staff and guards register with their <strong>username + company email + password</strong>{' '}
              (or Google), then appear below as <strong>Pending</strong>. Assign a role and link
              each guard&apos;s login to their <strong>Staff Register</strong> profile so GPS
              clock-in hours automatically contribute to payroll.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Name &amp; email</th>
                    <th className="px-4 py-3 font-medium">Username</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Linked staff profile</th>
                    <th className="px-4 py-3 font-medium">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingUsers ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                        Loading user accounts...
                      </td>
                    </tr>
                  ) : (
                    users.map((u) => {
                      const isSelf = u.uid === user?.uid;
                      const draft = usernameDrafts[u.uid] ?? u.username ?? '';
                      const usernameChanged = normalizeUsername(draft) !== (u.username || '');
                      return (
                        <tr key={u.uid}>
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900 text-xs">
                              {u.displayName}{' '}
                              {isSelf && <span className="text-slate-400">(you)</span>}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">{u.email}</p>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={draft}
                                onChange={(e) =>
                                  setUsernameDrafts((prev) => ({
                                    ...prev,
                                    [u.uid]: e.target.value,
                                  }))
                                }
                                placeholder="username"
                                className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                              />
                              {usernameChanged && (
                                <button
                                  type="button"
                                  onClick={() => void handleSaveUsername(u)}
                                  className="px-2 py-1 text-[11px] font-medium text-white bg-navy-900 rounded cursor-pointer"
                                >
                                  Save
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <select
                              disabled={isSelf}
                              value={u.role}
                              onChange={(e) => {
                                const newRole = e.target.value as UserRole;
                                void handleUpdateUser(u, {
                                  role: newRole,
                                  active: newRole !== 'pending',
                                });
                              }}
                              className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                            >
                              <option value="pending">Pending</option>
                              <option value="guard">Guard</option>
                              <option value="controller">Controller</option>
                              <option value="hr">HR</option>
                              <option value="finance">Finance</option>
                              <option value="admin">Admin</option>
                            </select>
                          </td>
                          <td className="px-4 py-3">
                            <select
                              value={u.staffId || ''}
                              onChange={(e) => {
                                const st = staffList.find((s) => s.id === e.target.value);
                                void handleUpdateUser(u, {
                                  staffId: st ? st.id : '',
                                  staffName: st ? st.fullName : '',
                                });
                              }}
                              className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white max-w-[200px]"
                            >
                              <option value="">Not linked</option>
                              {staffList.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.employeeCode} · {s.fullName}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => void handleUpdateUser(u, { active: !u.active })}
                              className={`text-xs font-medium cursor-pointer disabled:opacity-50 ${
                                u.active
                                  ? 'text-emerald-700 hover:underline'
                                  : 'text-amber-700 hover:underline'
                              }`}
                            >
                              {u.active ? 'Active' : 'Disabled'}
                            </button>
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
    </div>
  );
}
