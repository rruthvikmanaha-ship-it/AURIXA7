import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  History,
  Lock,
  Plus,
  Printer,
  Save,
  Search,
  Settings2,
  Unlock,
  X,
} from 'lucide-react';
import {
  getCurrentDateISO,
  getMonthDaysInfo,
  PORTAL_SECTIONS,
  PX_BRANCHES,
} from '../data/campusData';
import { exportExcelSpreadsheet, printSheetViaIframe } from '../lib/excelExport';
import { computePolicyAttendancePct } from '../lib/faceRecognition';
import {
  createAttendanceAuditLogDoc,
  saveAttendancePolicySettingsDoc,
  saveLectureAttendanceBatch,
  saveStudentRecordDoc,
  saveSubjectCatalogDoc,
} from '../services/firestoreService';
import type {
  AcademicEvent,
  AttendanceAuditLog,
  AttendanceEntry,
  AttendanceMarkStatus,
  AttendancePolicySettings,
  CampusConfig,
  LectureSession,
  StudentRecord,
  SubjectCatalogItem,
} from '../types/campus';

interface MonthlyAttendanceSheetProps {
  students: StudentRecord[];
  subjectsCatalog: SubjectCatalogItem[];
  attendanceEntries: AttendanceEntry[];
  lectureSessions: LectureSession[];
  events: AcademicEvent[];
  uid: string;
  lecturerName: string;
  canWrite: boolean;
  isHodOrAdmin?: boolean;
  campusConfig?: CampusConfig | null;
  attendanceAuditLogs?: AttendanceAuditLog[];
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConfirmAction?: (title: string, description: string, action: () => Promise<void>) => void;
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

const PERIOD_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8];

