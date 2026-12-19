import * as XLSX from 'xlsx';
import type {
  CompanySettings,
  DeploymentSheetEntry,
  PayrollEntry,
  PayrollRun,
  RosterEntry,
  Site,
  StaffMember,
} from '../types';
import { downloadTextFile, round2 } from './format';

/**
 * Zimbabwe ZIMRA Monthly USD PAYE Progressive Tax Table
 * Bands:
 *  0 - 100      : 0%  (deduct 0)
 *  100.01 - 300 : 20% (deduct 20)
 *  300.01 - 1000: 25% (deduct 35)
 *  1000.01- 2000: 30% (deduct 85)
 *  2000.01- 3000: 35% (deduct 185)
 *  3000.01+     : 40% (deduct 335)
 */
export function calculatePayeUsd(taxableUsd: number): number {
  if (taxableUsd <= 100) return 0;
  if (taxableUsd <= 300) return round2(taxableUsd * 0.2 - 20);
  if (taxableUsd <= 1000) return round2(taxableUsd * 0.25 - 35);
  if (taxableUsd <= 2000) return round2(taxableUsd * 0.3 - 85);
  if (taxableUsd <= 3000) return round2(taxableUsd * 0.35 - 185);
  return round2(taxableUsd * 0.4 - 335);
}

/**
 * Zimbabwe ZIMRA Monthly ZiG PAYE Table (scaled from USD table using current ZiG/USD rate)
 */
export function calculatePayeZig(taxableZig: number, exchangeRate: number): number {
  const rate = exchangeRate > 0 ? exchangeRate : 26.5;
  const equivUsd = taxableZig / rate;
  return round2(calculatePayeUsd(equivUsd) * rate);
}

