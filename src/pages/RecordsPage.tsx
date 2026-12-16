import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { Printer, Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { formatDateShort, formatMoney, todayIso } from '../lib/format';
import type {
  ClientFeedback,
  DeploymentSheetEntry,
  Expense,
  GuardTransfer,
  MoneyRequest,
  OccurrenceBookEntry,
  PaymentRecord,
  RosterEntry,
  SheqEvent,
  SheqOpsLog,
  StockIssuance,
} from '../types';

type RecordKind =
  | 'deployment'
  | 'ob'
  | 'roster'
  | 'expense'
  | 'stock'
  | 'payment'
  | 'request'
  | 'transfer'
  | 'sheq';

interface UnifiedRecord {
  id: string;
  date: string;
  kind: RecordKind;
  label: string;
  title: string;
  detail: string;
  amountLabel: string;
}

export function RecordsPage() {
  const { user, settings } = useAuth();
  const [fromDate, setFromDate] = useState(todayIso());
  const [toDate, setToDate] = useState(todayIso());
  const [kindFilter, setKindFilter] = useState<'all' | RecordKind>('all');
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<UnifiedRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadRecords = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const start = fromDate <= toDate ? fromDate : toDate;
    const end = fromDate <= toDate ? toDate : fromDate;

    try {
      const merged: UnifiedRecord[] = [];

      const [
        depSnap,
        obSnap,
        rstSnap,
        expSnap,
        stkSnap,
        paySnap,
        reqSnap,
        trfSnap,
        sheqEvSnap,
        fbSnap,
        opsSnap,
      ] = await Promise.all([
        getDocs(
          query(collection(db, 'deploymentSheets'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'occurrenceBook'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'roster'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'expenses'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'stockIssuances'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'payments'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'moneyRequests'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'transfers'), where('date', '>=', start), where('date', '<=', end), limit(250))
        ),
        getDocs(
          query(collection(db, 'sheqEvents'), where('date', '>=', start), where('date', '<=', end), limit(200))
        ),
        getDocs(
          query(collection(db, 'clientFeedback'), where('date', '>=', start), where('date', '<=', end), limit(200))
        ),
        getDocs(
          query(collection(db, 'sheqOpsLogs'), where('date', '>=', start), where('date', '<=', end), limit(200))
        ),
      ]);

      depSnap.docs.forEach((d) => {
        const dep = d.data() as Omit<DeploymentSheetEntry, 'id'>;
        merged.push({
          id: `dep_${d.id}`,
          date: dep.date,
          kind: 'deployment',
          label: 'Deployment',
          title: `${dep.staffName} (${dep.employeeCode}) → ${dep.siteName}`,
          detail: `${dep.shift} shift · Controller: ${dep.controllerName}`,
          amountLabel: `${dep.hoursAssigned}h (Payroll)`,
        });
      });

      obSnap.docs.forEach((d) => {
        const ob = d.data() as Omit<OccurrenceBookEntry, 'id'>;
        merged.push({
          id: `ob_${d.id}`,
          date: ob.date,
          kind: 'ob',
          label: 'Controller OB',
          title: `${ob.entryNumber} (${ob.time}) · ${ob.siteName || 'Control Room'}`,
          detail: `${ob.description}${ob.remark ? ` · Remark: ${ob.remark}` : ''} · Signed: ${ob.controllerName}`,
          amountLabel: ob.signatureType === 'drawn' ? 'Signed' : ob.signatureTypedName || 'Signed',
        });
      });

      rstSnap.docs.forEach((d) => {
        const r = d.data() as Omit<RosterEntry, 'id'>;
        merged.push({
          id: `rst_${d.id}`,
          date: r.date,
          kind: 'roster',
          label: 'Roster',
          title: `${r.staffName} → ${r.siteName}`,
          detail: `${r.shift} shift · Driver: ${r.driverName || 'Self'} · Status: ${r.status}`,
          amountLabel:
            r.overtimeHours + r.holidayOvertimeHours > 0
              ? `${(r.overtimeHours + r.holidayOvertimeHours).toFixed(1)}h OT`
              : '—',
        });
      });

      expSnap.docs.forEach((d) => {
        const e = d.data() as Omit<Expense, 'id'>;
        merged.push({
          id: `exp_${d.id}`,
          date: e.date,
          kind: 'expense',
          label: 'Expense',
          title: `${e.category} — ${e.description}`,
          detail: `Recorded by ${e.recordedBy}${e.reference ? ` · Ref: ${e.reference}` : ''}`,
          amountLabel: formatMoney(e.amount, e.currency),
        });
      });

      stkSnap.docs.forEach((d) => {
        const s = d.data() as Omit<StockIssuance, 'id'>;
        merged.push({
          id: `stk_${d.id}`,
          date: s.date,
          kind: 'stock',
          label: 'Stock',
          title: `${s.action.toUpperCase()}: ${s.itemName}`,
          detail: `${s.staffName ? `Guard: ${s.staffName} · ` : ''}By ${s.recordedBy}${s.notes ? ` · ${s.notes}` : ''}`,
          amountLabel: `Qty ${s.quantity}`,
        });
      });

      paySnap.docs.forEach((d) => {
        const p = d.data() as Omit<PaymentRecord, 'id'>;
        merged.push({
          id: `pay_${d.id}`,
          date: p.date,
          kind: 'payment',
          label: 'Payment',
          title: `${p.invoiceNumber} · ${p.clientName}`,
          detail: `${p.method} · Rate ${p.paymentRate.toFixed(2)} · FX var. $${p.varianceUsd.toFixed(2)}`,
          amountLabel: formatMoney(p.paidAmount, p.paidCurrency),
        });
      });

      reqSnap.docs.forEach((d) => {
        const r = d.data() as Omit<MoneyRequest, 'id'>;
        merged.push({
          id: `req_${d.id}`,
          date: r.date,
          kind: 'request',
          label: 'Request',
          title: r.title,
          detail: `${r.category} · By ${r.requestedByName} · Status: ${r.status}`,
          amountLabel: formatMoney(r.amount, r.currency),
        });
      });

      trfSnap.docs.forEach((d) => {
        const t = d.data() as Omit<GuardTransfer, 'id'>;
        merged.push({
          id: `trf_${d.id}`,
          date: t.date,
          kind: 'transfer',
          label: 'Transfer',
          title: `${t.staffName}: ${t.fromLabel} → ${t.toLabel}`,
          detail: `${t.reason} · By ${t.recordedBy}`,
          amountLabel: '—',
        });
      });

      sheqEvSnap.docs.forEach((d) => {
        const ev = d.data() as Omit<SheqEvent, 'id'>;
        merged.push({
          id: `shq_${d.id}`,
          date: ev.date,
          kind: 'sheq',
          label: 'SHEQ',
          title: `${ev.title} (${ev.siteName})`,
          detail: `${ev.kind.replace('_', ' ')} · ${ev.findings}`,
          amountLabel: ev.status,
        });
      });

      fbSnap.docs.forEach((d) => {
        const fb = d.data() as Omit<ClientFeedback, 'id'>;
        merged.push({
          id: `fb_${d.id}`,
          date: fb.date,
          kind: 'sheq',
          label: 'Client Care',
          title: `${fb.clientName} (${fb.siteName})`,
          detail: `${fb.kind.replace('_', ' ')} · ${fb.summary}`,
          amountLabel: `${fb.rating}/5 · ${fb.status}`,
        });
      });

      opsSnap.docs.forEach((d) => {
        const op = d.data() as Omit<SheqOpsLog, 'id'>;
        merged.push({
          id: `sop_${d.id}`,
          date: op.date,
          kind: 'sheq',
          label: 'Audit / Fleet',
          title: `${op.title}${op.siteName ? ` · ${op.siteName}` : ''}`,
          detail: op.details,
          amountLabel:
            op.kind === 'vehicle_fuel'
              ? `${op.fuelLitres || 0} L`
              : op.status.replace('_', ' '),
        });
      });

      merged.sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label));
      setRecords(merged);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'records');
    } finally {
      setLoading(false);
    }
  }, [user, fromDate, toDate]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.detail.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q)
      );
    });
  }, [records, kindFilter, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 print-hidden">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Daily records</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Search all deployment, Controller OB, roster, expense, stock, payment, request, and transfer records by date
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
        >
          <Printer className="w-4 h-4" />
          Print report
        </button>
      </div>

      <div className="print-only mb-4 pb-3 border-b border-slate-300 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandLogo size="sm" />
          <div>
            <h1 className="text-base font-bold text-navy-900">{settings.companyName}</h1>
            <p className="text-xs text-slate-600">
              Daily Records Report · {formatDateShort(fromDate)} to {formatDateShort(toDate)}
            </p>
          </div>
        </div>
        <span className="text-xs font-mono text-slate-500">{filtered.length} records</span>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 print-hidden">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md font-mono"
            />
            <label className="text-xs text-slate-500">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md font-mono"
            />
          </div>

          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search guard, site, ref, description..."
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          {(
            [
              ['all', 'All'],
              ['deployment', 'Deployment'],
              ['ob', 'Controller OB'],
              ['roster', 'Roster'],
              ['expense', 'Expenses'],
              ['stock', 'Stock'],
              ['payment', 'Payments'],
              ['request', 'Requests'],
              ['transfer', 'Transfers'],
              ['sheq', 'SHEQ & Audits'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                kindFilter === k
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Record</th>
                <th className="px-4 py-3 font-medium text-right">Value / Qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                    Searching daily records...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    No records found between {formatDateShort(fromDate)} and{' '}
                    {formatDateShort(toDate)}.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap align-top">
                      {formatDateShort(r.date)}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-navy-900 whitespace-nowrap align-top">
                      {r.label}
                    </td>
                    <td className="px-4 py-2.5 align-top">
                      <p className="font-medium text-slate-900">{r.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{r.detail}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs text-slate-800 whitespace-nowrap align-top">
                      {r.amountLabel}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
