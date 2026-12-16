import React, { useCallback, useEffect, useState } from 'react';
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
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import {
  currentMonthIso,
  formatDateShort,
  formatMoney,
  formatUsd,
  formatZig,
  makeId,
  round2,
  todayIso,
} from '../lib/format';
import { logAudit } from '../lib/audit';
import {
  EXPENSE_CATEGORIES,
  type Currency,
  type Expense,
  type Site,
  type StaffMember,
  type StockCategory,
  type StockIssuance,
  type StockItem,
} from '../types';

export function ExpensesStockPage() {
  const { user, profile, effectiveRole } = useAuth();
  const { notify } = useToast();

  const canSeeExpenses = effectiveRole === 'admin' || effectiveRole === 'finance';
  const canSeeStock = effectiveRole === 'admin' || effectiveRole === 'hr';

  const [tab, setTab] = useState<'expenses' | 'stock' | 'history'>(
    canSeeExpenses ? 'expenses' : 'stock'
  );
  const [loading, setLoading] = useState(true);

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expMonth, setExpMonth] = useState(currentMonthIso());
  const [expModal, setExpModal] = useState(false);
  const [expForm, setExpForm] = useState({
    date: todayIso(),
    category: EXPENSE_CATEGORIES[0] as string,
    currency: 'USD' as Currency,
    amount: 0,
    description: '',
    reference: '',
    siteName: '',
  });

  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [issuances, setIssuances] = useState<StockIssuance[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [expCustomSite, setExpCustomSite] = useState(false);
  const [guardFilter, setGuardFilter] = useState('');

  const [itemModal, setItemModal] = useState(false);
  const [itemForm, setItemForm] = useState({
    sku: '',
    name: '',
    category: 'uniform' as StockCategory,
    unit: 'pcs',
    quantity: 0,
    reorderLevel: 10,
    unitCostUsd: 0,
  });

  const [moveModal, setMoveModal] = useState<{
    item: StockItem;
    action: 'issue' | 'return' | 'restock';
  } | null>(null);
  const [moveQty, setMoveQty] = useState(1);
  const [moveStaffId, setMoveStaffId] = useState('');
  const [moveDate, setMoveDate] = useState(todayIso());
  const [moveNotes, setMoveNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!canSeeExpenses && tab === 'expenses') setTab('stock');
    if (!canSeeStock && (tab === 'stock' || tab === 'history')) setTab('expenses');
  }, [canSeeExpenses, canSeeStock, tab]);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [expSnap, stkSnap, issSnap, stfSnap, siteSnap] = await Promise.all([
        getDocs(query(collection(db, 'expenses'), limit(400))),
        getDocs(query(collection(db, 'stockItems'), limit(300))),
        getDocs(query(collection(db, 'stockIssuances'), limit(400))),
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      setExpenses(
        expSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }))
          .sort((a, b) => b.date.localeCompare(a.date))
      );
      setStockItems(
        stkSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StockItem, 'id'>) }))
          .sort((a, b) => a.sku.localeCompare(b.sku))
      );
      setIssuances(
        issSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StockIssuance, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
      setStaff(
        stfSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .filter((s) => s.status === 'active')
          .sort((a, b) => a.fullName.localeCompare(b.fullName))
      );
      setSites(
        siteSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .filter((s) => s.status === 'active')
          .sort((a, b) => a.siteName.localeCompare(b.siteName))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'expenses_stock');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const id = makeId('exp');
      const now = new Date().toISOString();
      await setDoc(doc(db, 'expenses', id), {
        date: expForm.date,
        month: expForm.date.slice(0, 7),
        category: expForm.category.slice(0, 60),
        currency: expForm.currency,
        amount: round2(Number(expForm.amount)),
        description: expForm.description.trim().slice(0, 300),
        reference: expForm.reference.trim().slice(0, 80),
        siteName: expForm.siteName.trim().slice(0, 120),
        recordedBy: profile.displayName,
        createdAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'expenses',
        action: 'create',
        summary: `Logged expense: ${expForm.category} — ${formatMoney(Number(expForm.amount), expForm.currency)}.`,
        targetId: id,
      });
      notify('Expense recorded.');
      setExpModal(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'expenses');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async (exp: Expense) => {
    if (!profile) return;
    try {
      await deleteDoc(doc(db, 'expenses', exp.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'expenses',
        action: 'delete',
        summary: `Deleted expense ${exp.category} (${formatMoney(exp.amount, exp.currency)}).`,
        targetId: exp.id,
      });
      notify('Expense removed.');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `expenses/${exp.id}`);
    }
  };

  const handleAddStockItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const id = makeId('stk');
      const now = new Date().toISOString();
      await setDoc(doc(db, 'stockItems', id), {
        sku: itemForm.sku.trim().slice(0, 40),
        name: itemForm.name.trim().slice(0, 120),
        category: itemForm.category,
        unit: itemForm.unit.trim().slice(0, 30),
        quantity: Math.max(0, Number(itemForm.quantity) || 0),
        reorderLevel: Math.max(0, Number(itemForm.reorderLevel) || 0),
        unitCostUsd: Math.max(0, Number(itemForm.unitCostUsd) || 0),
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'stock',
        action: 'create',
        summary: `Added stock item ${itemForm.name} (${itemForm.sku}).`,
        targetId: id,
      });
      notify('Stock item added.');
      setItemModal(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'stockItems');
    } finally {
      setSaving(false);
    }
  };

  const handleStockMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveModal || !profile) return;
    const { item, action } = moveModal;
    const qty = Math.max(1, Number(moveQty) || 0);
    if (action === 'issue' && qty > item.quantity) {
      notify(`Only ${item.quantity} ${item.unit} available in stock.`, 'error');
      return;
    }
    const member = staff.find((s) => s.id === moveStaffId);
    if ((action === 'issue' || action === 'return') && !member) {
      notify('Select a guard for issuance or return.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const newQty = action === 'issue' ? item.quantity - qty : item.quantity + qty;
      await updateDoc(doc(db, 'stockItems', item.id), {
        quantity: Math.max(0, newQty),
        updatedAt: now,
      });
      const issId = makeId('iss');
      await setDoc(doc(db, 'stockIssuances', issId), {
        date: moveDate,
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        action,
        quantity: qty,
        staffId: member ? member.id : '',
        staffName: member ? member.fullName : '',
        notes: moveNotes.trim().slice(0, 240),
        recordedBy: profile.displayName,
        createdAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'stock',
        action: 'update',
        summary: `${action === 'issue' ? 'Issued' : action === 'return' ? 'Returned' : 'Restocked'} ${qty} ${item.unit} of ${item.name}${member ? ` (${member.fullName})` : ''}.`,
        targetId: issId,
      });
      notify('Stock movement saved.');
      setMoveModal(null);
      setMoveNotes('');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'stockIssuances');
    } finally {
      setSaving(false);
    }
  };

  const monthExpenses = expenses.filter((e) => e.month === expMonth);
  const totalExpUsd = round2(
    monthExpenses.filter((e) => e.currency === 'USD').reduce((a, e) => a + e.amount, 0)
  );
  const totalExpZig = round2(
    monthExpenses.filter((e) => e.currency === 'ZiG').reduce((a, e) => a + e.amount, 0)
  );

  const filteredIssuances = guardFilter.trim()
    ? issuances.filter(
        (i) =>
          (i.staffName || '').toLowerCase().includes(guardFilter.toLowerCase()) ||
          i.itemName.toLowerCase().includes(guardFilter.toLowerCase())
      )
    : issuances;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
            {canSeeExpenses && canSeeStock
              ? 'Expenses & stock'
              : canSeeExpenses
              ? 'Daily expenses'
              : 'Stock & issuances'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {canSeeExpenses && canSeeStock
              ? 'Track daily USD/ZiG operating expenses, uniforms, equipment, rations, and guard issuances'
              : canSeeExpenses
              ? 'Daily operational expenses by category and currency'
              : 'Uniforms, equipment, rations, and per-guard issuance history'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {tab === 'expenses' && canSeeExpenses && (
            <>
              <input
                type="month"
                value={expMonth}
                onChange={(e) => setExpMonth(e.target.value)}
                aria-label="Expense month"
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  setExpCustomSite(false);
                  setExpForm({
                    date: todayIso(),
                    category: EXPENSE_CATEGORIES[0],
                    currency: 'USD',
                    amount: 0,
                    description: '',
                    reference: '',
                    siteName: '',
                  });
                  setExpModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Log expense
              </button>
            </>
          )}
          {tab !== 'expenses' && canSeeStock && (
            <button
              type="button"
              onClick={() => {
                setItemForm({
                  sku: `STK-${String(stockItems.length + 1).padStart(3, '0')}`,
                  name: '',
                  category: 'uniform',
                  unit: 'pcs',
                  quantity: 0,
                  reorderLevel: 10,
                  unitCostUsd: 0,
                });
                setItemModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add stock item
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {canSeeExpenses && (
          <button
            type="button"
            onClick={() => setTab('expenses')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'expenses'
                ? 'bg-white text-navy-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Expenses ({monthExpenses.length})
          </button>
        )}
        {canSeeStock && (
          <>
            <button
              type="button"
              onClick={() => setTab('stock')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'stock'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Stock inventory ({stockItems.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'history'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Guard issuance history ({issuances.length})
            </button>
          </>
        )}
      </div>

      {tab === 'expenses' && canSeeExpenses && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Monthly USD expenses ({expMonth})</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
                {formatUsd(totalExpUsd)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Monthly ZiG expenses ({expMonth})</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
                {formatZig(totalExpZig)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Description</th>
                    <th className="px-4 py-3 font-medium">Ref / Site</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                        Loading expenses...
                      </td>
                    </tr>
                  ) : monthExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        No expenses recorded for {expMonth}.
                      </td>
                    </tr>
                  ) : (
                    monthExpenses.map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {formatDateShort(e.date)}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{e.category}</td>
                        <td className="px-4 py-2.5 text-slate-700">{e.description}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">
                          {e.reference || '—'} {e.siteName ? `· ${e.siteName}` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                          {formatMoney(e.amount, e.currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeleteExpense(e)}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            title="Delete expense"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'stock' && canSeeStock && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">SKU</th>
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium text-right">On hand</th>
                  <th className="px-4 py-3 font-medium text-right">Reorder at</th>
                  <th className="px-4 py-3 font-medium text-right">Unit cost</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      Loading inventory...
                    </td>
                  </tr>
                ) : stockItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No stock items yet.
                    </td>
                  </tr>
                ) : (
                  stockItems.map((item) => {
                    const low = item.quantity <= item.reorderLevel;
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{item.sku}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{item.name}</td>
                        <td className="px-4 py-2.5 capitalize text-slate-600">{item.category}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              low ? 'text-amber-700' : 'text-slate-900'
                            }`}
                          >
                            {low && <AlertTriangle className="w-3.5 h-3.5" />}
                            {item.quantity} {item.unit}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {item.reorderLevel} {item.unit}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatUsd(item.unitCostUsd)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-3 text-xs font-medium">
                          <button
                            type="button"
                            onClick={() => {
                              setMoveModal({ item, action: 'issue' });
                              setMoveQty(1);
                              setMoveStaffId(staff[0]?.id || '');
                              setMoveDate(todayIso());
                            }}
                            className="inline-flex items-center gap-1 text-navy-900 hover:underline cursor-pointer"
                          >
                            <ArrowUpFromLine className="w-3.5 h-3.5" />
                            Issue
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMoveModal({ item, action: 'return' });
                              setMoveQty(1);
                              setMoveStaffId(staff[0]?.id || '');
                              setMoveDate(todayIso());
                            }}
                            className="text-slate-600 hover:underline cursor-pointer"
                          >
                            Return
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMoveModal({ item, action: 'restock' });
                              setMoveQty(10);
                              setMoveStaffId('');
                              setMoveDate(todayIso());
                            }}
                            className="inline-flex items-center gap-1 text-emerald-700 hover:underline cursor-pointer"
                          >
                            <ArrowDownToLine className="w-3.5 h-3.5" />
                            Restock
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
      )}

      {tab === 'history' && canSeeStock && (
        <div className="space-y-4">
          <input
            type="text"
            value={guardFilter}
            onChange={(e) => setGuardFilter(e.target.value)}
            placeholder="Filter by guard name or item..."
            className="w-full max-w-sm px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
          />
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">Guard</th>
                    <th className="px-4 py-3 font-medium text-right">Qty</th>
                    <th className="px-4 py-3 font-medium">Notes</th>
                    <th className="px-4 py-3 font-medium">Recorded by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredIssuances.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        No stock movements recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredIssuances.map((i) => (
                      <tr key={i.id}>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                          {formatDateShort(i.date)}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium capitalize">
                          <span
                            className={
                              i.action === 'issue'
                                ? 'text-navy-900'
                                : i.action === 'restock'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }
                          >
                            {i.action}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{i.itemName}</td>
                        <td className="px-4 py-2.5 text-slate-700">{i.staffName || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {i.quantity}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{i.notes || '—'}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{i.recordedBy}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add Expense Modal */}
      <Modal
        open={expModal}
        onClose={() => setExpModal(false)}
        title="Log daily expense"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleAddExpense(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={expForm.date}
                onChange={(e) => setExpForm({ ...expForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={expForm.category}
                onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
              <select
                value={expForm.currency}
                onChange={(e) => setExpForm({ ...expForm, currency: e.target.value as Currency })}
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
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description *</label>
            <input
              type="text"
              required
              maxLength={300}
              value={expForm.description}
              onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Receipt / Ref</label>
              <input
                type="text"
                maxLength={80}
                value={expForm.reference}
                onChange={(e) => setExpForm({ ...expForm, reference: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site / Dept</label>
              <select
                value={expCustomSite ? '__custom__' : expForm.siteName}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__custom__') {
                    setExpCustomSite(true);
                    setExpForm({ ...expForm, siteName: '' });
                  } else {
                    setExpCustomSite(false);
                    setExpForm({ ...expForm, siteName: val });
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select site / dept...</option>
                <option value="Head Office">Head Office</option>
                <option value="Harare Pool">Harare Pool</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.siteName}>
                    {s.siteCode} · {s.siteName} ({s.city})
                  </option>
                ))}
                <option value="__custom__">Other (type custom)...</option>
              </select>
              {expCustomSite && (
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Enter department or location"
                  value={expForm.siteName}
                  onChange={(e) => setExpForm({ ...expForm, siteName: e.target.value })}
                  className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setExpModal(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save expense'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Stock Item Modal */}
      <Modal
        open={itemModal}
        onClose={() => setItemModal(false)}
        title="Add stock item"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleAddStockItem(e)} className="space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SKU *</label>
              <input
                type="text"
                required
                maxLength={40}
                value={itemForm.sku}
                onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Item name *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={itemForm.name}
                onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={itemForm.category}
                onChange={(e) =>
                  setItemForm({ ...itemForm, category: e.target.value as StockCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="uniform">Uniform</option>
                <option value="equipment">Equipment</option>
                <option value="rations">Rations</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
              <input
                type="text"
                required
                maxLength={30}
                value={itemForm.unit}
                onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                placeholder="pcs, pairs, packs"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opening qty</label>
              <input
                type="number"
                min={0}
                value={itemForm.quantity}
                onChange={(e) => setItemForm({ ...itemForm, quantity: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reorder level</label>
              <input
                type="number"
                min={0}
                value={itemForm.reorderLevel}
                onChange={(e) => setItemForm({ ...itemForm, reorderLevel: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit cost USD</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={itemForm.unitCostUsd}
                onChange={(e) => setItemForm({ ...itemForm, unitCostUsd: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setItemModal(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Add item'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Issue / Return / Restock Modal */}
      <Modal
        open={Boolean(moveModal)}
        onClose={() => setMoveModal(null)}
        title={
          moveModal
            ? `${moveModal.action === 'issue' ? 'Issue' : moveModal.action === 'return' ? 'Return' : 'Restock'} · ${moveModal.item.name}`
            : ''
        }
        maxWidthClass="max-w-md"
      >
        {moveModal && (
          <form onSubmit={(e) => void handleStockMove(e)} className="space-y-4">
            <p className="text-xs text-slate-500">
              Current stock:{' '}
              <strong className="font-mono text-slate-800">
                {moveModal.item.quantity} {moveModal.item.unit}
              </strong>
            </p>
            {(moveModal.action === 'issue' || moveModal.action === 'return') && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Guard *</label>
                <select
                  required
                  value={moveStaffId}
                  onChange={(e) => setMoveStaffId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select staff...</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.employeeCode} · {s.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Quantity *</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={moveQty}
                  onChange={(e) => setMoveQty(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={moveDate}
                  onChange={(e) => setMoveDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <input
                type="text"
                maxLength={240}
                value={moveNotes}
                onChange={(e) => setMoveNotes(e.target.value)}
                placeholder="Size, condition, supplier receipt..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setMoveModal(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
              >
                {saving ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
