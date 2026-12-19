import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  db,
  doc,
  getDocs,
  handleFirestoreError,
  limit,
  OperationType,
  query,
  updateDoc,
  where,
  writeBatch,
} from '../lib/dataClient';
import {
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { PayslipTemplate } from '../components/PayslipTemplate';
import { useToast } from '../components/Toast';
import {
  currentMonthIso,
  formatMonthLabel,
  formatUsd,
  formatZig,
  getMonthEndIso,
  round2,
  todayIso,
} from '../lib/format';
import {
  buildPayrollForMonth,
  calculateStaffPayrollEntry,
  exportEMM,
  exportITC3Csv,
  exportPayrollWorkbook,
  exportTaRMS,
} from '../lib/payroll';
import { logAudit } from '../lib/audit';
import type {
  DeploymentSheetEntry,
  PayrollEntry,
  PayrollRun,
  RosterEntry,
  Site,
  StaffMember,
} from '../types';

export function PayrollPage() {
  const { user, profile, settings } = useAuth();
  const { notify } = useToast();

  const [month, setMonth] = useState(currentMonthIso());
  const [run, setRun] = useState<PayrollRun | null>(null);
  const [entries, setEntries] = useState<PayrollEntry[]>([]);
  const [staffMap, setStaffMap] = useState<Record<string, StaffMember>>({});
  const [sitesMap, setSitesMap] = useState<Record<string, Site>>({});
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [togglingNssaId, setTogglingNssaId] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'register' | 'payslips' | 'itc3'>('register');
  const [selectedSlipId, setSelectedSlipId] = useState<string>('all');
  const [slipCurrency, setSlipCurrency] = useState<'usd' | 'zig' | 'dual'>('usd');

  const loadMonth = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [runSnap, entSnap, stSnap, siSnap] = await Promise.all([
        getDocs(query(collection(db, 'payrollRuns'), where('month', '==', month), limit(5))),
        getDocs(query(collection(db, 'payrollEntries'), where('month', '==', month), limit(500))),
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      const firstRun = runSnap.docs[0];
      setRun(firstRun ? { id: firstRun.id, ...(firstRun.data() as Omit<PayrollRun, 'id'>) } : null);
      setEntries(
        entSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PayrollEntry, 'id'>) }))
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
      );
      const nextMap: Record<string, StaffMember> = {};
      for (const d of stSnap.docs) {
        nextMap[d.id] = { id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) };
      }
      setStaffMap(nextMap);
      const nextSites: Record<string, Site> = {};
      for (const d of siSnap.docs) {
        nextSites[d.id] = { id: d.id, ...(d.data() as Omit<Site, 'id'>) };
      }
      setSitesMap(nextSites);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'payrollEntries');
    } finally {
      setLoading(false);
    }
  }, [user, month]);

  useEffect(() => {
    void loadMonth();
  }, [loadMonth]);

  const handleCalculatePayroll = async () => {
    if (!user || !profile) return;
    setCalculating(true);
    try {
      const [stSnap, siSnap, rSnap, depSnap] = await Promise.all([
        getDocs(query(collection(db, 'staff'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
        getDocs(query(collection(db, 'roster'), where('month', '==', month), limit(1000))),
        getDocs(query(collection(db, 'deploymentSheets'), where('month', '==', month), limit(1000))),
      ]);
      const staffList = stSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<StaffMember, 'id'>),
      }));
      const sites = siSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }));
      const rosterEntries = rSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<RosterEntry, 'id'>),
      }));
      const deploymentSheets = depSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<DeploymentSheetEntry, 'id'>),
      }));

      const activeCount = staffList.filter((s) => s.status === 'active').length;
      if (activeCount === 0) {
        notify('No active staff found to calculate payroll.', 'error');
        return;
      }

      const result = buildPayrollForMonth({
        month,
        staffList,
        sites,
        rosterEntries,
        deploymentSheets,
        settings,
        calculatedBy: profile.displayName,
        existingEntries: entries,
      });

      const batch = writeBatch(db);
      const { id: runId, ...runData } = result.run;
      batch.set(doc(db, 'payrollRuns', runId), {
        ...runData,
        createdAt: run?.createdAt || runData.createdAt,
      });
      for (const entry of result.entries) {
        const { id: entryId, ...entryData } = entry;
        batch.set(doc(db, 'payrollEntries', entryId), entryData);
      }
      await batch.commit();

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'payroll',
        action: 'payroll_run',
        summary: `Calculated ${month} payroll for ${result.entries.length} staff. Net USD ${result.run.totalNetUsd.toFixed(2)}, Net ZiG ${result.run.totalNetZig.toFixed(2)}.`,
        targetId: runId,
      });

      notify(`Calculated payroll for ${result.entries.length} active staff.`);
      await loadMonth();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'payrollRuns');
    } finally {
      setCalculating(false);
    }
  };

  const handleFinalize = async () => {
    if (!run || !profile) return;
    try {
      await updateDoc(doc(db, 'payrollRuns', run.id), {
        status: 'finalized',
        updatedAt: new Date().toISOString(),
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'payroll',
        action: 'approve',
        summary: `Finalized ${month} payroll run.`,
        targetId: run.id,
      });
      notify(`Payroll for ${formatMonthLabel(month)} finalized.`);
      await loadMonth();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `payrollRuns/${run.id}`);
    }
  };

  const handleToggleNssa = async (entry: PayrollEntry) => {
    if (!user || !profile || !run) return;
    if (run.status === 'finalized') {
      notify('Finalized payroll runs are locked.', 'error');
      return;
    }
    const staffMember = staffMap[entry.staffId];
    if (!staffMember) {
      notify('Staff profile not found for this payroll row.', 'error');
      return;
    }

    const nextDeductNssa = entry.deductNssa === false;
    const now = new Date().toISOString();
    setTogglingNssaId(entry.id);
    try {
      await updateDoc(doc(db, 'staff', staffMember.id), {
        deductNssa: nextDeductNssa,
        updatedAt: now,
      });

      const updatedStaff: StaffMember = {
        ...staffMember,
        deductNssa: nextDeductNssa,
        updatedAt: now,
      };
      const updatedEntry = calculateStaffPayrollEntry({
        staff: updatedStaff,
        site: updatedStaff.siteId ? sitesMap[updatedStaff.siteId] : undefined,
        month: entry.month,
        overtimeHours: entry.overtimeHours,
        holidayOvertimeHours: entry.holidayOvertimeHours,
        loggedHours: entry.loggedHours,
        regularLoggedHours: entry.loggedHours,
        clockInSessions: entry.clockInSessions,
        deploymentShifts: entry.deploymentShifts,
        deploymentHours: entry.deploymentHours,
        otherDeductionsUsd: entry.otherDeductionsUsd,
        otherDeductionsZig: entry.otherDeductionsZig,
        settings,
        existingCreatedAt: entry.createdAt,
      });

      const nextEntries = entries.map((item) => (item.id === entry.id ? updatedEntry : item));
      const sum = (fn: (item: PayrollEntry) => number) =>
        round2(nextEntries.reduce((acc, item) => acc + fn(item), 0));

      const nextRunData: Omit<PayrollRun, 'id'> = {
        month: run.month,
        exchangeRate: run.exchangeRate,
        staffCount: nextEntries.length,
        totalGrossUsd: sum((item) => item.grossUsd),
        totalGrossZig: sum((item) => item.grossZig),
        totalNssaEmpUsd: sum((item) => item.nssaEmpUsd),
        totalNssaEmpZig: sum((item) => item.nssaEmpZig),
        totalPayeUsd: sum((item) => item.payeUsd),
        totalPayeZig: sum((item) => item.payeZig),
        totalAidsLevyUsd: sum((item) => item.aidsLevyUsd),
        totalAidsLevyZig: sum((item) => item.aidsLevyZig),
        totalNetUsd: sum((item) => item.netUsd),
        totalNetZig: sum((item) => item.netZig),
        status: run.status,
        calculatedBy: run.calculatedBy,
        createdAt: run.createdAt,
        updatedAt: now,
      };

      const batch = writeBatch(db);
      const { id: entryId, ...entryData } = updatedEntry;
      batch.set(doc(db, 'payrollEntries', entryId), entryData);
      batch.set(doc(db, 'payrollRuns', run.id), nextRunData);
      await batch.commit();

      setStaffMap((prev) => ({ ...prev, [updatedStaff.id]: updatedStaff }));
      setEntries(nextEntries);
      setRun({ id: run.id, ...nextRunData });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'payroll',
        action: 'update',
        summary: `${nextDeductNssa ? 'Enabled' : 'Exempted'} NSSA deduction for ${entry.fullName} (${month}).`,
        targetId: entry.id,
      });
      notify(
        nextDeductNssa
          ? `NSSA enabled for ${entry.fullName}.`
          : `NSSA exempted for ${entry.fullName}.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `payrollEntries/${entry.id}`);
    } finally {
      setTogglingNssaId(null);
    }
  };

  const slipsToRender =
    selectedSlipId === 'all' ? entries : entries.filter((e) => e.id === selectedSlipId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print-hidden">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">Payroll</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {formatMonthLabel(month)} · NSSA {settings.nssaEmployeeRate}%, ZIMRA PAYE &amp;{' '}
            {settings.aidsLevyRate}% AIDS levy in USD &amp; ZiG
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Payroll month"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
          />
          <button
            type="button"
            onClick={() => void handleCalculatePayroll()}
            disabled={calculating}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md whitespace-nowrap cursor-pointer"
          >
            <Calculator className="w-4 h-4" />
            {calculating
              ? 'Calculating...'
              : run
              ? 'Recalculate payroll'
              : 'Calculate payroll'}
          </button>
          {run && run.status === 'draft' && (
            <button
              type="button"
              onClick={() => void handleFinalize()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-md whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Finalize
            </button>
          )}
        </div>
      </div>

      {/* Summary strip */}
      {run && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 print-hidden">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">Total gross</p>
            <p className="text-lg font-bold font-mono tabular-nums text-navy-900 mt-1">
              {formatUsd(run.totalGrossUsd)}
            </p>
            <p className="text-xs font-mono tabular-nums text-slate-500">
              {formatZig(run.totalGrossZig)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">NSSA (employee)</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatUsd(run.totalNssaEmpUsd)}
            </p>
            <p className="text-xs font-mono tabular-nums text-slate-500">
              {formatZig(run.totalNssaEmpZig)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">PAYE (ZIMRA)</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatUsd(run.totalPayeUsd)}
            </p>
            <p className="text-xs font-mono tabular-nums text-slate-500">
              {formatZig(run.totalPayeZig)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">AIDS levy (3%)</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatUsd(run.totalAidsLevyUsd)}
            </p>
            <p className="text-xs font-mono tabular-nums text-slate-500">
              {formatZig(run.totalAidsLevyZig)}
            </p>
          </div>
          <div className="col-span-2 lg:col-span-1 bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">
              Total net ·{' '}
              <span
                className={
                  run.status === 'finalized' ? 'text-emerald-700 font-medium' : 'text-amber-700'
                }
              >
                {run.status}
              </span>
            </p>
            <p className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
              {formatUsd(run.totalNetUsd)}
            </p>
            <p className="text-xs font-mono tabular-nums text-emerald-700">
              {formatZig(run.totalNetZig)}
            </p>
          </div>
        </div>
      )}

      {/* Statutory & Workbook Exports + View Tabs */}
      {entries.length > 0 && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 print-hidden">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
            {(
              [
                ['register', 'Payroll register'],
                ['payslips', 'Payslips'],
                ['itc3', 'ITC3 certificates'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setViewMode(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === k
                    ? 'bg-white text-navy-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                exportTaRMS(month, entries, settings);
                notify('Downloaded ZIMRA TaRMS CSV.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              TaRMS CSV
            </button>
            <button
              type="button"
              onClick={() => {
                exportEMM(month, entries, settings);
                notify('Downloaded NSSA EMM (P4) CSV.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              NSSA EMM CSV
            </button>
            <button
              type="button"
              onClick={() => {
                exportITC3Csv(month, entries, settings);
                notify('Downloaded ITC3 summary CSV.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              ITC3 CSV
            </button>
            {run && (
              <button
                type="button"
                onClick={() => {
                  exportPayrollWorkbook(month, run, entries, settings);
                  notify('Downloaded full Excel payroll workbook (.xlsx).');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel workbook
              </button>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-400">
          Loading payroll...
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <p className="text-sm font-medium text-slate-800">
            No payroll calculated for {formatMonthLabel(month)} yet.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Click &ldquo;Calculate payroll&rdquo; to compute basic pay (personal or site rate),
            deployment sheet hours, roster overtime, NSSA, PAYE, and the 3% AIDS levy in both USD
            and ZiG.
          </p>
        </div>
      ) : viewMode === 'register' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                  <th className="px-3 py-3 font-medium">Employee</th>
                  <th className="px-3 py-3 font-medium">Site / Pay</th>
                  <th className="px-3 py-3 font-medium text-center print-hidden">Deduct NSSA</th>
                  <th className="px-3 py-3 font-medium text-right">Shifts / Hrs</th>
                  <th className="px-3 py-3 font-medium text-right">OT hrs</th>
                  <th className="px-3 py-3 font-medium text-right">Gross USD</th>
                  <th className="px-3 py-3 font-medium text-right">NSSA USD</th>
                  <th className="px-3 py-3 font-medium text-right">PAYE USD</th>
                  <th className="px-3 py-3 font-medium text-right">AIDS USD</th>
                  <th className="px-3 py-3 font-medium text-right">Net USD</th>
                  <th className="px-3 py-3 font-medium text-right">Gross ZiG</th>
                  <th className="px-3 py-3 font-medium text-right">Tax+NSSA ZiG</th>
                  <th className="px-3 py-3 font-medium text-right">Net ZiG</th>
                  <th className="px-3 py-3 font-medium text-right print-hidden">Slip</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {entries.map((e) => {
                  const totalDedZig = round2(e.nssaEmpZig + e.payeZig + e.aidsLevyZig);
                  return (
                    <tr key={e.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 font-sans">
                        <p className="font-medium text-slate-900">{e.fullName}</p>
                        <p className="text-[11px] font-mono text-slate-500">{e.employeeCode}</p>
                      </td>
                      <td className="px-3 py-2.5 font-sans text-slate-600">
                        <p>{e.siteName}</p>
                        <p className="text-[11px] text-slate-400">
                          {e.paySource === 'site' ? 'Site rate' : 'Personal'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-center font-sans print-hidden">
                        <label
                          className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                            run?.status === 'finalized'
                              ? 'opacity-60 cursor-not-allowed'
                              : 'cursor-pointer'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={e.deductNssa !== false}
                            disabled={run?.status === 'finalized' || togglingNssaId === e.id}
                            onChange={() => void handleToggleNssa(e)}
                            aria-label={`Deduct NSSA for ${e.fullName}`}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-navy-900 focus:ring-navy-900/20"
                          />
                          <span
                            className={
                              e.deductNssa === false ? 'text-amber-700' : 'text-slate-700'
                            }
                          >
                            {e.deductNssa === false ? 'Exempt' : 'Yes'}
                          </span>
                        </label>
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700">
                        {e.loggedHours && e.loggedHours > 0 ? (
                          <span>
                            {e.loggedHours.toFixed(1)}h
                            {e.clockInSessions ? (
                              <span className="block text-[10px] text-slate-400 font-sans">
                                {e.clockInSessions} shift{e.clockInSessions === 1 ? '' : 's'}
                                {e.deploymentShifts
                                  ? ` · ${e.deploymentShifts} dep.`
                                  : ''}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {(e.overtimeHours + e.holidayOvertimeHours).toFixed(1)}
                      </td>
                      <td className="px-3 py-2.5 text-right">{formatUsd(e.grossUsd)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-600">
                        {e.deductNssa === false ? (
                          <span className="font-sans text-[11px] text-amber-700">Exempt</span>
                        ) : (
                          formatUsd(e.nssaEmpUsd)
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-600">
                        {formatUsd(e.payeUsd)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-600">
                        {formatUsd(e.aidsLevyUsd)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-navy-900">
                        {formatUsd(e.netUsd)}
                      </td>
                      <td className="px-3 py-2.5 text-right">{formatZig(e.grossZig)}</td>
                      <td className="px-3 py-2.5 text-right text-slate-600">
                        {formatZig(totalDedZig)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-navy-900">
                        {formatZig(e.netZig)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans print-hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSlipId(e.id);
                            setViewMode('payslips');
                          }}
                          className="text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewMode === 'payslips' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 print-hidden">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedSlipId}
                onChange={(e) => setSelectedSlipId(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All staff payslips ({entries.length})</option>
                {entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.employeeCode} · {e.fullName}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                {(
                  [
                    ['usd', 'USD'],
                    ['zig', 'ZiG'],
                    ['dual', 'USD + ZiG'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setSlipCurrency(mode)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      slipCurrency === mode
                        ? 'bg-white text-navy-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Print payslip(s)
            </button>
          </div>

          <div className="space-y-6">
            {slipsToRender.map((e, idx) => {
              const payDateIso = getMonthEndIso(e.month);
              const linkedStaff = staffMap[e.staffId];
              const showUsd = slipCurrency === 'usd' || slipCurrency === 'dual';
              const showZig =
                slipCurrency === 'zig' || (slipCurrency === 'dual' && e.grossZig > 0);
              return (
                <div
                  key={e.id}
                  className={`space-y-4 ${
                    idx < slipsToRender.length - 1 ? 'print-break-after' : ''
                  }`}
                >
                  {showUsd && (
                    <PayslipTemplate
                      entry={e}
                      staff={linkedStaff}
                      settings={settings}
                      currency="USD"
                      payDateIso={payDateIso}
                    />
                  )}
                  {showZig && (
                    <PayslipTemplate
                      entry={e}
                      staff={linkedStaff}
                      settings={settings}
                      currency="ZiG"
                      payDateIso={payDateIso}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end print-hidden">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Print ITC3 report
            </button>
          </div>
          <div className="bg-white border border-slate-300 rounded-lg p-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4 mb-4">
              <div className="flex items-center gap-3">
                <BrandLogo size="sm" />
                <div>
                  <h2 className="text-base font-bold text-navy-900">
                    ZIMRA ITC3 — Employee Tax Deduction Summary
                  </h2>
                  <p className="text-xs text-slate-600">
                    {settings.companyName} · TIN: {settings.tinNumber} · Period:{' '}
                    {formatMonthLabel(month)}
                  </p>
                </div>
              </div>
              <p className="text-xs font-mono text-slate-500">Generated {todayIso()}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-left font-sans text-slate-500">
                    <th className="py-2">EC No</th>
                    <th className="py-2">Employee</th>
                    <th className="py-2">National ID</th>
                    <th className="py-2">TIN</th>
                    <th className="py-2 text-right">Taxable USD</th>
                    <th className="py-2 text-right">PAYE USD</th>
                    <th className="py-2 text-right">AIDS USD</th>
                    <th className="py-2 text-right">Taxable ZiG</th>
                    <th className="py-2 text-right">PAYE ZiG</th>
                    <th className="py-2 text-right">AIDS ZiG</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entries.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2">{e.employeeCode}</td>
                      <td className="py-2 font-sans font-medium text-slate-900">{e.fullName}</td>
                      <td className="py-2">{e.nationalId || '—'}</td>
                      <td className="py-2">{e.tinNumber || '—'}</td>
                      <td className="py-2 text-right">{formatUsd(e.taxableUsd)}</td>
                      <td className="py-2 text-right">{formatUsd(e.payeUsd)}</td>
                      <td className="py-2 text-right">{formatUsd(e.aidsLevyUsd)}</td>
                      <td className="py-2 text-right">{formatZig(e.taxableZig)}</td>
                      <td className="py-2 text-right">{formatZig(e.payeZig)}</td>
                      <td className="py-2 text-right">{formatZig(e.aidsLevyZig)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
