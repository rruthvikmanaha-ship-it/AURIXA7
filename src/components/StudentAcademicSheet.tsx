import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Plus,
  Save,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_SUBJECTS,
  PORTAL_SECTIONS,
  PX_BRANCHES,
  PX_DEPARTMENTS,
} from '../data/campusData';
import {
  deleteStudentRecordDoc,
  saveStudentRecordDoc,
} from '../services/firestoreService';
import type {
  AcademicEvent,
  AttendanceAuditLog,
  AttendanceEntry,
  AttendanceRecord,
  CampusConfig,
  FaceProfile,
  LectureSession,
  StudentRecord,
  SubjectCatalogItem,
  SubjectMarkRecord,
} from '../types/campus';
import { LecturerFaceAttendance } from './LecturerFaceAttendance';
import { MonthlyAttendanceSheet } from './MonthlyAttendanceSheet';
import { SubjectMarksSheet } from './SubjectMarksSheet';

type AcademicSheetTab = 'details' | 'marks' | 'attendance' | 'face';

interface StudentAcademicSheetProps {
  students: StudentRecord[];
  attendanceRecords: AttendanceRecord[];
  subjectsCatalog?: SubjectCatalogItem[];
  attendanceEntries?: AttendanceEntry[];
  subjectMarks?: SubjectMarkRecord[];
  lectureSessions?: LectureSession[];
  events?: AcademicEvent[];
  faceProfiles?: FaceProfile[];
  attendanceAuditLogs?: AttendanceAuditLog[];
  campusConfig?: CampusConfig | null;
  isHodOrAdmin?: boolean;
  lecturerName?: string;
  uid: string;
  canWrite: boolean;
  readOnlyStudentMode?: boolean;
  studentUsn?: string;
  studentSection?: string;
  subjectsList?: string[];
  initialTab?: AcademicSheetTab;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConfirmDelete?: (title: string, action: () => Promise<void>) => void;
}

const YEAR_OPTIONS = ['1st Year', '2nd Year', '3rd Year', '4th Year'];
const STATUS_OPTIONS: Array<StudentRecord['status']> = ['Active', 'Warning', 'Detained'];

