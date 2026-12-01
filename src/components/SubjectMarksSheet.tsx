import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Download,
  Printer,
  Save,
  Search,
  Settings2,
} from 'lucide-react';
import { PORTAL_SECTIONS, PX_BRANCHES } from '../data/campusData';
import { exportExcelSpreadsheet, printSheetViaIframe } from '../lib/excelExport';
import { saveSubjectMarkDoc } from '../services/firestoreService';
import type {
  MarkExamTypeFilter,
  StudentRecord,
  SubjectCatalogItem,
  SubjectMarkRecord,
} from '../types/campus';

interface SubjectMarksSheetProps {
  students: StudentRecord[];
  subjectsCatalog: SubjectCatalogItem[];
  subjectMarks: SubjectMarkRecord[];
  uid: string;
  lecturerName: string;
  canWrite: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const EXAM_FILTER_OPTIONS: Array<{ id: MarkExamTypeFilter; label: string }> = [
  { id: 'ALL', label: 'All Assessments Sheet' },
  { id: 'IA1', label: 'Internal Assessment 1 (IA 1)' },
  { id: 'IA2', label: 'Internal Assessment 2 (IA 2)' },
  { id: 'IA3', label: 'Internal Assessment 3 (IA 3)' },
  { id: 'ASSIGNMENT', label: 'Assignment Marks' },
  { id: 'PRACTICAL', label: 'Practical Marks' },
  { id: 'MODEL', label: 'Model Examination' },
  { id: 'OTHER', label: 'Other / Custom Assessment' },
];

interface DraftMarkRow {
  usn: string;
  studentName: string;
  branch: string;
  semester: string;
  section: string;
  ia1: number;
  ia2: number;
  ia3: number;
  assignmentMarks: number;
  practicalMarks: number;
  modelMarks: number;
  otherMarks: number;
  examDetails: string;
}

export function SubjectMarksSheet({
  students,
  subjectsCatalog,
  subjectMarks,
  uid,
  lecturerName,
  canWrite,
  onToast,
}: SubjectMarksSheetProps) {
  const [branchFilter, setBranchFilter] = useState('AI/ML');
  const [semesterFilter, setSemesterFilter] = useState('5');
  const [sectionFilter, setSectionFilter] = useState('AIML-B');
  const [selectedSubjectCode, setSelectedSubjectCode] = useState(
    subjectsCatalog[0]?.subjectCode || 'BCS501'
  );
  const [examFilter, setExamFilter] = useState<MarkExamTypeFilter>('ALL');
  const [search, setSearch] = useState('');

  // Configurable maximum marks & custom assessment label for the active subject sheet
  const [showMaxConfig, setShowMaxConfig] = useState(false);
  const [maxConfig, setMaxConfig] = useState({
    maxIa1: 30,
    maxIa2: 30,
    maxIa3: 30,
    maxAssignment: 10,
    maxPractical: 25,
    maxModel: 100,
    otherLabel: 'Quiz / Viva',
    maxOther: 0,
  });

  const [draftsByUsn, setDraftsByUsn] = useState<Record<string, DraftMarkRow>>({});
  const [dirtyUsns, setDirtyUsns] = useState<Set<string>>(new Set());
  const [savingUsn, setSavingUsn] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  const availableSubjects = useMemo(() => {
    const filtered = subjectsCatalog.filter(
      (s) =>
        (branchFilter === 'ALL' || s.branch === branchFilter) &&
        (semesterFilter === 'ALL' || s.semester === semesterFilter)
    );
    return filtered.length > 0 ? filtered : subjectsCatalog;
  }, [subjectsCatalog, branchFilter, semesterFilter]);

  useEffect(() => {
    if (
      availableSubjects.length > 0 &&
      !availableSubjects.some((s) => s.subjectCode === selectedSubjectCode)
    ) {
      setSelectedSubjectCode(availableSubjects[0].subjectCode);
    }
  }, [availableSubjects, selectedSubjectCode]);

  const activeSubject = useMemo(
    () =>
      availableSubjects.find((s) => s.subjectCode === selectedSubjectCode) ||
      subjectsCatalog.find((s) => s.subjectCode === selectedSubjectCode) ||
      availableSubjects[0] || {
        id: 'subj-BCS501',
        ownerUid: uid,
        visibility: 'campus' as const,
        subjectCode: 'BCS501',
        subjectName: 'Data Structures & Applications',
        branch: 'AI/ML',
        semester: '5',
      },
    [availableSubjects, subjectsCatalog, selectedSubjectCode, uid]
  );

  const rosterStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students
      .filter((stu) => {
        if (branchFilter !== 'ALL' && stu.branch !== branchFilter) return false;
        if (semesterFilter !== 'ALL' && stu.semester !== semesterFilter) return false;
        if (sectionFilter !== 'ALL' && stu.section !== sectionFilter) return false;
        if (!q) return true;
        return stu.usn.toLowerCase().includes(q) || stu.name.toLowerCase().includes(q);
      })
      .sort((a, b) => a.usn.localeCompare(b.usn));
  }, [students, branchFilter, semesterFilter, sectionFilter, search]);

  const existingSubjectMarksMap = useMemo(() => {
    const map = new Map<string, SubjectMarkRecord>();
    for (const rec of subjectMarks) {
      if (rec.subjectCode === activeSubject.subjectCode) {
        map.set(rec.usn.toUpperCase(), rec);
      }
    }
    return map;
  }, [subjectMarks, activeSubject.subjectCode]);

  // Sync maxConfig from existing subject records when switching subject
  useEffect(() => {
    const first = Array.from(existingSubjectMarksMap.values())[0];
    if (first) {
      setMaxConfig({
        maxIa1: first.maxIa1 ?? 30,
        maxIa2: first.maxIa2 ?? 30,
        maxIa3: first.maxIa3 ?? 30,
        maxAssignment: first.maxAssignment ?? 10,
        maxPractical: first.maxPractical ?? 25,
        maxModel: first.maxModel ?? 100,
        otherLabel: first.otherLabel || 'Quiz / Viva',
        maxOther: first.maxOther ?? 0,
      });
    }
  }, [activeSubject.subjectCode, existingSubjectMarksMap]);

  // Reset dirty rows when switching subject
  useEffect(() => {
    setDirtyUsns(new Set());
  }, [activeSubject.subjectCode]);

  // Hydrate drafts without clobbering dirty rows
  useEffect(() => {
    setDraftsByUsn((prev) => {
      const next: Record<string, DraftMarkRow> = {};
      for (const stu of rosterStudents) {
        const key = stu.usn.toUpperCase();
        if (dirtyUsns.has(key) && prev[key]) {
          next[key] = prev[key];
          continue;
        }
        const saved = existingSubjectMarksMap.get(key);
        next[key] = {
          usn: key,
          studentName: stu.name,
          branch: stu.branch,
          semester: stu.semester,
          section: stu.section,
          ia1: saved ? saved.ia1 : 0,
          ia2: saved ? saved.ia2 : 0,
          ia3: saved ? saved.ia3 : 0,
          assignmentMarks: saved ? saved.assignmentMarks : 0,
          practicalMarks: saved ? saved.practicalMarks : 0,
          modelMarks: saved ? saved.modelMarks : 0,
          otherMarks: saved ? saved.otherMarks : 0,
          examDetails: saved?.examDetails || 'Odd Sem 2026–27 Evaluation',
        };
      }
      return next;
    });
  }, [rosterStudents, existingSubjectMarksMap, dirtyUsns]);

  const updateMarkCell = <K extends keyof DraftMarkRow>(
    usn: string,
    field: K,
    value: DraftMarkRow[K]
  ) => {
    if (!canWrite) return;
    const key = usn.toUpperCase();
    setDraftsByUsn((prev) => {
      const cur = prev[key];
      if (!cur) return prev;
      return {
        ...prev,
        [key]: { ...cur, [field]: value },
      };
    });
    setDirtyUsns((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const computeRowSummary = (row: DraftMarkRow) => {
    const total =
      (Number(row.ia1) || 0) +
      (Number(row.ia2) || 0) +
      (Number(row.ia3) || 0) +
      (Number(row.assignmentMarks) || 0) +
      (Number(row.practicalMarks) || 0) +
      (Number(row.modelMarks) || 0) +
      (maxConfig.maxOther > 0 ? Number(row.otherMarks) || 0 : 0);

    const maxTotal = Math.max(
      1,
      maxConfig.maxIa1 +
        maxConfig.maxIa2 +
        maxConfig.maxIa3 +
        maxConfig.maxAssignment +
        maxConfig.maxPractical +
        maxConfig.maxModel +
        maxConfig.maxOther
    );
    const pct = Math.round((total / maxTotal) * 1000) / 10;
    return { total, maxTotal, pct };
  };

  const saveOneRow = async (row: DraftMarkRow) => {
    if (!canWrite) {
      onToast('Verified Lecturer, HOD, or Admin login required to save subject marks.', 'info');
      return;
    }
    const key = row.usn.toUpperCase();
    setSavingUsn(key);
    try {
      await saveSubjectMarkDoc(uid, lecturerName, {
        usn: key,
        studentName: row.studentName,
        branch: row.branch,
        semester: row.semester,
        section: row.section,
        subjectCode: activeSubject.subjectCode,
        subjectName: activeSubject.subjectName,
        ia1: row.ia1,
        ia2: row.ia2,
        ia3: row.ia3,
        assignmentMarks: row.assignmentMarks,
        practicalMarks: row.practicalMarks,
        modelMarks: row.modelMarks,
        otherLabel: maxConfig.otherLabel,
        otherMarks: maxConfig.maxOther > 0 ? row.otherMarks : 0,
        maxIa1: maxConfig.maxIa1,
        maxIa2: maxConfig.maxIa2,
        maxIa3: maxConfig.maxIa3,
        maxAssignment: maxConfig.maxAssignment,
        maxPractical: maxConfig.maxPractical,
        maxModel: maxConfig.maxModel,
        maxOther: maxConfig.maxOther,
        examDetails: row.examDetails,
      });
      setDirtyUsns((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      onToast(
        `Saved ${activeSubject.subjectCode} marks for ${row.studentName} (${key}).`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save marks row.', 'error');
    } finally {
      setSavingUsn(null);
    }
  };

  const handleSaveAllDirty = async () => {
    if (!canWrite) return;
    const keys = Array.from(dirtyUsns);
    if (keys.length === 0) return;
    setSavingAll(true);
    let savedCount = 0;
    try {
      for (const k of keys) {
        const row = draftsByUsn[k];
        if (!row) continue;
        await saveSubjectMarkDoc(uid, lecturerName, {
          usn: row.usn,
          studentName: row.studentName,
          branch: row.branch,
          semester: row.semester,
          section: row.section,
          subjectCode: activeSubject.subjectCode,
          subjectName: activeSubject.subjectName,
          ia1: row.ia1,
          ia2: row.ia2,
          ia3: row.ia3,
          assignmentMarks: row.assignmentMarks,
          practicalMarks: row.practicalMarks,
          modelMarks: row.modelMarks,
          otherLabel: maxConfig.otherLabel,
          otherMarks: maxConfig.maxOther > 0 ? row.otherMarks : 0,
          maxIa1: maxConfig.maxIa1,
          maxIa2: maxConfig.maxIa2,
          maxIa3: maxConfig.maxIa3,
          maxAssignment: maxConfig.maxAssignment,
          maxPractical: maxConfig.maxPractical,
          maxModel: maxConfig.maxModel,
          maxOther: maxConfig.maxOther,
          examDetails: row.examDetails,
        });
        savedCount += 1;
      }
      setDirtyUsns(new Set());
      onToast(
        `Saved ${savedCount} subject mark record(s) for ${activeSubject.subjectCode}.`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk mark save failed.', 'error');
    } finally {
      setSavingAll(false);
    }
  };

  const showCol = (col: MarkExamTypeFilter) => examFilter === 'ALL' || examFilter === col;

  const buildExportMatrix = () => {
    const headers = [
      'USN',
      'Student Name',
      'Subject Code',
      'Subject Name',
      `IA 1 /${maxConfig.maxIa1}`,
      `IA 2 /${maxConfig.maxIa2}`,
      `IA 3 /${maxConfig.maxIa3}`,
      `Assignment /${maxConfig.maxAssignment}`,
      `Practical /${maxConfig.maxPractical}`,
      `Model Exam /${maxConfig.maxModel}`,
      ...(maxConfig.maxOther > 0 ? [`${maxConfig.otherLabel} /${maxConfig.maxOther}`] : []),
      'Total Marks',
      'Max Marks',
      'Percentage',
      'Exam Details',
    ];
    const rows = rosterStudents.map((stu) => {
      const row = draftsByUsn[stu.usn.toUpperCase()];
      if (!row) {
        return [stu.usn, stu.name, activeSubject.subjectCode, activeSubject.subjectName, 0, 0, 0, 0, 0, 0, ...(maxConfig.maxOther > 0 ? [0] : []), 0, 225, '0%', ''];
      }
      const { total, maxTotal, pct } = computeRowSummary(row);
      return [
        row.usn,
        row.studentName,
        activeSubject.subjectCode,
        activeSubject.subjectName,
        row.ia1,
        row.ia2,
        row.ia3,
        row.assignmentMarks,
        row.practicalMarks,
        row.modelMarks,
        ...(maxConfig.maxOther > 0 ? [row.otherMarks] : []),
        total,
        maxTotal,
        `${pct}%`,
        row.examDetails,
      ];
    });
    return { headers, rows };
  };

  const handleExportExcel = () => {
    const { headers, rows } = buildExportMatrix();
    exportExcelSpreadsheet(
      `Marks_${activeSubject.subjectCode}_${sectionFilter}`,
      [{ name: activeSubject.subjectCode, headers, rows }]
    );
    onToast(`Exported ${activeSubject.subjectCode} marks to Excel (.xls).`, 'success');
  };

  const handlePrint = () => {
    const { headers, rows } = buildExportMatrix();
    printSheetViaIframe(
      `Subject Marks Sheet — ${activeSubject.subjectCode} (${activeSubject.subjectName})`,
      `Branch: ${branchFilter} | Semester: ${semesterFilter} | Section: ${sectionFilter}`,
      headers,
      rows
    );
  };

  return (
    <div className="space-y-3">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-[#1F3D2B]" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Subject-Wise Marks Management Sheet
              </h3>
              <p className="text-[11px] text-slate-500">
                Maintains isolated marks per subject ({activeSubject.subjectCode}) across IA1, IA2, IA3, Assignment, Practical, Model, and configurable assessments.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowMaxConfig((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 hover:border-slate-500 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Max Marks
              </button>
            )}
            {canWrite && dirtyUsns.size > 0 && (
              <button
                type="button"
                disabled={savingAll}
                onClick={() => void handleSaveAllDirty()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {savingAll ? 'Saving...' : `Save All (${dirtyUsns.size})`}
              </button>
            )}
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
          </div>
        </div>

        {/* Configurable Max Marks Panel */}
        {showMaxConfig && canWrite && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {(
              [
                ['maxIa1', 'Max IA1'],
                ['maxIa2', 'Max IA2'],
                ['maxIa3', 'Max IA3'],
                ['maxAssignment', 'Max Assign'],
                ['maxPractical', 'Max Prac'],
                ['maxModel', 'Max Model'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label className="block text-[10px] font-bold text-slate-600 mb-0.5">{label}</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={maxConfig[field]}
                  onChange={(e) =>
                    setMaxConfig((p) => ({
                      ...p,
                      [field]: Math.max(1, Math.min(200, Number(e.target.value) || 1)),
                    }))
                  }
                  className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono bg-white"
                />
              </div>
            ))}
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Other Label</label>
              <input
                type="text"
                value={maxConfig.otherLabel}
                onChange={(e) => setMaxConfig((p) => ({ ...p, otherLabel: e.target.value }))}
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Max Other (0=off)</label>
              <input
                type="number"
                min={0}
                max={200}
                value={maxConfig.maxOther}
                onChange={(e) =>
                  setMaxConfig((p) => ({
                    ...p,
                    maxOther: Math.max(0, Math.min(200, Number(e.target.value) || 0)),
                  }))
                }
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono bg-white"
              />
            </div>
          </div>
        )}

        {/* Branch, Sem, Section, Subject & Exam Type Selector */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Branch</label>
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Branches</option>
              {PX_BRANCHES.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Semester</label>
            <select
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Sem</option>
              {['1', '2', '3', '4', '5', '6', '7', '8'].map((s) => (
                <option key={s} value={s}>Sem {s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Section</label>
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Sections</option>
              {PORTAL_SECTIONS.map((sec) => (
                <option key={sec} value={sec}>{sec}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1 lg:col-span-2">
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Subject</label>
            <select
              value={activeSubject.subjectCode}
              onChange={(e) => setSelectedSubjectCode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
            >
              {availableSubjects.map((s) => (
                <option key={s.id} value={s.subjectCode}>
                  {s.subjectCode} — {s.subjectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Examination Type</label>
            <select
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value as MarkExamTypeFilter)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
            >
              {EXAM_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by USN or Student Name..."
              className="w-full rounded-lg border border-slate-300 pl-8 pr-2.5 py-1.5 text-xs bg-white"
            />
          </div>
          <div className="text-[11px] font-mono text-slate-600">
            Active Sheet: <strong className="text-slate-900">{activeSubject.subjectCode}</strong> · {rosterStudents.length} student(s)
          </div>
        </div>
      </div>

      {/* EXCEL-STYLE SUBJECT MARKS TABLE */}
      <div className="bg-white border border-slate-300 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#1F3D2B] text-white text-[10px] font-bold uppercase tracking-wider">
                <th className="sticky left-0 z-30 bg-[#1F3D2B] px-2.5 py-2.5 border-r border-emerald-900/60 min-w-[106px]">
                  USN
                </th>
                <th className="sticky left-[106px] z-30 bg-[#1F3D2B] px-2.5 py-2.5 border-r border-emerald-900/80 min-w-[150px]">
                  Student Name
                </th>
                {showCol('IA1') && (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[72px]">
                    IA 1 /{maxConfig.maxIa1}
                  </th>
                )}
                {showCol('IA2') && (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[72px]">
                    IA 2 /{maxConfig.maxIa2}
                  </th>
                )}
                {showCol('IA3') && (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[72px]">
                    IA 3 /{maxConfig.maxIa3}
                  </th>
                )}
                {showCol('ASSIGNMENT') && (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[80px]">
                    Assign /{maxConfig.maxAssignment}
                  </th>
                )}
                {showCol('PRACTICAL') && (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[80px]">
                    Prac /{maxConfig.maxPractical}
                  </th>
                )}
                {showCol('MODEL') && (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[80px]">
                    Model /{maxConfig.maxModel}
                  </th>
                )}
                {(showCol('OTHER') && maxConfig.maxOther > 0) || examFilter === 'OTHER' ? (
                  <th className="px-2 py-2 border-r border-emerald-900/50 text-center min-w-[86px]">
                    {maxConfig.otherLabel} /{maxConfig.maxOther}
                  </th>
                ) : null}
                <th className="px-2 py-2 border-r border-emerald-900/60 text-center min-w-[82px] bg-[#183122]">
                  Total
                </th>
                <th className="px-2 py-2 border-r border-emerald-900/60 text-center min-w-[60px] bg-[#183122]">
                  %
                </th>
                <th className="px-2 py-2 border-r border-emerald-900/50 min-w-[165px]">
                  Exam Details
                </th>
                {canWrite && (
                  <th className="px-2 py-2 text-right min-w-[74px] bg-[#183122]">
                    Save
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rosterStudents.map((stu, idx) => {
                const key = stu.usn.toUpperCase();
                const row = draftsByUsn[key];
                if (!row) return null;
                const { total, maxTotal, pct } = computeRowSummary(row);
                const isDirty = dirtyUsns.has(key);
                const rowBg = isDirty
                  ? 'bg-amber-50'
                  : idx % 2 === 1
                    ? 'bg-slate-50/70'
                    : 'bg-white';

                const renderNumericCell = (
                  field:
                    | 'ia1'
                    | 'ia2'
                    | 'ia3'
                    | 'assignmentMarks'
                    | 'practicalMarks'
                    | 'modelMarks'
                    | 'otherMarks',
                  maxVal: number
                ) => (
                  <td className="p-1 border-r border-slate-200 text-center">
                    {canWrite ? (
                      <input
                        type="number"
                        min={0}
                        max={maxVal}
                        value={row[field]}
                        onChange={(e) =>
                          updateMarkCell(
                            key,
                            field,
                            Math.max(0, Math.min(maxVal, Number(e.target.value) || 0))
                          )
                        }
                        className="w-16 text-center rounded px-1 py-1 font-mono font-semibold text-slate-900 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500 tabular-nums"
                      />
                    ) : (
                      <span className="font-mono font-semibold tabular-nums">{row[field]}</span>
                    )}
                  </td>
                );

                return (
                  <tr key={`${activeSubject.subjectCode}-${key}`} className={`${rowBg} hover:bg-blue-50/40`}>
                    <td
                      className={`sticky left-0 z-10 ${rowBg} px-2.5 py-1.5 border-r border-slate-200 font-mono font-bold text-slate-900 whitespace-nowrap`}
                    >
                      {row.usn}
                    </td>
                    <td
                      className={`sticky left-[106px] z-10 ${rowBg} px-2.5 py-1.5 border-r border-slate-300 font-semibold text-slate-800 whitespace-nowrap`}
                    >
                      {row.studentName}
                    </td>
                    {showCol('IA1') && renderNumericCell('ia1', maxConfig.maxIa1)}
                    {showCol('IA2') && renderNumericCell('ia2', maxConfig.maxIa2)}
                    {showCol('IA3') && renderNumericCell('ia3', maxConfig.maxIa3)}
                    {showCol('ASSIGNMENT') && renderNumericCell('assignmentMarks', maxConfig.maxAssignment)}
                    {showCol('PRACTICAL') && renderNumericCell('practicalMarks', maxConfig.maxPractical)}
                    {showCol('MODEL') && renderNumericCell('modelMarks', maxConfig.maxModel)}
                    {(showCol('OTHER') && maxConfig.maxOther > 0) || examFilter === 'OTHER'
                      ? renderNumericCell('otherMarks', Math.max(0, maxConfig.maxOther))
                      : null}
                    <td className="px-2 py-1.5 border-r border-slate-200 text-center font-mono font-bold text-slate-900 tabular-nums">
                      {total} / {maxTotal}
                    </td>
                    <td
                      className={`px-2 py-1.5 border-r border-slate-200 text-center font-mono font-bold tabular-nums ${
                        pct >= 75
                          ? 'text-emerald-700'
                          : pct >= 45
                            ? 'text-blue-700'
                            : 'text-red-700'
                      }`}
                    >
                      {pct}%
                    </td>
                    <td className="p-1 border-r border-slate-200">
                      <input
                        type="text"
                        disabled={!canWrite}
                        value={row.examDetails}
                        onChange={(e) => updateMarkCell(key, 'examDetails', e.target.value)}
                        className="w-full rounded px-1.5 py-1 text-[11px] text-slate-700 bg-transparent focus:bg-white focus:outline focus:outline-1 focus:outline-blue-500 disabled:opacity-80"
                      />
                    </td>
                    {canWrite && (
                      <td className="px-2 py-1 text-right">
                        <button
                          type="button"
                          disabled={savingUsn === key}
                          onClick={() => void saveOneRow(row)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${
                            isDirty
                              ? 'bg-[#2563eb] text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <Save className="w-3 h-3" />
                          {savingUsn === key ? '...' : 'Save'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {rosterStudents.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                    No students match the selected Branch / Semester / Section filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Marks entered here are scoped strictly to {activeSubject.subjectCode} ({activeSubject.subjectName}) and visible privately only to the matching student&apos;s USN.
          </span>
          <span className="font-mono">Subject Marks Register</span>
        </div>
      </div>
    </div>
  );
}