export function calculateStaffPayrollEntry(params: {
  staff: StaffMember;
  site?: Site;
  month: string;
  overtimeHours: number;
  holidayOvertimeHours: number;
  loggedHours?: number;
  regularLoggedHours?: number;
  clockInSessions?: number;
  deploymentShifts?: number;
  deploymentHours?: number;
  otherDeductionsUsd?: number;
  otherDeductionsZig?: number;
  settings: CompanySettings;
  existingCreatedAt?: string;
}): PayrollEntry {
  const {
    staff,
    site,
    month,
    overtimeHours,
    holidayOvertimeHours,
    loggedHours = 0,
    regularLoggedHours = 0,
    clockInSessions = 0,
    deploymentShifts = 0,
    deploymentHours = 0,
    otherDeductionsUsd = 0,
    otherDeductionsZig = 0,
    settings,
    existingCreatedAt,
  } = params;

  const useSiteRate = staff.payMode === 'site' && site;
  const fullBasicUsd = round2(useSiteRate ? site.guardRateUsd : staff.baseUsd);
  const fullBasicZig = round2(useSiteRate ? site.guardRateZig : staff.baseZig);
  const allowanceUsd = round2(staff.allowanceUsd ?? 0);
  const allowanceZig = round2(staff.allowanceZig ?? 0);

  const stdHours = settings.standardHoursPerMonth > 0 ? settings.standardHoursPerMonth : 208;
  const hourlyUsd = fullBasicUsd / stdHours;
  const hourlyZig = fullBasicZig / stdHours;

  const shouldProrate = Boolean(settings.proratePayrollByHours && clockInSessions > 0);
  const prorationRatio = shouldProrate ? Math.min(1, Math.max(0, regularLoggedHours / stdHours)) : 1;
  const basicUsd = shouldProrate ? round2(fullBasicUsd * prorationRatio) : fullBasicUsd;
  const basicZig = shouldProrate ? round2(fullBasicZig * prorationRatio) : fullBasicZig;

  const overtimeUsd = round2(
    overtimeHours * hourlyUsd * settings.overtimeMultiplier +
      holidayOvertimeHours * hourlyUsd * settings.holidayOvertimeMultiplier
  );
  const overtimeZig = round2(
    overtimeHours * hourlyZig * settings.overtimeMultiplier +
      holidayOvertimeHours * hourlyZig * settings.holidayOvertimeMultiplier
  );

  const grossUsd = round2(basicUsd + overtimeUsd + allowanceUsd);
  const grossZig = round2(basicZig + overtimeZig + allowanceZig);

  const deductNssa = staff.deductNssa !== false;

  // NSSA capped at monthly insurable ceilings (skipped when employee is NSSA-exempt)
  const insurableUsd = deductNssa ? Math.min(grossUsd, settings.nssaCeilingUsd) : 0;
  const insurableZig = deductNssa ? Math.min(grossZig, settings.nssaCeilingZig) : 0;

  const nssaEmpUsd = deductNssa ? round2(insurableUsd * (settings.nssaEmployeeRate / 100)) : 0;
  const nssaEmprUsd = deductNssa ? round2(insurableUsd * (settings.nssaEmployerRate / 100)) : 0;
  const nssaEmpZig = deductNssa ? round2(insurableZig * (settings.nssaEmployeeRate / 100)) : 0;
  const nssaEmprZig = deductNssa ? round2(insurableZig * (settings.nssaEmployerRate / 100)) : 0;

  const necEmpRate = settings.necEmployeeRate ?? 0.45;
  const necEmprRate = settings.necEmployerRate ?? 0.45;
  const necEmpUsd = round2(grossUsd * (necEmpRate / 100));
  const necEmprUsd = round2(grossUsd * (necEmprRate / 100));
  const necEmpZig = round2(grossZig * (necEmpRate / 100));
  const necEmprZig = round2(grossZig * (necEmprRate / 100));

  const taxableUsd = round2(Math.max(0, grossUsd - nssaEmpUsd - necEmpUsd));
  const taxableZig = round2(Math.max(0, grossZig - nssaEmpZig - necEmpZig));

  const payeUsd = calculatePayeUsd(taxableUsd);
  const payeZig = calculatePayeZig(taxableZig, settings.exchangeRate);

  const aidsLevyUsd = round2(payeUsd * (settings.aidsLevyRate / 100));
  const aidsLevyZig = round2(payeZig * (settings.aidsLevyRate / 100));

  const netUsd = round2(
    Math.max(0, grossUsd - nssaEmpUsd - necEmpUsd - payeUsd - aidsLevyUsd - otherDeductionsUsd)
  );
  const netZig = round2(
    Math.max(0, grossZig - nssaEmpZig - necEmpZig - payeZig - aidsLevyZig - otherDeductionsZig)
  );

  const now = new Date().toISOString();
  const defaultTitle =
    staff.staffType === 'guard'
      ? 'Security Guard'
      : staff.staffType === 'driver'
      ? 'Driver'
      : 'Manager';
  const defaultGrade =
    staff.staffType === 'manager'
      ? 'Grade 3A'
      : staff.staffType === 'driver'
      ? 'Grade 2A'
      : 'Grade 1A';

  return {
    id: `${month}_${staff.id}`.replace(/[^a-zA-Z0-9_-]/g, ''),
    month,
    staffId: staff.id,
    employeeCode: staff.employeeCode,
    fullName: staff.fullName,
    nationalId: staff.nationalId || '',
    nssaNumber: staff.nssaNumber || '',
    deductNssa,
    tinNumber: staff.tinNumber || '',
    staffType: staff.staffType,
    siteName: staff.deployment === 'fixed' ? (site?.siteName || staff.siteName || 'Fixed Site') : 'Harare Pool',
    paySource: useSiteRate ? 'site' : 'personal',
    loggedHours: round2(loggedHours),
    clockInSessions,
    deploymentShifts,
    deploymentHours: round2(deploymentHours),
    overtimeHours: round2(overtimeHours),
    holidayOvertimeHours: round2(holidayOvertimeHours),
    basicUsd,
    overtimeUsd,
    allowanceUsd,
    grossUsd,
    nssaEmpUsd,
    nssaEmprUsd,
    taxableUsd,
    payeUsd,
    aidsLevyUsd,
    otherDeductionsUsd: round2(otherDeductionsUsd),
    netUsd,
    basicZig,
    overtimeZig,
    allowanceZig,
    grossZig,
    nssaEmpZig,
    nssaEmprZig,
    taxableZig,
    payeZig,
    aidsLevyZig,
    otherDeductionsZig: round2(otherDeductionsZig),
    netZig,
    bankDetails: staff.bankDetails || '',
    dateOfBirth: staff.dateOfBirth || '',
    jobTitle: staff.jobTitle || defaultTitle,
    employmentStatus: staff.employmentStatus || 'Contract',
    startDate: staff.startDate || '',
    contractEndDate: staff.contractEndDate || '',
    department: staff.department || 'Operations',
    grade: staff.grade || defaultGrade,
    leaveDue: staff.leaveDue ?? 2.5,
    leaveTaken: staff.leaveTaken ?? 0,
    hourlyRateUsd: round2(hourlyUsd),
    hourlyRateZig: round2(hourlyZig),
    shortTimeUsd: 0,
    shortTimeZig: 0,
    necEmpUsd,
    necEmprUsd,
    necEmpZig,
    necEmprZig,
    createdAt: existingCreatedAt || now,
    updatedAt: now,
  };
}

