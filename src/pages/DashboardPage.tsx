import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  db,
  getDocs,
  handleFirestoreError,
  limit,
  OperationType,
  query,
  where,
} from '../lib/dataClient';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowRight, Database, FileSignature, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  currentMonthIso,
  formatDateShort,
  formatMonthLabel,
  formatUsd,
  formatZig,
  round2,
  todayIso,
} from '../lib/format';
import { loadSampleZimbabweData } from '../lib/seed';
import { logAudit } from '../lib/audit';
import type {
  CompanyDocument,
  Expense,
  InvoiceDoc,
  MoneyRequest,
  PageId,
  PayrollRun,
  Site,
  StaffMember,
  StockItem,
} from '../types';

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();
  const [month, setMonth] = useState(currentMonthIso());
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [requests, setRequests] = useState<MoneyRequest[]>([]);
  const [invoices, setInvoices] = useState<InvoiceDoc[]>([]);
  const [payrollRun, setPayrollRun] = useState<PayrollRun | null>(null);
  const [pendingDocs, setPendingDocs] = useState<CompanyDocument[]>([]);

  const canSeeFinance = effectiveRole === 'admin' || effectiveRole === 'finance';
  const isActualAdmin = profile?.role === 'admin';

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [staffSnap, sitesSnap, stockSnap, expSnap, reqSnap, docsSnap] = await Promise.all([
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
        getDocs(query(collection(db, 'stockItems'), limit(300))),
        getDocs(query(collection(db, 'expenses'), where('month', '==', month), limit(500))),
        getDocs(query(collection(db, 'moneyRequests'), where('status', '==', 'pending'), limit(100))),
        getDocs(
          query(
            collection(db, 'documents'),
            where('approvalStatus', '==', 'pending_md_approval'),
            limit(50)
          )
        ),
      ]);

      setStaff(staffSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) })));
      setSites(sitesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) })));
      setStock(stockSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockItem, 'id'>) })));
      setExpenses(expSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) })));
      setRequests(
        reqSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MoneyRequest, 'id'>) }))
      );
      setPendingDocs(
        docsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyDocument, 'id'>) }))
      );

      if (canSeeFinance) {
        const [invSnap, prSnap] = await Promise.all([
          getDocs(query(collection(db, 'invoices'), where('docType', '==', 'invoice'), limit(500))),
          getDocs(query(collection(db, 'payrollRuns'), where('month', '==', month), limit(5))),
        ]);
        setInvoices(
          invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceDoc, 'id'>) }))
        );
        const firstRun = prSnap.docs[0];
        setPayrollRun(
          firstRun ? { id: firstRun.id, ...(firstRun.data() as Omit<PayrollRun, 'id'>) } : null
        );
      } else {
        setInvoices([]);
        setPayrollRun(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'dashboard');
    } finally {
      setLoading(false);
    }
  }, [user, month, canSeeFinance]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleLoadSample = async () => {
    if (!user || !profile) return;
    setSeeding(true);
    try {
      await loadSampleZimbabweData(profile.displayName, user.uid);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'settings',
        action: 'create',
        summary: 'Loaded sample Zimbabwe security operations data (sites, staff, stock, roster, invoices, expenses).',
      });
      notify('Sample Zimbabwe data loaded successfully.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load sample data.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const activeStaff = staff.filter((s) => s.status === 'active');
  const activeGuards = activeStaff.filter((s) => s.staffType === 'guard');
  const poolGuards = activeGuards.filter((s) => s.deployment === 'harare_pool');
  const fixedGuards = activeGuards.filter((s) => s.deployment === 'fixed');
  const activeDrivers = activeStaff.filter((s) => s.staffType === 'driver');
  const activeSites = sites.filter((s) => s.status === 'active');
  const requiredHeadcount = activeSites.reduce((a, s) => a + s.requiredDay + s.requiredNight, 0);

  const rate = settings.exchangeRate > 0 ? settings.exchangeRate : 26.5;

  const monthInvoices = invoices.filter((i) => i.month === month);
  const billedUsd = round2(
    monthInvoices.filter((i) => i.currency === 'USD').reduce((a, i) => a + i.total, 0)
  );
  const billedZig = round2(
    monthInvoices.filter((i) => i.currency === 'ZiG').reduce((a, i) => a + i.total, 0)
  );
  const billedEquivUsd = round2(billedUsd + billedZig / rate);

  const payrollUsd = payrollRun?.totalGrossUsd ?? 0;
  const payrollZig = payrollRun?.totalGrossZig ?? 0;
  const payrollEquivUsd = round2(payrollUsd + payrollZig / rate);

  const expenseUsd = round2(
    expenses.filter((e) => e.currency === 'USD').reduce((a, e) => a + e.amount, 0)
  );
  const expenseZig = round2(
    expenses.filter((e) => e.currency === 'ZiG').reduce((a, e) => a + e.amount, 0)
  );
  const expenseEquivUsd = round2(expenseUsd + expenseZig / rate);

  const profitUsd = round2(billedUsd - payrollUsd - expenseUsd);
  const profitZig = round2(billedZig - payrollZig - expenseZig);
  const profitEquivUsd = round2(billedEquivUsd - payrollEquivUsd - expenseEquivUsd);

  const lowStockItems = stock.filter((item) => item.quantity <= item.reorderLevel);
  const today = todayIso();
  const overdueInvoices = invoices.filter(
    (inv) =>
      inv.status !== 'paid' &&
      inv.status !== 'declined' &&
      (inv.status === 'overdue' || (inv.dueDate < today && inv.paidAmount < inv.total))
  );

  const chartData = [
    { name: 'Billed', usdEquiv: billedEquivUsd },
    { name: 'Payroll', usdEquiv: payrollEquivUsd },
    { name: 'Expenses', usdEquiv: expenseEquivUsd },
  ];

  const isEmptyWorkspace = !loading && staff.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Operations overview</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {formatMonthLabel(month)} · Exchange rate 1 USD = {rate.toFixed(2)} ZiG
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Reporting month"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-900/20"
          />
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {isEmptyWorkspace && isActualAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-navy-900">Your workspace is ready</h2>
            <p className="text-sm text-slate-600 mt-1">
              Start registering guards and sites directly, or load a small Zimbabwe sample dataset
              (Harare &amp; Bulawayo sites, guards, stock, roster, invoices, and expenses) to test
              every workflow.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLoadSample()}
            disabled={seeding}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-4 h-4" />
            {seeding ? 'Loading sample...' : 'Load sample data'}
          </button>
        </div>
      )}

      {pendingDocs.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <FileSignature className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-navy-900">
                {pendingDocs.length} document{pendingDocs.length === 1 ? '' : 's'} awaiting MD / CEO{' '}
                {effectiveRole === 'admin' ? 'review & signature' : 'approval'}
              </p>
              <p className="text-xs text-slate-600 mt-0.5 truncate">
                {pendingDocs
                  .slice(0, 3)
                  .map((d) => `${d.docNumber} (${d.title})`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('documents')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            {effectiveRole === 'admin' ? 'Review & Sign' : 'Open Document Vault'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Primary KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Active guards</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {loading ? '—' : activeGuards.length}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {fixedGuards.length} fixed · {poolGuards.length} Harare pool · {activeDrivers.length}{' '}
            drivers
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Active sites</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {loading ? '—' : activeSites.length}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {requiredHeadcount} contract posts ·{' '}
            {activeSites.filter((s) => s.isOutOfTown).length} out-of-town
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Official exchange rate</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {rate.toFixed(2)}
          </p>
          <p className="text-xs text-slate-500 mt-2">ZiG per 1.00 USD</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Pending money requests</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {loading ? '—' : requests.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('requests')}
            className="text-xs font-medium text-navy-900 hover:underline mt-2 inline-flex items-center gap-1 cursor-pointer"
          >
            Review queue <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Financial summary (Admin & Finance) */}
      {canSeeFinance && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="text-base font-semibold text-navy-900">
                  Monthly financial position
                </h2>
                <p className="text-xs text-slate-500">
                  Combined USD equivalent calculated at 1 USD = {rate.toFixed(2)} ZiG
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-500">Net profit / (loss)</p>
                <p
                  className={`text-lg font-bold font-mono tabular-nums ${
                    profitEquivUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {profitEquivUsd >= 0 ? formatUsd(profitEquivUsd) : `(${formatUsd(Math.abs(profitEquivUsd))})`}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto mb-6">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="py-2 font-medium">Category</th>
                    <th className="py-2 font-medium text-right">USD</th>
                    <th className="py-2 font-medium text-right">ZiG</th>
                    <th className="py-2 font-medium text-right">USD Equiv.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-xs sm:text-sm">
                  <tr>
                    <td className="py-2.5 font-sans font-medium text-slate-800">Monthly billed</td>
                    <td className="py-2.5 text-right">{formatUsd(billedUsd)}</td>
                    <td className="py-2.5 text-right">{formatZig(billedZig)}</td>
                    <td className="py-2.5 text-right font-medium text-navy-900">
                      {formatUsd(billedEquivUsd)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-sans font-medium text-slate-800">
                      Gross payroll {!payrollRun && <span className="text-slate-400 font-normal">(not run)</span>}
                    </td>
                    <td className="py-2.5 text-right">{formatUsd(payrollUsd)}</td>
                    <td className="py-2.5 text-right">{formatZig(payrollZig)}</td>
                    <td className="py-2.5 text-right text-slate-700">
                      {formatUsd(payrollEquivUsd)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-sans font-medium text-slate-800">Operating expenses</td>
                    <td className="py-2.5 text-right">{formatUsd(expenseUsd)}</td>
                    <td className="py-2.5 text-right">{formatZig(expenseZig)}</td>
                    <td className="py-2.5 text-right text-slate-700">
                      {formatUsd(expenseEquivUsd)}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-300 font-semibold">
                    <td className="py-3 font-sans text-navy-900">
                      {profitEquivUsd >= 0 ? 'Net Profit' : 'Net Loss'}
                    </td>
                    <td
                      className={`py-3 text-right ${
                        profitUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatUsd(profitUsd)}
                    </td>
                    <td
                      className={`py-3 text-right ${
                        profitZig >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatZig(profitZig)}
                    </td>
                    <td
                      className={`py-3 text-right ${
                        profitEquivUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatUsd(profitEquivUsd)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `$${v}`}
                  />
                  <Tooltip
                    formatter={(value) => [formatUsd(Number(value)), 'USD Equivalent']}
                    contentStyle={{
                      borderRadius: 6,
                      borderColor: '#E2E8F0',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="usdEquiv" fill="#0B1F3A" radius={[4, 4, 0, 0]} maxBarSize={64} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Alerts column */}
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-navy-900">Overdue invoices</h3>
                <span className="text-xs font-mono tabular-nums text-red-700 font-medium">
                  {overdueInvoices.length} overdue
                </span>
              </div>
              {overdueInvoices.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">No overdue invoices.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {overdueInvoices.slice(0, 5).map((inv) => {
                    const balance = round2(inv.total - inv.paidAmount);
                    return (
                      <li key={inv.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 truncate">
                            {inv.clientName}
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            {inv.docNumber} · Due {formatDateShort(inv.dueDate)}
                          </p>
                        </div>
                        <span className="text-xs font-mono tabular-nums text-red-700 font-medium shrink-0">
                          {inv.currency === 'USD' ? formatUsd(balance) : formatZig(balance)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className="mt-3 text-xs font-medium text-navy-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                Open Billing &amp; Quotes <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-navy-900">Low stock alerts</h3>
                <span className="text-xs font-mono tabular-nums text-amber-700 font-medium">
                  {lowStockItems.length} items
                </span>
              </div>
              {lowStockItems.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">All stock levels are healthy.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {lowStockItems.slice(0, 5).map((item) => (
                    <li key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 truncate">{item.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {item.sku} · Reorder at {item.reorderLevel} {item.unit}
                        </p>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-amber-700 font-medium shrink-0 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        {item.quantity} {item.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => onNavigate('expenses_stock')}
                className="mt-3 text-xs font-medium text-navy-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                Open Stock <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-Finance operational alerts */}
      {!canSeeFinance && (
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-navy-900">Low stock alerts</h2>
            <span className="text-xs font-mono tabular-nums text-amber-700 font-medium">
              {lowStockItems.length} items below reorder level
            </span>
          </div>
          {lowStockItems.length === 0 ? (
            <p className="text-sm text-slate-500">All uniforms, equipment, and rations are above reorder levels.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="py-2 font-medium">SKU</th>
                    <th className="py-2 font-medium">Item</th>
                    <th className="py-2 font-medium">Category</th>
                    <th className="py-2 font-medium text-right">On hand</th>
                    <th className="py-2 font-medium text-right">Reorder at</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lowStockItems.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 font-mono text-xs">{item.sku}</td>
                      <td className="py-2 font-medium text-slate-800">{item.name}</td>
                      <td className="py-2 text-slate-600 capitalize">{item.category}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-amber-700 font-medium">
                        {item.quantity} {item.unit}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                        {item.reorderLevel} {item.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
