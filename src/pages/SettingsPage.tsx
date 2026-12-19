import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  KeyRound,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../lib/authSession';
import {
  collection,
  db,
  doc,
  getDocs,
  handleDbError,
  limit,
  OperationType,
  query,
  setDoc,
} from '../lib/dataClient';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { normalizeUsername } from '../lib/format';
import { logAudit } from '../lib/audit';
import {
  DEMO_TEAM_TEMPLATES,
  generateTempPassword,
  getDemoEmail,
  provisionDemoTeamOnServer,
  type ProvisionResult,
} from '../lib/demoAccounts';
import type { ActiveRole, CompanySettings, StaffMember, UserProfile, UserRole } from '../types';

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

  // Demo team provisioning state
  const [passwordMode, setPasswordMode] = useState<'unique' | 'shared'>('unique');
  const [sharedDemoPassword, setSharedDemoPassword] = useState(() => generateTempPassword(12));
  const [demoPasswords, setDemoPasswords] = useState<Record<ActiveRole, string>>(() => ({
    admin: DEMO_TEAM_TEMPLATES[0].defaultDemoPassword,
    controller: DEMO_TEAM_TEMPLATES[1].defaultDemoPassword,
    hr: DEMO_TEAM_TEMPLATES[2].defaultDemoPassword,
    finance: DEMO_TEAM_TEMPLATES[3].defaultDemoPassword,
    sheq: DEMO_TEAM_TEMPLATES[4].defaultDemoPassword,
  }));
  const [provisioningDemo, setProvisioningDemo] = useState(false);
  const [provisionResults, setProvisionResults] = useState<ProvisionResult[]>([]);

  // Password reset modal state
  const [resetModalUser, setResetModalUser] = useState<UserProfile | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resettingPwd, setResettingPwd] = useState(false);

  // Custom user creation modal state
  const [createModal, setCreateModal] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState({
    displayName: '',
    username: '',
    email: '',
    role: 'controller' as ActiveRole,
    password: '',
    staffId: '',
  });

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadUsers = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoadingUsers(true);
    try {
      const [uRes, sSnap] = await Promise.all([
        apiFetch<{ users: UserProfile[] }>('/api/admin/users'),
        getDocs(query(collection(db, 'staff'), limit(500))),
      ]);
      const list = (uRes.users || []).sort((a, b) => a.email.localeCompare(b.email));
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
      handleDbError(err, OperationType.LIST, 'users');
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
      handleDbError(err, OperationType.WRITE, 'settings/company');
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
      await apiFetch(`/api/admin/users/${encodeURIComponent(target.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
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
      notify(err instanceof Error ? err.message : 'Unable to update user.', 'error');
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
      await apiFetch(`/api/admin/users/${encodeURIComponent(target.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ username: clean }),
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
      notify(err instanceof Error ? err.message : 'Unable to update username.', 'error');
    }
  };

  const handleResetUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetModalUser || !profile || !isAdmin) return;
    if (resetPasswordValue.trim().length < 6) {
      notify('Password must be at least 6 characters.', 'error');
      return;
    }
    setResettingPwd(true);
    try {
      await apiFetch(`/api/admin/users/${encodeURIComponent(resetModalUser.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ password: resetPasswordValue }),
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'users',
        action: 'update',
        summary: `Reset password for ${resetModalUser.username || resetModalUser.email}.`,
        targetId: resetModalUser.uid,
      });
      notify(`Password updated for ${resetModalUser.username || resetModalUser.email}.`);
      setResetModalUser(null);
      setResetPasswordValue('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reset password.', 'error');
    } finally {
      setResettingPwd(false);
    }
  };

  const activeDomain =
    (settings.companyEmailDomain || 'cliffsecurity.co.zw').trim().toLowerCase().replace(/^@/, '') ||
    'cliffsecurity.co.zw';

  const handleProvisionDemoTeam = async () => {
    if (!profile || !isAdmin) return;
    if (passwordMode === 'shared' && sharedDemoPassword.trim().length < 6) {
      notify('Shared temporary password must be at least 6 characters.', 'error');
      return;
    }
    setProvisioningDemo(true);
    try {
      const templates = DEMO_TEAM_TEMPLATES;
      if (passwordMode === 'unique') {
        const tooShort = templates.find((t) => (demoPasswords[t.role] || '').trim().length < 6);
        if (tooShort) {
          notify(`${tooShort.label} password must be at least 6 characters.`, 'error');
          return;
        }
      }

      const payload = templates.map((tpl) => {
        const email = getDemoEmail(tpl.username, activeDomain);
        const pwd =
          passwordMode === 'shared'
            ? sharedDemoPassword.trim()
            : (demoPasswords[tpl.role] || generateTempPassword(12)).trim();
        const linkedStaff = tpl.defaultStaffId
          ? staffList.find((s) => s.id === tpl.defaultStaffId)
          : undefined;
        return {
          displayName: tpl.displayName,
          username: tpl.username,
          email,
          password: pwd,
          role: tpl.role,
          label: tpl.label,
          staffId: linkedStaff?.id || '',
          staffName: linkedStaff?.fullName || '',
        };
      });

      const results = await provisionDemoTeamOnServer(payload);
      setProvisionResults(results);
      const okCount = results.filter((r) => r.status === 'created' || r.status === 'synced').length;
      if (okCount > 0) {
        await logAudit({
          actorName: profile.displayName,
          actorRole: profile.role,
          module: 'users',
          action: 'create',
          summary: `Provisioned ${okCount} restricted demo team account(s): ${results
            .filter((r) => r.status === 'created' || r.status === 'synced')
            .map((r) => `${r.username} (${r.role})`)
            .join(', ')}.`,
        });
        notify(`Provisioned ${okCount} demo account(s). Copy or print the credentials sheet below.`);
        await loadUsers();
      } else {
        notify('Could not provision demo accounts.', 'error');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to create demo accounts.', 'error');
    } finally {
      setProvisioningDemo(false);
    }
  };

  const openCreateUserModal = () => {
    setNewUserForm({
      displayName: '',
      username: '',
      email: '',
      role: 'controller',
      password: generateTempPassword(12),
      staffId: '',
    });
    setCreateModal(true);
  };

  const handleCreateCustomUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdmin) return;
    setCreatingUser(true);
    try {
      const linkedStaff = newUserForm.staffId
        ? staffList.find((s) => s.id === newUserForm.staffId)
        : undefined;
      const roleLabel =
        newUserForm.role === 'hr'
          ? 'HR'
          : newUserForm.role.charAt(0).toUpperCase() + newUserForm.role.slice(1);
      const res = await apiFetch<{ user: UserProfile }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          displayName: newUserForm.displayName,
          username: newUserForm.username,
          email: newUserForm.email,
          password: newUserForm.password,
          role: newUserForm.role,
          staffId: linkedStaff?.id || '',
          staffName: linkedStaff?.fullName || '',
        }),
      });

      const createdResult: ProvisionResult = {
        role: newUserForm.role,
        label: roleLabel,
        username: res.user.username || normalizeUsername(newUserForm.username),
        email: res.user.email,
        displayName: res.user.displayName,
        password: newUserForm.password,
        status: 'created',
      };
      setProvisionResults((prev) => [
        createdResult,
        ...prev.filter((item) => item.email !== createdResult.email),
      ]);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'users',
        action: 'create',
        summary: `Created user account ${createdResult.username} (${createdResult.email}) with role ${createdResult.role}.`,
      });
      notify(`Created ${createdResult.email} (${roleLabel}).`);
      setCreateModal(false);
      await loadUsers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create user account.', 'error');
    } finally {
      setCreatingUser(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`Copied ${label} to clipboard.`);
    } catch {
      notify('Could not access clipboard. Select and copy manually.', 'error');
    }
  };

  const copyAllProvisioned = () => {
    const lines = [
      `${settings.companyName} — Demo & Staff Login Credentials`,
      `Portal domain: @${activeDomain}`,
      '',
      ...provisionResults.map((r) =>
        [
          `${r.label.toUpperCase()} (${r.displayName})`,
          `  Username: ${r.username}`,
          `  Email:    ${r.email}`,
          `  Password: ${r.password || '(unchanged — already existed)'}`,
          `  Status:   ${r.status}`,
        ].join('\n')
      ),
    ];
    void copyText(lines.join('\n'), 'all login credentials');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
          {isAdmin ? 'Users & settings' : 'Settings'}
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Exchange rate, NSSA limits, shift &amp; overtime rules, company email domain
          {isAdmin ? ', and team account management' : ''}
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
                  NEC employee (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step="0.05"
                  value={form.necEmployeeRate ?? 0.45}
                  onChange={(e) => setForm({ ...form, necEmployeeRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NEC employer (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step="0.05"
                  value={form.necEmployerRate ?? 0.45}
                  onChange={(e) => setForm({ ...form, necEmployerRate: Number(e.target.value) })}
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
                <strong>Pro-rate basic salary by Deployment Sheet hours</strong> — when checked,
                staff who have Controller-assigned deployment shifts in a month will have basic pay
                scaled by{' '}
                <span className="font-mono">deployment hours ÷ standard hours/month</span> (plus
                overtime). When unchecked, full monthly basic pay is kept and overtime is added.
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
        <div className="space-y-6">
          {/* Demo Team Provisioning Card */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 print-hidden">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-navy-900">
                  <KeyRound className="w-4 h-4" />
                  <h2 className="text-base font-semibold">
                    Demo team accounts (Admin, Controller, HR, Finance &amp; SHEQ)
                  </h2>
                </div>
                <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                  Provision accounts linked to{' '}
                  <span className="font-mono text-slate-700">@{activeDomain}</span> with each
                  role&apos;s strict module and database permissions enforced. Your own Admin
                  session stays signed in.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleProvisionDemoTeam()}
                disabled={provisioningDemo}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md whitespace-nowrap cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                {provisioningDemo
                  ? 'Creating accounts...'
                  : `Create ${DEMO_TEAM_TEMPLATES.length} demo accounts`}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
              {DEMO_TEAM_TEMPLATES.map(
                (tpl) => {
                  const demoEmail = getDemoEmail(tpl.username, activeDomain);
                  const existing = users.find(
                    (u) =>
                      u.email.toLowerCase() === demoEmail.toLowerCase() ||
                      u.username?.toLowerCase() === tpl.username.toLowerCase()
                  );
                  return (
                    <div
                      key={tpl.role}
                      className="border border-slate-200 rounded-md p-3 bg-slate-50/60 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-navy-900">{tpl.label}</span>
                        <span
                          className={`text-[11px] font-medium ${
                            existing
                              ? existing.active
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {existing ? (existing.active ? 'Active' : 'Disabled') : 'Not created'}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-700">{tpl.username}</p>
                      <p className="font-mono text-[10px] text-slate-500 truncate" title={demoEmail}>
                        {demoEmail}
                      </p>
                      <div className="pt-1.5 flex items-center gap-1">
                        <input
                          type="text"
                          value={
                            passwordMode === 'shared'
                              ? sharedDemoPassword
                              : demoPasswords[tpl.role]
                          }
                          readOnly={passwordMode === 'shared'}
                          onChange={(e) =>
                            setDemoPasswords((prev) => ({
                              ...prev,
                              [tpl.role]: e.target.value,
                            }))
                          }
                          aria-label={`${tpl.label} temporary password`}
                          className="w-full min-w-0 px-2 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded read-only:bg-slate-100 read-only:text-slate-600"
                        />
                        {passwordMode === 'unique' && (
                          <button
                            type="button"
                            onClick={() =>
                              setDemoPasswords((prev) => ({
                                ...prev,
                                [tpl.role]: generateTempPassword(12),
                              }))
                            }
                            title={`Generate new ${tpl.label} password`}
                            className="p-1 text-slate-500 hover:text-navy-900 bg-white border border-slate-300 rounded shrink-0 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const pwd =
                              passwordMode === 'shared'
                                ? sharedDemoPassword
                                : demoPasswords[tpl.role];
                            void copyText(
                              `${tpl.label} Login\nUsername: ${tpl.username}\nEmail: ${demoEmail}\nPassword: ${pwd}`,
                              `${tpl.label} login`
                            );
                          }}
                          title={`Copy ${tpl.label} login`}
                          className="p-1 text-slate-500 hover:text-navy-900 bg-white border border-slate-300 rounded shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                }
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="demoPwdMode"
                    checked={passwordMode === 'unique'}
                    onChange={() => setPasswordMode('unique')}
                  />
                  Unique random password per role
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="demoPwdMode"
                    checked={passwordMode === 'shared'}
                    onChange={() => setPasswordMode('shared')}
                  />
                  Shared temporary password
                </label>
                {passwordMode === 'shared' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={sharedDemoPassword}
                      onChange={(e) => setSharedDemoPassword(e.target.value)}
                      minLength={6}
                      placeholder="Min 6 chars"
                      className="w-36 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                    />
                    <button
                      type="button"
                      onClick={() => setSharedDemoPassword(generateTempPassword(12))}
                      title="Generate random password"
                      className="p-1 text-slate-500 hover:text-navy-900 border border-slate-300 rounded cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* One-time printable/copyable credentials sheet */}
          {provisionResults.length > 0 && (
            <div className="bg-white border-2 border-navy-900 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 bg-navy-900 text-white flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">
                    Temporary login credentials sheet (shown once)
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Copy or print now — passwords are stored securely as salted hashes. Disable or
                    reset demo accounts before going live.
                  </p>
                </div>
                <div className="flex items-center gap-2 print-hidden">
                  <button
                    type="button"
                    onClick={copyAllProvisioned}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white text-navy-900 hover:bg-slate-100 rounded cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy all
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 text-white rounded cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print
                  </button>
                  <button
                    type="button"
                    onClick={() => setProvisionResults([])}
                    className="px-2 py-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                      <th className="px-4 py-2.5 font-medium">Role</th>
                      <th className="px-4 py-2.5 font-medium">Username</th>
                      <th className="px-4 py-2.5 font-medium">Company email</th>
                      <th className="px-4 py-2.5 font-medium">Temporary password</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right print-hidden">Copy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {provisionResults.map((r) => (
                      <tr key={r.email}>
                        <td className="px-4 py-2.5 font-semibold text-navy-900">{r.label}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-800">{r.username}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{r.email}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {r.password || <span className="text-slate-400 font-normal">—</span>}
                        </td>
                        <td className="px-4 py-2.5">
                          {r.status === 'created' && (
                            <span className="text-emerald-700 font-medium">Created</span>
                          )}
                          {r.status === 'synced' && (
                            <span className="text-emerald-700 font-medium">Updated</span>
                          )}
                          {r.status === 'error' && (
                            <span className="text-red-700">{r.message || 'Failed'}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right print-hidden">
                          {r.password && (
                            <button
                              type="button"
                              onClick={() =>
                                void copyText(
                                  `${r.label} Login\nUsername: ${r.username}\nEmail: ${r.email}\nPassword: ${r.password}`,
                                  `${r.label} credentials`
                                )
                              }
                              className="text-navy-900 hover:underline font-medium cursor-pointer"
                            >
                              Copy
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Registered User Accounts Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                Office staff can self-register (appearing as <strong>Pending</strong>) or be created
                directly by an Admin. Assign an operational role and optionally link the account to a{' '}
                <strong>Staff Register</strong> profile.
              </p>
              <button
                type="button"
                onClick={openCreateUserModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Create user account
              </button>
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
                              <option value="controller">Controller</option>
                              <option value="hr">HR</option>
                              <option value="finance">Finance</option>
                              <option value="sheq">SHEQ</option>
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
                            <div className="flex items-center gap-3">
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
                              <button
                                type="button"
                                onClick={() => {
                                  setResetModalUser(u);
                                  setResetPasswordValue(generateTempPassword(12));
                                }}
                                className="text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                              >
                                Reset pwd
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Role Restrictions Reference Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-navy-900">
                Role access &amp; system restrictions
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Enforced in both the app navigation and server-side API access controls.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                    <th className="px-4 py-2.5 font-medium w-28">Role</th>
                    <th className="px-4 py-2.5 font-medium">Allowed modules</th>
                    <th className="px-4 py-2.5 font-medium">Restricted / blocked</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {DEMO_TEAM_TEMPLATES.map((tpl) => (
                    <tr key={tpl.role}>
                      <td className="px-4 py-2.5 font-semibold text-navy-900 align-top">
                        {tpl.label}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 align-top">{tpl.allowedSummary}</td>
                      <td className="px-4 py-2.5 text-slate-500 align-top">
                        {tpl.restrictedSummary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={createModal}
        title="Create staff or team account"
        onClose={() => setCreateModal(false)}
      >
        <form onSubmit={(e) => void handleCreateCustomUser(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full name</label>
            <input
              type="text"
              required
              maxLength={120}
              value={newUserForm.displayName}
              onChange={(e) => setNewUserForm({ ...newUserForm, displayName: e.target.value })}
              placeholder="e.g. Tatenda Mupfumi"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={newUserForm.username}
                onChange={(e) => {
                  const val = e.target.value;
                  const clean = normalizeUsername(val);
                  setNewUserForm((prev) => ({
                    ...prev,
                    username: val,
                    email:
                      !prev.email || prev.email.endsWith(`@${activeDomain}`)
                        ? clean
                          ? `${clean}@${activeDomain}`
                          : ''
                        : prev.email,
                  }));
                }}
                placeholder="tmupfumi"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
              <select
                value={newUserForm.role}
                onChange={(e) =>
                  setNewUserForm({ ...newUserForm, role: e.target.value as ActiveRole })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="controller">Controller</option>
                <option value="hr">HR</option>
                <option value="finance">Finance</option>
                <option value="sheq">SHEQ</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Company email</label>
            <input
              type="email"
              required
              maxLength={200}
              value={newUserForm.email}
              onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
              placeholder={`tmupfumi@${activeDomain}`}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Temporary password
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                minLength={6}
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
              <button
                type="button"
                onClick={() =>
                  setNewUserForm((prev) => ({ ...prev, password: generateTempPassword(12) }))
                }
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Generate
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Link to staff register (optional)
            </label>
            <select
              value={newUserForm.staffId}
              onChange={(e) => setNewUserForm({ ...newUserForm, staffId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Not linked</option>
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.employeeCode} · {s.fullName}
                </option>
              ))}
            </select>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateModal(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingUser}
              className="px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {creatingUser ? 'Creating...' : 'Create account'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(resetModalUser)}
        title={`Reset password${resetModalUser ? ` — ${resetModalUser.username || resetModalUser.email}` : ''}`}
        onClose={() => setResetModalUser(null)}
      >
        <form onSubmit={(e) => void handleResetUserPassword(e)} className="space-y-4">
          <p className="text-xs text-slate-600">
            Set a new temporary password for{' '}
            <span className="font-mono font-medium text-slate-900">{resetModalUser?.email}</span>.
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              New password
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                minLength={6}
                value={resetPasswordValue}
                onChange={(e) => setResetPasswordValue(e.target.value)}
                className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
              <button
                type="button"
                onClick={() => setResetPasswordValue(generateTempPassword(12))}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Generate
              </button>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetModalUser(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resettingPwd}
              className="px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {resettingPwd ? 'Updating...' : 'Update password'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
