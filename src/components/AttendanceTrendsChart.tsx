import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, TrendingDown, TrendingUp } from 'lucide-react';
import { getCurrentDateISO, PORTAL_SECTIONS } from '../data/campusData';
import type { AttendanceEntry, StudentRecord } from '../types/campus';

interface AttendanceTrendsChartProps {
  mode: 'student' | 'hod';
  attendanceEntries: AttendanceEntry[];
  students?: StudentRecord[];
  boundUsn?: string;
  studentName?: string;
  thresholdPct?: number;
}

interface MonthlyPoint {
  monthKey: string;
  label: string;
  shortLabel: string;
  present: number;
  absent: number;
  total: number;
  pct: number | null;
  displayPct: number;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function getRecentSixMonthKeys(anchorIso: string): string[] {
  const [yStr, mStr] = anchorIso.split('-');
  const baseYear = Number(yStr) || 2026;
  const baseMonth = Number(mStr) || 11;
  const keys: string[] = [];
  for (let offset = 5; offset >= 0; offset--) {
    const dt = new Date(baseYear, baseMonth - 1 - offset, 1);
    const yr = dt.getFullYear();
    const mo = String(dt.getMonth() + 1).padStart(2, '0');
    keys.push(`${yr}-${mo}`);
  }
  return keys;
}

function formatMonthLabel(monthKey: string): { shortLabel: string; label: string } {
  const [yStr, mStr] = monthKey.split('-');
  const mIdx = (Number(mStr) || 1) - 1;
  const mName = MONTH_SHORT[mIdx] || mStr;
  return {
    shortLabel: mName,
    label: `${mName} ${yStr}`,
  };
}

function getBarColor(pct: number | null, threshold: number): string {
  if (pct === null) return '#cbd5e1';
  if (pct >= threshold) return '#0d9488';
  if (pct >= threshold - 10) return '#d97706';
  return '#dc2626';
}

export function AttendanceTrendsChart({
  mode,
  attendanceEntries,
  students = [],
  boundUsn = '',
  studentName,
  thresholdPct = 75,
}: AttendanceTrendsChartProps) {
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [selectedUsn, setSelectedUsn] = useState<string>('ALL');
  const [chartMetric, setChartMetric] = useState<'pct' | 'counts'>('pct');

  const normalizedBoundUsn = boundUsn.trim().toUpperCase();

  // Determine the anchor month (latest month present in entries or current IST month)
  const anchorIso = useMemo(() => {
    const todayIso = getCurrentDateISO();
    const scoped =
      mode === 'student' && normalizedBoundUsn
        ? attendanceEntries.filter((e) => e.usn.trim().toUpperCase() === normalizedBoundUsn)
        : attendanceEntries;
    let latestMonth = todayIso.slice(0, 7);
    for (const entry of scoped) {
      const mk = entry.date?.slice(0, 7);
      if (mk && mk > latestMonth) {
        latestMonth = mk;
      }
    }
    return `${latestMonth}-01`;
  }, [attendanceEntries, mode, normalizedBoundUsn]);

  const monthKeys = useMemo(() => getRecentSixMonthKeys(anchorIso), [anchorIso]);

  const filteredEntries = useMemo(() => {
    if (mode === 'student') {
      if (!normalizedBoundUsn) return [];
      return attendanceEntries.filter(
        (entry) => entry.usn.trim().toUpperCase() === normalizedBoundUsn
      );
    }
    return attendanceEntries.filter((entry) => {
      if (sectionFilter !== 'ALL' && entry.section !== sectionFilter) return false;
      if (selectedUsn !== 'ALL' && entry.usn.trim().toUpperCase() !== selectedUsn) return false;
      return true;
    });
  }, [attendanceEntries, mode, normalizedBoundUsn, sectionFilter, selectedUsn]);

  const sectionStudents = useMemo(() => {
    const list =
      sectionFilter === 'ALL'
        ? students
        : students.filter((s) => s.section === sectionFilter);
    return list.slice().sort((a, b) => a.usn.localeCompare(b.usn));
  }, [students, sectionFilter]);

  const chartData = useMemo<MonthlyPoint[]>(() => {
    const buckets = new Map<string, { present: number; absent: number }>();
    for (const key of monthKeys) {
      buckets.set(key, { present: 0, absent: 0 });
    }
    for (const entry of filteredEntries) {
      const mk = entry.date?.slice(0, 7);
      if (!mk || !buckets.has(mk)) continue;
      const b = buckets.get(mk)!;
      if (entry.status === 'P') b.present += 1;
      else b.absent += 1;
    }

    return monthKeys.map((key) => {
      const b = buckets.get(key) || { present: 0, absent: 0 };
      const total = b.present + b.absent;
      const pct = total > 0 ? Math.round((b.present / total) * 1000) / 10 : null;
      const { shortLabel, label } = formatMonthLabel(key);
      return {
        monthKey: key,
        label,
        shortLabel,
        present: b.present,
        absent: b.absent,
        total,
        pct,
        displayPct: pct ?? 0,
      };
    });
  }, [monthKeys, filteredEntries]);

  const summary = useMemo(() => {
    const activeMonths = chartData.filter((d) => d.total > 0 && d.pct !== null);
    const totalPresent = activeMonths.reduce((acc, d) => acc + d.present, 0);
    const totalClasses = activeMonths.reduce((acc, d) => acc + d.total, 0);
    const avgPct =
      totalClasses > 0 ? Math.round((totalPresent / totalClasses) * 1000) / 10 : null;

    let bestMonth: MonthlyPoint | null = null;
    for (const pt of activeMonths) {
      if (!bestMonth || (pt.pct ?? 0) > (bestMonth.pct ?? 0)) {
        bestMonth = pt;
      }
    }

    const latest = activeMonths[activeMonths.length - 1] || null;
    const prev = activeMonths.length >= 2 ? activeMonths[activeMonths.length - 2] : null;
    const delta =
      latest && prev && latest.pct !== null && prev.pct !== null
        ? Math.round((latest.pct - prev.pct) * 10) / 10
        : null;

    return {
      activeMonthCount: activeMonths.length,
      totalClasses,
      totalPresent,
      avgPct,
      bestMonth,
      latest,
      delta,
    };
  }, [chartData]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-slate-100 pb-2.5">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#0d9488]" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
              6-Month Attendance Trend Analytics
            </h3>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {mode === 'student'
              ? `Monthly attendance trajectory for ${studentName || normalizedBoundUsn || 'your USN'} against the ${thresholdPct}% eligibility benchmark.`
              : 'Department & section monthly attendance patterns over the last 6 months.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {mode === 'hod' && (
            <>
              <select
                aria-label="Filter trend by section"
                value={sectionFilter}
                onChange={(e) => {
                  setSectionFilter(e.target.value);
                  setSelectedUsn('ALL');
                }}
                className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
              >
                <option value="ALL">All Sections</option>
                {PORTAL_SECTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              {sectionStudents.length > 0 && (
                <select
                  aria-label="Filter trend by student"
                  value={selectedUsn}
                  onChange={(e) => setSelectedUsn(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold bg-white max-w-[180px]"
                >
                  <option value="ALL">All Students ({sectionStudents.length})</option>
                  {sectionStudents.map((stu) => (
                    <option key={stu.id} value={stu.usn.trim().toUpperCase()}>
                      {stu.usn} · {stu.name}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}

          <div
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            role="group"
            aria-label="Chart metric view"
          >
            <button
              type="button"
              onClick={() => setChartMetric('pct')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer transition ${
                chartMetric === 'pct'
                  ? 'bg-[#1F3D2B] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Attendance %
            </button>
            <button
              type="button"
              onClick={() => setChartMetric('counts')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer transition ${
                chartMetric === 'counts'
                  ? 'bg-[#1F3D2B] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Present / Absent
            </button>
          </div>
        </div>
      </div>

      {/* KPI Pattern Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            6-Month Average
          </div>
          <div
            className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
              summary.avgPct === null
                ? 'text-slate-400'
                : summary.avgPct >= thresholdPct
                  ? 'text-emerald-700'
                  : 'text-red-700'
            }`}
          >
            {summary.avgPct !== null ? `${summary.avgPct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            {summary.totalPresent}/{summary.totalClasses} lectures
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Latest Active Month
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {summary.latest && summary.latest.pct !== null ? `${summary.latest.pct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {summary.latest ? summary.latest.label : 'No entries'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Month-over-Month
          </div>
          <div className="text-base font-bold font-mono tabular-nums mt-0.5 flex items-center gap-1">
            {summary.delta === null ? (
              <span className="text-slate-400">—</span>
            ) : summary.delta >= 0 ? (
              <span className="text-emerald-700 inline-flex items-center gap-1">
                <TrendingUp className="w-4 h-4" />+{summary.delta}%
              </span>
            ) : (
              <span className="text-red-700 inline-flex items-center gap-1">
                <TrendingDown className="w-4 h-4" />
                {summary.delta}%
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500">
            {summary.delta === null ? 'Needs 2+ active months' : 'Change vs prior active month'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Peak Month
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-[#0d9488] mt-0.5">
            {summary.bestMonth && summary.bestMonth.pct !== null
              ? `${summary.bestMonth.pct}%`
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {summary.bestMonth ? summary.bestMonth.label : 'No records yet'}
          </div>
        </div>
      </div>

      {/* Recharts BarChart */}
      {summary.totalClasses === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 py-10 px-4 text-center space-y-1">
          <div className="text-xs font-bold text-slate-700">
            No attendance entries recorded across the last 6 months for this filter.
          </div>
          <p className="text-[11px] text-slate-500">
            Mark and save lectures in the Monthly Attendance Sheet to populate 6-month trend bars.
          </p>
        </div>
      ) : (
        <div className="h-[250px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartMetric === 'pct' ? (
              <BarChart
                data={chartData}
                margin={{ top: 12, right: 16, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#475569', fontSize: 11, fontWeight: 600 }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0].payload as MonthlyPoint;
                    return (
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm text-xs space-y-1">
                        <div className="font-bold text-slate-900">{pt.label}</div>
                        {pt.total === 0 ? (
                          <div className="text-slate-500">No lectures recorded</div>
                        ) : (
                          <>
                            <div className="font-mono tabular-nums font-bold text-slate-800">
                              Attendance: {pt.pct}%
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-600">
                              Present: <span className="text-emerald-700 font-bold">{pt.present}</span> · Absent:{' '}
                              <span className="text-red-700 font-bold">{pt.absent}</span> · Total: {pt.total}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }}
                />
                <ReferenceLine
                  y={thresholdPct}
                  stroke="#dc2626"
                  strokeDasharray="5 4"
                  strokeWidth={1.5}
                  label={{
                    value: `${thresholdPct}% Target`,
                    position: 'insideTopRight',
                    fill: '#dc2626',
                    fontSize: 10,
                    fontWeight: 700,
                  }}
                />
                <Bar dataKey="displayPct" name="Attendance %" radius={[6, 6, 0, 0]} maxBarSize={46}>
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.monthKey}
                      fill={getBarColor(entry.pct, thresholdPct)}
                    />
                  ))}
                </Bar>
              </BarChart>
            ) : (
              <BarChart
                data={chartData}
                margin={{ top: 12, right: 16, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#475569', fontSize: 11, fontWeight: 600 }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '4px' }} />
                <Bar
                  dataKey="present"
                  name="Present Lectures"
                  fill="#0d9488"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={28}
                />
                <Bar
                  dataKey="absent"
                  name="Absent Lectures"
                  fill="#dc2626"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={28}
                />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}

      {/* Legend note */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
        <span>
          Colors: ≥{thresholdPct}% Eligible (Teal) · {thresholdPct - 10}–{thresholdPct - 1}% Borderline (Amber) · &lt;{thresholdPct - 10}% Critical (Red) · No Sessions (Gray)
        </span>
        <span className="font-mono tabular-nums">
          {summary.activeMonthCount} of 6 months with recorded sessions
        </span>
      </div>
    </div>
  );
}
