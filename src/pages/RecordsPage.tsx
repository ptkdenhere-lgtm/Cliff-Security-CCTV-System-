import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Printer, Search } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { formatDateShort, formatMoney, todayIso } from '../lib/format';
import { formatDistance } from '../lib/geo';
import type {
  Expense,
  GuardTransfer,
  MoneyRequest,
  PaymentRecord,
  RosterEntry,
  StockIssuance,
  TimeLog,
} from '../types';

type RecordKind = 'attendance' | 'roster' | 'expense' | 'stock' | 'payment' | 'request' | 'transfer';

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
  const { user, effectiveRole, settings } = useAuth();
  const isGuard = effectiveRole === 'guard';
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

      const pushTimeLog = (id: string, log: Omit<TimeLog, 'id'>) => {
        const distLabel =
          log.geofenceStatus === 'no_site_gps'
            ? 'No site GPS'
            : `${formatDistance(log.clockInDistanceM)} (${log.geofenceStatus})`;
        merged.push({
          id: `tl_${id}`,
          date: log.date,
          kind: 'attendance',
          label: 'GPS Clock-In',
          title: `${log.staffName} (${log.employeeCode}) · ${log.siteName}`,
          detail: `${log.shift} shift · ${distLabel} · Status: ${log.status}`,
          amountLabel:
            log.status === 'active'
              ? 'On duty'
              : `${log.hoursWorked.toFixed(2)}h${
                  log.overtimeHours + log.holidayOvertimeHours > 0
                    ? ` (${(log.overtimeHours + log.holidayOvertimeHours).toFixed(1)}h OT)`
                    : ''
                }`,
        });
      };

      if (isGuard) {
        const tlSnap = await getDocs(
          query(collection(db, 'timeLogs'), where('userUid', '==', user.uid), limit(250))
        );
        tlSnap.docs.forEach((d) => {
          const log = d.data() as Omit<TimeLog, 'id'>;
          if (log.date >= start && log.date <= end) {
            pushTimeLog(d.id, log);
          }
        });
        merged.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
        setRecords(merged);
        return;
      }

      const [tlSnap, rstSnap, expSnap, stkSnap, paySnap, reqSnap, trfSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'timeLogs'), where('date', '>=', start), where('date', '<=', end), limit(250))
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
      ]);

      tlSnap.docs.forEach((d) => {
        pushTimeLog(d.id, d.data() as Omit<TimeLog, 'id'>);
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

      merged.sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label));
      setRecords(merged);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'records');
    } finally {
      setLoading(false);
    }
  }, [user, isGuard, fromDate, toDate]);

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
            {isGuard
              ? 'Search your personal GPS clock-in and shift attendance history by date'
              : 'Search all GPS attendance, roster, expense, stock, payment, request, and transfer records by date'}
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

        {!isGuard && (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
            {(
              [
                ['all', 'All'],
                ['attendance', 'GPS Clock-In'],
                ['roster', 'Roster'],
                ['expense', 'Expenses'],
                ['stock', 'Stock'],
                ['payment', 'Payments'],
                ['request', 'Requests'],
                ['transfer', 'Transfers'],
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
        )}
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