export function buildPayrollForMonth(params: {
  month: string;
  staffList: StaffMember[];
  sites: Site[];
  rosterEntries: RosterEntry[];
  deploymentSheets?: DeploymentSheetEntry[];
  settings: CompanySettings;
  calculatedBy: string;
  existingEntries?: PayrollEntry[];
}): { run: PayrollRun; entries: PayrollEntry[] } {
  const {
    month,
    staffList,
    sites,
    rosterEntries,
    deploymentSheets = [],
    settings,
    calculatedBy,
    existingEntries = [],
  } = params;
  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const existingMap = new Map(existingEntries.map((e) => [e.staffId, e]));

  // Sum overtime hours from daily roster entries for this month
  const otMap = new Map<string, { normal: number; holiday: number }>();
  for (const r of rosterEntries) {
    if (r.month !== month) continue;
    const prev = otMap.get(r.staffId) || { normal: 0, holiday: 0 };
    prev.normal += Number(r.overtimeHours || 0);
    prev.holiday += Number(r.holidayOvertimeHours || 0);
    otMap.set(r.staffId, prev);
  }

  // Sum Deployment Sheet shifts & hours assigned by Controllers for this month
  const depMap = new Map<
    string,
    {
      shifts: number;
      assignedHours: number;
      normalOt: number;
      holidayOt: number;
    }
  >();
  for (const d of deploymentSheets) {
    if (d.month !== month) continue;
    if (!d.staffId) continue;
    const defaultShiftHrs =
      d.shift === 'double'
        ? (settings.standardShiftHours || 12) * 2
        : settings.standardShiftHours || 12;
    const assignedHrs = Number(d.hoursAssigned || defaultShiftHrs);
    const prev = depMap.get(d.staffId) || {
      shifts: 0,
      assignedHours: 0,
      normalOt: 0,
      holidayOt: 0,
    };
    prev.shifts += 1;
    prev.assignedHours += assignedHrs;
    prev.normalOt += Number(d.overtimeHours || 0);
    prev.holidayOt += Number(d.holidayOvertimeHours || 0);
    depMap.set(d.staffId, prev);
  }

  const activeStaff = staffList.filter((s) => s.status === 'active');
  const entries = activeStaff.map((staff) => {
    const ot = otMap.get(staff.id) || { normal: 0, holiday: 0 };
    const dep = depMap.get(staff.id) || {
      shifts: 0,
      assignedHours: 0,
      normalOt: 0,
      holidayOt: 0,
    };
    const existing = existingMap.get(staff.id);
    return calculateStaffPayrollEntry({
      staff,
      site: staff.siteId ? siteMap.get(staff.siteId) : undefined,
      month,
      overtimeHours: ot.normal + dep.normalOt,
      holidayOvertimeHours: ot.holiday + dep.holidayOt,
      loggedHours: dep.assignedHours,
      regularLoggedHours: dep.assignedHours,
      clockInSessions: dep.shifts,
      deploymentShifts: dep.shifts,
      deploymentHours: dep.assignedHours,
      otherDeductionsUsd: existing?.otherDeductionsUsd ?? 0,
      otherDeductionsZig: existing?.otherDeductionsZig ?? 0,
      settings,
      existingCreatedAt: existing?.createdAt,
    });
  });

  const sum = (fn: (e: PayrollEntry) => number) => round2(entries.reduce((acc, e) => acc + fn(e), 0));
  const now = new Date().toISOString();

  const run: PayrollRun = {
    id: `run_${month}`.replace(/[^a-zA-Z0-9_-]/g, ''),
    month,
    exchangeRate: settings.exchangeRate,
    staffCount: entries.length,
    totalGrossUsd: sum((e) => e.grossUsd),
    totalGrossZig: sum((e) => e.grossZig),
    totalNssaEmpUsd: sum((e) => e.nssaEmpUsd),
    totalNssaEmpZig: sum((e) => e.nssaEmpZig),
    totalPayeUsd: sum((e) => e.payeUsd),
    totalPayeZig: sum((e) => e.payeZig),
    totalAidsLevyUsd: sum((e) => e.aidsLevyUsd),
    totalAidsLevyZig: sum((e) => e.aidsLevyZig),
    totalNetUsd: sum((e) => e.netUsd),
    totalNetZig: sum((e) => e.netZig),
    status: 'draft',
    calculatedBy,
    createdAt: now,
    updatedAt: now,
  };

  return { run, entries };
}

