import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  db,
  doc,
  getDocs,
  handleFirestoreError,
  limit,
  OperationType,
  query,
  setDoc,
  updateDoc,
} from '../lib/dataClient';
import { Check, Plus, Receipt, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import {
  addDaysIso,
  formatDateShort,
  formatMoney,
  makeId,
  round2,
  todayIso,
} from '../lib/format';
import { logAudit } from '../lib/audit';
import { EXPENSE_CATEGORIES, type Currency, type MoneyRequest } from '../types';

export function RequestsPage() {
  const { user, profile, effectiveRole } = useAuth();
  const { notify } = useToast();

  const [requests, setRequests] = useState<MoneyRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'declined'>('all');

  const [newOpen, setNewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    category: EXPENSE_CATEGORIES[0] as string,
    currency: 'USD' as Currency,
    amount: 0,
    neededBy: addDaysIso(todayIso(), 2),
    justification: '',
  });

  const [decisionTarget, setDecisionTarget] = useState<{
    req: MoneyRequest;
    decision: 'approved' | 'declined';
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');

  const canDecide = effectiveRole === 'admin' || effectiveRole === 'finance';
  const canSubmit =
    effectiveRole === 'admin' ||
    effectiveRole === 'hr' ||
    effectiveRole === 'controller' ||
    effectiveRole === 'sheq';

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'moneyRequests'), limit(300)));
      setRequests(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MoneyRequest, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'moneyRequests');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = makeId('req');
      await setDoc(doc(db, 'moneyRequests', id), {
        date: todayIso(),
        title: form.title.trim().slice(0, 140),
        category: form.category.slice(0, 60),
        currency: form.currency,
        amount: round2(Number(form.amount)),
        neededBy: form.neededBy.slice(0, 20),
        justification: form.justification.trim().slice(0, 500),
        requestedByUid: user.uid,
        requestedByName: profile.displayName.slice(0, 120),
        requestedByRole: effectiveRole,
        status: 'pending',
        loggedAsExpense: false,
        createdAt: now,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'requests',
        action: 'create',
        summary: `Submitted money request: "${form.title.trim()}" (${formatMoney(Number(form.amount), form.currency)}).`,
        targetId: id,
      });
      notify('Money request submitted to Finance.');
      setNewOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'moneyRequests');
    } finally {
      setSaving(false);
    }
  };

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget || !profile) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'moneyRequests', decisionTarget.req.id), {
        status: decisionTarget.decision,
        decidedByName: profile.displayName.slice(0, 120),
        decisionNotes: decisionNotes.trim().slice(0, 300),
        decidedAt: now,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'requests',
        action: decisionTarget.decision === 'approved' ? 'approve' : 'decline',
        summary: `${decisionTarget.decision === 'approved' ? 'Approved' : 'Declined'} request "${decisionTarget.req.title}" (${formatMoney(decisionTarget.req.amount, decisionTarget.req.currency)}).`,
        targetId: decisionTarget.req.id,
      });
      notify(`Request ${decisionTarget.decision}.`);
      setDecisionTarget(null);
      setDecisionNotes('');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `moneyRequests/${decisionTarget.req.id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleLogAsExpense = async (req: MoneyRequest) => {
    if (!profile || !canDecide || req.loggedAsExpense) return;
    try {
      const now = new Date().toISOString();
      const today = todayIso();
      const expId = makeId('exp');
      await setDoc(doc(db, 'expenses', expId), {
        date: today,
        month: today.slice(0, 7),
        category: req.category,
        currency: req.currency,
        amount: req.amount,
        description: `${req.title} (Approved request by ${req.requestedByName})`.slice(0, 300),
        reference: req.id.slice(0, 20),
        siteName: '',
        recordedBy: profile.displayName,
        createdAt: now,
      });
      await updateDoc(doc(db, 'moneyRequests', req.id), {
        loggedAsExpense: true,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'expenses',
        action: 'create',
        summary: `Posted approved request "${req.title}" as expense (${formatMoney(req.amount, req.currency)}).`,
        targetId: expId,
      });
      notify('Logged approved request as an expense.');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'expenses');
    }
  };

  const visible =
    filter === 'all' ? requests : requests.filter((r) => r.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Money requests</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            HR &amp; Controller submit requests · Finance approves or declines
          </p>
        </div>
        {canSubmit && (
          <button
            type="button"
            onClick={() => {
              setForm({
                title: '',
                category: EXPENSE_CATEGORIES[0],
                currency: 'USD',
                amount: 0,
                neededBy: addDaysIso(todayIso(), 2),
                justification: '',
              });
              setNewOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New request
          </button>
        )}
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(['all', 'pending', 'approved', 'declined'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded capitalize transition-colors cursor-pointer whitespace-nowrap ${
              filter === st ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {st} (
            {st === 'all' ? requests.length : requests.filter((r) => r.status === st).length})
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Request &amp; justification</th>
                <th className="px-4 py-3 font-medium">Requested by</th>
                <th className="px-4 py-3 font-medium text-right">Amount</th>
                <th className="px-4 py-3 font-medium">Status</th>
                {canDecide && <th className="px-4 py-3 font-medium text-right">Decision</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    Loading requests...
                  </td>
                </tr>
              ) : visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    No money requests in this view.
                  </td>
                </tr>
              ) : (
                visible.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap align-top">
                      {formatDateShort(r.date)}
                      {r.neededBy && (
                        <span className="block text-[11px] text-slate-400">
                          Need: {formatDateShort(r.neededBy)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top max-w-md">
                      <p className="font-medium text-slate-900">{r.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{r.category}</p>
                      <p className="text-xs text-slate-600 mt-1">{r.justification}</p>
                      {r.decisionNotes && (
                        <p className="text-xs text-slate-500 mt-1 italic">
                          Finance note: {r.decisionNotes}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 align-top whitespace-nowrap">
                      <p className="font-medium">{r.requestedByName}</p>
                      <p className="text-slate-400 capitalize">{r.requestedByRole}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-navy-900 whitespace-nowrap align-top">
                      {formatMoney(r.amount, r.currency)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium capitalize align-top whitespace-nowrap">
                      <span
                        className={
                          r.status === 'approved'
                            ? 'text-emerald-700'
                            : r.status === 'declined'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }
                      >
                        {r.status}
                      </span>
                      {r.decidedByName && (
                        <span className="block text-[11px] font-normal text-slate-400">
                          by {r.decidedByName}
                        </span>
                      )}
                    </td>
                    {canDecide && (
                      <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                        {r.status === 'pending' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionTarget({ req: r, decision: 'approved' });
                                setDecisionNotes('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionTarget({ req: r, decision: 'declined' });
                                setDecisionNotes('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              Decline
                            </button>
                          </>
                        ) : r.status === 'approved' && !r.loggedAsExpense ? (
                          <button
                            type="button"
                            onClick={() => void handleLogAsExpense(r)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            Post to expenses
                          </button>
                        ) : r.loggedAsExpense ? (
                          <span className="text-[11px] text-slate-400">Posted</span>
                        ) : null}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Submit Request Modal */}
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Submit money request"
        subtitle="Sent directly to Finance for approval."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Title *</label>
            <input
              type="text"
              required
              maxLength={140}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Fuel coupons for Harare night shift drops"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Needed by</label>
              <input
                type="date"
                value={form.neededBy}
                onChange={(e) => setForm({ ...form, neededBy: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
              <select
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value as Currency })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="USD">USD</option>
                <option value="ZiG">ZiG</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount *</label>
              <input
                type="number"
                required
                min={0.01}
                step="0.01"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Justification *</label>
            <textarea
              required
              rows={3}
              maxLength={500}
              value={form.justification}
              onChange={(e) => setForm({ ...form, justification: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setNewOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Submitting...' : 'Submit request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Approve / Decline Modal */}
      <Modal
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget
            ? `${decisionTarget.decision === 'approved' ? 'Approve' : 'Decline'} request`
            : ''
        }
        maxWidthClass="max-w-md"
      >
        {decisionTarget && (
          <form onSubmit={(e) => void handleDecision(e)} className="space-y-4">
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-3">
              <p className="font-semibold text-slate-900">{decisionTarget.req.title}</p>
              <p className="font-mono mt-1">
                {formatMoney(decisionTarget.req.amount, decisionTarget.req.currency)} · Requested by{' '}
                {decisionTarget.req.requestedByName}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Decision note (optional)
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder="Reason, disbursement instructions, or voucher number..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDecisionTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={`px-4 py-2 text-sm font-medium text-white rounded-md cursor-pointer ${
                  decisionTarget.decision === 'approved'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {saving
                  ? 'Saving...'
                  : decisionTarget.decision === 'approved'
                  ? 'Confirm approval'
                  : 'Confirm decline'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