export function StudentAcademicSheet({
  students,
  attendanceRecords,
  subjectsCatalog = [],
  attendanceEntries = [],
  subjectMarks = [],
  lectureSessions = [],
  events = [],
  faceProfiles = [],
  attendanceAuditLogs = [],
  campusConfig = null,
  isHodOrAdmin = false,
  lecturerName = 'Campus Staff',
  uid,
  canWrite,
  readOnlyStudentMode = false,
  studentUsn = '',
  studentSection = '',
  subjectsList = DEFAULT_SUBJECTS,
  initialTab = 'details',
  onToast,
  onConfirmDelete,
}: StudentAcademicSheetProps) {
  const [subTab, setSubTab] = useState<AcademicSheetTab>(
    readOnlyStudentMode ? 'marks' : initialTab
  );
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('ALL');
  const [yearFilter, setYearFilter] = useState('ALL');

  // Local editable rows for Excel-like spreadsheet experience
  const [drafts, setDrafts] = useState<StudentRecord[]>(students);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  // Sync remote Firestore snapshots while preserving unsaved local edits
  useEffect(() => {
    setDrafts((prev) => {
      const prevMap = new Map(prev.map((r) => [r.id, r]));
      const merged = students.map((remote) =>
        dirtyIds.has(remote.id) && prevMap.has(remote.id) ? prevMap.get(remote.id)! : remote
      );
      // Keep unsaved brand-new local rows not yet in Firestore
      const remoteIds = new Set(students.map((s) => s.id));
      const localUnsaved = prev.filter((r) => r.id.startsWith('local-stu-') && !remoteIds.has(r.id));
      return [...localUnsaved, ...merged];
    });
  }, [students, dirtyIds]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drafts.filter((row) => {
      if (readOnlyStudentMode) {
        const matchesOwnUsn =
          studentUsn && row.usn.toLowerCase() === studentUsn.trim().toLowerCase();
        const matchesOwnSec =
          studentSection && row.section.toLowerCase() === studentSection.trim().toLowerCase();
        if (studentUsn && !matchesOwnUsn && studentSection && !matchesOwnSec) {
          return false;
        }
      }
      if (sectionFilter !== 'ALL' && row.section !== sectionFilter) return false;
      if (yearFilter !== 'ALL' && row.year !== yearFilter) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.usn.toLowerCase().includes(q) ||
        row.department.toLowerCase().includes(q) ||
        row.section.toLowerCase().includes(q) ||
        (row.subject || '').toLowerCase().includes(q)
      );
    });
  }, [drafts, search, sectionFilter, yearFilter, readOnlyStudentMode, studentUsn, studentSection]);

  const updateCell = <K extends keyof StudentRecord>(
    id: string,
    field: K,
    value: StudentRecord[K]
  ) => {
    if (readOnlyStudentMode) return;
    setDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const nextRow = { ...row, [field]: value };
        if (field === 'attendedClasses' || field === 'totalClasses') {
          const att = Math.max(0, Number(nextRow.attendedClasses) || 0);
          const tot = Math.max(att, Number(nextRow.totalClasses) || 0);
          nextRow.attendedClasses = att;
          nextRow.totalClasses = tot;
          nextRow.attendancePct = tot > 0 ? Math.round((att / tot) * 100) : 0;
        }
        return nextRow;
      })
    );
    setDirtyIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleAddStudentRow = () => {
    if (readOnlyStudentMode) return;
    const tempId = `local-stu-${Date.now()}`;
    const newRow: StudentRecord = {
      id: tempId,
      ownerUid: uid,
      usn: `4AL23AI${String(drafts.length + 1).padStart(3, '0')}`,
      name: '',
      year: yearFilter !== 'ALL' ? yearFilter : '3rd Year',
      department: PX_DEPARTMENTS[6],
      branch: 'AI/ML',
      section: sectionFilter !== 'ALL' ? sectionFilter : 'AIML-B',
      semester: '5',
      email: '',
      phone: '',
      parentPhone: '',
      subject: subjectsList[0] || DEFAULT_SUBJECTS[0],
      attendancePct: 85,
      attendedClasses: 34,
      totalClasses: 40,
      ia1: 20,
      ia2: 20,
      ia3: 20,
      labScore: 20,
      status: 'Active',
    };
    setDrafts((prev) => [newRow, ...prev]);
    setDirtyIds((prev) => {
      const next = new Set(prev);
      next.add(tempId);
      return next;
    });
    setSubTab('details');
  };

  const handleSaveRow = async (row: StudentRecord) => {
    if (!canWrite) {
      onToast(
        'Verified Admin, HOD, or Staff login required to save student records.',
        'info'
      );
      return;
    }
    if (!row.name.trim() || !row.usn.trim()) {
      onToast('Name and USN are required before saving a student row.', 'error');
      return;
    }
    setSavingId(row.id);
    try {
      const isLocal = row.id.startsWith('local-stu-') || row.id.startsWith('seed-');
      const savedId = await saveStudentRecordDoc(uid, {
        ...row,
        id: row.id.startsWith('local-stu-') ? '' : row.id,
      });
      setDrafts((prev) =>
        prev.map((item) => (item.id === row.id ? { ...row, id: savedId } : item))
      );
      setDirtyIds((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        next.delete(savedId);
        return next;
      });
      onToast(
        isLocal
          ? `Saved ${row.name} (${row.usn}).`
          : `Updated ${row.name} (${row.usn}).`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save student row.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAllDirty = async () => {
    if (!canWrite) {
      onToast('Verified Staff/Admin login required to save student records.', 'info');
      return;
    }
    const pendingRows = drafts.filter((r) => dirtyIds.has(r.id));
    if (pendingRows.length === 0) return;
    setSavingAll(true);
    let savedCount = 0;
    try {
      for (const row of pendingRows) {
        if (!row.name.trim() || !row.usn.trim()) continue;
        const savedId = await saveStudentRecordDoc(uid, {
          ...row,
          id: row.id.startsWith('local-stu-') ? '' : row.id,
        });
        savedCount += 1;
        setDrafts((prev) =>
          prev.map((item) => (item.id === row.id ? { ...row, id: savedId } : item))
        );
      }
      setDirtyIds(new Set());
      onToast(`Saved ${savedCount} modified student row(s).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk save failed.', 'error');
    } finally {
      setSavingAll(false);
    }
  };

  const handleDeleteRow = (row: StudentRecord) => {
    if (row.id.startsWith('local-stu-')) {
      setDrafts((prev) => prev.filter((item) => item.id !== row.id));
      setDirtyIds((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      return;
    }
    if (!canWrite) {
      onToast('Verified Staff/Admin role required to remove student records.', 'info');
      return;
    }
    const runDelete = async () => {
      await deleteStudentRecordDoc(row.id);
      setDrafts((prev) => prev.filter((item) => item.id !== row.id));
      onToast(`Removed ${row.name} (${row.usn}).`, 'success');
    };
    if (onConfirmDelete) {
      onConfirmDelete(`Delete student record ${row.name} (${row.usn})?`, runDelete);
    } else {
      void runDelete();
    }
  };

  const dirtyCount = dirtyIds.size;

  return (
    <div className="space-y-3">
      {/* Compact Header & Sub-Tab Strip */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Table2 className="w-4 h-4 text-[#1F3D2B]" />
          <h2 className="text-sm font-bold text-slate-900">
            {readOnlyStudentMode
              ? 'Student Marks & Attendance Overview'
              : 'Student Details Sheet, Marks & Attendance Register'}
          </h2>
          <span className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-mono font-semibold text-slate-700 tabular-nums">
            {visibleRows.length} rows
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!readOnlyStudentMode && (
            <button
              type="button"
              onClick={() => setSubTab('details')}
              className={`px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
                subTab === 'details'
                  ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              Student Details Grid
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('marks')}
            className={`px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
              subTab === 'marks'
                ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
            }`}
          >
            Marks Information
          </button>
          <button
            type="button"
            onClick={() => setSubTab('attendance')}
            className={`px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
              subTab === 'attendance'
                ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
            }`}
          >
            Attendance Management
          </button>
          {!readOnlyStudentMode && (
            <button
              type="button"
              onClick={() => setSubTab('face')}
              className={`px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
                subTab === 'face'
                  ? 'bg-[#2563eb] text-white border-[#2563eb]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              Smart Face Attendance
            </button>
          )}
        </div>
      </div>

      {/* Filter & Spreadsheet Action Toolbar (Details Grid Tab Only) */}
      {subTab === 'details' && !readOnlyStudentMode && (
        <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, USN, dept..."
                className="w-full rounded-lg border border-slate-300 pl-8 pr-2.5 py-1.5 text-xs bg-white"
              />
            </div>
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Sections</option>
              {PORTAL_SECTIONS.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Years</option>
              {YEAR_OPTIONS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dirtyCount > 0 && (
              <button
                type="button"
                disabled={savingAll}
                onClick={() => void handleSaveAllDirty()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {savingAll ? 'Saving...' : `Save All (${dirtyCount})`}
              </button>
            )}
            <button
              type="button"
              onClick={handleAddStudentRow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Student Row
            </button>
          </div>
        </div>
      )}

      {/* SUB-TAB 1: EXCEL-LIKE STUDENT DETAILS DATA GRID */}
      {subTab === 'details' && !readOnlyStudentMode && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="px-2 py-2 border-r border-slate-200 w-9 text-center">#</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[112px]">USN</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[148px]">Student Name</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[96px]">Year</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[185px]">Department</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[92px]">Branch</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[95px]">Section</th>
                  <th className="px-2 py-2 border-r border-slate-200 w-14 text-center">Sem</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[165px]">Email</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[116px]">Phone</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[116px]">Parent Phone</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[90px]">Status</th>
                  <th className="px-2 py-2 text-right min-w-[106px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleRows.map((row, idx) => {
                  const isDirty = dirtyIds.has(row.id);
                  const isSaving = savingId === row.id;
                  return (
                    <tr
                      key={row.id}
                      className={
                        isDirty
                          ? 'bg-amber-50/70 hover:bg-amber-50'
                          : 'hover:bg-slate-50/80'
                      }
                    >
                      <td className="px-2 py-1.5 border-r border-slate-200 text-center font-mono text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.usn}
                          onChange={(e) =>
                            updateCell(row.id, 'usn', e.target.value.toUpperCase())
                          }
                          aria-label={`USN row ${idx + 1}`}
                          className="w-full rounded px-1.5 py-1 font-mono font-semibold text-slate-900 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.name}
                          placeholder="Full Name"
                          onChange={(e) => updateCell(row.id, 'name', e.target.value)}
                          aria-label={`Name row ${idx + 1}`}
                          className="w-full rounded px-1.5 py-1 font-semibold text-slate-900 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          value={row.year}
                          onChange={(e) => updateCell(row.id, 'year', e.target.value)}
                          aria-label={`Year row ${idx + 1}`}
                          className="w-full rounded px-1 py-1 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        >
                          {YEAR_OPTIONS.map((yr) => (
                            <option key={yr} value={yr}>
                              {yr}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          value={row.department}
                          onChange={(e) => updateCell(row.id, 'department', e.target.value)}
                          aria-label={`Department row ${idx + 1}`}
                          className="w-full rounded px-1 py-1 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        >
                          {PX_DEPARTMENTS.map((dept) => (
                            <option key={dept} value={dept}>
                              {dept}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          value={row.branch}
                          onChange={(e) => updateCell(row.id, 'branch', e.target.value)}
                          className="w-full rounded px-1 py-1 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        >
                          {PX_BRANCHES.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          value={row.section}
                          onChange={(e) => updateCell(row.id, 'section', e.target.value)}
                          className="w-full rounded px-1 py-1 bg-transparent font-semibold focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        >
                          {PORTAL_SECTIONS.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.semester}
                          onChange={(e) => updateCell(row.id, 'semester', e.target.value)}
                          className="w-full rounded px-1 py-1 text-center font-mono bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="email"
                          value={row.email || ''}
                          placeholder="usn@aiet.org.in"
                          onChange={(e) => updateCell(row.id, 'email', e.target.value)}
                          className="w-full rounded px-1.5 py-1 font-mono bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.phone || ''}
                          placeholder="+91 ..."
                          onChange={(e) => updateCell(row.id, 'phone', e.target.value)}
                          className="w-full rounded px-1.5 py-1 font-mono bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.parentPhone || ''}
                          placeholder="+91 ..."
                          onChange={(e) => updateCell(row.id, 'parentPhone', e.target.value)}
                          className="w-full rounded px-1.5 py-1 font-mono bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          value={row.status}
                          onChange={(e) =>
                            updateCell(
                              row.id,
                              'status',
                              e.target.value as StudentRecord['status']
                            )
                          }
                          className={`w-full rounded px-1 py-1 font-bold bg-transparent focus:bg-white ${
                            row.status === 'Active'
                              ? 'text-emerald-700'
                              : row.status === 'Warning'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleSaveRow(row)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${
                              isDirty
                                ? 'bg-[#2563eb] text-white hover:brightness-105'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                            title="Save student row"
                          >
                            <Save className="w-3 h-3" />
                            {isSaving ? '...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row)}
                            className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            title="Delete student row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={13} className="px-4 py-6 text-center text-slate-500">
                      No matching student records. Click &quot;Add Student Row&quot; to insert one.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>
              Click any cell (USN, Name, Year, Department, Phone) to edit inline like a spreadsheet, then click Save.
            </span>
            <span className="font-mono">Student Academic Roster</span>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: SUBJECT-WISE MARKS MANAGEMENT SHEET */}
      {subTab === 'marks' && !readOnlyStudentMode && (
        <SubjectMarksSheet
          students={drafts}
          subjectsCatalog={subjectsCatalog}
          subjectMarks={subjectMarks}
          uid={uid}
          lecturerName={lecturerName}
          canWrite={canWrite}
          onToast={onToast}
        />
      )}

      {subTab === 'marks' && readOnlyStudentMode && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="px-2 py-2 border-r border-slate-200 w-9 text-center">#</th>
                  <th className="px-2 py-2 border-r border-slate-200">USN</th>
                  <th className="px-2 py-2 border-r border-slate-200">Student Name</th>
                  <th className="px-2 py-2 border-r border-slate-200">Section</th>
                  <th className="px-2 py-2 border-r border-slate-200 min-w-[165px]">Subject</th>
                  <th className="px-2 py-2 border-r border-slate-200 w-20 text-center">IA-1 /30</th>
                  <th className="px-2 py-2 border-r border-slate-200 w-20 text-center">IA-2 /30</th>
                  <th className="px-2 py-2 border-r border-slate-200 w-20 text-center">IA-3 /30</th>
                  <th className="px-2 py-2 border-r border-slate-200 w-20 text-center">Lab /25</th>
                  <th className="px-2 py-2 border-r border-slate-200 w-24 text-center">Total /115</th>
                  <th className="px-2 py-2 w-16 text-center">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleRows.map((row, idx) => {
                  const total =
                    (Number(row.ia1) || 0) +
                    (Number(row.ia2) || 0) +
                    (Number(row.ia3) || 0) +
                    (Number(row.labScore) || 0);
                  const pct = Math.round((total / 115) * 100);
                  return (
                    <tr key={`marks-${row.id}`} className="hover:bg-slate-50/70">
                      <td className="px-2 py-1.5 border-r border-slate-200 text-center font-mono text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="px-2 py-1.5 border-r border-slate-200 font-mono font-semibold text-slate-800">
                        {row.usn}
                      </td>
                      <td className="px-2 py-1.5 border-r border-slate-200 font-semibold text-slate-900">
                        {row.name}
                      </td>
                      <td className="px-2 py-1.5 border-r border-slate-200 font-semibold text-slate-700">
                        {row.section}
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <span className="px-1.5 text-slate-700">
                          {row.subject || subjectsList[0]}
                        </span>
                      </td>
                      {(['ia1', 'ia2', 'ia3', 'labScore'] as const).map((field) => (
                        <td key={field} className="p-1 border-r border-slate-200 text-center">
                          <span className="font-mono font-semibold tabular-nums">
                            {row[field]}
                          </span>
                        </td>
                      ))}
                      <td className="px-2 py-1.5 border-r border-slate-200 text-center font-mono font-bold text-slate-900 tabular-nums">
                        {total} / 115
                      </td>
                      <td
                        className={`px-2 py-1.5 text-center font-mono font-bold tabular-nums ${
                          pct >= 75
                            ? 'text-emerald-700'
                            : pct >= 50
                              ? 'text-blue-700'
                              : 'text-red-700'
                        }`}
                      >
                        {pct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: EXCEL-STYLE MONTHLY ATTENDANCE MANAGEMENT */}
      {subTab === 'attendance' && (
        <div className="space-y-3">
          {!readOnlyStudentMode && (
            <MonthlyAttendanceSheet
              students={drafts}
              subjectsCatalog={subjectsCatalog}
              attendanceEntries={attendanceEntries}
              lectureSessions={lectureSessions}
              events={events}
              uid={uid}
              lecturerName={lecturerName}
              canWrite={canWrite}
              isHodOrAdmin={isHodOrAdmin}
              campusConfig={campusConfig}
              attendanceAuditLogs={attendanceAuditLogs}
              onToast={onToast}
              onConfirmAction={
                onConfirmDelete
                  ? (title, _description, action) => onConfirmDelete(title, action)
                  : undefined
              }
            />
          )}

          {/* Preserved Recent Official Session Log Summary */}
          {attendanceRecords.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Recent Attendance Session Log ({attendanceRecords.length})
              </h3>
              <div className="divide-y divide-slate-100">
                {attendanceRecords.slice(0, 6).map((rec) => (
                  <div
                    key={rec.id}
                    className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{rec.subject}</span>
                      <span className="text-slate-500">
                        {' '}
                        · {rec.section} · {rec.date}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums">
                      <span className="text-emerald-700 font-semibold">
                        {rec.presentUsns.length} present
                      </span>
                      {' · '}
                      <span className="text-red-700 font-semibold">
                        {rec.absentUsns.length} absent
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: SMART FACE ATTENDANCE & ENROLLMENT */}
      {subTab === 'face' && !readOnlyStudentMode && (
        <LecturerFaceAttendance
          students={drafts}
          subjectsCatalog={subjectsCatalog}
          faceProfiles={faceProfiles}
          attendanceEntries={attendanceEntries}
          uid={uid}
          lecturerName={lecturerName}
          canWrite={canWrite}
          onToast={onToast}
        />
      )}
    </div>
  );
}
