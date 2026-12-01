import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CalendarDays,
  Check,
  GraduationCap,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getCurrentDateISO } from '../data/campusData';
import { computePolicyAttendancePct } from '../lib/faceRecognition';
import { bindStudentUsnAtomic } from '../services/firestoreService';
import { AttendanceTrendsChart } from './AttendanceTrendsChart';
import type {
  AttendanceEntry,
  CampusConfig,
  StudentRecord,
  SubjectCatalogItem,
  SubjectMarkRecord,
  UserProfile,
} from '../types/campus';

interface StudentAttendanceMarksPortalProps {
  profile: UserProfile;
  students: StudentRecord[];
  attendanceEntries: AttendanceEntry[];
  subjectMarks: SubjectMarkRecord[];
  subjectsCatalog: SubjectCatalogItem[];
  campusConfig?: CampusConfig | null;
  uid: string;
  canClaimUsn: boolean;
  onUsnBound?: (boundUsn: string) => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function StudentAttendanceMarksPortal({
  profile,
  students,
  attendanceEntries,
  subjectMarks,
  subjectsCatalog,
  campusConfig = null,
  uid,
  canClaimUsn,
  onUsnBound,
  onToast,
}: StudentAttendanceMarksPortalProps) {
  const todayIso = getCurrentDateISO();
  const [todayY, todayM] = todayIso.split('-').map(Number);

  const [selectedYear, setSelectedYear] = useState(todayY || 2026);
  const [selectedMonth, setSelectedMonth] = useState(todayM || 11);
  const [attendanceScope, setAttendanceScope] = useState<'overall' | 'month'>('overall');
  const [activeSection, setActiveSection] = useState<'all' | 'trends' | 'subjects' | 'log' | 'marks'>('all');

  // First-time USN binding state (strict 1-USN-per-UID)
  const [usnInput, setUsnInput] = useState('');
  const [bindingUsn, setBindingUsn] = useState(false);

  const boundUsn = (profile.usn || '').trim().toUpperCase();

  // Identify student record strictly by authenticated bound USN
  const ownStudentRecord = useMemo(() => {
    if (!boundUsn) return null;
    return students.find((s) => s.usn.trim().toUpperCase() === boundUsn) || null;
  }, [students, boundUsn]);

  // Strict privacy filter: only entries matching the authenticated student's bound USN
  const ownAttendanceEntries = useMemo(() => {
    if (!boundUsn) return [];
    return attendanceEntries
      .filter((entry) => entry.usn.trim().toUpperCase() === boundUsn)
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return (b.period || 0) - (a.period || 0);
      });
  }, [attendanceEntries, boundUsn]);

  const ownSubjectMarks = useMemo(() => {
    if (!boundUsn) return [];
    return subjectMarks
      .filter((mk) => mk.usn.trim().toUpperCase() === boundUsn)
      .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  }, [subjectMarks, boundUsn]);

  const monthPrefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const monthlyAttendanceEntries = useMemo(
    () => ownAttendanceEntries.filter((e) => e.date.startsWith(monthPrefix)),
    [ownAttendanceEntries, monthPrefix]
  );

  // Overall + Monthly summary counts using active attendance formula
  const attendancePolicy = campusConfig?.attendanceSettings;
  const minThreshold = attendancePolicy?.minThresholdPct ?? 75;

  const summaryStats = useMemo(() => {
    const overallTotal = ownAttendanceEntries.length;
    const overallPresent = ownAttendanceEntries.filter((e) => e.status === 'P').length;
    const overallAbsent = overallTotal - overallPresent;
    const overallPct =
      overallTotal > 0
        ? Math.round(computePolicyAttendancePct(overallPresent, overallAbsent, attendancePolicy))
        : 0;

    const monthTotal = monthlyAttendanceEntries.length;
    const monthPresent = monthlyAttendanceEntries.filter((e) => e.status === 'P').length;
    const monthAbsent = monthTotal - monthPresent;
    const monthPct =
      monthTotal > 0
        ? Math.round(computePolicyAttendancePct(monthPresent, monthAbsent, attendancePolicy))
        : 0;

    return {
      overallTotal,
      overallPresent,
      overallAbsent,
      overallPct,
      monthTotal,
      monthPresent,
      monthAbsent,
      monthPct,
    };
  }, [ownAttendanceEntries, monthlyAttendanceEntries, attendancePolicy]);

  // Independent Subject-Wise Attendance Calculation
  const subjectAttendanceRows = useMemo(() => {
    const scopedEntries =
      attendanceScope === 'month' ? monthlyAttendanceEntries : ownAttendanceEntries;
    const studentBranch = ownStudentRecord?.branch || profile.branch || 'AI/ML';
    const studentSem = ownStudentRecord?.semester || profile.semester || '5';

    const subjectMap = new Map<
      string,
      {
        subjectCode: string;
        subjectName: string;
        totalClasses: number;
        presentCount: number;
        absentCount: number;
      }
    >();

    // Seed catalog subjects for this branch/semester
    for (const cat of subjectsCatalog) {
      if (
        cat.branch.toLowerCase() === studentBranch.toLowerCase() &&
        String(cat.semester) === String(studentSem)
      ) {
        subjectMap.set(cat.subjectCode, {
          subjectCode: cat.subjectCode,
          subjectName: cat.subjectName,
          totalClasses: 0,
          presentCount: 0,
          absentCount: 0,
        });
      }
    }

    // Add any subject appearing in marks
    for (const mk of ownSubjectMarks) {
      if (!subjectMap.has(mk.subjectCode)) {
        subjectMap.set(mk.subjectCode, {
          subjectCode: mk.subjectCode,
          subjectName: mk.subjectName,
          totalClasses: 0,
          presentCount: 0,
          absentCount: 0,
        });
      }
    }

    // Tally independent subject-wise lectures
    for (const entry of scopedEntries) {
      const key = entry.subjectCode || entry.subjectName;
      const existing = subjectMap.get(key) || {
        subjectCode: entry.subjectCode || 'SUB',
        subjectName: entry.subjectName || entry.subjectCode,
        totalClasses: 0,
        presentCount: 0,
        absentCount: 0,
      };
      existing.totalClasses += 1;
      if (entry.status === 'P') existing.presentCount += 1;
      else existing.absentCount += 1;
      subjectMap.set(key, existing);
    }

    return Array.from(subjectMap.values()).sort((a, b) =>
      a.subjectCode.localeCompare(b.subjectCode)
    );
  }, [
    attendanceScope,
    monthlyAttendanceEntries,
    ownAttendanceEntries,
    subjectsCatalog,
    ownSubjectMarks,
    ownStudentRecord,
    profile.branch,
    profile.semester,
  ]);

  // Grand Totals for Subject-Wise Marks
  const marksTotals = useMemo(() => {
    let totalObtained = 0;
    let totalMax = 0;
    for (const mk of ownSubjectMarks) {
      const obtained =
        (Number(mk.ia1) || 0) +
        (Number(mk.ia2) || 0) +
        (Number(mk.ia3) || 0) +
        (Number(mk.assignmentMarks) || 0) +
        (Number(mk.practicalMarks) || 0) +
        (Number(mk.modelMarks) || 0) +
        (Number(mk.otherMarks) || 0);
      const max =
        (Number(mk.maxIa1) || 0) +
        (Number(mk.maxIa2) || 0) +
        (Number(mk.maxIa3) || 0) +
        (Number(mk.maxAssignment) || 0) +
        (Number(mk.maxPractical) || 0) +
        (Number(mk.maxModel) || 0) +
        (Number(mk.maxOther) || 0);
      totalObtained += obtained;
      totalMax += max;
    }
    const pct = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : 0;
    return { totalObtained, totalMax, pct };
  }, [ownSubjectMarks]);

  const handleBindUsn = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = usnInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleaned.length < 3) {
      onToast('Please enter a valid USN (e.g. 4AL23AI001).', 'error');
      return;
    }
    setBindingUsn(true);
    try {
      const bound = await bindStudentUsnAtomic(uid, cleaned);
      onUsnBound?.(bound);
      onToast(`Verified & locked USN ${bound} to your student account.`, 'success');
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Could not bind USN. Ensure this USN is not already claimed by another student account.',
        'error'
      );
    } finally {
      setBindingUsn(false);
    }
  };

  if (!boundUsn) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5 max-w-xl space-y-3">
        <div className="flex items-center gap-2 text-slate-900">
          <Lock className="w-5 h-5 text-[#1F3D2B]" />
          <h2 className="text-sm font-bold">Verify &amp; Bind Your USN</h2>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          To protect student privacy, your official attendance register and subject-wise marks are strictly restricted to your authenticated USN. Enter your official USN once to link your account permanently.
        </p>
        {canClaimUsn ? (
          <form onSubmit={handleBindUsn} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              required
              value={usnInput}
              onChange={(e) => setUsnInput(e.target.value.toUpperCase())}
              placeholder="Enter Official USN (e.g. 4AL23AI001)"
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono font-semibold text-slate-900 uppercase"
            />
            <button
              type="submit"
              disabled={bindingUsn}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              {bindingUsn ? 'Binding USN...' : 'Verify & Link My USN'}
            </button>
          </form>
        ) : (
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
            This portal view has no USN bound yet. Bind your USN in your Student Profile or switch to a verified Student account.
          </div>
        )}
      </div>
    );
  }

  const displayName = ownStudentRecord?.name || profile.displayName || 'Student';
  const displayBranch = ownStudentRecord?.branch || profile.branch || 'AI/ML';
  const displaySemester = ownStudentRecord?.semester || profile.semester || '5';
  const displaySection = ownStudentRecord?.section || profile.section || 'AIML-B';

  return (
    <div className="space-y-3">
      {/* 1. Authenticated Student Details Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#1F3D2B] text-white flex items-center justify-center shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">{displayName}</h2>
              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-slate-800">
                {boundUsn}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
                <Lock className="w-2.5 h-2.5" />
                Private Record
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Branch: <strong className="text-slate-800">{displayBranch}</strong> · Semester:{' '}
              <strong className="text-slate-800">{displaySemester}</strong> · Section:{' '}
              <strong className="text-slate-800">{displaySection}</strong>
            </p>
          </div>
        </div>

        {/* Month / Year Filter & Section View Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
            <select
              aria-label="Filter month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
            >
              {MONTH_NAMES.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter year"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono font-semibold bg-white"
            >
              {[2025, 2026, 2027].map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 2. Summary Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Total Conducted
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {summaryStats.overallTotal}
          </div>
          <div className="text-[11px] text-slate-500">All lectures</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            Total Attended
          </div>
          <div className="text-xl font-bold font-mono text-emerald-700 mt-1 tabular-nums">
            {summaryStats.overallPresent}
          </div>
          <div className="text-[11px] text-slate-500">Present marks (✓)</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-red-700">
            Total Absences
          </div>
          <div className="text-xl font-bold font-mono text-red-700 mt-1 tabular-nums">
            {summaryStats.overallAbsent}
          </div>
          <div className="text-[11px] text-slate-500">Absent marks (✗)</div>
        </div>
        <div
          className={`border rounded-xl p-3 ${
            summaryStats.overallTotal > 0 && summaryStats.overallPct < minThreshold
              ? 'bg-red-50 border-red-200'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
            Overall Attendance %
          </div>
          <div
            className={`text-xl font-bold font-mono mt-1 tabular-nums flex items-center gap-1 ${
              summaryStats.overallTotal > 0 && summaryStats.overallPct < minThreshold
                ? 'text-red-700'
                : 'text-emerald-800'
            }`}
          >
            {summaryStats.overallTotal > 0 ? `${summaryStats.overallPct}%` : '—'}
            {summaryStats.overallTotal > 0 && summaryStats.overallPct < minThreshold && (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
          </div>
          <div className="text-[11px] text-slate-600">{minThreshold}% eligibility target</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700">
            {MONTH_NAMES[selectedMonth - 1]} %
          </div>
          <div className="text-xl font-bold font-mono text-blue-800 mt-1 tabular-nums">
            {summaryStats.monthTotal > 0 ? `${summaryStats.monthPct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            {summaryStats.monthPresent}/{summaryStats.monthTotal} classes
          </div>
        </div>
      </div>

      {ownAttendanceEntries.length === 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600">
          No attendance records available yet.
        </div>
      )}

      {/* Section Focus Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all' as const, label: 'All Attendance & Marks' },
            { id: 'trends' as const, label: '6-Month Trends' },
            { id: 'subjects' as const, label: 'Subject-Wise Attendance' },
            { id: 'log' as const, label: `${MONTH_NAMES[selectedMonth - 1]} Lecture Log` },
            { id: 'marks' as const, label: 'Subject-Wise Marks' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
                activeSection === item.id
                  ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 text-xs">
          <span className="text-slate-500 font-semibold">Subject Tally:</span>
          <button
            type="button"
            onClick={() => setAttendanceScope('overall')}
            className={`px-2 py-0.5 rounded border text-[11px] font-bold cursor-pointer ${
              attendanceScope === 'overall'
                ? 'bg-[#2563eb] text-white border-[#2563eb]'
                : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            Overall
          </button>
          <button
            type="button"
            onClick={() => setAttendanceScope('month')}
            className={`px-2 py-0.5 rounded border text-[11px] font-bold cursor-pointer ${
              attendanceScope === 'month'
                ? 'bg-[#2563eb] text-white border-[#2563eb]'
                : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            {MONTH_NAMES[selectedMonth - 1]} Only
          </button>
        </div>
      </div>

      {/* 2B. 6-MONTH ATTENDANCE TRENDS (RECHARTS) */}
      {(activeSection === 'all' || activeSection === 'trends') && (
        <AttendanceTrendsChart
          mode="student"
          attendanceEntries={attendanceEntries}
          boundUsn={boundUsn}
          studentName={displayName}
        />
      )}

      {/* 3. SUBJECT-WISE ATTENDANCE TABLE */}
      {(activeSection === 'all' || activeSection === 'subjects') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <BookOpen className="w-4 h-4 text-[#1F3D2B]" />
              <span>
                Subject-Wise Attendance ({attendanceScope === 'month' ? `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}` : 'Overall Cumulative'})
              </span>
            </div>
            <span className="text-[11px] text-slate-500 font-mono">
              Calculated independently per subject
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="px-3 py-2 border-r border-slate-200">Subject</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-24">Code</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-28 text-center">Total Classes</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-24 text-center text-emerald-700">Present</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-24 text-center text-red-700">Absent</th>
                  <th className="px-3 py-2 w-28 text-center">Percentage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {subjectAttendanceRows.map((row) => {
                  const pct =
                    row.totalClasses > 0
                      ? Math.round(
                          computePolicyAttendancePct(
                            row.presentCount,
                            row.absentCount,
                            attendancePolicy
                          )
                        )
                      : null;
                  const low = pct !== null && pct < minThreshold;
                  return (
                    <tr key={row.subjectCode} className={low ? 'bg-red-50/40' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2 border-r border-slate-200 font-semibold text-slate-900">
                        {row.subjectName}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 font-mono font-semibold text-slate-700">
                        {row.subjectCode}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-center font-mono tabular-nums text-slate-800">
                        {row.totalClasses}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-center font-mono font-bold text-emerald-700 tabular-nums">
                        {row.presentCount}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-center font-mono font-bold text-red-700 tabular-nums">
                        {row.absentCount}
                      </td>
                      <td className="px-3 py-2 text-center font-mono font-bold tabular-nums">
                        {pct === null ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded ${
                              low
                                ? 'bg-red-100 text-red-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {low && <AlertTriangle className="w-3 h-3" />}
                            {pct}%
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {subjectAttendanceRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      No subject attendance recorded yet for USN {boundUsn}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. MONTHLY ATTENDANCE LECTURE LOG */}
      {(activeSection === 'all' || activeSection === 'log') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <CalendarDays className="w-4 h-4 text-[#0d9488]" />
              <span>
                Monthly Attendance Lecture Log — {MONTH_NAMES[selectedMonth - 1]} {selectedYear} (
                {monthlyAttendanceEntries.length} lecture entries)
              </span>
            </div>
            <span className="text-[11px] text-slate-500">Each lecture stored separately</span>
          </div>
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="px-3 py-2 border-r border-slate-200 w-28">Date</th>
                  <th className="px-3 py-2 border-r border-slate-200">Subject</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-24 text-center">Period</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-28 text-center">Status</th>
                  <th className="px-3 py-2">Marked By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {monthlyAttendanceEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 border-r border-slate-200 font-mono font-semibold text-slate-800 tabular-nums">
                      {entry.date}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200">
                      <span className="font-semibold text-slate-900">{entry.subjectName}</span>{' '}
                      <span className="font-mono text-[11px] text-slate-500">
                        ({entry.subjectCode})
                      </span>
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 text-center font-mono font-semibold text-slate-700">
                      P{entry.period}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 text-center">
                      {entry.status === 'P' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                          <Check className="w-3 h-3" /> Present
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 font-bold">
                          <X className="w-3 h-3" /> Absent
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {entry.lecturerName || 'Faculty'}
                    </td>
                  </tr>
                ))}
                {monthlyAttendanceEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      No lecture attendance recorded for {MONTH_NAMES[selectedMonth - 1]} {selectedYear}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. SUBJECT-WISE MARKS TABLE */}
      {(activeSection === 'all' || activeSection === 'marks') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Award className="w-4 h-4 text-[#2563eb]" />
              <span>Subject-Wise Marks &amp; Assessments</span>
            </div>
            {ownSubjectMarks.length > 0 && (
              <div className="text-xs font-mono font-bold text-slate-800 tabular-nums">
                Aggregate: {marksTotals.totalObtained} / {marksTotals.totalMax} ({marksTotals.pct}%)
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="px-2.5 py-2 border-r border-slate-200 min-w-[160px]">Subject Name</th>
                  <th className="px-2.5 py-2 border-r border-slate-200 w-20">Code</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">IA 1</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">IA 2</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">IA 3</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">Assign</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">Pract</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">Model</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">Other</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">Total</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">Max</th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center">%</th>
                  <th className="px-2.5 py-2 min-w-[140px]">Exam Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {ownSubjectMarks.map((mk) => {
                  const total =
                    (Number(mk.ia1) || 0) +
                    (Number(mk.ia2) || 0) +
                    (Number(mk.ia3) || 0) +
                    (Number(mk.assignmentMarks) || 0) +
                    (Number(mk.practicalMarks) || 0) +
                    (Number(mk.modelMarks) || 0) +
                    (Number(mk.otherMarks) || 0);
                  const max =
                    (Number(mk.maxIa1) || 0) +
                    (Number(mk.maxIa2) || 0) +
                    (Number(mk.maxIa3) || 0) +
                    (Number(mk.maxAssignment) || 0) +
                    (Number(mk.maxPractical) || 0) +
                    (Number(mk.maxModel) || 0) +
                    (Number(mk.maxOther) || 0);
                  const pct = max > 0 ? Math.round((total / max) * 100) : 0;
                  return (
                    <tr key={mk.id} className="hover:bg-slate-50">
                      <td className="px-2.5 py-2 border-r border-slate-200 font-semibold text-slate-900">
                        {mk.subjectName}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 font-mono font-semibold text-slate-700">
                        {mk.subjectCode}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.ia1}/{mk.maxIa1}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.ia2}/{mk.maxIa2}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.ia3}/{mk.maxIa3}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.assignmentMarks}/{mk.maxAssignment}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.practicalMarks}/{mk.maxPractical}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.modelMarks}/{mk.maxModel}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono tabular-nums">
                        {mk.otherMarks}/{mk.maxOther}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono font-bold text-slate-900 tabular-nums">
                        {total}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono text-slate-600 tabular-nums">
                        {max}
                      </td>
                      <td
                        className={`px-2 py-2 border-r border-slate-200 text-center font-mono font-bold tabular-nums ${
                          pct >= 75
                            ? 'text-emerald-700'
                            : pct >= 50
                              ? 'text-blue-700'
                              : 'text-red-700'
                        }`}
                      >
                        {pct}%
                      </td>
                      <td className="px-2.5 py-2 text-slate-600">
                        {mk.examDetails || mk.otherLabel || '—'}
                      </td>
                    </tr>
                  );
                })}
                {ownSubjectMarks.length === 0 && (
                  <tr>
                    <td colSpan={13} className="px-4 py-6 text-center text-slate-500">
                      No subject-wise marks published yet for USN {boundUsn}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
