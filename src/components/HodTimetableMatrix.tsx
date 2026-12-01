import { useEffect, useMemo, useState } from 'react';
import {
  CalendarRange,
  Download,
  Printer,
  Save,
  Trash2,
} from 'lucide-react';
import {
  PERIOD_TIMES,
  PORTAL_SECTIONS,
  PX_BRANCHES,
} from '../data/campusData';
import { exportExcelSpreadsheet, printSheetViaIframe } from '../lib/excelExport';
import {
  deleteWeeklyTimetableDoc,
  saveWeeklyTimetableDoc,
} from '../services/firestoreService';
import type {
  WeeklyTimetableRecord,
  WeeklyTimetableSlot,
} from '../types/campus';

const DAYS_MON_SAT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseRangeTimes(label: string): { startTime: string; endTime: string } {
  const parts = label.split(/[–-]/).map((s) => s.trim());
  const to24 = (raw: string, isPmThreshold = false) => {
    const [hhStr, mmStr] = raw.split(':');
    let hh = Number(hhStr) || 9;
    const mm = String(Number(mmStr) || 0).padStart(2, '0');
    if (isPmThreshold || hh <= 6) hh += 12;
    return `${String(hh).padStart(2, '0')}:${mm}`;
  };
  return {
    startTime: to24(parts[0] || '9:00', false),
    endTime: to24(parts[1] || '9:50', false),
  };
}

function buildBlankWeeklySlots(): WeeklyTimetableSlot[] {
  const slots: WeeklyTimetableSlot[] = [];
  for (const day of DAYS_MON_SAT) {
    let lecturePeriod = 0;
    PERIOD_TIMES.forEach((slotDef, idx) => {
      const times = parseRangeTimes(slotDef.label);
      if (slotDef.isBreak) {
        slots.push({
          day,
          period: idx + 1,
          startTime: times.startTime,
          endTime: times.endTime,
          subject: slotDef.label.includes('10:40') ? 'Tea Break' : 'Lunch Break',
          teacher: '',
          room: '',
          isBreak: true,
        });
      } else {
        lecturePeriod += 1;
        slots.push({
          day,
          period: lecturePeriod,
          startTime: times.startTime,
          endTime: times.endTime,
          subject: '',
          teacher: '',
          room: '',
          isBreak: false,
        });
      }
    });
  }
  return slots;
}

interface HodTimetableMatrixProps {
  weeklyTimetables: WeeklyTimetableRecord[];
  uid: string;
  staffName: string;
  canWrite: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConfirmDelete?: (title: string, action: () => Promise<void>) => void;
}