export function MonthlyAttendanceSheet({
  students,
  subjectsCatalog,
  attendanceEntries,
  lectureSessions,
  events,
  uid,
  lecturerName,
  canWrite,
  isHodOrAdmin = false,
  campusConfig,
  attendanceAuditLogs = [],
  onToast,
  onConfirmAction,
}: MonthlyAttendanceSheetProps) {
  const todayIso = getCurrentDateISO();
  const [todayY, todayM] = todayIso.split('-').map(Number);

  const [activeSubTab, setActiveSubTab] = useState<'register' | 'reports' | 'settings' | 'audit'>(
    'register'
  );

  const [branchFilter, setBranchFilter] = useState('AI/ML');
  const [semesterFilter, setSemesterFilter] = useState('5');
  const [sectionFilter, setSectionFilter] = useState('AIML-B');
  const [selectedYear, setSelectedYear] = useState(todayY || 2026);
  const [selectedMonth, setSelectedMonth] = useState(todayM || 11);
  const [selectedSubjectCode, setSelectedSubjectCode] = useState(
    subjectsCatalog[0]?.subjectCode || 'BCS501'
  );
  const [sheetScope, setSheetScope] = useState<'subject' | 'allSubjects'>('subject');
  const [search, setSearch] = useState('');

  // Active lecture taking state
  const [lectureDate, setLectureDate] = useState(todayIso);
  const [lecturePeriod, setLecturePeriod] = useState<number>(1);
  const [lectureMarks, setLectureMarks] = useState<Record<string, AttendanceMarkStatus>>({});
  const [savingLecture, setSavingLecture] = useState(false);

  // Session Metadata (+ Add Attendance Session Modal)
  const [showSessionModal, setShowSessionModal] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('Morning Lecture');
  const [sessionStartTime, setSessionStartTime] = useState('09:00');
  const [sessionEndTime, setSessionEndTime] = useState('09:50');
  const [sessionTopic, setSessionTopic] = useState('');
  const [sessionNotes, setSessionNotes] = useState('');

  // Past-date authorized correction unlock state
  const [unlockedPastReason, setUnlockedPastReason] = useState<string>('');
  const [unlockedPastDateKey, setUnlockedPastDateKey] = useState<string>('');
  const [showPastUnlockModal, setShowPastUnlockModal] = useState(false);
  const [pastReasonDraft, setPastReasonDraft] = useState('');

  // Add Subject inline panel
  const [showAddSubject, setShowAddSubject] = useState(false);
  const [newSubjCode, setNewSubjCode] = useState('');
  const [newSubjName, setNewSubjName] = useState('');
  const [savingSubject, setSavingSubject] = useState(false);

  // Calculation Policy Settings draft state
  const currentPolicy: AttendancePolicySettings = useMemo(
    () => ({
      mode: campusConfig?.attendanceSettings?.mode || 'standard',
      deductionPerAbsentPct: campusConfig?.attendanceSettings?.deductionPerAbsentPct ?? 0,
      minThresholdPct: campusConfig?.attendanceSettings?.minThresholdPct ?? 75,
      subjectWise: campusConfig?.attendanceSettings?.subjectWise ?? true,
    }),
    [campusConfig]
  );
  const [policyMode, setPolicyMode] = useState<'standard' | 'deduction'>(currentPolicy.mode);
  const [deductionPct, setDeductionPct] = useState<number>(currentPolicy.deductionPerAbsentPct);
  const [minThresholdPct, setMinThresholdPct] = useState<number>(currentPolicy.minThresholdPct);
  const [subjectWisePolicy, setSubjectWisePolicy] = useState<boolean>(currentPolicy.subjectWise);
  const [savingPolicy, setSavingPolicy] = useState(false);

  useEffect(() => {
    setPolicyMode(currentPolicy.mode);
    setDeductionPct(currentPolicy.deductionPerAbsentPct);
    setMinThresholdPct(currentPolicy.minThresholdPct);
    setSubjectWisePolicy(currentPolicy.subjectWise);
  }, [currentPolicy]);

  // Reports sub-tab filters
  const [reportLecturerFilter, setReportLecturerFilter] = useState('ALL');
  const [reportSubjectFilter, setReportSubjectFilter] = useState('ALL');
  const [reportDateFilter, setReportDateFilter] = useState('');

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

  const holidayDates = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      if (ev.eventType === 'Holiday') {
        set.add(ev.date);
      }
    }
    return set;
  }, [events]);

  const monthDays = useMemo(
    () => getMonthDaysInfo(selectedYear, selectedMonth, holidayDates),
    [selectedYear, selectedMonth, holidayDates]
  );

  const monthPrefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  const existingEntriesForActiveLecture = useMemo(() => {
    const map = new Map<string, AttendanceEntry>();
    for (const entry of attendanceEntries) {
      if (
        entry.date === lectureDate &&
        entry.period === lecturePeriod &&
        entry.subjectCode === activeSubject.subjectCode
      ) {
        map.set(entry.usn.toUpperCase(), entry);
      }
    }
    return map;
  }, [attendanceEntries, lectureDate, lecturePeriod, activeSubject.subjectCode]);

  const existingSessionMeta = useMemo(
    () =>
      lectureSessions.find(
        (s) =>
          s.date === lectureDate &&
          s.period === lecturePeriod &&
          s.subjectCode === activeSubject.subjectCode &&
          (sectionFilter === 'ALL' || s.section === sectionFilter)
      ) || null,
    [lectureSessions, lectureDate, lecturePeriod, activeSubject.subjectCode, sectionFilter]
  );

  const isEditingExistingLecture = existingEntriesForActiveLecture.size > 0;

  // Enforce Lecturer Session Ownership Lock & Historical Date Lock
  const activeKey = `${lectureDate}_P${lecturePeriod}_${activeSubject.subjectCode}`;
  const isHistoricalDate = lectureDate < todayIso;
  const isPastUnlocked = unlockedPastDateKey === activeKey && unlockedPastReason.trim().length >= 3;
  const isOwnershipBlocked = Boolean(
    existingSessionMeta &&
      existingSessionMeta.ownerUid &&
      existingSessionMeta.ownerUid !== uid &&
      !isHodOrAdmin
  );
  const canEditActiveSession =
    canWrite && !isOwnershipBlocked && (!isHistoricalDate || isPastUnlocked);

  useEffect(() => {
    const next: Record<string, AttendanceMarkStatus> = {};
    for (const stu of rosterStudents) {
      const usnKey = stu.usn.toUpperCase();
      const saved = existingEntriesForActiveLecture.get(usnKey);
      next[usnKey] = saved ? saved.status : 'P';
    }
    setLectureMarks(next);
  }, [rosterStudents, existingEntriesForActiveLecture]);

  const entriesByUsnAndDate = useMemo(() => {
    const map = new Map<string, Map<string, AttendanceEntry[]>>();
    for (const entry of attendanceEntries) {
      if (!entry.date.startsWith(monthPrefix)) continue;
      if (sheetScope === 'subject' && entry.subjectCode !== activeSubject.subjectCode) continue;
      const usnKey = entry.usn.toUpperCase();
      let dateMap = map.get(usnKey);
      if (!dateMap) {
        dateMap = new Map<string, AttendanceEntry[]>();
        map.set(usnKey, dateMap);
      }
      const arr = dateMap.get(entry.date) || [];
      arr.push(entry);
      arr.sort((a, b) => a.period - b.period);
      dateMap.set(entry.date, arr);
    }
    return map;
  }, [attendanceEntries, monthPrefix, sheetScope, activeSubject.subjectCode]);

  const toggleStudentMark = (usn: string) => {
    if (!canEditActiveSession) {
      if (isOwnershipBlocked) {
        onToast(`Session owned by ${existingSessionMeta?.lecturerName}. HOD/Admin privilege required.`, 'info');
      } else if (isHistoricalDate && !isPastUnlocked) {
        setShowPastUnlockModal(true);
      }
      return;
    }
    const key = usn.toUpperCase();
    setLectureMarks((prev) => ({
      ...prev,
      [key]: prev[key] === 'A' ? 'P' : 'A',
    }));
  };

  const setAllMarks = (status: AttendanceMarkStatus) => {
    if (!canEditActiveSession) return;
    const next: Record<string, AttendanceMarkStatus> = {};
    for (const stu of rosterStudents) {
      next[stu.usn.toUpperCase()] = status;
    }
    setLectureMarks(next);
  };

  const executeSaveLecture = async () => {
    setSavingLecture(true);
    try {
      const payloadEntries = rosterStudents.map((stu) => ({
        studentRecordId: stu.id,
        usn: stu.usn.toUpperCase(),
        studentName: stu.name,
        status: lectureMarks[stu.usn.toUpperCase()] || 'P',
      }));

      const res = await saveLectureAttendanceBatch(uid, lecturerName, {
        branch: branchFilter === 'ALL' ? activeSubject.branch : branchFilter,
        semester: semesterFilter === 'ALL' ? activeSubject.semester : semesterFilter,
        section: sectionFilter === 'ALL' ? rosterStudents[0]?.section || 'AIML-B' : sectionFilter,
        subjectCode: activeSubject.subjectCode,
        subjectName: activeSubject.subjectName,
        date: lectureDate,
        period: lecturePeriod,
        sessionName: sessionNameInput,
        startTime: sessionStartTime,
        endTime: sessionEndTime,
        topic: sessionTopic,
        notes: sessionNotes,
        markingMethod: 'manual',
        entries: payloadEntries,
      });

      // Write audit logs for historical authorized corrections
      if (isHistoricalDate && isPastUnlocked) {
        let auditLoggedCount = 0;
        for (const item of payloadEntries) {
          const prevEntry = existingEntriesForActiveLecture.get(item.usn);
          const prevStatus = prevEntry?.status || 'NONE';
          if (prevStatus !== item.status) {
            auditLoggedCount += 1;
            await createAttendanceAuditLogDoc(uid, {
              usn: item.usn,
              studentName: item.studentName,
              subjectCode: activeSubject.subjectCode,
              date: lectureDate,
              period: lecturePeriod,
              previousStatus: prevStatus,
              newStatus: item.status,
              updatedBy: lecturerName,
              updatedAtIso: new Date().toISOString(),
              reason: unlockedPastReason,
            });
          }
        }
        if (auditLoggedCount === 0) {
          await createAttendanceAuditLogDoc(uid, {
            usn: 'SESSION',
            studentName: `${sectionFilter} (${payloadEntries.length} students)`,
            subjectCode: activeSubject.subjectCode,
            date: lectureDate,
            period: lecturePeriod,
            previousStatus: 'EXISTING',
            newStatus: 'VERIFIED',
            updatedBy: lecturerName,
            updatedAtIso: new Date().toISOString(),
            reason: unlockedPastReason,
          });
        }
      }

      // Sync studentRecords summary using single unified formula (prevents double-deduction)
      for (const stu of rosterStudents) {
        const usnKey = stu.usn.toUpperCase();
        const nextStatus = lectureMarks[usnKey] || 'P';
        const stuEntries = attendanceEntries.filter((e) => e.usn.toUpperCase() === usnKey);
        const entryMap = new Map<string, AttendanceMarkStatus>();
        for (const e of stuEntries) {
          entryMap.set(`${e.date}_P${e.period}_${e.subjectCode}`, e.status);
        }
        entryMap.set(`${lectureDate}_P${lecturePeriod}_${activeSubject.subjectCode}`, nextStatus);

        const totalConducted = entryMap.size;
        let totalPresent = 0;
        for (const st of entryMap.values()) {
          if (st === 'P') totalPresent += 1;
        }
        const totalAbs = totalConducted - totalPresent;
        const pct = Math.round(computePolicyAttendancePct(totalPresent, totalAbs, currentPolicy));

        if (!stu.id.startsWith('seed-') && !stu.id.startsWith('local-')) {
          await saveStudentRecordDoc(uid, {
            ...stu,
            attendedClasses: totalPresent,
            totalClasses: totalConducted,
            attendancePct: pct,
            status:
              pct < currentPolicy.minThresholdPct
                ? 'Warning'
                : stu.status === 'Warning'
                  ? 'Active'
                  : stu.status,
          });
        }
      }

      onToast(
        `${res.isUpdate ? 'Updated' : 'Saved'} ${activeSubject.subjectCode} · ${lectureDate} Period ${lecturePeriod}: ${res.presentCount} Present, ${res.absentCount} Absent.`,
        'success'
      );
      if (isHistoricalDate) {
        setUnlockedPastDateKey('');
        setUnlockedPastReason('');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save lecture attendance.', 'error');
    } finally {
      setSavingLecture(false);
    }
  };

  const handleSaveLectureClick = () => {
    if (!canWrite) {
      onToast('Verified Lecturer, HOD, or Admin login required to mark attendance.', 'info');
      return;
    }
    if (isOwnershipBlocked) {
      onToast(
        `This session belongs to ${existingSessionMeta?.lecturerName}. HOD/Admin privilege required to edit.`,
        'error'
      );
      return;
    }
    if (isHistoricalDate && !isPastUnlocked) {
      setShowPastUnlockModal(true);
      return;
    }
    if (rosterStudents.length === 0) {
      onToast('No students match the selected Branch / Semester / Section filters.', 'error');
      return;
    }
    if (isEditingExistingLecture && onConfirmAction) {
      onConfirmAction(
        'Update Existing Lecture Attendance?',
        `Attendance for ${activeSubject.subjectCode} on ${lectureDate} (Period ${lecturePeriod}) already exists (${existingEntriesForActiveLecture.size} records). Saving will update those lecture records cleanly.`,
        executeSaveLecture
      );
      return;
    }
    void executeSaveLecture();
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    setSavingSubject(true);
    try {
      await saveSubjectCatalogDoc(uid, {
        subjectCode: newSubjCode,
        subjectName: newSubjName,
        branch: branchFilter === 'ALL' ? 'AI/ML' : branchFilter,
        semester: semesterFilter === 'ALL' ? '5' : semesterFilter,
      });
      setSelectedSubjectCode(newSubjCode.trim().toUpperCase());
      setNewSubjCode('');
      setNewSubjName('');
      setShowAddSubject(false);
      onToast('Subject added to catalog.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save subject.', 'error');
    } finally {
      setSavingSubject(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    setSavingPolicy(true);
    try {
      await saveAttendancePolicySettingsDoc(uid, lecturerName, currentPolicy, {
        mode: policyMode,
        deductionPerAbsentPct: Math.max(0, Math.min(25, Number(deductionPct) || 0)),
        minThresholdPct: Math.max(10, Math.min(100, Number(minThresholdPct) || 75)),
        subjectWise: subjectWisePolicy,
        updatedAtIso: new Date().toISOString(),
        updatedBy: lecturerName,
      });
      onToast('Attendance calculation policy saved & logged to audit trail.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update attendance policy.', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const buildExportMatrix = () => {
    const headers = [
      'USN',
      'Student Name',
      ...monthDays.map((d) => `${d.dayStr}`),
      'Total Present',
      'Total Absent',
      'Lectures Conducted',
      'Attendance %',
    ];
    const rows = rosterStudents.map((stu) => {
      const usnKey = stu.usn.toUpperCase();
      const dateMap = entriesByUsnAndDate.get(usnKey);
      let present = 0;
      let absent = 0;
      const dayCells = monthDays.map((d) => {
        const list = dateMap?.get(d.dateIso) || [];
        if (list.length === 0) return d.isHoliday ? 'HOL' : d.isSunday ? 'SUN' : '';
        for (const item of list) {
          if (item.status === 'P') present += 1;
          else absent += 1;
        }
        if (list.length === 1) return list[0].status === 'P' ? '✓' : '✗';
        return list.map((it) => `P${it.period}:${it.status === 'P' ? '✓' : '✗'}`).join(' ');
      });
      const conducted = present + absent;
      const pct =
        conducted > 0
          ? `${computePolicyAttendancePct(present, absent, currentPolicy)}%`
          : '—';
      return [stu.usn, stu.name, ...dayCells, present, absent, conducted, pct];
    });
    return { headers, rows };
  };

  const handleExportExcel = () => {
    const { headers, rows } = buildExportMatrix();
    const subjectLabel =
      sheetScope === 'allSubjects' ? 'All_Subjects' : activeSubject.subjectCode;
    exportExcelSpreadsheet(
      `Attendance_${sectionFilter}_${subjectLabel}_${MONTH_NAMES[selectedMonth - 1]}_${selectedYear}`,
      [
        {
          name: `${MONTH_NAMES[selectedMonth - 1].slice(0, 3)} ${selectedYear}`,
          headers,
          rows,
        },
      ]
    );
    onToast('Monthly Attendance sheet exported to Excel (.xls).', 'success');
  };

  const handlePrint = () => {
    const { headers, rows } = buildExportMatrix();
    const scopeText =
      sheetScope === 'allSubjects'
        ? 'All Subjects Combined'
        : `${activeSubject.subjectCode} — ${activeSubject.subjectName}`;
    printSheetViaIframe(
      `Monthly Attendance Register — ${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`,
      `Branch: ${branchFilter} | Sem: ${semesterFilter} | Section: ${sectionFilter} | Subject: ${scopeText}`,
      headers,
      rows
    );
  };

  const activePresentCount = rosterStudents.filter(
    (s) => (lectureMarks[s.usn.toUpperCase()] || 'P') === 'P'
  ).length;
  const activeAbsentCount = rosterStudents.length - activePresentCount;

  const columnStats = useMemo(() => {
    let grandPresent = 0;
    let grandAbsent = 0;
    let grandConducted = 0;
    const perDayCount = monthDays.map((d) => {
      let dayTotalEntries = 0;
      for (const stu of rosterStudents) {
        const list = entriesByUsnAndDate.get(stu.usn.toUpperCase())?.get(d.dateIso) || [];
        dayTotalEntries += list.length;
        for (const it of list) {
          grandConducted += 1;
          if (it.status === 'P') grandPresent += 1;
          else grandAbsent += 1;
        }
      }
      return dayTotalEntries;
    });
    const classPct =
      grandConducted > 0
        ? String(computePolicyAttendancePct(grandPresent, grandAbsent, currentPolicy))
        : '—';
    return { perDayCount, grandPresent, grandConducted, classPct };
  }, [monthDays, rosterStudents, entriesByUsnAndDate, currentPolicy]);

  // Reports Sub-Tab Data
  const distinctLecturers = useMemo(() => {
    const set = new Set<string>();
    for (const s of lectureSessions) {
      if (s.lecturerName) set.add(s.lecturerName);
    }
    return Array.from(set).sort();
  }, [lectureSessions]);

  const filteredReportSessions = useMemo(() => {
    return lectureSessions
      .filter((s) => {
        if (!isHodOrAdmin && s.ownerUid && s.ownerUid !== uid) {
          return false;
        }
        if (branchFilter !== 'ALL' && s.branch !== branchFilter) return false;
        if (semesterFilter !== 'ALL' && s.semester !== semesterFilter) return false;
        if (sectionFilter !== 'ALL' && s.section !== sectionFilter) return false;
        if (reportLecturerFilter !== 'ALL' && s.lecturerName !== reportLecturerFilter) return false;
        if (reportSubjectFilter !== 'ALL' && s.subjectCode !== reportSubjectFilter) return false;
        if (reportDateFilter && s.date !== reportDateFilter) return false;
        if (!reportDateFilter && !s.date.startsWith(monthPrefix)) return false;
        return true;
      })
      .sort((a, b) => `${b.date}P${b.period}`.localeCompare(`${a.date}P${a.period}`));
  }, [
    lectureSessions,
    isHodOrAdmin,
    uid,
    branchFilter,
    semesterFilter,
    sectionFilter,
    reportLecturerFilter,
    reportSubjectFilter,
    reportDateFilter,
    monthPrefix,
  ]);

  const handleExportReport = () => {
    exportExcelSpreadsheet(`Lecturer_Subject_Attendance_Report_${monthPrefix}`, [
      {
        name: 'Session Report',
        headers: ['Date', 'Period', 'Session', 'Subject Code', 'Subject Name', 'Lecturer', 'Branch', 'Sem', 'Section', 'Present', 'Absent', 'Attendance %', 'Method'],
        rows: filteredReportSessions.map((s) => [
          s.date,
          `P${s.period}`,
          s.sessionName || `Period ${s.period}`,
          s.subjectCode,
          s.subjectName,
          s.lecturerName,
          s.branch,
          s.semester,
          s.section,
          s.presentCount,
          s.absentCount,
          `${computePolicyAttendancePct(s.presentCount, s.absentCount, currentPolicy)}%`,
          s.markingMethod || 'manual',
        ]),
      },
    ]);
    onToast('Lecturer & Subject Attendance report exported to Excel.', 'success');
  };

  return (
    <div className="space-y-3">
      {/* Sub-Navigation Strip */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'register' as const, label: 'Monthly Attendance Sheet', icon: CalendarDays },
            { id: 'reports' as const, label: 'Lecturer & Subject Reports', icon: BarChart3 },
            { id: 'settings' as const, label: 'Calculation Settings', icon: Settings2 },
            { id: 'audit' as const, label: `Audit Trail (${attendanceAuditLogs.length})`, icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  activeSubTab === tab.id
                    ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="text-[11px] text-slate-500 font-semibold">
          Policy: {currentPolicy.mode === 'deduction' ? `Deduction (-${currentPolicy.deductionPerAbsentPct}% / absent)` : 'Standard (Present / Conducted)'} · Min {currentPolicy.minThresholdPct}%
        </div>
      </div>

      {activeSubTab === 'register' && (
        <>
          {/* Top Toolbar: Filters + Subject + Export/Print */}
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[#1F3D2B]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Excel-Style Monthly Attendance Register
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Today is the default editable date. Historical dates require an authorized correction reason.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {canWrite && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowSessionModal(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Attendance Session
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddSubject((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 hover:border-slate-500 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Subject
                    </button>
                  </>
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

            {showAddSubject && canWrite && (
              <form
                onSubmit={handleCreateSubject}
                className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/50 grid grid-cols-1 sm:grid-cols-4 gap-2"
              >
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. BCS508)"
                  value={newSubjCode}
                  onChange={(e) => setNewSubjCode(e.target.value.toUpperCase())}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono bg-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Subject Name"
                  value={newSubjName}
                  onChange={(e) => setNewSubjName(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                />
                <button
                  type="submit"
                  disabled={savingSubject}
                  className="px-3 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-60"
                >
                  {savingSubject ? 'Adding...' : 'Save Subject'}
                </button>
              </form>
            )}

            {/* Academic Class, Subject & Calendar Filters */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2">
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
              <div className="col-span-2 sm:col-span-2 lg:col-span-2">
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
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Month</label>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
                >
                  {MONTH_NAMES.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>{mName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Year</label>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold bg-white"
                >
                  {[2025, 2026, 2027, 2028].map((yr) => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Lecture Marking Bar with Lock & Ownership Protection */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F3D2B]">
                  <ClipboardCheck className="w-4 h-4" />
                  <span>Active Lecture:</span>
                </div>
                <input
                  type="date"
                  value={lectureDate}
                  onChange={(e) => {
                    const v = e.target.value;
                    setLectureDate(v);
                    const [yy, mm] = v.split('-').map(Number);
                    if (yy && mm) {
                      setSelectedYear(yy);
                      setSelectedMonth(mm);
                    }
                  }}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono bg-white"
                />
                <select
                  value={lecturePeriod}
                  onChange={(e) => setLecturePeriod(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold bg-white"
                >
                  {PERIOD_NUMBERS.map((p) => (
                    <option key={p} value={p}>Period {p}</option>
                  ))}
                </select>

                {isOwnershipBlocked ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-bold">
                    <Lock className="w-3 h-3" />
                    Locked by owner ({existingSessionMeta?.lecturerName})
                  </span>
                ) : isHistoricalDate && !isPastUnlocked ? (
                  <button
                    type="button"
                    onClick={() => setShowPastUnlockModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-100 text-amber-900 text-[11px] font-bold hover:bg-amber-200 cursor-pointer"
                  >
                    <Lock className="w-3 h-3" />
                    Past Date Locked · Authorized Correction
                  </button>
                ) : isHistoricalDate && isPastUnlocked ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[11px] font-bold">
                    <Unlock className="w-3 h-3" />
                    Audit Correction Active
                  </span>
                ) : isEditingExistingLecture ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                    <AlertTriangle className="w-3 h-3" />
                    Saved Lecture ({existingSessionMeta?.lecturerName || 'Edit Mode'})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[11px] font-bold">
                    Today Session Ready
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {canWrite && (
                  <>
                    <button
                      type="button"
                      disabled={!canEditActiveSession}
                      onClick={() => setAllMarks('P')}
                      className="px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer disabled:opacity-40"
                    >
                      All ✓ Present
                    </button>
                    <button
                      type="button"
                      disabled={!canEditActiveSession}
                      onClick={() => setAllMarks('A')}
                      className="px-2 py-1 rounded border border-red-300 bg-red-50 text-[11px] font-bold text-red-800 hover:bg-red-100 cursor-pointer disabled:opacity-40"
                    >
                      All ✗ Absent
                    </button>
                    <button
                      type="button"
                      disabled={savingLecture || isOwnershipBlocked}
                      onClick={handleSaveLectureClick}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingLecture
                        ? 'Saving...'
                        : isEditingExistingLecture
                          ? `Update P${lecturePeriod} (${activePresentCount}✓ / ${activeAbsentCount}✗)`
                          : `Save P${lecturePeriod} (${activePresentCount}✓ / ${activeAbsentCount}✗)`}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Search + Subject Scope Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search USN or Student Name..."
                  className="w-full rounded-lg border border-slate-300 pl-8 pr-2.5 py-1.5 text-xs bg-white"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setSheetScope('subject')}
                    className={`px-2.5 py-1 font-bold cursor-pointer ${
                      sheetScope === 'subject'
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {activeSubject.subjectCode} Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheetScope('allSubjects')}
                    className={`px-2.5 py-1 font-bold cursor-pointer ${
                      sheetScope === 'allSubjects'
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    All Subjects Combined
                  </button>
                </div>
                <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                  <Check className="w-3 h-3" /> Present
                </span>
                <span className="inline-flex items-center gap-1 text-red-700 font-bold">
                  <X className="w-3 h-3" /> Absent
                </span>
              </div>
            </div>
          </div>

          {attendanceEntries.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              No attendance records available yet. Mark today&apos;s lecture session and click Save to initialize permanent records.
            </div>
          )}

          {/* EXCEL-LIKE HORIZONTALLY SCROLLABLE MONTHLY GRID */}
          <div className="bg-white border border-slate-300 rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-[11px] border-collapse">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#1F3D2B] text-white text-[10px] font-bold">
                    <th className="sticky left-0 z-30 bg-[#1F3D2B] px-2.5 py-2 border-r border-emerald-900/60 min-w-[106px] text-left">
                      USN
                    </th>
                    <th className="sticky left-[106px] z-30 bg-[#1F3D2B] px-2.5 py-2 border-r border-emerald-900/80 min-w-[146px] text-left">
                      Student Name
                    </th>
                    {canWrite && (
                      <th className="px-2 py-2 border-r border-emerald-900/60 bg-[#274b35] min-w-[78px] text-center">
                        Mark P{lecturePeriod}
                        <div className="text-[9px] font-mono font-normal text-emerald-200">
                          {lectureDate.slice(5)}
                        </div>
                      </th>
                    )}
                    {monthDays.map((d) => {
                      const isActiveDate = d.dateIso === lectureDate;
                      return (
                        <th
                          key={d.dateIso}
                          onClick={() => setLectureDate(d.dateIso)}
                          title={`Click to select ${d.dateIso}`}
                          className={`px-1 py-1.5 border-r border-emerald-900/50 min-w-[36px] text-center cursor-pointer select-none transition ${
                            isActiveDate
                              ? 'bg-[#2563eb] text-white'
                              : d.isHoliday
                                ? 'bg-amber-800 text-amber-100'
                                : d.isSunday
                                  ? 'bg-slate-700 text-slate-200'
                                  : 'hover:bg-emerald-900'
                          }`}
                        >
                          <div className="font-mono">{d.dayStr}</div>
                          <div className="text-[9px] font-normal opacity-80">
                            {d.isHoliday ? 'HOL' : d.weekdayShort}
                          </div>
                        </th>
                      );
                    })}
                    <th className="px-2 py-2 border-r border-emerald-900/60 min-w-[54px] text-center bg-[#183122]">
                      Present
                    </th>
                    <th className="px-2 py-2 border-r border-emerald-900/60 min-w-[54px] text-center bg-[#183122]">
                      Absent
                    </th>
                    <th className="px-2 py-2 min-w-[66px] text-center bg-[#183122]">
                      Attend %
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rosterStudents.map((stu, rIdx) => {
                    const usnKey = stu.usn.toUpperCase();
                    const dateMap = entriesByUsnAndDate.get(usnKey);
                    const draftStatus = lectureMarks[usnKey] || 'P';
                    let totalPresent = 0;
                    let totalAbsent = 0;
                    for (const d of monthDays) {
                      const list = dateMap?.get(d.dateIso) || [];
                      for (const item of list) {
                        if (item.status === 'P') totalPresent += 1;
                        else totalAbsent += 1;
                      }
                    }
                    const totalConducted = totalPresent + totalAbsent;
                    const pct =
                      totalConducted > 0
                        ? computePolicyAttendancePct(totalPresent, totalAbsent, currentPolicy)
                        : null;
                    const lowAtt = pct !== null && pct < currentPolicy.minThresholdPct;
                    const rowBg = rIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white';

                    return (
                      <tr key={stu.id} className={`${rowBg} hover:bg-blue-50/40`}>
                        <td
                          className={`sticky left-0 z-10 ${rowBg} px-2.5 py-1.5 border-r border-slate-200 font-mono font-bold text-slate-900 whitespace-nowrap`}
                        >
                          {stu.usn}
                        </td>
                        <td
                          className={`sticky left-[106px] z-10 ${rowBg} px-2.5 py-1.5 border-r border-slate-300 font-semibold text-slate-800 whitespace-nowrap`}
                        >
                          {stu.name}
                        </td>
                        {canWrite && (
                          <td className="px-1.5 py-1 border-r border-slate-300 text-center bg-slate-50/90">
                            <button
                              type="button"
                              onClick={() => toggleStudentMark(stu.usn)}
                              className={`w-full px-1.5 py-0.5 rounded font-bold text-[11px] border cursor-pointer transition ${
                                !canEditActiveSession ? 'opacity-60' : ''
                              } ${
                                draftStatus === 'P'
                                  ? 'bg-emerald-600 text-white border-emerald-700'
                                  : 'bg-red-600 text-white border-red-700'
                              }`}
                            >
                              {draftStatus === 'P' ? '✓ P' : '✗ A'}
                            </button>
                          </td>
                        )}
                        {monthDays.map((d) => {
                          const dayList = dateMap?.get(d.dateIso) || [];
                          const isActiveCol = d.dateIso === lectureDate;
                          const colTint = isActiveCol
                            ? 'bg-blue-50/70'
                            : d.isHoliday
                              ? 'bg-amber-50/60'
                              : d.isSunday
                                ? 'bg-slate-100/80'
                                : '';

                          return (
                            <td
                              key={`${stu.id}-${d.dateIso}`}
                              onClick={() => {
                                if (canEditActiveSession && isActiveCol) {
                                  toggleStudentMark(stu.usn);
                                } else {
                                  setLectureDate(d.dateIso);
                                }
                              }}
                              title={
                                dayList.length > 0
                                  ? dayList
                                      .map(
                                        (it) =>
                                          `P${it.period} (${it.subjectCode}): ${it.status === 'P' ? 'Present' : 'Absent'} · ${it.lecturerName}`
                                      )
                                      .join('\n')
                                  : `${d.dateIso} — Not marked`
                              }
                              className={`px-0.5 py-1 border-r border-slate-200 text-center align-middle cursor-pointer select-none ${colTint}`}
                            >
                              {dayList.length === 0 ? (
                                <span className="text-slate-300"> </span>
                              ) : dayList.length === 1 ? (
                                <span
                                  className={`inline-flex items-center justify-center w-5 h-5 rounded font-bold text-xs ${
                                    dayList[0].status === 'P'
                                      ? 'text-emerald-700 bg-emerald-100/80'
                                      : 'text-red-700 bg-red-100/80'
                                  }`}
                                >
                                  {dayList[0].status === 'P' ? '✓' : '✗'}
                                </span>
                              ) : (
                                <div className="flex flex-col gap-0.5 items-center leading-none py-0.5">
                                  {dayList.map((it) => (
                                    <span
                                      key={it.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setLectureDate(d.dateIso);
                                        setLecturePeriod(it.period);
                                        if (it.subjectCode) setSelectedSubjectCode(it.subjectCode);
                                      }}
                                      className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold ${
                                        it.status === 'P'
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : 'bg-red-100 text-red-800'
                                      }`}
                                    >
                                      {it.period}
                                      {it.status === 'P' ? '✓' : '✗'}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5 border-r border-slate-200 text-center font-mono font-bold text-emerald-700 tabular-nums">
                          {totalPresent}
                        </td>
                        <td className="px-2 py-1.5 border-r border-slate-200 text-center font-mono font-bold text-red-700 tabular-nums">
                          {totalAbsent}
                        </td>
                        <td
                          className={`px-2 py-1.5 text-center font-mono font-bold tabular-nums ${
                            pct === null
                              ? 'text-slate-400'
                              : lowAtt
                                ? 'text-red-700 bg-red-50'
                                : 'text-emerald-700 bg-emerald-50/50'
                          }`}
                        >
                          {pct !== null ? `${pct}%` : '—'}
                        </td>
                      </tr>
                    );
                  })}

                  {rosterStudents.length === 0 && (
                    <tr>
                      <td
                        colSpan={monthDays.length + (canWrite ? 6 : 5)}
                        className="px-4 py-8 text-center text-slate-500"
                      >
                        No students match the selected Branch / Semester / Section filters.
                      </td>
                    </tr>
                  )}
                </tbody>

                {rosterStudents.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold text-[10px] text-slate-700">
                      <td className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2 border-r border-slate-300">
                        TOTAL ({rosterStudents.length})
                      </td>
                      <td className="sticky left-[106px] z-10 bg-slate-100 px-2.5 py-2 border-r border-slate-300">
                        Conducted Summary
                      </td>
                      {canWrite && (
                        <td className="px-2 py-2 border-r border-slate-300 text-center font-mono">
                          {activePresentCount}✓/{activeAbsentCount}✗
                        </td>
                      )}
                      {columnStats.perDayCount.map((cnt, i) => (
                        <td
                          key={`sum-${i}`}
                          className="px-1 py-2 border-r border-slate-200 text-center font-mono text-slate-500"
                        >
                          {cnt > 0 ? cnt : ''}
                        </td>
                      ))}
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono text-emerald-800">
                        {columnStats.grandPresent}
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200 text-center font-mono text-red-800">
                        {columnStats.grandConducted - columnStats.grandPresent}
                      </td>
                      <td className="px-2 py-2 text-center font-mono text-[#1F3D2B]">
                        {columnStats.classPct === '—' ? '—' : `${columnStats.classPct}%`}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Multiple periods on the same date appear as period chips (e.g., 1✓ 2✗) and are stored permanently per lecture.
              </span>
              <span className="font-mono text-slate-500">Permanent Period Attendance Register</span>
            </div>
          </div>
        </>
      )}

      {/* SUB-TAB: LECTURER & SUBJECT REPORTS */}
      {activeSubTab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Lecturer-Wise &amp; Subject-Wise Attendance Reports
              </h3>
              <p className="text-xs text-slate-500">
                {isHodOrAdmin
                  ? 'Full departmental view across all lecturers and sessions.'
                  : 'Scoped to your recorded lecture sessions.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Report (.xls)
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <select
              value={reportLecturerFilter}
              onChange={(e) => setReportLecturerFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              <option value="ALL">All Lecturers</option>
              {distinctLecturers.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
            <select
              value={reportSubjectFilter}
              onChange={(e) => setReportSubjectFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              <option value="ALL">All Subjects</option>
              {subjectsCatalog.map((s) => (
                <option key={s.id} value={s.subjectCode}>
                  {s.subjectCode} — {s.subjectName}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={reportDateFilter}
              onChange={(e) => setReportDateFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
            />
            {reportDateFilter && (
              <button
                type="button"
                onClick={() => setReportDateFilter('')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Clear Date Filter
              </button>
            )}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <th className="px-3 py-2 border-r border-slate-200">Date &amp; Period</th>
                  <th className="px-3 py-2 border-r border-slate-200">Subject</th>
                  <th className="px-3 py-2 border-r border-slate-200">Class</th>
                  <th className="px-3 py-2 border-r border-slate-200">Lecturer</th>
                  <th className="px-3 py-2 border-r border-slate-200 text-center">Present</th>
                  <th className="px-3 py-2 border-r border-slate-200 text-center">Absent</th>
                  <th className="px-3 py-2 text-center">Formula %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredReportSessions.map((s) => {
                  const pct = computePolicyAttendancePct(s.presentCount, s.absentCount, currentPolicy);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 border-r border-slate-200 font-mono font-semibold text-slate-800">
                        {s.date} · P{s.period}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200">
                        <div className="font-bold text-slate-900">{s.subjectName}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {s.subjectCode} {s.sessionName ? `· ${s.sessionName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-slate-700">
                        {s.branch} · S{s.semester} · {s.section}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 font-semibold text-slate-800">
                        {s.lecturerName}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-center font-mono font-bold text-emerald-700">
                        {s.presentCount}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-center font-mono font-bold text-red-700">
                        {s.absentCount}
                      </td>
                      <td className="px-3 py-2 text-center font-mono font-bold text-[#1F3D2B]">
                        {pct}%
                      </td>
                    </tr>
                  );
                })}
                {filteredReportSessions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      No attendance records available yet for the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB: ATTENDANCE CALCULATION SETTINGS */}
      {activeSubTab === 'settings' && (
        <form
          onSubmit={handleSavePolicy}
          className="bg-white border border-slate-200 rounded-xl p-5 max-w-2xl space-y-4"
        >
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Attendance Calculation Policy Settings
            </h3>
            <p className="text-xs text-slate-500">
              Applies consistently across Monthly Registers, Reports, and Student Portals without double-deduction.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Calculation Formula Mode
              </label>
              <select
                value={policyMode}
                onChange={(e) => setPolicyMode(e.target.value as 'standard' | 'deduction')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-semibold bg-white"
              >
                <option value="standard">Standard: (Present / Conducted) × 100</option>
                <option value="deduction">Penalty Deduction Mode</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Minimum Eligibility Threshold (%)
              </label>
              <input
                type="number"
                min={10}
                max={100}
                value={minThresholdPct}
                onChange={(e) => setMinThresholdPct(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono font-bold"
              />
            </div>
            {policyMode === 'deduction' && (
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                  Deduction Per Absent (% Points)
                </label>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  value={deductionPct}
                  onChange={(e) => setDeductionPct(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono font-bold"
                />
              </div>
            )}
            <div className="flex items-center pt-4">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={subjectWisePolicy}
                  onChange={(e) => setSubjectWisePolicy(e.target.checked)}
                />
                Enforce threshold independently per subject
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950 font-mono">
            Active Formula:{' '}
            {policyMode === 'deduction'
              ? `max(0, (Present / Conducted) × 100 - (${deductionPct} × Absent))`
              : '(Present / Conducted) × 100'}
            {' · '}Threshold: {minThresholdPct}%
          </div>

          <button
            type="submit"
            disabled={savingPolicy || !canWrite}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {savingPolicy ? 'Saving Policy...' : 'Save Calculation Policy'}
          </button>
        </form>
      )}

      {/* SUB-TAB: AUDIT TRAIL */}
      {activeSubTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-900">
            Authorized Past Attendance Corrections &amp; Policy Audit Log ({attendanceAuditLogs.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <th className="px-3 py-2 border-r border-slate-200">Timestamp</th>
                  <th className="px-3 py-2 border-r border-slate-200">USN / Scope</th>
                  <th className="px-3 py-2 border-r border-slate-200">Subject &amp; Date</th>
                  <th className="px-3 py-2 border-r border-slate-200">Change</th>
                  <th className="px-3 py-2 border-r border-slate-200">Updated By</th>
                  <th className="px-3 py-2">Authorized Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {attendanceAuditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 border-r border-slate-200 font-mono text-[11px] text-slate-600">
                      {log.updatedAtIso.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200">
                      <span className="font-mono font-bold text-slate-900">{log.usn}</span>{' '}
                      <span className="text-slate-600">{log.studentName}</span>
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 font-mono text-slate-700">
                      {log.subjectCode} · {log.date} P{log.period}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 font-mono font-bold">
                      <span className="text-slate-500">{log.previousStatus}</span> →{' '}
                      <span className="text-[#1F3D2B]">{log.newStatus}</span>
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 font-semibold text-slate-800">
                      {log.updatedBy}
                    </td>
                    <td className="px-3 py-2 text-slate-700">{log.reason}</td>
                  </tr>
                ))}
                {attendanceAuditLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      No historical corrections or policy updates recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: + ADD ATTENDANCE SESSION */}
      {showSessionModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">+ Add Attendance Session</h3>
              <button
                type="button"
                onClick={() => setShowSessionModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Session Name</label>
                <input
                  type="text"
                  value={sessionNameInput}
                  onChange={(e) => setSessionNameInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Subject</label>
                  <select
                    value={selectedSubjectCode}
                    onChange={(e) => setSelectedSubjectCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    {availableSubjects.map((s) => (
                      <option key={s.id} value={s.subjectCode}>
                        {s.subjectCode}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Period</label>
                  <select
                    value={lecturePeriod}
                    onChange={(e) => setLecturePeriod(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    {PERIOD_NUMBERS.map((p) => (
                      <option key={p} value={p}>Period {p}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Date</label>
                  <input
                    type="date"
                    value={lectureDate}
                    onChange={(e) => setLectureDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Start Time</label>
                  <input
                    type="time"
                    value={sessionStartTime}
                    onChange={(e) => setSessionStartTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">End Time</label>
                  <input
                    type="time"
                    value={sessionEndTime}
                    onChange={(e) => setSessionEndTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Topic Covered</label>
                <input
                  type="text"
                  value={sessionTopic}
                  onChange={(e) => setSessionTopic(e.target.value)}
                  placeholder="Optional lecture topic"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Notes</label>
                <input
                  type="text"
                  value={sessionNotes}
                  onChange={(e) => setSessionNotes(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSessionModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSessionModal(false);
                  onToast(
                    `Session "${sessionNameInput}" loaded for ${selectedSubjectCode} (${lectureDate} P${lecturePeriod}). Mark Present/Absent and click Save.`,
                    'info'
                  );
                }}
                className="px-4 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold cursor-pointer"
              >
                Load Session into Register
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: AUTHORIZED PAST CORRECTION */}
      {showPastUnlockModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Authorized Past Attendance Correction
              </h3>
              <button
                type="button"
                onClick={() => setShowPastUnlockModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Historical attendance for <strong>{lectureDate}</strong> (Period {lecturePeriod}, {activeSubject.subjectCode}) is locked by default. Provide a valid reason to unlock editing. Every change is logged in the Audit Trail.
            </p>
            <textarea
              rows={3}
              value={pastReasonDraft}
              onChange={(e) => setPastReasonDraft(e.target.value)}
              placeholder="Enter authorized reason (e.g., Medical OD approved by HOD, Late sync fix)..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPastUnlockModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pastReasonDraft.trim().length < 3}
                onClick={() => {
                  setUnlockedPastReason(pastReasonDraft.trim());
                  setUnlockedPastDateKey(activeKey);
                  setShowPastUnlockModal(false);
                  onToast(
                    `Unlocked ${lectureDate} P${lecturePeriod} for authorized correction.`,
                    'info'
                  );
                }}
                className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Unlock className="w-3.5 h-3.5" />
                Unlock &amp; Audit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
