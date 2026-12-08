import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Check,
  Clock,
  ExternalLink,
  LocateFixed,
  LogIn,
  LogOut as LogOutIcon,
  MapPin,
  Printer,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { useToast } from '../components/Toast';
import {
  currentMonthIso,
  formatDateShort,
  makeId,
  round2,
  todayIso,
} from '../lib/format';
import {
  captureCurrentLocation,
  distanceMeters,
  formatDistance,
  googleMapsPinUrl,
  type GeoCoords,
} from '../lib/geo';
import { logAudit } from '../lib/audit';
import type { GeofenceStatus, ShiftType, Site, StaffMember, TimeLog } from '../types';

function formatElapsed(startIso: string, nowMs: number): string {
  const start = new Date(startIso).getTime();
  if (Number.isNaN(start)) return '00h 00m 00s';
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function formatTimeShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-ZW', { hour: '2-digit', minute: '2-digit' });
}

export function ClockInPage() {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const isOffice = effectiveRole !== 'guard' && effectiveRole !== 'pending';
  const canApprove =
    effectiveRole === 'admin' ||
    effectiveRole === 'controller' ||
    effectiveRole === 'hr' ||
    effectiveRole === 'finance';

  const [month, setMonth] = useState(currentMonthIso());
  const [statusFilter, setStatusFilter] = useState<'all' | TimeLog['status']>('all');
  const [loading, setLoading] = useState(true);

  const [sites, setSites] = useState<Site[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [linkedStaff, setLinkedStaff] = useState<StaffMember | null>(null);
  const [logs, setLogs] = useState<TimeLog[]>([]);

  // Clock-in form controls
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [shift, setShift] = useState<ShiftType>('day');
  const [isHoliday, setIsHoliday] = useState(false);
  const [notes, setNotes] = useState('');

  // Live GPS state
  const [locating, setLocating] = useState(false);
  const [coords, setCoords] = useState<GeoCoords | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Live timer tick for active shift
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadData = useCallback(async () => {
    if (!user || !profile) return;
    setLoading(true);
    try {
      const siSnap = await getDocs(query(collection(db, 'sites'), limit(200)));
      const activeSites = siSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
        .filter((s) => s.status === 'active')
        .sort((a, b) => a.siteName.localeCompare(b.siteName));
      setSites(activeSites);

      if (isOffice) {
        const [stSnap, logSnap] = await Promise.all([
          getDocs(query(collection(db, 'staff'), limit(500))),
          getDocs(query(collection(db, 'timeLogs'), where('month', '==', month), limit(500))),
        ]);
        const activeStaff = stSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .filter((s) => s.status === 'active')
          .sort((a, b) => a.fullName.localeCompare(b.fullName));
        setStaffList(activeStaff);
        const own = profile.staffId ? activeStaff.find((s) => s.id === profile.staffId) || null : null;
        setLinkedStaff(own);
        setSelectedStaffId((prev) => prev || own?.id || activeStaff[0]?.id || '');
        setLogs(
          logSnap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<TimeLog, 'id'>) }))
            .sort((a, b) => b.clockInAt.localeCompare(a.clockInAt))
        );
      } else {
        // Guard role: only load their own staff record (if linked) and their own timeLogs
        if (profile.staffId) {
          try {
            const stDoc = await getDoc(doc(db, 'staff', profile.staffId));
            if (stDoc.exists()) {
              const member = { id: stDoc.id, ...(stDoc.data() as Omit<StaffMember, 'id'>) };
              setLinkedStaff(member);
              setSelectedStaffId(member.id);
              if (member.siteId) setSiteId(member.siteId);
            }
          } catch {
            setLinkedStaff(null);
          }
        }
        const logSnap = await getDocs(
          query(collection(db, 'timeLogs'), where('userUid', '==', user.uid), limit(200))
        );
        const ownLogs = logSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TimeLog, 'id'>) }))
          .filter((l) => l.month === month || l.status === 'active')
          .sort((a, b) => b.clockInAt.localeCompare(a.clockInAt));
        setLogs(ownLogs);
      }

      setSiteId((prev) => prev || activeSites[0]?.id || '');
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'timeLogs');
    } finally {
      setLoading(false);
    }
  }, [user, profile, isOffice, month]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Active shift for the current user (or selected staff in office view)
  const myActiveShift = useMemo(() => {
    if (!user) return null;
    if (!isOffice) {
      return logs.find((l) => l.userUid === user.uid && l.status === 'active') || null;
    }
    return (
      logs.find((l) => l.staffId === selectedStaffId && l.status === 'active') ||
      logs.find((l) => l.userUid === user.uid && l.status === 'active') ||
      null
    );
  }, [logs, user, isOffice, selectedStaffId]);

  const selectedSite = useMemo(() => sites.find((s) => s.id === siteId) || null, [sites, siteId]);

  const evaluateGeofence = (
    pos: GeoCoords,
    site: Site | null
  ): { distanceM: number; status: GeofenceStatus } => {
    if (
      !site ||
      typeof site.latitude !== 'number' ||
      typeof site.longitude !== 'number' ||
      (site.latitude === 0 && site.longitude === 0)
    ) {
      return { distanceM: -1, status: 'no_site_gps' };
    }
    const dist = distanceMeters(pos.lat, pos.lng, site.latitude, site.longitude);
    const radius = site.geofenceRadiusMeters && site.geofenceRadiusMeters > 0
      ? site.geofenceRadiusMeters
      : 250;
    return {
      distanceM: dist,
      status: dist <= radius ? 'inside' : 'outside',
    };
  };

  const handleLocate = async () => {
    setLocating(true);
    setGeoError(null);
    try {
      const pos = await captureCurrentLocation();
      setCoords(pos);
      // If user has no site chosen or wants nearest site, check nearest with GPS
      const withGps = sites.filter(
        (s) => typeof s.latitude === 'number' && typeof s.longitude === 'number'
      );
      if (withGps.length > 0 && !linkedStaff?.siteId) {
        let best = withGps[0];
        let bestDist = distanceMeters(pos.lat, pos.lng, best.latitude!, best.longitude!);
        for (const s of withGps.slice(1)) {
          const d = distanceMeters(pos.lat, pos.lng, s.latitude!, s.longitude!);
          if (d < bestDist) {
            best = s;
            bestDist = d;
          }
        }
        if (bestDist <= 5000) {
          setSiteId(best.id);
        }
      }
      notify(`GPS located (±${pos.accuracy} m accuracy).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to capture GPS location.';
      setGeoError(msg);
      notify(msg, 'error');
    } finally {
      setLocating(false);
    }
  };

  const handleClockIn = async () => {
    if (!user || !profile) return;
    const site = selectedSite;
    if (!site) {
      notify('Select a site before clocking in.', 'error');
      return;
    }
    const actingStaff = isOffice
      ? staffList.find((s) => s.id === selectedStaffId) || linkedStaff
      : linkedStaff;

    if (!actingStaff && !isOffice) {
      notify(
        'Your login is not linked to a staff record yet. Ask your Admin to link it under Users & Settings.',
        'error'
      );
      return;
    }

    setSubmitting(true);
    setGeoError(null);
    try {
      const pos = await captureCurrentLocation();
      setCoords(pos);

      const gf = evaluateGeofence(pos, site);
      const now = new Date().toISOString();
      const today = todayIso();
      const id = makeId('tlg');

      const staffId = actingStaff?.id || profile.staffId || user.uid;
      const staffName = actingStaff?.fullName || profile.displayName;
      const employeeCode = actingStaff?.employeeCode || profile.username?.toUpperCase() || 'USR';

      await setDoc(doc(db, 'timeLogs', id), {
        userUid: user.uid,
        staffId,
        staffName: staffName.slice(0, 120),
        employeeCode: employeeCode.slice(0, 40),
        siteId: site.id,
        siteName: site.siteName.slice(0, 120),
        date: today,
        month: today.slice(0, 7),
        shift,
        isHoliday,
        clockInAt: now,
        clockInLat: pos.lat,
        clockInLng: pos.lng,
        clockInAccuracy: pos.accuracy,
        clockInDistanceM: gf.distanceM,
        geofenceStatus: gf.status,
        hoursWorked: 0,
        regularHours: 0,
        overtimeHours: 0,
        holidayOvertimeHours: 0,
        status: 'active',
        notes: notes.trim().slice(0, 300),
        createdAt: now,
        updatedAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'attendance',
        action: 'create',
        summary: `${staffName} clocked IN at ${site.siteName} (${pos.lat}, ${pos.lng} · ${
          gf.status === 'no_site_gps' ? 'no site GPS' : `${gf.status}, ${formatDistance(gf.distanceM)}`
        }).`,
        targetId: id,
      });

      notify(
        gf.status === 'outside'
          ? `Clocked in at ${site.siteName} (flagged ${formatDistance(gf.distanceM)} from site).`
          : `Clocked in at ${site.siteName}.`
      );
      setNotes('');
      await loadData();
    } catch (err) {
      if (err instanceof Error && err.message.includes('Location')) {
        setGeoError(err.message);
        notify(err.message, 'error');
      } else {
        handleFirestoreError(err, OperationType.CREATE, 'timeLogs');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleClockOut = async (activeLog: TimeLog) => {
    if (!user || !profile) return;
    setSubmitting(true);
    setGeoError(null);
    try {
      const pos = await captureCurrentLocation();
      setCoords(pos);

      const now = new Date().toISOString();
      const startMs = new Date(activeLog.clockInAt).getTime();
      const endMs = new Date(now).getTime();
      const rawHours = Math.max(0.02, (endMs - startMs) / 3600000);
      const hoursWorked = round2(Math.min(48, rawHours));

      const stdShift =
        settings.standardShiftHours && settings.standardShiftHours > 0
          ? settings.standardShiftHours
          : 12;

      let regularHours = 0;
      let overtimeHours = 0;
      let holidayOvertimeHours = 0;

      if (activeLog.isHoliday) {
        holidayOvertimeHours = hoursWorked;
      } else {
        regularHours = round2(Math.min(hoursWorked, stdShift));
        overtimeHours = round2(Math.max(0, hoursWorked - stdShift));
      }

      await updateDoc(doc(db, 'timeLogs', activeLog.id), {
        clockOutAt: now,
        clockOutLat: pos.lat,
        clockOutLng: pos.lng,
        clockOutAccuracy: pos.accuracy,
        hoursWorked,
        regularHours,
        overtimeHours,
        holidayOvertimeHours,
        status: 'completed',
        updatedAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'attendance',
        action: 'update',
        summary: `${activeLog.staffName} clocked OUT from ${activeLog.siteName}. Logged ${hoursWorked.toFixed(2)} hrs (${overtimeHours + holidayOvertimeHours} OT).`,
        targetId: activeLog.id,
      });

      notify(`Clocked out. Logged ${hoursWorked.toFixed(2)} hrs towards payroll.`);
      await loadData();
    } catch (err) {
      if (err instanceof Error && err.message.includes('Location')) {
        setGeoError(err.message);
        notify(err.message, 'error');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `timeLogs/${activeLog.id}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewStatus = async (log: TimeLog, status: 'approved' | 'rejected') => {
    if (!profile || !canApprove) return;
    try {
      await updateDoc(doc(db, 'timeLogs', log.id), {
        status,
        approvedBy: profile.displayName.slice(0, 120),
        updatedAt: new Date().toISOString(),
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'attendance',
        action: status === 'approved' ? 'approve' : 'decline',
        summary: `${status === 'approved' ? 'Approved' : 'Rejected'} ${log.hoursWorked.toFixed(2)} hrs for ${log.staffName} (${log.siteName}, ${log.date}).`,
        targetId: log.id,
      });
      notify(`Shift ${status}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `timeLogs/${log.id}`);
    }
  };

  const previewGf = coords ? evaluateGeofence(coords, selectedSite) : null;
  const visibleLogs =
    statusFilter === 'all' ? logs : logs.filter((l) => l.status === statusFilter);

  const activeCount = logs.filter((l) => l.status === 'active').length;
  const countedLogs = logs.filter((l) => l.status === 'completed' || l.status === 'approved');
  const totalLoggedHours = round2(countedLogs.reduce((a, l) => a + l.hoursWorked, 0));
  const totalOtHours = round2(
    countedLogs.reduce((a, l) => a + l.overtimeHours + l.holidayOvertimeHours, 0)
  );
  const outsideCount = logs.filter((l) => l.geofenceStatus === 'outside').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 print-hidden">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
            {isOffice ? 'GPS attendance & clock-in' : 'Guard clock-in'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Live GPS check-in &amp; check-out · Logged work hours feed directly into monthly payroll
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Attendance month"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
          />
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">Print</span>
          </button>
        </div>
      </div>

      {/* Print Header */}
      <div className="print-only mb-4 pb-3 border-b border-slate-300 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandLogo size="sm" />
          <div>
            <h1 className="text-base font-bold text-navy-900">{settings.companyName}</h1>
            <p className="text-xs text-slate-600">GPS Attendance &amp; Work Hours · {month}</p>
          </div>
        </div>
        <span className="text-xs font-mono text-slate-500">Printed {todayIso()}</span>
      </div>

      {/* Clock-in / Active Shift Panel */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 print-hidden">
        {!isOffice && !linkedStaff && !loading && (
          <div className="mb-4 p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
            Your user account is not linked to a Staff Register record yet. Ask an Administrator to
            link your account under <strong>Users &amp; Settings → User accounts</strong> so your
            hours count toward payroll.
          </div>
        )}

        {geoError && (
          <div className="mb-4 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
            {geoError}
          </div>
        )}

        {myActiveShift ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-emerald-700">Currently clocked in</p>
              <h2 className="text-xl font-bold text-navy-900">
                {myActiveShift.staffName} · {myActiveShift.siteName}
              </h2>
              <p className="text-xs text-slate-600">
                Started <span className="font-mono">{formatTimeShort(myActiveShift.clockInAt)}</span>{' '}
                ({formatDateShort(myActiveShift.date)}) ·{' '}
                <span className="capitalize">{myActiveShift.shift} shift</span>
                {myActiveShift.isHoliday ? ' · Sunday/Holiday rate' : ''}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                <a
                  href={googleMapsPinUrl(myActiveShift.clockInLat, myActiveShift.clockInLng)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-navy-900 hover:underline"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {myActiveShift.clockInLat.toFixed(5)}, {myActiveShift.clockInLng.toFixed(5)}
                  <ExternalLink className="w-3 h-3" />
                </a>
                <span className="text-slate-300">·</span>
                <span
                  className={
                    myActiveShift.geofenceStatus === 'outside'
                      ? 'text-amber-700 font-medium'
                      : myActiveShift.geofenceStatus === 'inside'
                      ? 'text-emerald-700 font-medium'
                      : 'text-slate-500'
                  }
                >
                  {myActiveShift.geofenceStatus === 'inside'
                    ? `Inside geofence (${formatDistance(myActiveShift.clockInDistanceM)})`
                    : myActiveShift.geofenceStatus === 'outside'
                    ? `Outside geofence (${formatDistance(myActiveShift.clockInDistanceM)} away)`
                    : 'Site GPS not configured'}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-4 shrink-0">
              <div className="text-left sm:text-right">
                <p className="text-xs text-slate-500">Elapsed shift time</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-navy-900">
                  {formatElapsed(myActiveShift.clockInAt, nowMs)}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleClockOut(myActiveShift)}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
              >
                <LogOutIcon className="w-4 h-4" />
                {submitting ? 'Capturing GPS...' : 'Clock out (GPS)'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-navy-900">Start shift with GPS</h2>
                <p className="text-xs text-slate-500">
                  Standard shift threshold: {settings.standardShiftHours || 12} hrs/day (extra hours
                  count as overtime).
                </p>
              </div>
              <button
                type="button"
                disabled={locating}
                onClick={() => void handleLocate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md w-fit cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {locating ? 'Locating...' : 'Preview my GPS'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {isOffice && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Staff member
                  </label>
                  <select
                    value={selectedStaffId}
                    onChange={(e) => setSelectedStaffId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {staffList.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.employeeCode} · {s.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Site</label>
                <select
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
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

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Shift</label>
                <select
                  value={shift}
                  onChange={(e) => setShift(e.target.value as ShiftType)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="day">Day shift</option>
                  <option value="night">Night shift</option>
                  <option value="double">Double shift</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Post / notes (optional)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Main gate, perimeter..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isHoliday}
                    onChange={(e) => setIsHoliday(e.target.checked)}
                  />
                  Sunday / public holiday shift ({settings.holidayOvertimeMultiplier}× OT)
                </label>

                {coords && (
                  <span className="font-mono text-slate-600">
                    GPS: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} (±{coords.accuracy}m)
                    {previewGf && previewGf.status !== 'no_site_gps' && (
                      <span
                        className={
                          previewGf.status === 'inside'
                            ? ' text-emerald-700 font-medium ml-2'
                            : ' text-amber-700 font-medium ml-2'
                        }
                      >
                        · {previewGf.status === 'inside' ? 'Inside' : 'Outside'} (
                        {formatDistance(previewGf.distanceM)})
                      </span>
                    )}
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={submitting || !siteId || (!isOffice && !linkedStaff)}
                onClick={() => void handleClockIn()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                {submitting ? 'Locating & clocking in...' : 'Clock in (capture GPS)'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">On duty now</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {activeCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Logged hours ({month})</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {totalLoggedHours.toFixed(2)}h
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">GPS overtime hours</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {totalOtHours.toFixed(2)}h
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Outside geofence flags</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              outsideCount > 0 ? 'text-amber-700' : 'text-slate-800'
            }`}
          >
            {outsideCount}
          </p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit print-hidden">
        {(['all', 'active', 'completed', 'approved', 'rejected'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded capitalize transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === st
                ? 'bg-white text-navy-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {st} ({st === 'all' ? logs.length : logs.filter((l) => l.status === st).length})
          </button>
        ))}
      </div>

      {/* Attendance Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Guard</th>
                <th className="px-4 py-3 font-medium">Site &amp; shift</th>
                <th className="px-4 py-3 font-medium">In / Out</th>
                <th className="px-4 py-3 font-medium">Clock-in GPS location</th>
                <th className="px-4 py-3 font-medium text-right">Hours</th>
                <th className="px-4 py-3 font-medium text-right">OT</th>
                <th className="px-4 py-3 font-medium">Status</th>
                {canApprove && (
                  <th className="px-4 py-3 font-medium text-right print-hidden">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    Loading GPS attendance logs...
                  </td>
                </tr>
              ) : visibleLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No attendance logs recorded for {month}.
                  </td>
                </tr>
              ) : (
                visibleLogs.map((l) => {
                  const ot = round2(l.overtimeHours + l.holidayOvertimeHours);
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {formatDateShort(l.date)}
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-900">{l.staffName}</p>
                        <p className="text-[11px] font-mono text-slate-400">{l.employeeCode}</p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="text-slate-800">{l.siteName}</p>
                        <p className="text-[11px] text-slate-500 capitalize">
                          {l.shift}
                          {l.isHoliday ? ' · Holiday' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatTimeShort(l.clockInAt)} →{' '}
                        {l.clockOutAt ? formatTimeShort(l.clockOutAt) : 'Active'}
                      </td>
                      <td className="px-4 py-2.5">
                        <a
                          href={googleMapsPinUrl(l.clockInLat, l.clockInLng)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-navy-900 hover:underline"
                        >
                          {l.clockInLat.toFixed(5)}, {l.clockInLng.toFixed(5)}
                          <ExternalLink className="w-3 h-3 print-hidden" />
                        </a>
                        <p
                          className={`text-[11px] ${
                            l.geofenceStatus === 'outside'
                              ? 'text-amber-700 font-medium'
                              : l.geofenceStatus === 'inside'
                              ? 'text-emerald-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {l.geofenceStatus === 'inside'
                            ? `Inside · ${formatDistance(l.clockInDistanceM)}`
                            : l.geofenceStatus === 'outside'
                            ? `Outside · ${formatDistance(l.clockInDistanceM)}`
                            : `±${l.clockInAccuracy}m`}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-navy-900">
                        {l.status === 'active' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <Clock className="w-3 h-3" />
                            Live
                          </span>
                        ) : (
                          `${l.hoursWorked.toFixed(2)}h`
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {ot > 0 ? `${ot.toFixed(2)}h` : '—'}
                      </td>
                      <td className="px-4 py-2.5 font-medium capitalize">
                        <span
                          className={
                            l.status === 'approved' || l.status === 'active'
                              ? 'text-emerald-700'
                              : l.status === 'rejected'
                              ? 'text-red-700'
                              : 'text-slate-700'
                          }
                        >
                          {l.status}
                        </span>
                      </td>
                      {canApprove && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2 print-hidden">
                          {l.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => void handleClockOut(l)}
                              className="text-red-700 hover:underline font-medium cursor-pointer"
                            >
                              Clock out
                            </button>
                          ) : l.status === 'completed' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleReviewStatus(l, 'approved')}
                                className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline font-medium cursor-pointer"
                                title="Approve for payroll"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReviewStatus(l, 'rejected')}
                                className="inline-flex items-center gap-0.5 text-red-700 hover:underline font-medium cursor-pointer"
                                title="Exclude from payroll"
                              >
                                <X className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {l.approvedBy ? `by ${l.approvedBy}` : '—'}
                            </span>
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
    </div>
  );
}