function csvEscape(v: string | number | undefined): string {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** ZIMRA TaRMS PAYE & AIDS Levy Return CSV */
export function exportTaRMS(month: string, entries: PayrollEntry[], settings: CompanySettings) {
  const headers = [
    'Employer TIN',
    'Tax Period',
    'Employee Code',
    'Employee Name',
    'National ID',
    'Employee TIN',
    'Gross USD',
    'NSSA Deduction USD',
    'Taxable Income USD',
    'PAYE USD',
    'AIDS Levy USD (3%)',
    'Total Tax USD',
    'Gross ZiG',
    'NSSA Deduction ZiG',
    'Taxable Income ZiG',
    'PAYE ZiG',
    'AIDS Levy ZiG (3%)',
    'Total Tax ZiG',
  ];
  const rows = entries.map((e) => [
    settings.tinNumber,
    month,
    e.employeeCode,
    e.fullName,
    e.nationalId || '',
    e.tinNumber || '',
    e.grossUsd.toFixed(2),
    e.nssaEmpUsd.toFixed(2),
    e.taxableUsd.toFixed(2),
    e.payeUsd.toFixed(2),
    e.aidsLevyUsd.toFixed(2),
    round2(e.payeUsd + e.aidsLevyUsd).toFixed(2),
    e.grossZig.toFixed(2),
    e.nssaEmpZig.toFixed(2),
    e.taxableZig.toFixed(2),
    e.payeZig.toFixed(2),
    e.aidsLevyZig.toFixed(2),
    round2(e.payeZig + e.aidsLevyZig).toFixed(2),
  ]);
  const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
  downloadTextFile(`CliffSecurity_TaRMS_${month}.csv`, csv);
}

/** NSSA EMM (P4 Employer Monthly Return) CSV */
export function exportEMM(month: string, entries: PayrollEntry[], settings: CompanySettings) {
  const headers = [
    'SSR Number',
    'Period',
    'Employee Code',
    'NSSA Social Security No',
    'National ID',
    'Full Name',
    'Insurable Earnings USD',
    'Employee NSSA USD',
    'Employer NSSA USD',
    'Total NSSA USD',
    'Insurable Earnings ZiG',
    'Employee NSSA ZiG',
    'Employer NSSA ZiG',
    'Total NSSA ZiG',
  ];
  const rows = entries.map((e) => {
    const isExempt = e.deductNssa === false;
    return [
      settings.nssaSsrNumber,
      month,
      e.employeeCode,
      e.nssaNumber || '',
      e.nationalId || '',
      e.fullName,
      (isExempt ? 0 : Math.min(e.grossUsd, settings.nssaCeilingUsd)).toFixed(2),
      e.nssaEmpUsd.toFixed(2),
      e.nssaEmprUsd.toFixed(2),
      round2(e.nssaEmpUsd + e.nssaEmprUsd).toFixed(2),
      (isExempt ? 0 : Math.min(e.grossZig, settings.nssaCeilingZig)).toFixed(2),
      e.nssaEmpZig.toFixed(2),
      e.nssaEmprZig.toFixed(2),
      round2(e.nssaEmpZig + e.nssaEmprZig).toFixed(2),
    ];
  });
  const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
  downloadTextFile(`CliffSecurity_NSSA_EMM_${month}.csv`, csv);
}

/** ZIMRA ITC3 Summary CSV */
export function exportITC3Csv(month: string, entries: PayrollEntry[], settings: CompanySettings) {
  const headers = [
    'Employer Name',
    'Employer TIN',
    'Period',
    'EC Number',
    'Employee Name',
    'National ID',
    'Employee TIN',
    'Basic USD',
    'Overtime USD',
    'Allowances USD',
    'Gross USD',
    'NSSA USD',
    'PAYE USD',
    'AIDS Levy USD',
    'Net USD',
    'Gross ZiG',
    'NSSA ZiG',
    'PAYE ZiG',
    'AIDS Levy ZiG',
    'Net ZiG',
  ];
  const rows = entries.map((e) => [
    settings.companyName,
    settings.tinNumber,
    month,
    e.employeeCode,
    e.fullName,
    e.nationalId || '',
    e.tinNumber || '',
    e.basicUsd.toFixed(2),
    e.overtimeUsd.toFixed(2),
    e.allowanceUsd.toFixed(2),
    e.grossUsd.toFixed(2),
    e.nssaEmpUsd.toFixed(2),
    e.payeUsd.toFixed(2),
    e.aidsLevyUsd.toFixed(2),
    e.netUsd.toFixed(2),
    e.grossZig.toFixed(2),
    e.nssaEmpZig.toFixed(2),
    e.payeZig.toFixed(2),
    e.aidsLevyZig.toFixed(2),
    e.netZig.toFixed(2),
  ]);
  const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
  downloadTextFile(`CliffSecurity_ITC3_${month}.csv`, csv);
}

/** Complete multi-sheet Excel Workbook (.xlsx) */
export function exportPayrollWorkbook(
  month: string,
  run: PayrollRun,
  entries: PayrollEntry[],
  settings: CompanySettings
) {
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    ['Company', settings.companyName],
    ['TIN', settings.tinNumber],
    ['NSSA SSR No', settings.nssaSsrNumber],
    ['Payroll Period', month],
    ['Exchange Rate (ZiG/USD)', run.exchangeRate],
    ['Staff Paid', run.staffCount],
    ['Status', run.status],
    ['Calculated By', run.calculatedBy],
    [],
    ['Metric', 'USD', 'ZiG'],
    ['Total Gross Pay', run.totalGrossUsd, run.totalGrossZig],
    ['Total NSSA (Employee)', run.totalNssaEmpUsd, run.totalNssaEmpZig],
    ['Total PAYE', run.totalPayeUsd, run.totalPayeZig],
    ['Total AIDS Levy (3%)', run.totalAidsLevyUsd, run.totalAidsLevyZig],
    ['Total Net Pay', run.totalNetUsd, run.totalNetZig],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  const usdSheet = entries.map((e) => ({
    'EC No': e.employeeCode,
    'Full Name': e.fullName,
    Role: e.staffType || '',
    Site: e.siteName || '',
    'Pay Source': e.paySource,
    'Deploy Shifts': e.deploymentShifts ?? 0,
    'Deploy Hrs': e.deploymentHours ?? 0,
    'OT Hrs': e.overtimeHours,
    'Hol OT Hrs': e.holidayOvertimeHours,
    'Basic USD': e.basicUsd,
    'Overtime USD': e.overtimeUsd,
    'Allowance USD': e.allowanceUsd,
    'Gross USD': e.grossUsd,
    'NSSA Emp USD': e.nssaEmpUsd,
    'NSSA Empr USD': e.nssaEmprUsd,
    'Taxable USD': e.taxableUsd,
    'PAYE USD': e.payeUsd,
    'AIDS Levy USD': e.aidsLevyUsd,
    'Other Ded USD': e.otherDeductionsUsd,
    'Net USD': e.netUsd,
    'Bank / EcoCash': e.bankDetails || '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(usdSheet), 'Payroll USD');

  const zigSheet = entries.map((e) => ({
    'EC No': e.employeeCode,
    'Full Name': e.fullName,
    Role: e.staffType || '',
    Site: e.siteName || '',
    'Pay Source': e.paySource,
    'Basic ZiG': e.basicZig,
    'Overtime ZiG': e.overtimeZig,
    'Allowance ZiG': e.allowanceZig,
    'Gross ZiG': e.grossZig,
    'NSSA Emp ZiG': e.nssaEmpZig,
    'NSSA Empr ZiG': e.nssaEmprZig,
    'Taxable ZiG': e.taxableZig,
    'PAYE ZiG': e.payeZig,
    'AIDS Levy ZiG': e.aidsLevyZig,
    'Other Ded ZiG': e.otherDeductionsZig,
    'Net ZiG': e.netZig,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(zigSheet), 'Payroll ZiG');

  const tarmsSheet = entries.map((e) => ({
    'Employer TIN': settings.tinNumber,
    Period: month,
    'EC No': e.employeeCode,
    Name: e.fullName,
    'National ID': e.nationalId || '',
    'Employee TIN': e.tinNumber || '',
    'Taxable USD': e.taxableUsd,
    'PAYE USD': e.payeUsd,
    'AIDS Levy USD': e.aidsLevyUsd,
    'Taxable ZiG': e.taxableZig,
    'PAYE ZiG': e.payeZig,
    'AIDS Levy ZiG': e.aidsLevyZig,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tarmsSheet), 'TaRMS');

  const emmSheet = entries.map((e) => {
    const isExempt = e.deductNssa === false;
    return {
      'SSR No': settings.nssaSsrNumber,
      Period: month,
      'NSSA No': e.nssaNumber || '',
      'National ID': e.nationalId || '',
      Name: e.fullName,
      'Insurable USD': isExempt ? 0 : Math.min(e.grossUsd, settings.nssaCeilingUsd),
      'Emp USD': e.nssaEmpUsd,
      'Empr USD': e.nssaEmprUsd,
      'Total USD': round2(e.nssaEmpUsd + e.nssaEmprUsd),
      'Insurable ZiG': isExempt ? 0 : Math.min(e.grossZig, settings.nssaCeilingZig),
      'Emp ZiG': e.nssaEmpZig,
      'Empr ZiG': e.nssaEmprZig,
      'Total ZiG': round2(e.nssaEmpZig + e.nssaEmprZig),
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(emmSheet), 'NSSA EMM');

  const itc3Sheet = entries.map((e) => ({
    Period: month,
    'EC No': e.employeeCode,
    Name: e.fullName,
    'National ID': e.nationalId || '',
    TIN: e.tinNumber || '',
    'Gross USD': e.grossUsd,
    'NSSA USD': e.nssaEmpUsd,
    'PAYE USD': e.payeUsd,
    'AIDS Levy USD': e.aidsLevyUsd,
    'Net USD': e.netUsd,
    'Gross ZiG': e.grossZig,
    'NSSA ZiG': e.nssaEmpZig,
    'PAYE ZiG': e.payeZig,
    'AIDS Levy ZiG': e.aidsLevyZig,
    'Net ZiG': e.netZig,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itc3Sheet), 'ITC3');

  XLSX.writeFile(wb, `CliffSecurity_Payroll_${month}.xlsx`);
}
