import { LOGO_URL, type CompanySettings, type Currency, type PayrollEntry, type StaffMember } from '../types';
import { formatDateSlash, getMonthEndIso } from '../lib/format';

interface PayslipTemplateProps {
  entry: PayrollEntry;
  staff?: StaffMember;
  settings: CompanySettings;
  currency: Currency;
  payDateIso?: string;
}

function fmtNum(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function PayslipTemplate({
  entry,
  staff,
  settings,
  currency,
  payDateIso,
}: PayslipTemplateProps) {
  const isUsd = currency === 'USD';
  const stdHours = settings.standardHoursPerMonth > 0 ? settings.standardHoursPerMonth : 208;

  const basic = isUsd ? entry.basicUsd : entry.basicZig;
  const allowance = isUsd ? entry.allowanceUsd : entry.allowanceZig;
  const overtime = isUsd ? entry.overtimeUsd : entry.overtimeZig;
  const gross = isUsd ? entry.grossUsd : entry.grossZig;

  const nssaEmp = isUsd ? entry.nssaEmpUsd : entry.nssaEmpZig;
  const nssaEmpr = isUsd ? entry.nssaEmprUsd : entry.nssaEmprZig;
  const shortTime = isUsd ? entry.shortTimeUsd ?? 0 : entry.shortTimeZig ?? 0;
  const necEmp = isUsd ? entry.necEmpUsd ?? 0 : entry.necEmpZig ?? 0;
  const necEmpr = isUsd ? entry.necEmprUsd ?? 0 : entry.necEmprZig ?? 0;
  const taxable = isUsd ? entry.taxableUsd : entry.taxableZig;
  const paye = isUsd ? entry.payeUsd : entry.payeZig;
  const aidsLevy = isUsd ? entry.aidsLevyUsd : entry.aidsLevyZig;
  const otherDed = isUsd ? entry.otherDeductionsUsd : entry.otherDeductionsZig;
  const net = isUsd ? entry.netUsd : entry.netZig;

  const totalDeductions =
    nssaEmp + shortTime + necEmp + paye + aidsLevy + otherDed;
  const totalEmployer = nssaEmpr + necEmpr;

  const totalOtHours =
    Math.round(((entry.overtimeHours || 0) + (entry.holidayOvertimeHours || 0)) * 100) / 100;

  const hourlyRate = isUsd
    ? entry.hourlyRateUsd ?? (stdHours > 0 ? basic / stdHours : 0)
    : entry.hourlyRateZig ?? (stdHours > 0 ? basic / stdHours : 0);

  const dob = entry.dateOfBirth || staff?.dateOfBirth || '';
  const jobTitle =
    entry.jobTitle ||
    staff?.jobTitle ||
    (entry.staffType === 'manager'
      ? 'Manager'
      : entry.staffType === 'driver'
      ? 'Driver'
      : 'Security Guard');
  const empStatus = entry.employmentStatus || staff?.employmentStatus || 'Contract';
  const startDate = entry.startDate || staff?.startDate || '';
  const contractEndDate = entry.contractEndDate || staff?.contractEndDate || '';
  const department = entry.department || staff?.department || 'Operations';
  const grade =
    entry.grade ||
    staff?.grade ||
    (entry.staffType === 'manager'
      ? 'Grade 3A'
      : entry.staffType === 'driver'
      ? 'Grade 2A'
      : 'Grade 1A');
  const leaveDue = entry.leaveDue ?? staff?.leaveDue ?? 2.5;
  const leaveTaken = entry.leaveTaken ?? staff?.leaveTaken ?? 0;
  const effectivePayDate = payDateIso || getMonthEndIso(entry.month);

  return (
    <div className="bg-white border border-slate-300 p-4 sm:p-5 text-black print-avoid-break overflow-x-auto">
      <div className="min-w-[740px] space-y-2">
        {/* Header Grid: Logo + 3-column Employee Metadata */}
        <table className="w-full border-collapse text-xs">
          <tbody>
            <tr>
              <td
                rowSpan={5}
                className="w-[155px] align-middle text-center pr-3 bg-white border border-slate-200 p-2"
              >
                <img
                  src={LOGO_URL}
                  alt={settings.companyName}
                  referrerPolicy="no-referrer"
                  className="w-28 h-20 object-contain mx-auto"
                />
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap w-[95px]">
                Emp code:
              </td>
              <td className="border border-slate-200 px-2 py-1 font-medium text-black uppercase whitespace-nowrap">
                {entry.employeeCode} · {entry.fullName}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap w-[110px]">
                Emp Status :
              </td>
              <td className="border border-slate-200 px-2 py-1 text-black whitespace-nowrap">
                {empStatus}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap w-[95px]">
                Pay Date :
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-right text-black whitespace-nowrap w-[105px]">
                {formatDateSlash(effectivePayDate)}
              </td>
            </tr>

            <tr>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                I.D.
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono text-black whitespace-nowrap">
                {entry.nationalId || '—'}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Date Joined :
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-black whitespace-nowrap">
                {formatDateSlash(startDate)}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Leave Due :
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-right text-black whitespace-nowrap">
                {leaveDue.toFixed(1)}
              </td>
            </tr>

            <tr>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                D.O.B:
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-black whitespace-nowrap">
                {formatDateSlash(dob)}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                End Contract
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-black whitespace-nowrap">
                {contractEndDate
                  ? formatDateSlash(contractEndDate)
                  : empStatus === 'Permanent'
                  ? 'Permanent'
                  : '—'}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Taken:
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-right text-black whitespace-nowrap">
                {leaveTaken > 0 ? leaveTaken.toFixed(1) : ''}
              </td>
            </tr>

            <tr>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Title :
              </td>
              <td className="border border-slate-200 px-2 py-1 text-black uppercase whitespace-nowrap">
                {jobTitle}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Department :
              </td>
              <td className="border border-slate-200 px-2 py-1 text-black whitespace-nowrap">
                {department}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Hourly Rate
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono tabular-nums text-right text-black whitespace-nowrap">
                {hourlyRate.toFixed(2)}
              </td>
            </tr>

            <tr>
              <td className="border border-slate-200 px-2 py-1 text-slate-500 whitespace-nowrap">
                NSSA / TIN:
              </td>
              <td className="border border-slate-200 px-2 py-1 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                {entry.nssaNumber || '—'} / {entry.tinNumber || '—'}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Site :
              </td>
              <td className="border border-slate-200 px-2 py-1 text-black uppercase whitespace-nowrap">
                {entry.siteName || 'Harare Pool'}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-slate-800 whitespace-nowrap">
                Grade
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right text-black whitespace-nowrap">
                {grade}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Two-Column Spreadsheet Earnings & Deductions Table */}
        <table className="w-full border-collapse text-xs border-r border-b border-black">
          <thead>
            <tr className="bg-[#A6A6A6] text-black font-semibold border-t border-b border-black">
              <th className="text-left px-2 py-1.5 border-l border-r border-slate-400 w-[21%]">
                Earnings
              </th>
              <th className="text-left px-2 py-1.5 border-r border-slate-400 w-[9%]">ADD.INFO</th>
              <th className="text-right px-2 py-1.5 border-r border-slate-400 w-[11%]">Amount</th>
              <th className="text-left px-2 py-1.5 border-r-2 border-black w-[9%]">Currency</th>
              <th className="text-left px-2 py-1.5 border-r border-slate-400 w-[18%]">
                Deductions
              </th>
              <th className="text-left px-2 py-1.5 border-r border-slate-400 w-[9%]">ADD.INFO</th>
              <th className="text-right px-2 py-1.5 border-r border-slate-400 w-[12%]">Amount</th>
              <th className="text-right px-2 py-1.5 w-[11%]">Amt CO.</th>
            </tr>
          </thead>

          <tbody className="text-black">
            {/* Row 1: Basic Pay | NSSA */}
            <tr>
              <td className="border border-slate-200 px-2 py-1">Basic Pay</td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {entry.loggedHours && entry.loggedHours > 0 ? `${entry.loggedHours.toFixed(0)}h` : ''}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(basic)}
              </td>
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1 font-medium">
                {currency}
              </td>
              <td className="border border-slate-200 px-2 py-1">NSSA</td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {entry.deductNssa === false ||
                (nssaEmp === 0 && nssaEmpr === 0 && staff?.deductNssa === false)
                  ? 'Exempt'
                  : `${settings.nssaEmployeeRate}%`}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(nssaEmp)}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(nssaEmpr)}
              </td>
            </tr>

            {/* Row 2: Trans & Housing Allow. | Short-time */}
            <tr>
              <td className="border border-slate-200 px-2 py-1">Trans &amp; Housing Allow.</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(allowance)}
              </td>
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1">Short-time</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {shortTime > 0 ? fmtNum(shortTime) : '0'}
              </td>
              <td className="border border-slate-200 px-2 py-1" />
            </tr>

            {/* Row 3: Overtime | NEC */}
            <tr>
              <td className="border border-slate-200 px-2 py-1">Overtime</td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {totalOtHours > 0 ? totalOtHours : ''}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(overtime)}
              </td>
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1">NEC</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(necEmp)}
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(necEmpr)}
              </td>
            </tr>

            {/* Row 4: Taxable Inc */}
            <tr>
              <td className="border border-slate-200 px-2 py-1">&nbsp;</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1">Taxable Inc</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(taxable)}
              </td>
              <td className="border border-slate-200 px-2 py-1" />
            </tr>

            {/* Row 5: PAYE */}
            <tr>
              <td className="border border-slate-200 px-2 py-1">&nbsp;</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1">PAYE</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(paye)}
              </td>
              <td className="border border-slate-200 px-2 py-1" />
            </tr>

            {/* Row 6: AIDS LEVY */}
            <tr>
              <td className="border border-slate-200 px-2 py-1">&nbsp;</td>
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1" />
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
              <td className="border border-slate-200 px-2 py-1">AIDS LEVY</td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {settings.aidsLevyRate}%
              </td>
              <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                {fmtNum(aidsLevy)}
              </td>
              <td className="border border-slate-200 px-2 py-1" />
            </tr>

            {/* Optional Other Deductions Row */}
            {otherDed > 0 && (
              <tr>
                <td className="border border-slate-200 px-2 py-1">&nbsp;</td>
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1">Other Deductions</td>
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1 text-right font-mono tabular-nums">
                  {fmtNum(otherDed)}
                </td>
                <td className="border border-slate-200 px-2 py-1" />
              </tr>
            )}

            {/* Spacer Grid Rows matching template layout */}
            {[0, 1].map((idx) => (
              <tr key={idx}>
                <td className="border border-slate-200 px-2 py-1">&nbsp;</td>
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1" />
                <td className="border border-slate-200 px-2 py-1" />
              </tr>
            ))}

            {/* Totals Row: Total Earnings | Total Deductions */}
            <tr className="font-bold">
              <td className="border border-slate-200 px-2 py-1.5">Total Earnings</td>
              <td className="border border-slate-200 px-2 py-1.5" />
              <td className="border border-slate-200 px-2 py-1.5 text-right font-mono tabular-nums">
                {fmtNum(gross)}
              </td>
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1.5" />
              <td className="border border-slate-200 px-2 py-1.5">Total Deductions</td>
              <td className="border border-slate-200 px-2 py-1.5" />
              <td className="border border-slate-200 px-2 py-1.5 text-right font-mono tabular-nums">
                {fmtNum(totalDeductions)}
              </td>
              <td className="border border-slate-200 px-2 py-1.5 text-right font-mono tabular-nums">
                {fmtNum(totalEmployer)}
              </td>
            </tr>

            {/* NET PAY Row */}
            <tr className="font-bold">
              <td colSpan={3} className="border border-slate-200 px-2 py-1.5 font-normal text-[11px] text-slate-600">
                {entry.bankDetails ? `Payment account: ${entry.bankDetails}` : '\u00A0'}
              </td>
              <td className="border-t border-b border-slate-200 border-r-2 border-r-black px-2 py-1.5" />
              <td className="border border-slate-200 px-2 py-1.5">NET PAY</td>
              <td className="border border-slate-200 px-2 py-1.5" />
              <td className="border border-slate-200 px-2 py-1.5 text-right font-mono tabular-nums">
                {fmtNum(net)}
              </td>
              <td className="border border-slate-200 px-2 py-1.5" />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
