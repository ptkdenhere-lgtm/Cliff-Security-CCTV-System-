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
import { ArrowLeftRight, Edit3, LocateFixed, Plus, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { formatDateShort, formatUsd, formatZig, makeId, todayIso } from '../lib/format';
import { captureCurrentLocation } from '../lib/geo';
import { logAudit } from '../lib/audit';
import type { Currency, DeploymentType, GuardTransfer, Site, StaffMember } from '../types';

const BLANK_SITE = {
  siteCode: '',
  clientName: '',
  clientEmail: '',
  clientPhone: '',
  clientAddress: '',
  siteName: '',
  city: 'Harare',
  isOutOfTown: false,
  latitude: '' as string | number,
  longitude: '' as string | number,
  geofenceRadiusMeters: 250,
  requiredDay: 2,
  requiredNight: 2,
  billingCurrency: 'USD' as Currency,
  contractRateUsd: 1600,
  contractRateZig: 0,
  guardRateUsd: 220,
  guardRateZig: 0,
  chargeVat: true,
  status: 'active' as 'active' | 'paused' | 'ended',
};

export function SitesPage() {
  const { user, profile, effectiveRole } = useAuth();
  const { notify } = useToast();

  const [sites, setSites] = useState<Site[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [transfers, setTransfers] = useState<GuardTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'sites' | 'transfers'>('sites');

  const [siteModal, setSiteModal] = useState(false);
  const [editing, setEditing] = useState<Site | null>(null);
  const [form, setForm] = useState(BLANK_SITE);
  const [saving, setSaving] = useState(false);

  const [transferModal, setTransferModal] = useState(false);
  const [tfStaffId, setTfStaffId] = useState('');
  const [tfDeployment, setTfDeployment] = useState<DeploymentType>('fixed');
  const [tfSiteId, setTfSiteId] = useState('');
  const [tfDate, setTfDate] = useState(todayIso());
  const [tfReason, setTfReason] = useState('');

  const canManageSites =
    effectiveRole === 'admin' || effectiveRole === 'controller' || effectiveRole === 'finance';
  const canTransfer =
    effectiveRole === 'admin' || effectiveRole === 'controller' || effectiveRole === 'hr';
  const canDelete = effectiveRole === 'admin';

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [siSnap, stSnap, tfSnap] = await Promise.all([
        getDocs(query(collection(db, 'sites'), limit(200))),
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'transfers'), limit(200))),
      ]);
      setSites(
        siSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .sort((a, b) => a.siteCode.localeCompare(b.siteCode))
      );
      setStaff(
        stSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .filter((s) => s.status === 'active')
      );
      setTransfers(
        tfSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<GuardTransfer, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'sites');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openAdd = () => {
    setEditing(null);
    setForm({
      ...BLANK_SITE,
      siteCode: `HRE-${String(sites.length + 1).padStart(3, '0')}`,
    });
    setSiteModal(true);
  };

  const openEdit = (s: Site) => {
    setEditing(s);
    setForm({
      siteCode: s.siteCode,
      clientName: s.clientName,
      clientEmail: s.clientEmail || '',
      clientPhone: s.clientPhone || '',
      clientAddress: s.clientAddress || '',
      siteName: s.siteName,
      city: s.city,
      isOutOfTown: s.isOutOfTown,
      latitude: typeof s.latitude === 'number' ? s.latitude : '',
      longitude: typeof s.longitude === 'number' ? s.longitude : '',
      geofenceRadiusMeters: s.geofenceRadiusMeters ?? 250,
      requiredDay: s.requiredDay,
      requiredNight: s.requiredNight,
      billingCurrency: s.billingCurrency,
      contractRateUsd: s.contractRateUsd,
      contractRateZig: s.contractRateZig,
      guardRateUsd: s.guardRateUsd,
      guardRateZig: s.guardRateZig,
      chargeVat: s.chargeVat ?? true,
      status: s.status,
    });
    setSiteModal(true);
  };

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editing ? editing.id : makeId('site');
      const latVal = form.latitude === '' ? undefined : Number(form.latitude);
      const lngVal = form.longitude === '' ? undefined : Number(form.longitude);
      const payload = {
        siteCode: form.siteCode.trim().slice(0, 40),
        clientName: form.clientName.trim().slice(0, 120),
        clientEmail: form.clientEmail.trim().slice(0, 200),
        clientPhone: form.clientPhone.trim().slice(0, 40),
        clientAddress: form.clientAddress.trim().slice(0, 240),
        siteName: form.siteName.trim().slice(0, 120),
        city: form.city.trim().slice(0, 80),
        isOutOfTown: form.isOutOfTown,
        ...(latVal !== undefined && Number.isFinite(latVal) ? { latitude: latVal } : {}),
        ...(lngVal !== undefined && Number.isFinite(lngVal) ? { longitude: lngVal } : {}),
        geofenceRadiusMeters: Math.max(25, Number(form.geofenceRadiusMeters) || 250),
        requiredDay: Math.max(0, Number(form.requiredDay) || 0),
        requiredNight: Math.max(0, Number(form.requiredNight) || 0),
        billingCurrency: form.billingCurrency,
        contractRateUsd: Math.max(0, Number(form.contractRateUsd) || 0),
        contractRateZig: Math.max(0, Number(form.contractRateZig) || 0),
        guardRateUsd: Math.max(0, Number(form.guardRateUsd) || 0),
        guardRateZig: Math.max(0, Number(form.guardRateZig) || 0),
        chargeVat: form.chargeVat,
        status: form.status,
        createdAt: editing ? editing.createdAt : now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'sites', id), payload);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sites',
        action: editing ? 'update' : 'create',
        summary: `${editing ? 'Updated' : 'Created'} site ${payload.siteName} (${payload.clientName}).`,
        targetId: id,
      });
      notify(editing ? 'Site updated.' : 'Site added.');
      setSiteModal(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, editing ? OperationType.UPDATE : OperationType.CREATE, 'sites');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSite = async (s: Site) => {
    if (!profile || !canDelete) return;
    try {
      await deleteDoc(doc(db, 'sites', s.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sites',
        action: 'delete',
        summary: `Deleted site ${s.siteName} (${s.siteCode}).`,
        targetId: s.id,
      });
      notify(`Deleted ${s.siteName}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `sites/${s.id}`);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const member = staff.find((s) => s.id === tfStaffId);
    if (!member) {
      notify('Select a guard to transfer.', 'error');
      return;
    }
    const targetSite = tfDeployment === 'fixed' ? sites.find((s) => s.id === tfSiteId) : undefined;
    if (tfDeployment === 'fixed' && !targetSite) {
      notify('Select a destination site.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const fromLabel =
        member.deployment === 'fixed' ? member.siteName || 'Fixed Site' : 'Harare Pool';
      const toLabel =
        tfDeployment === 'fixed' && targetSite ? targetSite.siteName : 'Harare Pool';

      await updateDoc(doc(db, 'staff', member.id), {
        deployment: tfDeployment,
        siteId: targetSite ? targetSite.id : '',
        siteName: targetSite ? targetSite.siteName : '',
        updatedAt: now,
      });

      const tfId = makeId('trf');
      await setDoc(doc(db, 'transfers', tfId), {
        date: tfDate,
        staffId: member.id,
        staffName: member.fullName,
        fromLabel,
        toLabel,
        toDeployment: tfDeployment,
        toSiteId: targetSite ? targetSite.id : '',
        reason: (tfReason.trim() || 'Operational deployment adjustment').slice(0, 300),
        recordedBy: profile.displayName,
        createdAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'sites',
        action: 'transfer',
        summary: `Transferred ${member.fullName} from ${fromLabel} to ${toLabel}.`,
        targetId: tfId,
      });

      notify(`Transferred ${member.fullName} to ${toLabel}.`);
      setTransferModal(false);
      setTfReason('');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transfers');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Clients &amp; sites</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {sites.filter((s) => s.status === 'active').length} active sites · Contract staffing
            requirements &amp; guard transfers
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canTransfer && (
            <button
              type="button"
              onClick={() => {
                setTfStaffId(staff[0]?.id || '');
                setTfSiteId(sites[0]?.id || '');
                setTfDate(todayIso());
                setTransferModal(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
              Transfer guard
            </button>
          )}
          {canManageSites && (
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add site
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        <button
          type="button"
          onClick={() => setTab('sites')}
          className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
            tab === 'sites' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Sites ({sites.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('transfers')}
          className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
            tab === 'transfers' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Transfer history ({transfers.length})
        </button>
      </div>

      {tab === 'sites' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Site &amp; Client</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium text-right">Required (D/N)</th>
                  <th className="px-4 py-3 font-medium text-right">Fixed assigned</th>
                  <th className="px-4 py-3 font-medium text-right">Contract rate</th>
                  <th className="px-4 py-3 font-medium text-right">Site guard pay</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  {canManageSites && <th className="px-4 py-3 font-medium text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      Loading sites...
                    </td>
                  </tr>
                ) : sites.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      No sites configured yet.
                    </td>
                  </tr>
                ) : (
                  sites.map((s) => {
                    const requiredTotal = s.requiredDay + s.requiredNight;
                    const assignedCount = staff.filter(
                      (m) => m.deployment === 'fixed' && m.siteId === s.id
                    ).length;
                    const shortfall = Math.max(0, requiredTotal - assignedCount);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {s.siteCode}
                        </td>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900">{s.siteName}</p>
                          <p className="text-xs text-slate-500">{s.clientName}</p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 text-xs">
                          {s.city}
                          {s.isOutOfTown && ' · Out-of-town'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                          {requiredTotal} ({s.requiredDay}/{s.requiredNight})
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs">
                          <span className={shortfall > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium'}>
                            {assignedCount}
                          </span>
                          {shortfall > 0 && (
                            <span className="text-slate-400 block text-[11px]">
                              {shortfall} pool/open
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          {s.billingCurrency === 'USD'
                            ? formatUsd(s.contractRateUsd)
                            : formatZig(s.contractRateZig)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <span>{formatUsd(s.guardRateUsd)}</span>
                          {s.guardRateZig > 0 && (
                            <span className="block text-[11px] text-slate-500">
                              + {formatZig(s.guardRateZig)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium capitalize">
                          <span
                            className={
                              s.status === 'active'
                                ? 'text-emerald-700'
                                : s.status === 'paused'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }
                          >
                            {s.status}
                          </span>
                        </td>
                        {canManageSites && (
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openEdit(s)}
                              className="p-1.5 text-slate-500 hover:text-navy-900 rounded cursor-pointer"
                              title="Edit site"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteSite(s)}
                                className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer ml-1"
                                title="Delete site"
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
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Guard</th>
                  <th className="px-4 py-3 font-medium">From</th>
                  <th className="px-4 py-3 font-medium">To</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium">Recorded by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No guard transfers recorded yet.
                    </td>
                  </tr>
                ) : (
                  transfers.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {formatDateShort(t.date)}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{t.staffName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{t.fromLabel}</td>
                      <td className="px-4 py-2.5 text-navy-900 font-medium">{t.toLabel}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{t.reason}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{t.recordedBy}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Site Modal */}
      <Modal
        open={siteModal}
        onClose={() => setSiteModal(false)}
        title={editing ? `Edit ${editing.siteName}` : 'Add client site'}
        subtitle="Define contract headcount, monthly billing rate, and site-based guard pay."
      >
        <form onSubmit={(e) => void handleSaveSite(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site code *</label>
              <input
                type="text"
                required
                maxLength={40}
                value={form.siteCode}
                onChange={(e) => setForm({ ...form, siteCode: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Site name *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.siteName}
                onChange={(e) => setForm({ ...form, siteName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client name *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client email</label>
              <input
                type="email"
                maxLength={200}
                value={form.clientEmail}
                onChange={(e) => setForm({ ...form, clientEmail: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City / Town *</label>
              <input
                type="text"
                required
                maxLength={80}
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client phone</label>
              <input
                type="text"
                maxLength={40}
                value={form.clientPhone}
                onChange={(e) => setForm({ ...form, clientPhone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as 'active' | 'paused' | 'ended' })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="ended">Ended</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
            <input
              type="text"
              maxLength={240}
              value={form.clientAddress}
              onChange={(e) => setForm({ ...form, clientAddress: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                GPS geofence (for guard clock-in verification)
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const pos = await captureCurrentLocation();
                    setForm((prev) => ({
                      ...prev,
                      latitude: pos.lat,
                      longitude: pos.lng,
                    }));
                    notify(`Captured GPS (${pos.lat}, ${pos.lng}).`);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'GPS failed.', 'error');
                  }
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-navy-900 hover:underline cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                Use my GPS
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Latitude</label>
                <input
                  type="number"
                  step="any"
                  placeholder="-17.8292"
                  value={form.latitude}
                  onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Longitude</label>
                <input
                  type="number"
                  step="any"
                  placeholder="31.0522"
                  value={form.longitude}
                  onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Radius (m)</label>
                <input
                  type="number"
                  min={25}
                  step={25}
                  value={form.geofenceRadiusMeters}
                  onChange={(e) =>
                    setForm({ ...form, geofenceRadiusMeters: Number(e.target.value) })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isOutOfTown}
                onChange={(e) => setForm({ ...form, isOutOfTown: e.target.checked })}
                className="rounded border-slate-300"
              />
              Out-of-town site
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.chargeVat}
                onChange={(e) => setForm({ ...form, chargeVat: e.target.checked })}
                className="rounded border-slate-300"
              />
              Charge VAT on contract invoices
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Day guards</label>
              <input
                type="number"
                min={0}
                value={form.requiredDay}
                onChange={(e) => setForm({ ...form, requiredDay: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Night guards</label>
              <input
                type="number"
                min={0}
                value={form.requiredNight}
                onChange={(e) => setForm({ ...form, requiredNight: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bill currency</label>
              <select
                value={form.billingCurrency}
                onChange={(e) => setForm({ ...form, billingCurrency: e.target.value as Currency })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="USD">USD</option>
                <option value="ZiG">ZiG</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Monthly rate ({form.billingCurrency})
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.billingCurrency === 'USD' ? form.contractRateUsd : form.contractRateZig}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setForm(
                    form.billingCurrency === 'USD'
                      ? { ...form, contractRateUsd: v }
                      : { ...form, contractRateZig: v }
                  );
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Site guard pay rate USD
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.guardRateUsd}
                onChange={(e) => setForm({ ...form, guardRateUsd: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Site guard pay rate ZiG
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.guardRateZig}
                onChange={(e) => setForm({ ...form, guardRateZig: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setSiteModal(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : editing ? 'Save site' : 'Create site'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Transfer Guard Modal */}
      <Modal
        open={transferModal}
        onClose={() => setTransferModal(false)}
        title="Transfer guard"
        subtitle="Move a guard between sites or into the Harare pool. History is logged automatically."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleTransfer(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Staff member</label>
            <select
              required
              value={tfStaffId}
              onChange={(e) => setTfStaffId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select staff...</option>
              {staff.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.employeeCode} · {m.fullName} (
                  {m.deployment === 'fixed' ? m.siteName || 'Fixed' : 'Harare Pool'})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Destination</label>
              <select
                value={tfDeployment}
                onChange={(e) => setTfDeployment(e.target.value as DeploymentType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="fixed">Fixed site</option>
                <option value="harare_pool">Harare pool</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Effective date</label>
              <input
                type="date"
                required
                value={tfDate}
                onChange={(e) => setTfDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          {tfDeployment === 'fixed' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target site</label>
              <select
                required
                value={tfSiteId}
                onChange={(e) => setTfSiteId(e.target.value)}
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
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Reason *</label>
            <textarea
              required
              rows={3}
              maxLength={300}
              value={tfReason}
              onChange={(e) => setTfReason(e.target.value)}
              placeholder="e.g. Client requested additional relief guard, rotation, or out-of-town posting"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setTransferModal(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {saving ? 'Transferring...' : 'Confirm transfer'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