export function HodTimetableMatrix({
  weeklyTimetables,
  uid,
  staffName,
  canWrite,
  onToast,
  onConfirmDelete,
}: HodTimetableMatrixProps) {
  const [editingId, setEditingId] = useState('');
  const [title, setTitle] = useState('AIML 5th Sem Section B Official Timetable');
  const [academicYear, setAcademicYear] = useState('2026-27');
  const [branch, setBranch] = useState('AI/ML');
  const [semester, setSemester] = useState('5');
  const [section, setSection] = useState('AIML-B');
  const [groupName, setGroupName] = useState('All Groups');
  const [slots, setSlots] = useState<WeeklyTimetableSlot[]>(buildBlankWeeklySlots);
  const [saving, setSaving] = useState(false);

  const loadTemplate = (wt: WeeklyTimetableRecord) => {
    setEditingId(wt.id);
    setTitle(wt.title);
    setAcademicYear(wt.academicYear);
    setBranch(wt.branch);
    setSemester(wt.semester);
    setSection(wt.section);
    setGroupName(wt.groupName || 'All Groups');
    const blank = buildBlankWeeklySlots();
    const merged = blank.map((cell) => {
      if (cell.isBreak) return cell;
      const found = wt.slots.find(
        (s) => !s.isBreak && s.day === cell.day && s.period === cell.period
      );
      return found ? { ...cell, ...found } : cell;
    });
    setSlots(merged);
  };

  const updateSlotField = (
    day: string,
    period: number,
    field: 'subject' | 'teacher' | 'room',
    value: string
  ) => {
    setSlots((prev) =>
      prev.map((s) =>
        !s.isBreak && s.day === day && s.period === period ? { ...s, [field]: value } : s
      )
    );
  };

  const handleSaveMatrix = async () => {
    if (!canWrite) {
      onToast('HOD or Admin access required to publish timetable matrix.', 'info');
      return;
    }
    setSaving(true);
    try {
      const savedId = await saveWeeklyTimetableDoc(
        uid,
        staffName,
        {
          id: editingId,
          title,
          academicYear,
          branch,
          semester,
          section,
          groupName,
          slots,
        },
        true
      );
      setEditingId(savedId);
      onToast('Weekly Timetable Matrix saved and synced to Lecturer & Student schedules.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save weekly timetable.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportMatrix = () => {
    const colHeaders = ['Day', ...PERIOD_TIMES.map((p) => p.label)];
    const rows = DAYS_MON_SAT.map((day) => {
      let lecIdx = 0;
      const cells = PERIOD_TIMES.map((pDef) => {
        if (pDef.isBreak) return pDef.label.includes('10:40') ? 'Tea Break' : 'Lunch Break';
        lecIdx += 1;
        const cell = slots.find((s) => !s.isBreak && s.day === day && s.period === lecIdx);
        if (!cell?.subject) return '—';
        return `${cell.subject}${cell.teacher ? ` (${cell.teacher})` : ''}${cell.room ? ` [${cell.room}]` : ''}`;
      });
      return [day, ...cells];
    });
    exportExcelSpreadsheet(`Timetable_${section}_${academicYear}`, [
      { name: section, headers: colHeaders, rows },
    ]);
    onToast('Weekly Timetable Matrix exported to Excel.', 'success');
  };

  const handlePrintMatrix = () => {
    const colHeaders = ['Day', ...PERIOD_TIMES.map((p) => p.label)];
    const rows = DAYS_MON_SAT.map((day) => {
      let lecIdx = 0;
      const cells = PERIOD_TIMES.map((pDef) => {
        if (pDef.isBreak) return pDef.label.includes('10:40') ? 'Tea Break' : 'Lunch Break';
        lecIdx += 1;
        const cell = slots.find((s) => !s.isBreak && s.day === day && s.period === lecIdx);
        return cell?.subject ? `${cell.subject} (${cell.room || 'Room'})` : '—';
      });
      return [day, ...cells];
    });
    printSheetViaIframe(title, `${branch} · Sem ${semester} · ${section} (${academicYear})`, colHeaders, rows);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarRange className="w-4 h-4 text-[#1F3D2B]" />
            <h3 className="text-sm font-bold text-slate-900">
              HOD Weekly Timetable Matrix Builder (Mon – Sat)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId('');
                  setSlots(buildBlankWeeklySlots());
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                + Blank Matrix
              </button>
            )}
            <button
              type="button"
              onClick={handleExportMatrix}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Excel
            </button>
            <button
              type="button"
              onClick={handlePrintMatrix}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button
              type="button"
              disabled={saving || !canWrite}
              onClick={() => void handleSaveMatrix()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Syncing...' : 'Save & Sync Timetable'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
          <div className="col-span-2">
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Academic Year</label>
            <input
              type="text"
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Branch</label>
            <select
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
            >
              {PX_BRANCHES.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Semester</label>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
            >
              {['1', '2', '3', '4', '5', '6', '7', '8'].map((s) => (
                <option key={s} value={s}>Sem {s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Section</label>
            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
            >
              {PORTAL_SECTIONS.map((sec) => (
                <option key={sec} value={sec}>{sec}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Editable Mon–Sat × Period Matrix */}
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-[#1F3D2B] text-white">
                <th className="px-2.5 py-2 border-r border-emerald-900/60 w-16 text-left">Day</th>
                {(() => {
                  let lec = 0;
                  return PERIOD_TIMES.map((pDef, idx) => {
                    if (!pDef.isBreak) lec += 1;
                    return (
                      <th
                        key={idx}
                        className={`px-2 py-2 border-r border-emerald-900/60 text-center ${
                          pDef.isBreak ? 'bg-amber-900/80 min-w-[78px]' : 'min-w-[148px]'
                        }`}
                      >
                        <div>{pDef.isBreak ? (pDef.label.includes('10:40') ? 'Tea' : 'Lunch') : `Period ${lec}`}</div>
                        <div className="text-[9px] font-mono opacity-80">{pDef.label}</div>
                      </th>
                    );
                  });
                })()}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {DAYS_MON_SAT.map((day) => {
                let lecPeriod = 0;
                return (
                  <tr key={day} className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-2 border-r border-slate-200 font-bold text-slate-900 bg-slate-50">
                      {day}
                    </td>
                    {PERIOD_TIMES.map((pDef, idx) => {
                      if (pDef.isBreak) {
                        return (
                          <td
                            key={`${day}-brk-${idx}`}
                            className="px-1.5 py-2 border-r border-slate-200 bg-amber-50/70 text-center text-[10px] font-bold text-amber-800"
                          >
                            {pDef.label.includes('10:40') ? 'TEA' : 'LUNCH'}
                          </td>
                        );
                      }
                      lecPeriod += 1;
                      const currentPeriod = lecPeriod;
                      const slot = slots.find(
                        (s) => !s.isBreak && s.day === day && s.period === currentPeriod
                      );
                      return (
                        <td key={`${day}-p-${currentPeriod}`} className="p-1.5 border-r border-slate-200 align-top">
                          <div className="space-y-1">
                            <input
                              type="text"
                              placeholder="Subject / Lab"
                              value={slot?.subject || ''}
                              onChange={(e) =>
                                updateSlotField(day, currentPeriod, 'subject', e.target.value)
                              }
                              className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-semibold text-slate-900 bg-white focus:border-blue-500 focus:outline-none"
                            />
                            <div className="grid grid-cols-2 gap-1">
                              <input
                                type="text"
                                placeholder="Faculty"
                                value={slot?.teacher || ''}
                                onChange={(e) =>
                                  updateSlotField(day, currentPeriod, 'teacher', e.target.value)
                                }
                                className="w-full rounded border border-slate-200 px-1 py-0.5 text-[10px] text-slate-700 bg-slate-50"
                              />
                              <input
                                type="text"
                                placeholder="Room"
                                value={slot?.room || ''}
                                onChange={(e) =>
                                  updateSlotField(day, currentPeriod, 'room', e.target.value)
                                }
                                className="w-full rounded border border-slate-200 px-1 py-0.5 text-[10px] font-mono text-slate-700 bg-slate-50"
                              />
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Saved Weekly Matrix Directory */}
      {weeklyTimetables.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Published Weekly Timetable Matrices ({weeklyTimetables.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {weeklyTimetables.map((wt) => (
              <div
                key={wt.id}
                className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 bg-slate-50/50"
              >
                <div>
                  <div className="text-xs font-bold text-slate-900">{wt.title}</div>
                  <div className="text-[11px] text-slate-600">
                    {wt.branch} · Sem {wt.semester} · {wt.section} ({wt.academicYear})
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => loadTemplate(wt)}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-[#2563eb] cursor-pointer"
                  >
                    Load &amp; Edit
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => {
                        const run = async () => {
                          await deleteWeeklyTimetableDoc(wt.id);
                          onToast('Timetable matrix deleted.', 'success');
                        };
                        if (onConfirmDelete) {
                          onConfirmDelete(`Delete weekly timetable "${wt.title}"?`, run);
                        } else {
                          void run();
                        }
                      }}
                      className="p-1.5 rounded-md text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function WeeklyTimetableGridView({
  weeklyTimetables,
  defaultSection,
}: {
  weeklyTimetables: WeeklyTimetableRecord[];
  defaultSection?: string;
}) {
  const [selectedId, setSelectedId] = useState(
    () =>
      weeklyTimetables.find((w) => !defaultSection || w.section === defaultSection)?.id ||
      weeklyTimetables[0]?.id ||
      ''
  );

  useEffect(() => {
    if (
      weeklyTimetables.length > 0 &&
      !weeklyTimetables.some((w) => w.id === selectedId)
    ) {
      const preferred =
        weeklyTimetables.find((w) => !defaultSection || w.section === defaultSection) ||
        weeklyTimetables[0];
      setSelectedId(preferred.id);
    }
  }, [weeklyTimetables, selectedId, defaultSection]);

  const active = useMemo(
    () => weeklyTimetables.find((w) => w.id === selectedId) || weeklyTimetables[0] || null,
    [weeklyTimetables, selectedId]
  );

  if (!active) return null;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarRange className="w-4 h-4 text-[#1F3D2B]" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">{active.title}</h3>
            <p className="text-[11px] text-slate-500">
              {active.branch} · Sem {active.semester} · {active.section} ({active.academicYear})
            </p>
          </div>
        </div>
        {weeklyTimetables.length > 1 && (
          <select
            value={active.id}
            onChange={(e) => setSelectedId(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
          >
            {weeklyTimetables.map((w) => (
              <option key={w.id} value={w.id}>
                {w.section} — {w.title}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="bg-[#1F3D2B] text-white">
              <th className="px-2.5 py-2 border-r border-emerald-900/60 w-16 text-left">Day</th>
              {(() => {
                let lec = 0;
                return PERIOD_TIMES.map((pDef, idx) => {
                  if (!pDef.isBreak) lec += 1;
                  return (
                    <th
                      key={idx}
                      className={`px-2 py-2 border-r border-emerald-900/60 text-center ${
                        pDef.isBreak ? 'bg-amber-900/80 min-w-[70px]' : 'min-w-[120px]'
                      }`}
                    >
                      <div>{pDef.isBreak ? (pDef.label.includes('10:40') ? 'Tea' : 'Lunch') : `P${lec}`}</div>
                      <div className="text-[9px] font-mono opacity-80">{pDef.label}</div>
                    </th>
                  );
                });
              })()}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {DAYS_MON_SAT.map((day) => {
              let lec = 0;
              return (
                <tr key={day} className="hover:bg-slate-50">
                  <td className="px-2.5 py-2 border-r border-slate-200 font-bold text-slate-900 bg-slate-50">
                    {day}
                  </td>
                  {PERIOD_TIMES.map((pDef, idx) => {
                    if (pDef.isBreak) {
                      return (
                        <td
                          key={`${day}-vb-${idx}`}
                          className="px-1.5 py-2 border-r border-slate-200 bg-amber-50/70 text-center text-[10px] font-bold text-amber-800"
                        >
                          {pDef.label.includes('10:40') ? 'TEA' : 'LUNCH'}
                        </td>
                      );
                    }
                    lec += 1;
                    const slot = active.slots.find(
                      (s) => !s.isBreak && s.day === day && s.period === lec
                    );
                    return (
                      <td key={`${day}-vp-${lec}`} className="px-2 py-2 border-r border-slate-200">
                        {slot?.subject ? (
                          <div>
                            <div className="font-bold text-slate-900">{slot.subject}</div>
                            <div className="text-[10px] text-slate-500">
                              {[slot.teacher, slot.room].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
