import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Download,
  GraduationCap,
  Mail,
  MapPin,
  MessageSquare,
  Navigation,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  BUILDINGS,
  DEFAULT_FACILITIES,
  DEFAULT_FACULTY,
  DEFAULT_SUBJECTS,
  getCurrentDateISO,
  getCurrentDayName,
  getIstNow,
  MODULE_NAMES,
  PORTAL_SECTIONS,
  PX_BLOOD,
  PX_BRANCHES,
  PX_DEPARTMENTS,
} from '../data/campusData';
import type {
  AcademicEvent,
  Announcement,
  AssignmentItem,
  AttendanceAlertLog,
  AttendanceAuditLog,
  AttendanceEntry,
  AttendanceRecord,
  CampusConfig,
  CampusModuleName,
  CampusModuleRecord,
  ClassroomDetail,
  ExamSchedule,
  FaceProfile,
  HelpTicket,
  LeaveRequest,
  LectureSession,
  PortalRole,
  RegistrationConfig,
  SelfAttendanceCount,
  StudentRecord,
  StudentRegistrationRecord,
  SubjectCatalogItem,
  SubjectMarkRecord,
  TimetableEntry,
  UiPortal,
  UserPrivateInfo,
  UserProfile,
  WeeklyTimetableRecord,
} from '../types/campus';
import {
  assignUserPortalRoleByAdmin,
  createAnnouncementDoc,
  createAssignmentDoc,
  createCampusEventDoc,
  createExamDoc,
  createHelpTicketDoc,
  createLeaveRequestDoc,
  createTimetableEntryDoc,
  decideLeaveRequestDoc,
  deleteAnnouncementDoc,
  deleteAssignmentDoc,
  deleteCampusEventDoc,
  deleteExamDoc,
  deleteLeaveRequestDoc,
  deleteTimetableEntryDoc,
  fetchRegisteredUsersForAdmin,
  saveCampusConfigDoc,
  seedCampusBaselineIfEmpty,
  updateHelpTicketDoc,
  updateUserPrivateDoc,
  updateUserProfileDoc,
} from '../services/firestoreService';
import { authenticatedFetch, getFirebaseIdToken } from '../lib/firebase';
import { AppLogger } from '../lib/logger';
import {
  evaluateStudentAttendanceSummaries,
  isStudentInAlertCooldown,
  resolveLowAttendanceConfig,
  triggerLowAttendanceAlertForStudent,
} from '../services/lowAttendanceAlertService';
import {
  buildWhatsAppShareUrl,
  dispatchBackgroundCampusMessages,
  parseEmailRecipientList,
  type BackgroundDispatchJob,
  type BackgroundDispatchRequest,
} from '../services/messagingService';
import {
  generateSupabaseUpsertSql,
  mapFirestoreCollectionsToSupabase,
  type FirestoreCollectionsDataset,
} from '../services/supabaseMapper';
import {
  formatDuration,
  getRouteMetrics,
  inferBuildingIdFromRoom,
} from '../lib/wayfinding';
import { AttendanceTrendsChart } from './AttendanceTrendsChart';
import { ClassroomManagerView } from './ClassroomManagerView';
import type { PromptModalState } from './ConfirmModal';
import { HodRegistrationManager, StudentRegistrationPortal } from './HodRegistrationManager';
import { HodTimetableMatrix, WeeklyTimetableGridView } from './HodTimetableMatrix';
import { LecturerFaceAttendance } from './LecturerFaceAttendance';
import { LiveGpsView } from './LiveGpsView';
import { LowAttendanceAlertCenter } from './LowAttendanceAlertCenter';
import { MessagingAndDistanceSettings } from './MessagingAndDistanceSettings';
import { ModulesView } from './ModulesView';
import { PortalSecuritySetupCard } from './PortalOnboardingGate';
import { StudentAcademicSheet } from './StudentAcademicSheet';
import { StudentAttendanceMarksPortal } from './StudentAttendanceMarksPortal';
import { StudentFaceAttendance } from './StudentFaceAttendance';

interface PortalWorkspaceProps {
  activeNav: string;
  onSelectNav: (nav: string) => void;
  viewRole: UiPortal;
  isAdmin: boolean;
  canWriteStaffData?: boolean;
  uid: string;
  email: string;
  profile: UserProfile;
  privateInfo: UserPrivateInfo;
  timetable: TimetableEntry[];
  announcements: Announcement[];
  assignments: AssignmentItem[];
  exams: ExamSchedule[];
  events: AcademicEvent[];
  leaveRequests: LeaveRequest[];
  helpTickets: HelpTicket[];
  attendanceRecords: AttendanceRecord[];
  studentRecords: StudentRecord[];
  subjectsCatalog?: SubjectCatalogItem[];
  attendanceEntries?: AttendanceEntry[];
  subjectMarks?: SubjectMarkRecord[];
  lectureSessions?: LectureSession[];
  classroomDetails: ClassroomDetail[];
  moduleRecords: CampusModuleRecord[];
  campusConfig: CampusConfig | null;
  attendanceAlertLogs?: AttendanceAlertLog[];
  alertLogsLoaded?: boolean;
  faceProfiles?: FaceProfile[];
  attendanceAuditLogs?: AttendanceAuditLog[];
  registrationConfigs?: RegistrationConfig[];
  studentRegistrations?: StudentRegistrationRecord[];
  weeklyTimetables?: WeeklyTimetableRecord[];
  initialRegistrationConfigId?: string;
  supabaseConfigured?: boolean;
  gmailConnected?: boolean;
  onConnectGmail?: () => Promise<void>;
  onUsnBound?: (usn: string) => void;
  centralSessionMode?: boolean;
  centralSessionToken?: string | null;
  authMethodLabel?: 'google' | 'pin' | 'face';
  hasPinConfigured?: boolean;
  hasFaceConfigured?: boolean;
  onSecurityUpdated?: (status: { hasPin?: boolean; hasFace?: boolean }) => void;
  onRevokeDone?: () => void;
  onCentralLeaveUpdated?: (updated: LeaveRequest) => void;
  selectedBuildingId?: string;
  walkOriginId?: string;
  onSelectBuilding?: (id: string) => void;
  onFocusCampusMap?: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onOpenModal: (modal: PromptModalState) => void;
}

function toMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00')
    .split(':')
    .map(Number);
  return (h || 0) * 60 + (m || 0);
}

function SubTabBar({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5 pb-2.5 border-b border-slate-200">
      {tabs.map((tab) => {
        const isOn = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
              isOn
                ? 'bg-[#2563eb] text-white border-[#2563eb]'
                : 'bg-[#f5f7fc] text-[#4a5878] border-[#d4dae8] hover:border-[#2563eb]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function PortalWorkspace({
  activeNav,
  onSelectNav,
  viewRole,
  isAdmin,
  canWriteStaffData = isAdmin,
  uid,
  email,
  profile,
  privateInfo,
  timetable,
  announcements,
  assignments,
  exams,
  events,
  leaveRequests,
  helpTickets,
  attendanceRecords,
  studentRecords,
  subjectsCatalog = [],
  attendanceEntries = [],
  subjectMarks = [],
  lectureSessions = [],
  classroomDetails,
  moduleRecords,
  campusConfig,
  attendanceAlertLogs = [],
  alertLogsLoaded = false,
  faceProfiles = [],
  attendanceAuditLogs = [],
  registrationConfigs = [],
  studentRegistrations = [],
  weeklyTimetables = [],
  initialRegistrationConfigId,
  supabaseConfigured = false,
  gmailConnected = false,
  onConnectGmail,
  onUsnBound,
  centralSessionMode = false,
  centralSessionToken = null,
  authMethodLabel = 'google',
  hasPinConfigured = false,
  hasFaceConfigured = false,
  onSecurityUpdated,
  onRevokeDone,
  onCentralLeaveUpdated,
  selectedBuildingId: propSelectedBuildingId,
  walkOriginId = 'gate',
  onSelectBuilding,
  onFocusCampusMap,
  onToast,
  onOpenModal,
}: PortalWorkspaceProps) {
  const [localBuildingId, setLocalBuildingId] = useState('new');
  const selectedBuildingId = propSelectedBuildingId || localBuildingId;
  const selectBuilding = onSelectBuilding || setLocalBuildingId;
  const customDistances = campusConfig?.routeDistances;

  const navigateToRoomOnMap = (roomLabel: string) => {
    const targetBuildingId = inferBuildingIdFromRoom(roomLabel);
    selectBuilding(targetBuildingId);
    onFocusCampusMap?.();
    const bName = BUILDINGS.find((b) => b.id === targetBuildingId)?.name || 'Campus Building';
    onToast(`Route plotted to ${bName} (Room ${roomLabel}).`, 'info');
  };

  // Consolidated sub-tab state per top-level nav
  const [subViews, setSubViews] = useState<Record<string, string>>({
    schedule: 'today',
    academics: initialRegistrationConfigId ? 'register' : 'assignments',
    services: 'leaves',
    deptRooms: 'classrooms',
    campusRooms: 'classrooms',
    studentsStaff: 'sheet',
    approvals: 'leaves',
    noticesExams: 'notices',
    settingsProfile: 'groups',
    sysSettings: 'groups',
  });
  const getSubView = (group: string, fallback: string) => subViews[group] || fallback;
  const setSubView = (group: string, value: string) =>
    setSubViews((prev) => ({ ...prev, [group]: value }));

  useEffect(() => {
    if (initialRegistrationConfigId) {
      setSubViews((prev) => ({ ...prev, academics: 'register' }));
    }
  }, [initialRegistrationConfigId]);

  const [selectedModuleName, setSelectedModuleName] = useState<CampusModuleName>(
    MODULE_NAMES[0]
  );

  const [pushingSupabase, setPushingSupabase] = useState(false);
  const [supabaseResult, setSupabaseResult] = useState<{
    mode: string;
    message: string;
    totalRecords: number;
    counts?: Record<string, number>;
  } | null>(null);

  // Filters & Forms State
  const [ttSectionFilter, setTtSectionFilter] = useState('ALL');
  const [ttDayFilter, setTtDayFilter] = useState('ALL');
  const [newTt, setNewTt] = useState({
    date: getCurrentDateISO(),
    day: getCurrentDayName(),
    startTime: '09:00',
    endTime: '09:50',
    subject: '',
    teacher: '',
    room: '103',
    section: profile.section || 'AIML-B',
  });

  const [newAnn, setNewAnn] = useState({
    text: '',
    branch: 'AI/ML',
    section: 'AIML-B',
    recipient: '',
  });
  const [sendingAnn, setSendingAnn] = useState(false);

  const isStaffPortal = ['lecturer', 'warden', 'hod', 'principal', 'admin'].includes(viewRole);
  const isHodOrAdmin = viewRole === 'hod' || viewRole === 'admin' || viewRole === 'principal';

  // Admin Staff Portal Account & Pending Approval state
  interface PendingStaffRequest {
    uid: string;
    portal: UiPortal;
    campusId: string;
    displayName: string;
    email: string;
    department?: string;
    designation?: string;
    office?: string;
    status: string;
    submittedAtIso: string;
  }
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);
  const [pendingStaffList, setPendingStaffList] = useState<PendingStaffRequest[]>([]);
  const [loadingAdminStaff, setLoadingAdminStaff] = useState(false);
  const [approvingStaffUid, setApprovingStaffUid] = useState<string | null>(null);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, PortalRole>>({});
  const [provisionForm, setProvisionForm] = useState({
    portal: 'lecturer' as UiPortal,
    campusId: '',
    displayName: '',
    email: '',
    pin: '',
    department: PX_DEPARTMENTS[6],
  });
  const [provisioningStaff, setProvisioningStaff] = useState(false);
  const [gateUpdatingLeaveId, setGateUpdatingLeaveId] = useState<string | null>(null);

  const loadAdminStaffAccounts = async () => {
    if (!isAdmin || centralSessionMode) return;
    setLoadingAdminStaff(true);
    try {
      const [users, pendingResp] = await Promise.all([
        fetchRegisteredUsersForAdmin(),
        authenticatedFetch('/api/auth/central/pending-staff'),
      ]);
      setAdminUsers(users);
      if (pendingResp.ok) {
        const pJson = (await pendingResp.json().catch(() => ({}))) as {
          pending?: PendingStaffRequest[];
        };
        setPendingStaffList(Array.isArray(pJson.pending) ? pJson.pending : []);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load staff accounts.', 'error');
    } finally {
      setLoadingAdminStaff(false);
    }
  };

  useEffect(() => {
    if (isAdmin && activeNav === 'Students & Staff' && subViews.studentsStaff === 'staffAccounts') {
      void loadAdminStaffAccounts();
    }
  }, [isAdmin, activeNav, subViews.studentsStaff]);

  const handleGateLeaveStatusUpdate = async (
    leave: LeaveRequest,
    gateStatus: 'Checked Out' | 'Returned'
  ) => {
    setGateUpdatingLeaveId(leave.id);
    try {
      const resp = await fetch('/api/auth/central/leave-update', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(centralSessionToken ? { 'x-central-session': centralSessionToken } : {}),
        },
        body: JSON.stringify({
          id: leave.id,
          gateStatus,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        leave?: LeaveRequest;
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || 'Could not update gate pass status.');
      }
      if (json.leave) {
        onCentralLeaveUpdated?.(json.leave);
      }
      onToast(`Gate pass updated to ${gateStatus} for ${leave.studentName}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gate pass update failed.', 'error');
    } finally {
      setGateUpdatingLeaveId(null);
    }
  };

  // Automatic Background WhatsApp & Gmail Messaging synced with Settings Group Name + Link/Phone
  const [autoMsgConfig, setAutoMsgConfig] = useState({
    autoOnPublish: true,
    sendGmail: true,
    sendWhatsApp: true,
    groupName: campusConfig?.groupName || 'AIML-B Official Group',
    gmailRecipients: campusConfig?.gmailGroupRecipients || email || 'aiml-b@aiet.org.in',
    whatsappRecipient: campusConfig?.groupTarget || '+91 98450 11200',
  });

  useEffect(() => {
    if (!campusConfig) return;
    setAutoMsgConfig((prev) => ({
      ...prev,
      groupName: campusConfig.groupName || prev.groupName,
      gmailRecipients: campusConfig.gmailGroupRecipients || prev.gmailRecipients,
      whatsappRecipient: campusConfig.groupTarget || prev.whatsappRecipient,
    }));
  }, [campusConfig]);

  const [dispatchJobs, setDispatchJobs] = useState<BackgroundDispatchJob[]>([]);

  const resolveGroupForSection = (sec: string) => {
    const mapped = campusConfig?.messagingGroups?.[sec];
    return {
      groupName: mapped?.groupName || autoMsgConfig.groupName,
      target: mapped?.target || autoMsgConfig.whatsappRecipient,
      emails: mapped?.emails || autoMsgConfig.gmailRecipients,
    };
  };

  const enqueueBackgroundDispatch = (
    req: BackgroundDispatchRequest,
    afterConfirm?: () => Promise<void>
  ) => {
    const channelSummary = [
      req.sendGmail ? `Gmail (${req.gmailRecipients.join(', ') || 'no email set'})` : null,
      req.sendWhatsApp
        ? `WhatsApp (${req.whatsappGroupName ? `${req.whatsappGroupName}: ` : ''}${req.whatsappRecipient || 'campus relay'})`
        : null,
    ]
      .filter(Boolean)
      .join(' & ');

    onOpenModal({
      title: `Confirm Background ${req.sourceModule} Dispatch`,
      description: `Send "${req.subject}" to ${req.branch} · ${req.section} via ${channelSummary}?`,
      confirmLabel: 'Confirm & Send in Background',
      onConfirm: async () => {
        if (afterConfirm) {
          await afterConfirm();
        }
        const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const newJob: BackgroundDispatchJob = {
          id: jobId,
          createdAt: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
          sourceModule: req.sourceModule,
          subject: req.subject,
          branch: req.branch,
          section: req.section,
          status: 'sending',
          gmailStatus: req.sendGmail ? 'Sending...' : 'Skipped',
          whatsappStatus: req.sendWhatsApp ? 'Sending...' : 'Skipped',
        };
        setDispatchJobs((prev) => [newJob, ...prev].slice(0, 12));
        onToast(`Queued background dispatch for "${req.subject}".`, 'info');

        void dispatchBackgroundCampusMessages(req).then((result) => {
          const allOk = result.gmailOk && result.whatsappOk;
          const anyOk = (req.sendGmail && result.gmailOk) || (req.sendWhatsApp && result.whatsappOk);
          const nextStatus: BackgroundDispatchJob['status'] = allOk
            ? 'delivered'
            : anyOk
              ? 'partial'
              : 'failed';
          setDispatchJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: nextStatus,
                    gmailStatus: result.gmailStatus,
                    whatsappStatus: result.whatsappStatus,
                  }
                : j
            )
          );
          if (allOk) {
            onToast(`Background dispatch delivered (${req.subject}).`, 'success');
          } else {
            onToast(
              `Background dispatch finished (${nextStatus}): ${result.gmailStatus} · ${result.whatsappStatus}`,
              anyOk ? 'info' : 'error'
            );
          }
        });
      },
    });
  };

  const handleNotifyTimetableClass = (item: TimetableEntry) => {
    const targetBuildingId = inferBuildingIdFromRoom(item.room);
    const targetBuilding = BUILDINGS.find((b) => b.id === targetBuildingId);
    const grp = resolveGroupForSection(item.section || 'AIML-B');
    enqueueBackgroundDispatch({
      sourceModule: 'Manual Alert',
      portalRole: viewRole.toUpperCase(),
      authorName: profile.displayName || email || 'Faculty',
      branch: profile.branch || 'AI/ML',
      section: item.section || 'AIML-B',
      subject: `Class Update: ${item.subject} (${item.startTime}–${item.endTime})`,
      message: `Class schedule alert for ${item.section}: ${item.subject} with ${item.teacher} is in Room ${item.room}${targetBuilding ? ` (${targetBuilding.name})` : ''} on ${item.day} (${item.startTime}–${item.endTime}).`,
      sendGmail: autoMsgConfig.sendGmail,
      sendWhatsApp: autoMsgConfig.sendWhatsApp,
      gmailRecipients: parseEmailRecipientList(grp.emails),
      whatsappRecipient: grp.target || item.section,
      whatsappGroupName: grp.groupName,
    });
  };

  const [newAsg, setNewAsg] = useState({
    title: '',
    subject: '',
    section: profile.section || 'AIML-B',
    due: getCurrentDateISO(),
    description: '',
  });

  const [newExam, setNewExam] = useState<{
    subject: string;
    examType: 'Internal' | 'Semester' | 'Lab' | 'Viva';
    date: string;
    start: string;
    end: string;
    room: string;
    section: string;
  }>({
    subject: '',
    examType: 'Internal',
    date: getCurrentDateISO(),
    start: '09:30',
    end: '11:00',
    room: 'New Building · 103',
    section: 'AIML-B',
  });

  const [newEvt, setNewEvt] = useState<{
    title: string;
    date: string;
    eventType: 'Event' | 'Holiday' | 'Deadline';
    note: string;
  }>({
    title: '',
    date: getCurrentDateISO(),
    eventType: 'Event',
    note: '',
  });

  const [newLeave, setNewLeave] = useState({
    leaveType: 'Medical Leave',
    fromDate: getCurrentDateISO(),
    toDate: getCurrentDateISO(),
    reason: '',
  });

  const [newTicket, setNewTicket] = useState({
    category: 'Timetable / Classroom',
    subject: '',
    message: '',
  });

  const [freeDay, setFreeDay] = useState(getCurrentDayName());
  const [freeTime, setFreeTime] = useState('09:00');
  const [dirSearch, setDirSearch] = useState('');

  const [profileDraft, setProfileDraft] = useState({
    displayName: profile.displayName || '',
    usn: profile.usn || '',
    branch: profile.branch || 'AI/ML',
    section: profile.section || 'AIML-B',
    semester: profile.semester || '5',
    empId: profile.empId || '',
    department: profile.department || PX_DEPARTMENTS[6],
    designation: profile.designation || '',
    office: profile.office || '',
    phone: privateInfo.phone || '',
    dob: privateInfo.dob || '',
    blood: privateInfo.blood || '',
    guardian: privateInfo.guardian || '',
    guardianPhone: privateInfo.guardianPhone || '',
    address: privateInfo.address || '',
  });

  useEffect(() => {
    setProfileDraft({
      displayName: profile.displayName || '',
      usn: profile.usn || '',
      branch: profile.branch || 'AI/ML',
      section: profile.section || 'AIML-B',
      semester: profile.semester || '5',
      empId: profile.empId || '',
      department: profile.department || PX_DEPARTMENTS[6],
      designation: profile.designation || '',
      office: profile.office || '',
      phone: privateInfo.phone || '',
      dob: privateInfo.dob || '',
      blood: privateInfo.blood || '',
      guardian: privateInfo.guardian || '',
      guardianPhone: privateInfo.guardianPhone || '',
      address: privateInfo.address || '',
    });
  }, [profile, privateInfo]);

  const [settingsDraft, setSettingsDraft] = useState({
    academicYear: campusConfig?.academicYear || '2026-27',
    semester: campusConfig?.semester || 'Odd Semester',
    workingDays: campusConfig?.workingDays || 'Mon – Sat (9:00 AM to 4:20 PM)',
    subjectsText: (campusConfig?.subjects || DEFAULT_SUBJECTS).join('\n'),
    facultyText: (campusConfig?.faculty || DEFAULT_FACULTY).join('\n'),
    facilitiesText: (campusConfig?.facilities || DEFAULT_FACILITIES).join('\n'),
  });

  useEffect(() => {
    if (!campusConfig) return;
    setSettingsDraft({
      academicYear: campusConfig.academicYear || '2026-27',
      semester: campusConfig.semester || 'Odd Semester',
      workingDays: campusConfig.workingDays || 'Mon – Sat (9:00 AM to 4:20 PM)',
      subjectsText: (campusConfig.subjects || DEFAULT_SUBJECTS).join('\n'),
      facultyText: (campusConfig.faculty || DEFAULT_FACULTY).join('\n'),
      facilitiesText: (campusConfig.facilities || DEFAULT_FACILITIES).join('\n'),
    });
  }, [campusConfig]);

  const ist = getIstNow();
  const todayIso = getCurrentDateISO();
  const todayDay = getCurrentDayName(todayIso);

  const todaysClasses = useMemo(
    () =>
      timetable
        .filter((e) => e.date === todayIso || e.day.toLowerCase() === todayDay.toLowerCase())
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [timetable, todayIso, todayDay]
  );

  const ttClashes = useMemo(() => {
    const conflicts: string[] = [];
    for (let i = 0; i < timetable.length; i++) {
      for (let j = i + 1; j < timetable.length; j++) {
        const a = timetable[i];
        const b = timetable[j];
        if (a.day.toLowerCase() === b.day.toLowerCase() && a.room.trim() === b.room.trim()) {
          const overlap =
            toMinutes(a.startTime) < toMinutes(b.endTime) &&
            toMinutes(b.startTime) < toMinutes(a.endTime);
          if (overlap) {
            conflicts.push(
              `Room ${a.room} clash on ${a.day}: ${a.section} (${a.subject}) overlaps ${b.section} (${b.subject})`
            );
          }
        }
      }
    }
    return conflicts;
  }, [timetable]);

  const selfAttendance = privateInfo.selfAttendance || {};
  const completedIds = new Set(privateInfo.completedAssignmentIds || []);

  const overallSelfAttendancePct = useMemo(() => {
    const vals = Object.values(selfAttendance);
    const total = vals.reduce((acc, v) => acc + (v.total || 0), 0);
    const attended = vals.reduce((acc, v) => acc + (v.attended || 0), 0);
    if (total === 0) return null;
    return Math.round((attended / total) * 100);
  }, [selfAttendance]);

  const subjectsList = campusConfig?.subjects?.length ? campusConfig.subjects : DEFAULT_SUBJECTS;
  const facultyList = campusConfig?.faculty?.length ? campusConfig.faculty : DEFAULT_FACULTY;
  const facilitiesList = campusConfig?.facilities?.length
    ? campusConfig.facilities
    : DEFAULT_FACILITIES;

  // ── Automated < 75% Low-Attendance Alert Evaluation & Background Watcher ──
  const effectiveLowAlertConfig = useMemo(
    () => resolveLowAttendanceConfig(campusConfig?.lowAttendanceAlertConfig),
    [campusConfig?.lowAttendanceAlertConfig]
  );

  const lowAttendanceDefaulters = useMemo(
    () =>
      evaluateStudentAttendanceSummaries(
        studentRecords,
        attendanceEntries,
        effectiveLowAlertConfig.thresholdPct
      ).filter((s) => s.isBelowThreshold),
    [studentRecords, attendanceEntries, effectiveLowAlertConfig.thresholdPct]
  );

  const pendingLowAttendanceDefaulters = useMemo(
    () =>
      lowAttendanceDefaulters.filter(
        (s) =>
          !isStudentInAlertCooldown(
            s.usn,
            attendanceAlertLogs,
            effectiveLowAlertConfig.cooldownHours
          )
      ),
    [lowAttendanceDefaulters, attendanceAlertLogs, effectiveLowAlertConfig.cooldownHours]
  );

  const autoAlertAttemptedRef = useRef<Set<string>>(new Set());
  const autoAlertInFlightRef = useRef(false);

  useEffect(() => {
    if (!isHodOrAdmin || !canWriteStaffData) return;
    if (!alertLogsLoaded) return;
    if (!effectiveLowAlertConfig.enabled) return;
    if (pendingLowAttendanceDefaulters.length === 0) return;

    const candidates = pendingLowAttendanceDefaulters.filter((summary) => {
      const hasContact = Boolean(summary.email || summary.phone || summary.parentPhone);
      if (!hasContact) return false;
      const sessionKey = `${summary.usn}_${todayIso}_${summary.attendancePct}`;
      return !autoAlertAttemptedRef.current.has(sessionKey);
    });

    if (candidates.length === 0) return;

    const timer = window.setTimeout(() => {
      if (autoAlertInFlightRef.current) return;
      autoAlertInFlightRef.current = true;
      const staffDisplay = profile.displayName || email || 'HOD';
      void (async () => {
        let triggered = 0;
        try {
          for (const summary of candidates) {
            const sessionKey = `${summary.usn}_${todayIso}_${summary.attendancePct}`;
            if (autoAlertAttemptedRef.current.has(sessionKey)) continue;
            autoAlertAttemptedRef.current.add(sessionKey);
            try {
              await triggerLowAttendanceAlertForStudent({
                uid,
                staffName: staffDisplay,
                summary,
                config: effectiveLowAlertConfig,
                gmailConnected,
                triggerMode: 'auto',
              });
              triggered += 1;
            } catch (err) {
              AppLogger.warn(
                'attendanceAlert.auto',
                `Auto-alert failed for ${summary.usn}: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
          if (triggered > 0) {
            onToast(
              `Auto-triggered attendance alert (<${effectiveLowAlertConfig.thresholdPct}%) for ${triggered} student(s).`,
              'info'
            );
          }
        } finally {
          autoAlertInFlightRef.current = false;
        }
      })();
    }, 650);

    return () => window.clearTimeout(timer);
  }, [
    isHodOrAdmin,
    canWriteStaffData,
    alertLogsLoaded,
    effectiveLowAlertConfig,
    pendingLowAttendanceDefaulters,
    todayIso,
    uid,
    profile.displayName,
    email,
    gmailConnected,
    onToast,
  ]);

  const openLowAttendanceAlertTab = () => {
    setSubView('noticesExams', 'lowatt');
    onSelectNav('Notices & Exams');
  };

  const confirmDelete = (title: string, action: () => Promise<void>) => {
    onOpenModal({
      title: 'Confirm Deletion',
      description: title,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          await action();
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Delete operation failed.', 'error');
        }
      },
    });
  };

  // ── Shared Sub-View Renderers ────────────────────────────────────────

  const renderWayfinderQuick = () => {
    const activeBuilding =
      BUILDINGS.find((b) => b.id === selectedBuildingId) || BUILDINGS.find((b) => b.id === 'new')!;
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#1a2340]">Campus Wayfinder &amp; Directions</h2>
            <p className="text-xs text-[#4a5878]">
              Pick a building below or on the interactive blueprint map right underneath.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onFocusCampusMap?.()}
            className="px-3 py-1.5 rounded-md bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
          >
            Jump to Interactive Map ↓
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {BUILDINGS.map((b) => {
            const isSelected = b.id === activeBuilding.id;
            const metrics = getRouteMetrics(walkOriginId, b.id, 1.35, 0, false, customDistances);
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  selectBuilding(b.id);
                  onFocusCampusMap?.();
                }}
                className={`text-left p-2.5 rounded-lg border transition cursor-pointer ${
                  isSelected
                    ? 'border-[#d97706] bg-[#d97706]/10'
                    : 'border-[#d4dae8] bg-[#f5f7fc] hover:border-[#d97706]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold uppercase text-[#d97706]">{b.code}</span>
                  {b.hasElevator && <span className="text-[10px]">♿</span>}
                </div>
                <div className="text-xs font-bold text-[#1a2340] mt-0.5 truncate">{b.name}</div>
                <div className="text-[10px] font-mono text-[#0d9488] mt-0.5">
                  {metrics.distanceMeters} m · {formatDuration(metrics.etaSeconds)}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderTodaysClasses = () => (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            {todayDay}&apos;s Schedule ({todayIso})
          </h2>
          <p className="text-xs text-slate-500">Live IST clock: {ist.formatted}</p>
        </div>
        <button
          type="button"
          onClick={() => onFocusCampusMap?.()}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
        >
          Open Wayfinder Map ↓
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {todaysClasses.map((cls) => {
          const startM = toMinutes(cls.startTime);
          const endM = toMinutes(cls.endTime);
          const isNow = ist.minutes >= startM && ist.minutes < endM;
          const targetBId = inferBuildingIdFromRoom(cls.room);
          const route = getRouteMetrics(walkOriginId, targetBId, 1.35, 0, false, customDistances);
          return (
            <div
              key={cls.id}
              className={`border rounded-xl p-3 space-y-2 ${
                isNow ? 'border-[#1F3D2B] bg-emerald-50/50' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                  {cls.startTime} – {cls.endTime}
                </span>
                <span className="text-xs font-bold text-[#1F3D2B]">{cls.section}</span>
              </div>
              <div className="text-sm font-bold text-slate-900">{cls.subject}</div>
              <div className="text-xs text-slate-600 flex items-center justify-between">
                <span>{cls.teacher}</span>
                <span className="font-mono font-semibold text-slate-800">Room {cls.room}</span>
              </div>
              <div className="pt-1.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-[#0d9488] font-semibold">
                  ~{route.distanceMeters} m ({formatDuration(route.etaSeconds)})
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => navigateToRoomOnMap(cls.room)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#2563eb] text-white text-[11px] font-bold hover:brightness-105 cursor-pointer"
                  >
                    <Navigation className="w-3 h-3" />
                    Navigate
                  </button>
                  {isStaffPortal && (
                    <button
                      type="button"
                      onClick={() => handleNotifyTimetableClass(cls)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-teal-200 bg-teal-50 text-teal-800 text-[11px] font-bold hover:bg-teal-100 cursor-pointer"
                    >
                      <BellRing className="w-3 h-3" />
                      Notify
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderTimetable = (allowEdit: boolean) => {
    const filtered = timetable.filter(
      (e) =>
        (ttSectionFilter === 'ALL' || e.section === ttSectionFilter) &&
        (ttDayFilter === 'ALL' || e.day.toLowerCase() === ttDayFilter.toLowerCase())
    );

    const handleCreateTt = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!canWriteStaffData || !allowEdit) {
        onToast('Only verified HOD/Admin staff can publish shared timetable entries.', 'error');
        return;
      }
      try {
        await createTimetableEntryDoc(uid, {
          ...newTt,
          day: getCurrentDayName(newTt.date),
        });
        setNewTt((prev) => ({ ...prev, subject: '', teacher: '' }));
        onToast('Timetable entry saved.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to save timetable.', 'error');
      }
    };

    return (
      <div className="space-y-3">
        {ttClashes.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 space-y-1">
            <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" />
              Room Clash Detector ({ttClashes.length} conflict{ttClashes.length > 1 ? 's' : ''})
            </div>
            {ttClashes.map((c) => (
              <div key={c} className="text-xs text-amber-900 pl-5">
                {c}
              </div>
            ))}
          </div>
        )}

        {allowEdit && canWriteStaffData && (
          <form
            onSubmit={handleCreateTt}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
          >
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Add Shared Timetable Class
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="date"
                required
                value={newTt.date}
                onChange={(e) => setNewTt((p) => ({ ...p, date: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="time"
                required
                value={newTt.startTime}
                onChange={(e) => setNewTt((p) => ({ ...p, startTime: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="time"
                required
                value={newTt.endTime}
                onChange={(e) => setNewTt((p) => ({ ...p, endTime: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={newTt.section}
                onChange={(e) => setNewTt((p) => ({ ...p, section: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                {PORTAL_SECTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Subject"
                value={newTt.subject}
                onChange={(e) => setNewTt((p) => ({ ...p, subject: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                placeholder="Faculty"
                value={newTt.teacher}
                onChange={(e) => setNewTt((p) => ({ ...p, teacher: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                placeholder="Room (e.g. 103)"
                value={newTt.room}
                onChange={(e) => setNewTt((p) => ({ ...p, room: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Class
              </button>
            </div>
          </form>
        )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
            <h2 className="text-xs font-bold text-slate-900">Timetable Entries ({filtered.length})</h2>
            <div className="flex flex-wrap gap-2">
              <select
                value={ttSectionFilter}
                onChange={(e) => setTtSectionFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
              >
                <option value="ALL">All Sections</option>
                {PORTAL_SECTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                value={ttDayFilter}
                onChange={(e) => setTtDayFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
              >
                <option value="ALL">All Days</option>
                {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                  <th className="px-3 py-2">Day &amp; Date</th>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Subject</th>
                  <th className="px-3 py-2">Faculty</th>
                  <th className="px-3 py-2">Room</th>
                  <th className="px-3 py-2">Section</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 tabular-nums">
                      <div className="font-semibold text-slate-900">{item.day}</div>
                      <div className="text-[10px] font-mono text-slate-500">{item.date}</div>
                    </td>
                    <td className="px-3 py-2 font-mono font-semibold tabular-nums text-slate-800">
                      {item.startTime} – {item.endTime}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{item.subject}</td>
                    <td className="px-3 py-2 text-slate-700">{item.teacher}</td>
                    <td className="px-3 py-2 font-mono font-semibold text-[#1F3D2B]">{item.room}</td>
                    <td className="px-3 py-2 font-bold text-slate-700">{item.section}</td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => navigateToRoomOnMap(item.room)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700 hover:border-[#2563eb] cursor-pointer"
                        >
                          <Navigation className="w-3 h-3" />
                          Map
                        </button>
                        {isStaffPortal && (
                          <button
                            type="button"
                            onClick={() => handleNotifyTimetableClass(item)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-200 bg-teal-50 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                          >
                            <BellRing className="w-3 h-3" />
                            Notify
                          </button>
                        )}
                        {allowEdit && canWriteStaffData && !item.id.startsWith('seed-') && (
                          <button
                            type="button"
                            onClick={() =>
                              confirmDelete(`Delete timetable class "${item.subject}"?`, async () => {
                                await deleteTimetableEntryDoc(item.id);
                                onToast('Timetable entry removed.', 'success');
                              })
                            }
                            className="p-1 rounded text-red-700 hover:bg-red-50 cursor-pointer"
                            title="Delete class"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  const renderFreeRooms = () => {
    const checkMin = toMinutes(freeTime);
    const busyRooms = new Set(
      timetable
        .filter(
          (e) =>
            e.day.toLowerCase() === freeDay.toLowerCase() &&
            checkMin >= toMinutes(e.startTime) &&
            checkMin < toMinutes(e.endTime)
        )
        .map((e) => e.room.trim().toLowerCase())
    );
    const allRooms = BUILDINGS.flatMap((b) =>
      b.rooms.map((r) => ({ building: b.name, buildingId: b.id, room: r, busy: busyRooms.has(r.toLowerCase()) }))
    );

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Live Campus Room Availability</h2>
            <p className="text-xs text-slate-500">Cross-checks buildings against timetable slots.</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={freeDay}
              onChange={(e) => setFreeDay(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold bg-white"
            >
              {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <input
              type="time"
              value={freeTime}
              onChange={(e) => setFreeTime(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {allRooms.map((item) => (
            <div
              key={`${item.building}-${item.room}`}
              className={`border rounded-lg p-2.5 flex items-center justify-between ${
                item.busy ? 'border-amber-200 bg-amber-50/50' : 'border-emerald-200 bg-emerald-50/40'
              }`}
            >
              <div>
                <div className="text-xs font-bold text-slate-900">{item.room}</div>
                <div className="text-[11px] text-slate-500">{item.building}</div>
              </div>
              <span className={`text-[11px] font-bold ${item.busy ? 'text-amber-800' : 'text-emerald-800'}`}>
                {item.busy ? 'Occupied' : 'Free'}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderSelfAttendance = () => {
    const updateSelfAtt = async (subj: string, deltaAtt: number, deltaTot: number) => {
      const cur: SelfAttendanceCount = selfAttendance[subj] || { attended: 0, total: 0 };
      const nextAtt = Math.max(0, cur.attended + deltaAtt);
      const nextTot = Math.max(nextAtt, cur.total + deltaTot);
      const updated = {
        ...selfAttendance,
        [subj]: { attended: nextAtt, total: nextTot },
      };
      try {
        await updateUserPrivateDoc(uid, { selfAttendance: updated });
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to save attendance tracker.', 'error');
      }
    };

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Personal Attendance &amp; 75% Eligibility Calculator
            </h2>
            <p className="text-xs text-slate-500">
              Saved privately to your personal student account.
            </p>
          </div>
          <div className="font-mono text-xs font-bold text-[#1F3D2B] tabular-nums">
            Overall: {overallSelfAttendancePct !== null ? `${overallSelfAttendancePct}%` : 'No logs yet'}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {subjectsList.slice(0, 6).map((subj) => {
            const rec = selfAttendance[subj] || { attended: 0, total: 0 };
            const pct = rec.total > 0 ? Math.round((rec.attended / rec.total) * 100) : 100;
            const canSkip = rec.total > 0 ? Math.floor(rec.attended / 0.75 - rec.total) : 0;
            const needClasses =
              rec.total > 0 && pct < 75 ? Math.ceil((0.75 * rec.total - rec.attended) / 0.25) : 0;
            return (
              <div key={subj} className="border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="text-xs font-bold text-slate-900">{subj}</div>
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="font-mono text-slate-600">
                    {rec.attended} / {rec.total} ({rec.total ? `${pct}%` : '—'})
                  </span>
                  {rec.total > 0 && (
                    <span className={pct >= 75 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                      {pct >= 75 ? `Skip ${Math.max(0, canSkip)}` : `Need ${needClasses}`}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateSelfAtt(subj, 1, 1)}
                    className="flex-1 px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                  >
                    + Present
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSelfAtt(subj, 0, 1)}
                    className="flex-1 px-2 py-1 rounded bg-red-50 border border-red-200 text-[11px] font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
                  >
                    + Absent
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderAssignments = () => {
    const handleAddAsg = async (e: React.FormEvent) => {
      e.preventDefault();
      const saveAssignment = async () => {
        await createAssignmentDoc(uid, {
          ownerType: canWriteStaffData && viewRole !== 'student' ? 'hod' : 'student',
          visibility: canWriteStaffData && viewRole !== 'student' ? 'campus' : 'private',
          title: newAsg.title,
          subject: newAsg.subject,
          section: newAsg.section || 'AIML-B',
          due: newAsg.due,
          description: newAsg.description,
        });
        setNewAsg((p) => ({ ...p, title: '', subject: '', description: '' }));
        onToast('Assignment / study task saved.', 'success');
      };

      const shouldAutoAlert =
        canWriteStaffData &&
        isStaffPortal &&
        autoMsgConfig.autoOnPublish &&
        (autoMsgConfig.sendGmail || autoMsgConfig.sendWhatsApp);

      if (shouldAutoAlert) {
        const grp = resolveGroupForSection(newAsg.section || 'AIML-B');
        const recipients = parseEmailRecipientList(grp.emails);
        enqueueBackgroundDispatch(
          {
            sourceModule: 'Assignment',
            portalRole: viewRole,
            authorName: profile.displayName || 'HOD / Lecturer',
            branch: profile.branch || 'AI/ML',
            section: newAsg.section || 'AIML-B',
            subject: `New Assignment: ${newAsg.title}`,
            message: `${newAsg.subject ? `${newAsg.subject} — ` : ''}Due ${newAsg.due}. ${newAsg.description || ''}`.trim(),
            sendGmail: autoMsgConfig.sendGmail && recipients.length > 0 && gmailConnected,
            sendWhatsApp: autoMsgConfig.sendWhatsApp,
            gmailRecipients: recipients,
            whatsappRecipient: grp.target,
            whatsappGroupName: grp.groupName,
          },
          saveAssignment
        );
        return;
      }

      try {
        await saveAssignment();
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to save assignment.', 'error');
      }
    };

    const toggleComplete = async (id: string) => {
      const next = new Set(completedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        await updateUserPrivateDoc(uid, { completedAssignmentIds: Array.from(next) });
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to update completion state.', 'error');
      }
    };

    return (
      <div className="space-y-3">
        <form onSubmit={handleAddAsg} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            {canWriteStaffData && viewRole !== 'student'
              ? 'Post Campus Assignment'
              : 'Add Personal Study Task'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <input
              type="text"
              required
              placeholder="Assignment / Task title"
              value={newAsg.title}
              onChange={(e) => setNewAsg((p) => ({ ...p, title: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              placeholder="Subject"
              value={newAsg.subject}
              onChange={(e) => setNewAsg((p) => ({ ...p, subject: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              placeholder="Section (e.g. AIML-B)"
              value={newAsg.section}
              onChange={(e) => setNewAsg((p) => ({ ...p, section: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              required
              value={newAsg.due}
              onChange={(e) => setNewAsg((p) => ({ ...p, due: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Instructions or notes..."
              value={newAsg.description}
              onChange={(e) => setNewAsg((p) => ({ ...p, description: e.target.value }))}
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
            >
              Save Task
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {assignments.map((asg) => {
            const done = completedIds.has(asg.id);
            const canDelete =
              !asg.id.startsWith('seed-') &&
              (canWriteStaffData || (asg.ownerUid === uid && asg.ownerType === 'student'));
            return (
              <div
                key={asg.id}
                className={`border rounded-xl p-3 space-y-1.5 bg-white ${
                  done ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className={`text-xs font-bold ${done ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                      {asg.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {asg.subject || 'General'} · {asg.section} · Due {asg.due}
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase">
                    {asg.ownerType === 'hod' ? 'Campus' : 'Personal'}
                  </span>
                </div>
                {asg.description && <p className="text-xs text-slate-600">{asg.description}</p>}
                <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => toggleComplete(asg.id)}
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer ${
                      done ? 'text-emerald-700' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {done ? 'Completed' : 'Mark Completed'}
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() =>
                        confirmDelete(`Delete "${asg.title}"?`, async () => {
                          await deleteAssignmentDoc(asg.id);
                          onToast('Assignment deleted.', 'success');
                        })
                      }
                      className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderExams = (allowEdit: boolean) => {
    const handleAddExam = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!canWriteStaffData || !allowEdit) return;
      const saveExam = async () => {
        await createExamDoc(uid, newExam);
        setNewExam((p) => ({ ...p, subject: '' }));
        onToast('Exam schedule saved.', 'success');
      };

      const shouldAutoAlert =
        isStaffPortal &&
        autoMsgConfig.autoOnPublish &&
        (autoMsgConfig.sendGmail || autoMsgConfig.sendWhatsApp);

      if (shouldAutoAlert) {
        const grp = resolveGroupForSection(newExam.section || 'AIML-B');
        const recipients = parseEmailRecipientList(grp.emails);
        enqueueBackgroundDispatch(
          {
            sourceModule: 'Exam',
            portalRole: viewRole,
            authorName: profile.displayName || 'HOD / Lecturer',
            branch: profile.branch || 'AI/ML',
            section: newExam.section || 'AIML-B',
            subject: `${newExam.examType} Exam Scheduled: ${newExam.subject}`,
            message: `Date: ${newExam.date} (${newExam.start}–${newExam.end}) in ${newExam.room} for ${newExam.section}.`,
            sendGmail: autoMsgConfig.sendGmail && recipients.length > 0 && gmailConnected,
            sendWhatsApp: autoMsgConfig.sendWhatsApp,
            gmailRecipients: recipients,
            whatsappRecipient: grp.target,
            whatsappGroupName: grp.groupName,
          },
          saveExam
        );
        return;
      }

      try {
        await saveExam();
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to add exam.', 'error');
      }
    };

    return (
      <div className="space-y-3">
        {allowEdit && canWriteStaffData && (
          <form onSubmit={handleAddExam} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Publish Exam Schedule
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <input
                type="text"
                required
                placeholder="Subject"
                value={newExam.subject}
                onChange={(e) => setNewExam((p) => ({ ...p, subject: e.target.value }))}
                className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={newExam.examType}
                onChange={(e) =>
                  setNewExam((p) => ({
                    ...p,
                    examType: e.target.value as 'Internal' | 'Semester' | 'Lab' | 'Viva',
                  }))
                }
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                {(['Internal', 'Semester', 'Lab', 'Viva'] as const).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                type="date"
                required
                value={newExam.date}
                onChange={(e) => setNewExam((p) => ({ ...p, date: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                placeholder="Room"
                value={newExam.room}
                onChange={(e) => setNewExam((p) => ({ ...p, room: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
              >
                Add Exam
              </button>
            </div>
          </form>
        )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <th className="px-3 py-2">Subject</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Date &amp; Time</th>
                <th className="px-3 py-2">Room</th>
                <th className="px-3 py-2">Section</th>
                {allowEdit && canWriteStaffData && <th className="px-3 py-2 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {exams.map((ex) => (
                <tr key={ex.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{ex.subject}</td>
                  <td className="px-3 py-2 font-semibold text-slate-700">{ex.examType}</td>
                  <td className="px-3 py-2 font-mono tabular-nums text-slate-700">
                    {ex.date} · {ex.start}–{ex.end}
                  </td>
                  <td className="px-3 py-2 text-slate-700">{ex.room}</td>
                  <td className="px-3 py-2 font-semibold">{ex.section}</td>
                  {allowEdit && canWriteStaffData && (
                    <td className="px-3 py-2 text-right">
                      {!ex.id.startsWith('seed-') && (
                        <button
                          type="button"
                          onClick={() =>
                            confirmDelete(`Delete exam "${ex.subject}"?`, async () => {
                              await deleteExamDoc(ex.id);
                              onToast('Exam removed.', 'success');
                            })
                          }
                          className="font-semibold text-red-700 hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderCalendar = (allowEdit: boolean) => {
    const handleAddEvt = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!canWriteStaffData || !allowEdit) return;
      try {
        await createCampusEventDoc(uid, newEvt);
        setNewEvt((p) => ({ ...p, title: '', note: '' }));
        onToast('Calendar event added.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to save event.', 'error');
      }
    };

    return (
      <div className="space-y-3">
        {allowEdit && canWriteStaffData && (
          <form onSubmit={handleAddEvt} className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              required
              placeholder="Event / Holiday title"
              value={newEvt.title}
              onChange={(e) => setNewEvt((p) => ({ ...p, title: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              required
              value={newEvt.date}
              onChange={(e) => setNewEvt((p) => ({ ...p, date: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <select
              value={newEvt.eventType}
              onChange={(e) =>
                setNewEvt((p) => ({
                  ...p,
                  eventType: e.target.value as 'Event' | 'Holiday' | 'Deadline',
                }))
              }
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
            >
              {(['Event', 'Holiday', 'Deadline'] as const).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
            >
              Add to Calendar
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {events.map((ev) => (
            <div key={ev.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono font-bold text-[#1F3D2B] tabular-nums">{ev.date}</span>
                <span className="font-semibold text-slate-600">{ev.eventType}</span>
              </div>
              <div className="text-xs font-bold text-slate-900">{ev.title}</div>
              {ev.note && <p className="text-[11px] text-slate-600">{ev.note}</p>}
              {allowEdit && canWriteStaffData && !ev.id.startsWith('seed-') && (
                <div className="pt-1 text-right">
                  <button
                    type="button"
                    onClick={() =>
                      confirmDelete(`Delete calendar event "${ev.title}"?`, async () => {
                        await deleteCampusEventDoc(ev.id);
                        onToast('Calendar event deleted.', 'success');
                      })
                    }
                    className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderLeaves = (canApprove: boolean) => {
    const handleApplyLeave = async (e: React.FormEvent) => {
      e.preventDefault();
      try {
        await createLeaveRequestDoc(uid, {
          usn: profile.usn || email.split('@')[0] || 'STUDENT',
          studentName: profile.displayName || 'Student',
          section: profile.section || 'AIML-B',
          leaveType: newLeave.leaveType,
          fromDate: newLeave.fromDate,
          toDate: newLeave.toDate,
          reason: newLeave.reason,
        });
        setNewLeave((p) => ({ ...p, reason: '' }));
        onToast('Leave application submitted.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to submit leave request.', 'error');
      }
    };

    return (
      <div className="space-y-3">
        {viewRole === 'student' && (
          <form onSubmit={handleApplyLeave} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">Apply for Leave</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={newLeave.leaveType}
                onChange={(e) => setNewLeave((p) => ({ ...p, leaveType: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="Medical Leave">Medical Leave</option>
                <option value="Personal / Family">Personal / Family</option>
                <option value="Academic / Hackathon">Academic / Hackathon</option>
              </select>
              <input
                type="date"
                required
                value={newLeave.fromDate}
                onChange={(e) => setNewLeave((p) => ({ ...p, fromDate: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="date"
                required
                value={newLeave.toDate}
                onChange={(e) => setNewLeave((p) => ({ ...p, toDate: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                placeholder="Reason for leave..."
                value={newLeave.reason}
                onChange={(e) => setNewLeave((p) => ({ ...p, reason: e.target.value }))}
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
              >
                Submit Application
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          {leaveRequests.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
              No leave requests recorded.
            </div>
          ) : (
            leaveRequests.map((lr) => (
              <div key={lr.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-900">{lr.studentName}</span>
                    <span className="text-[11px] font-mono text-slate-500 ml-2">
                      {lr.usn} · {lr.section}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-bold ${
                      lr.status === 'Approved'
                        ? 'text-emerald-700'
                        : lr.status === 'Rejected'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {lr.status}
                  </span>
                </div>
                <div className="text-xs text-slate-700">
                  <strong>{lr.leaveType}</strong> ({lr.fromDate} → {lr.toDate}): {lr.reason}
                </div>
                {lr.remark && <div className="text-[11px] text-slate-500">Remark: {lr.remark}</div>}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {canApprove && (canWriteStaffData || centralSessionMode) && lr.status === 'Pending' && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenModal({
                            title: 'Approve Leave Request',
                            description: `Approve leave for ${lr.studentName} (${lr.fromDate} to ${lr.toDate})?`,
                            inputLabel: 'Approval Remark (optional)',
                            inputPlaceholder: 'Approved by Staff',
                            confirmLabel: 'Approve',
                            onConfirm: async (remark) => {
                              if (centralSessionMode) {
                                const resp = await fetch('/api/auth/central/leave-update', {
                                  method: 'POST',
                                  credentials: 'same-origin',
                                  headers: {
                                    'Content-Type': 'application/json',
                                    ...(centralSessionToken
                                      ? { 'x-central-session': centralSessionToken }
                                      : {}),
                                  },
                                  body: JSON.stringify({
                                    id: lr.id,
                                    status: 'Approved',
                                    remark: remark || 'Approved',
                                  }),
                                });
                                const json = (await resp.json().catch(() => ({}))) as {
                                  ok?: boolean;
                                  error?: string;
                                  leave?: LeaveRequest;
                                };
                                if (!resp.ok || !json.ok) {
                                  throw new Error(json.error || 'Could not approve leave request.');
                                }
                                if (json.leave) onCentralLeaveUpdated?.(json.leave);
                              } else {
                                await decideLeaveRequestDoc(lr.id, 'Approved', remark || 'Approved');
                              }
                              onToast('Leave request approved.', 'success');
                            },
                          })
                        }
                        className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenModal({
                            title: 'Reject Leave Request',
                            description: `Provide a reason for rejecting ${lr.studentName}'s request.`,
                            inputLabel: 'Rejection Remark',
                            inputPlaceholder: 'Insufficient attendance / reason',
                            confirmLabel: 'Reject',
                            danger: true,
                            onConfirm: async (remark) => {
                              if (centralSessionMode) {
                                const resp = await fetch('/api/auth/central/leave-update', {
                                  method: 'POST',
                                  credentials: 'same-origin',
                                  headers: {
                                    'Content-Type': 'application/json',
                                    ...(centralSessionToken
                                      ? { 'x-central-session': centralSessionToken }
                                      : {}),
                                  },
                                  body: JSON.stringify({
                                    id: lr.id,
                                    status: 'Rejected',
                                    remark: remark || 'Declined',
                                  }),
                                });
                                const json = (await resp.json().catch(() => ({}))) as {
                                  ok?: boolean;
                                  error?: string;
                                  leave?: LeaveRequest;
                                };
                                if (!resp.ok || !json.ok) {
                                  throw new Error(json.error || 'Could not reject leave request.');
                                }
                                if (json.leave) onCentralLeaveUpdated?.(json.leave);
                              } else {
                                await decideLeaveRequestDoc(lr.id, 'Rejected', remark || 'Declined');
                              }
                              onToast('Leave request rejected.', 'info');
                            },
                          })
                        }
                        className="px-2.5 py-1 rounded border border-red-300 bg-red-50 text-[11px] font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {(canWriteStaffData || (lr.ownerUid === uid && lr.status === 'Pending')) && (
                    <button
                      type="button"
                      onClick={() =>
                        confirmDelete('Withdraw/delete this leave request?', async () => {
                          await deleteLeaveRequestDoc(lr.id);
                          onToast('Leave request deleted.', 'success');
                        })
                      }
                      className="text-[11px] font-semibold text-slate-500 hover:text-red-700 ml-auto cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  const renderHelpDesk = (canResolve: boolean) => {
    const handleCreateTicket = async (e: React.FormEvent) => {
      e.preventDefault();
      try {
        await createHelpTicketDoc(uid, {
          usn: profile.usn || email.split('@')[0] || 'STUDENT',
          studentName: profile.displayName || 'Student',
          section: profile.section || 'AIML-B',
          category: newTicket.category,
          subject: newTicket.subject,
          message: newTicket.message,
        });
        setNewTicket((p) => ({ ...p, subject: '', message: '' }));
        onToast('Help desk ticket submitted.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to create ticket.', 'error');
      }
    };

    return (
      <div className="space-y-3">
        {viewRole === 'student' && (
          <form onSubmit={handleCreateTicket} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Raise a Campus Support Ticket
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={newTicket.category}
                onChange={(e) => setNewTicket((p) => ({ ...p, category: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="Timetable / Classroom">Timetable / Classroom</option>
                <option value="Hostel / Maintenance">Hostel / Maintenance</option>
                <option value="Transport / Bus">Transport / Bus</option>
                <option value="IT / Portal Access">IT / Portal Access</option>
              </select>
              <input
                type="text"
                required
                placeholder="Ticket subject"
                value={newTicket.subject}
                onChange={(e) => setNewTicket((p) => ({ ...p, subject: e.target.value }))}
                className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                placeholder="Describe the issue clearly..."
                value={newTicket.message}
                onChange={(e) => setNewTicket((p) => ({ ...p, message: e.target.value }))}
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
              >
                Submit Ticket
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          {helpTickets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
              No help desk tickets yet.
            </div>
          ) : (
            helpTickets.map((t) => (
              <div key={t.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-900">{t.subject}</span>
                    <span className="text-[11px] text-slate-500 ml-2">
                      {t.category} · {t.studentName} ({t.date})
                    </span>
                  </div>
                  <span
                    className={`text-xs font-bold ${
                      t.status === 'Resolved'
                        ? 'text-emerald-700'
                        : t.status === 'In progress'
                          ? 'text-amber-700'
                          : 'text-slate-700'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <p className="text-xs text-slate-700">{t.message}</p>
                {t.reply && (
                  <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-2">
                    <strong>Staff Reply:</strong> {t.reply}
                  </div>
                )}
                {canResolve && canWriteStaffData && t.status !== 'Resolved' && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenModal({
                          title: 'Resolve Help Ticket',
                          description: `Reply to "${t.subject}"`,
                          inputLabel: 'Resolution Note',
                          inputPlaceholder: 'Issue resolved and verified',
                          confirmLabel: 'Mark Resolved',
                          onConfirm: async (reply) => {
                            await updateHelpTicketDoc(t.id, 'Resolved', reply || 'Resolved by staff.');
                            onToast('Ticket marked resolved.', 'success');
                          },
                        })
                      }
                      className="px-2.5 py-1 rounded border border-[#1F3D2B] text-[11px] font-semibold text-[#1F3D2B] hover:bg-emerald-50 cursor-pointer"
                    >
                      Reply &amp; Resolve
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  const renderNoticesBroadcast = () => {
    const canComposeBroadcast = isStaffPortal;
    const sectionGroup = resolveGroupForSection(newAnn.section);
    const parsedGmailRecipients = parseEmailRecipientList(
      autoMsgConfig.gmailRecipients || sectionGroup.emails
    );

    const handlePublishAnnouncement = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!canComposeBroadcast) {
        onToast('Switch to HOD, Lecturer, or Admin portal to send campus alerts.', 'error');
        return;
      }
      if (!newAnn.text.trim()) return;

      const effectiveWhatsAppTarget =
        newAnn.recipient.trim() || sectionGroup.target || autoMsgConfig.whatsappRecipient.trim();

      const executePublish = async () => {
        setSendingAnn(true);
        try {
          if (canWriteStaffData) {
            await createAnnouncementDoc(uid, {
              text: newAnn.text,
              author: profile.displayName || `${viewRole.toUpperCase()} Staff`,
              branch: newAnn.branch,
              section: newAnn.section,
              recipient: effectiveWhatsAppTarget,
              webhookStatus:
                autoMsgConfig.sendGmail && gmailConnected
                  ? 'Published · Gmail & WhatsApp Queue'
                  : 'Published · WhatsApp Queue',
            });
          }
          setNewAnn((p) => ({ ...p, text: '' }));
        } catch (err) {
          onToast(
            err instanceof Error ? err.message : 'Failed to publish announcement.',
            'error'
          );
          throw err;
        } finally {
          setSendingAnn(false);
        }
      };

      if (autoMsgConfig.sendGmail && !gmailConnected) {
        onToast('Connect Gmail first or uncheck Gmail to send via WhatsApp relay only.', 'info');
        return;
      }

      if (autoMsgConfig.sendGmail && parsedGmailRecipients.length === 0) {
        onToast('Enter at least one valid Gmail recipient address.', 'error');
        return;
      }

      if (autoMsgConfig.sendGmail || autoMsgConfig.sendWhatsApp) {
        enqueueBackgroundDispatch(
          {
            sourceModule: 'Announcement',
            portalRole: viewRole,
            authorName: profile.displayName || 'HOD / Lecturer',
            branch: newAnn.branch,
            section: newAnn.section,
            subject: `Campus Notice (${newAnn.branch} · ${newAnn.section})`,
            message: newAnn.text,
            sendGmail: autoMsgConfig.sendGmail,
            sendWhatsApp: autoMsgConfig.sendWhatsApp,
            gmailRecipients: parsedGmailRecipients,
            whatsappRecipient: effectiveWhatsAppTarget,
            whatsappGroupName: sectionGroup.groupName || autoMsgConfig.groupName,
          },
          executePublish
        );
        return;
      }

      if (canWriteStaffData) {
        await executePublish();
        onToast('Announcement published.', 'success');
      } else {
        onToast('Enable WhatsApp or Gmail auto-dispatch to send an alert.', 'info');
      }
    };

    return (
      <div className="space-y-3">
        {canComposeBroadcast && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div>
                <h2 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#2563eb]" />
                  Automatic Background Messaging (WhatsApp + Gmail)
                </h2>
                <p className="text-[11px] text-slate-500">
                  Active Group: <strong className="text-slate-800">{sectionGroup.groupName}</strong> ({sectionGroup.target || 'default'})
                </p>
              </div>
              {gmailConnected ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-700">
                  <CheckCircle2 className="w-3 h-3" />
                  Gmail Connected
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void onConnectGmail?.()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#747775]/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1f1f1f] hover:bg-slate-50 cursor-pointer"
                >
                  Connect Gmail
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Gmail Recipient Emails (comma-separated)"
                value={autoMsgConfig.gmailRecipients}
                onChange={(e) =>
                  setAutoMsgConfig((p) => ({ ...p, gmailRecipients: e.target.value }))
                }
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="WhatsApp Group Link or Phone Number"
                value={autoMsgConfig.whatsappRecipient}
                onChange={(e) =>
                  setAutoMsgConfig((p) => ({ ...p, whatsappRecipient: e.target.value }))
                }
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            <div className="flex flex-wrap gap-4 text-[11px] text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoMsgConfig.sendGmail}
                  onChange={(e) => setAutoMsgConfig((p) => ({ ...p, sendGmail: e.target.checked }))}
                />
                <span className="font-semibold">Auto-send Gmail</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoMsgConfig.sendWhatsApp}
                  onChange={(e) =>
                    setAutoMsgConfig((p) => ({ ...p, sendWhatsApp: e.target.checked }))
                  }
                />
                <span className="font-semibold">Auto-relay WhatsApp</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoMsgConfig.autoOnPublish}
                  onChange={(e) =>
                    setAutoMsgConfig((p) => ({ ...p, autoOnPublish: e.target.checked }))
                  }
                />
                <span>Also auto-notify on Assignments &amp; Exams</span>
              </label>
            </div>
          </div>
        )}

        {canComposeBroadcast && (
          <form onSubmit={handlePublishAnnouncement} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-[#1F3D2B]" />
              Broadcast Campus Announcement
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={newAnn.branch}
                onChange={(e) => setNewAnn((p) => ({ ...p, branch: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="All Branches">All Branches</option>
                {PX_BRANCHES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <select
                value={newAnn.section}
                onChange={(e) => setNewAnn((p) => ({ ...p, section: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="All Sections">All Sections</option>
                {PORTAL_SECTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Override WhatsApp phone or invite link"
                value={newAnn.recipient}
                onChange={(e) => setNewAnn((p) => ({ ...p, recipient: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <textarea
              required
              rows={2}
              placeholder="Write official notice text..."
              value={newAnn.text}
              onChange={(e) => setNewAnn((p) => ({ ...p, text: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {newAnn.text.trim() ? (
                <a
                  href={buildWhatsAppShareUrl(
                    `[${sectionGroup.groupName} · ${newAnn.section}] ${newAnn.text}`,
                    newAnn.recipient || sectionGroup.target
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  Open pre-filled WhatsApp / Group link →
                </a>
              ) : (
                <span />
              )}
              <button
                type="submit"
                disabled={sendingAnn}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingAnn ? 'Publishing...' : 'Publish & Dispatch'}
              </button>
            </div>
          </form>
        )}

        {dispatchJobs.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Background Dispatch Log ({dispatchJobs.length})
            </div>
            {dispatchJobs.slice(0, 4).map((job) => (
              <div key={job.id} className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] space-y-0.5">
                <div className="flex justify-between font-bold text-slate-900">
                  <span>[{job.sourceModule}] {job.subject}</span>
                  <span className="font-mono uppercase">{job.status}</span>
                </div>
                <div className="text-slate-600">
                  Gmail: {job.gmailStatus} · WhatsApp: {job.whatsappStatus}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          {announcements.map((ann) => (
            <div key={ann.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="font-bold text-slate-900">
                  {ann.author}
                  {ann.section ? ` · ${ann.section}` : ''}
                </span>
                <span className="font-mono tabular-nums">{ann.date}</span>
              </div>
              <p className="text-xs text-slate-800">{ann.text}</p>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{ann.webhookStatus || 'Published'}</span>
                {canWriteStaffData && !ann.id.startsWith('seed-') && (
                  <button
                    type="button"
                    onClick={() =>
                      confirmDelete('Delete this announcement?', async () => {
                        await deleteAnnouncementDoc(ann.id);
                        onToast('Announcement removed.', 'success');
                      })
                    }
                    className="text-red-700 font-semibold hover:underline cursor-pointer"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderFacultyAndDepts = () => {
    const q = dirSearch.trim().toLowerCase();
    const filteredFaculty = facultyList.filter((f) => !q || f.toLowerCase().includes(q));
    return (
      <div className="space-y-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#1F3D2B]" />
              Faculty &amp; Engineering Departments
            </h2>
            <input
              type="text"
              placeholder="Filter faculty..."
              value={dirSearch}
              onChange={(e) => setDirSearch(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs min-w-[200px]"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {filteredFaculty.map((f) => (
              <div key={f} className="border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium text-slate-800">
                {f}
              </div>
            ))}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase text-slate-700">
            Academic Departments ({PX_DEPARTMENTS.length}) &amp; Facilities
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {PX_DEPARTMENTS.map((dept) => (
              <div key={dept} className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800">
                {dept}
              </div>
            ))}
            {facilitiesList.slice(0, 6).map((fac) => (
              <div key={fac} className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 flex items-center gap-1.5">
                <MapPin className="w-3 h-3 text-[#1F3D2B] shrink-0" />
                {fac}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const renderAdminConfigAndSupabase = () => {
    const handleSaveSettings = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!isAdmin) return;
      try {
        await saveCampusConfigDoc(uid, {
          academicYear: settingsDraft.academicYear,
          semester: settingsDraft.semester,
          workingDays: settingsDraft.workingDays,
          subjects: settingsDraft.subjectsText.split('\n').map((s) => s.trim()).filter(Boolean),
          faculty: settingsDraft.facultyText.split('\n').map((s) => s.trim()).filter(Boolean),
          facilities: settingsDraft.facilitiesText.split('\n').map((s) => s.trim()).filter(Boolean),
        });
        onToast('Campus system settings updated.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
      }
    };

    const buildFirestoreDataset = (): FirestoreCollectionsDataset => ({
      users: [profile],
      userPrivateProfiles: [privateInfo],
      timetableEntries: timetable,
      announcements,
      assignments,
      exams,
      campusEvents: events,
      leaveRequests,
      helpTickets,
      attendanceRecords,
      campusModules: moduleRecords,
      campusSettings: campusConfig ? [campusConfig] : [],
    });

    const handleExportSnapshot = () => {
      const dataset = buildFirestoreDataset();
      const json = JSON.stringify({ exportedAt: new Date().toISOString(), ...dataset }, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alvas-campus-archive-${getCurrentDateISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    };

    const handleDownloadSupabaseSql = () => {
      try {
        const sql = generateSupabaseUpsertSql(buildFirestoreDataset());
        const blob = new Blob([sql], { type: 'application/sql' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `alvas-campus-sql-export-${getCurrentDateISO()}.sql`;
        a.click();
        URL.revokeObjectURL(url);
        onToast('Generated SQL archive export script.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to generate SQL export.', 'error');
      }
    };

    const handlePushToSupabase = async () => {
      setPushingSupabase(true);
      try {
        const dataset = buildFirestoreDataset();
        const preview = mapFirestoreCollectionsToSupabase(dataset);
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) headers['X-Firebase-Token'] = idToken;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 15_000);
        const res = await fetch('/api/migrate/supabase', {
          method: 'POST',
          headers,
          body: JSON.stringify({ dataset }),
          signal: controller.signal,
        }).finally(() => window.clearTimeout(timer));
        const rawText = await res.text().catch(() => '');
        let data: {
          ok?: boolean;
          mode?: string;
          message?: string;
          error?: string;
          totalRecords?: number;
          counts?: Record<string, number>;
        } = {};
        if (rawText) {
          try {
            data = JSON.parse(rawText) as typeof data;
          } catch {
            data = {};
          }
        }
        if (!res.ok || data.ok === false) {
          throw new Error(
            data.error ||
              (res.status === 503
                ? 'Backup sync service temporarily unavailable.'
                : `Backup HTTP ${res.status}`)
          );
        }
        setSupabaseResult({
          mode: data.mode || 'mapped-dry-run',
          message: data.message || `Verified ${preview.totalRecords} records.`,
          totalRecords: data.totalRecords ?? preview.totalRecords,
          counts: data.counts || preview.counts,
        });
        onToast(data.message || `Processed ${preview.totalRecords} records.`, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        AppLogger.error('backup.sync', msg);
        onToast(msg, 'error');
      } finally {
        setPushingSupabase(false);
      }
    };

    return (
      <div className="space-y-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Academic Settings &amp; Campus Backup</h2>
            <p className="text-xs text-slate-500">Export institutional JSON/SQL archives or trigger cloud backup sync.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={handleExportSnapshot}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export JSON
            </button>
            <button
              type="button"
              onClick={handleDownloadSupabaseSql}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> .SQL Archive
            </button>
            <button
              type="button"
              disabled={pushingSupabase}
              onClick={handlePushToSupabase}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {pushingSupabase ? 'Syncing...' : supabaseConfigured ? 'Sync Cloud Backup' : 'Validate Archive'}
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={async () => {
                  await seedCampusBaselineIfEmpty(uid);
                  onToast('Verified baseline academic records.', 'success');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-semibold cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" /> Verify Baseline Data
              </button>
            )}
          </div>
        </div>

        {supabaseResult && (
          <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-950">
            <strong>{supabaseResult.mode === 'pushed' ? 'Cloud Backup Complete:' : 'Archive Verified:'}</strong>{' '}
            {supabaseResult.message}
          </div>
        )}

        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              value={settingsDraft.academicYear}
              onChange={(e) => setSettingsDraft((p) => ({ ...p, academicYear: e.target.value }))}
              placeholder="Academic Year"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={settingsDraft.semester}
              onChange={(e) => setSettingsDraft((p) => ({ ...p, semester: e.target.value }))}
              placeholder="Semester"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={settingsDraft.workingDays}
              onChange={(e) => setSettingsDraft((p) => ({ ...p, workingDays: e.target.value }))}
              placeholder="Working Days"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <textarea
              rows={4}
              value={settingsDraft.subjectsText}
              onChange={(e) => setSettingsDraft((p) => ({ ...p, subjectsText: e.target.value }))}
              placeholder="Subjects (one per line)"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
            />
            <textarea
              rows={4}
              value={settingsDraft.facultyText}
              onChange={(e) => setSettingsDraft((p) => ({ ...p, facultyText: e.target.value }))}
              placeholder="Faculty Roster"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
            />
            <textarea
              rows={4}
              value={settingsDraft.facilitiesText}
              onChange={(e) => setSettingsDraft((p) => ({ ...p, facilitiesText: e.target.value }))}
              placeholder="Campus Facilities"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
            />
          </div>
          {isAdmin && (
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer"
              >
                Save Campus Settings
              </button>
            </div>
          )}
        </form>
      </div>
    );
  };

  const renderProfile = () => {
    const handleSaveProfile = async (e: React.FormEvent) => {
      e.preventDefault();
      if (centralSessionMode) {
        onToast('Sign in with Google to modify institutional profile fields.', 'info');
        return;
      }
      try {
        await updateUserProfileDoc(
          uid,
          {
            displayName: profileDraft.displayName,
            usn: profileDraft.usn,
            branch: profileDraft.branch,
            section: profileDraft.section,
            semester: profileDraft.semester,
            empId: profileDraft.empId,
            department: profileDraft.department,
            designation: profileDraft.designation,
            office: profileDraft.office,
          },
          isAdmin
        );
        await updateUserPrivateDoc(uid, {
          email,
          phone: profileDraft.phone,
          dob: profileDraft.dob,
          blood: profileDraft.blood,
          guardian: profileDraft.guardian,
          guardianPhone: profileDraft.guardianPhone,
          address: profileDraft.address,
          campusId:
            viewRole === 'student'
              ? profileDraft.usn
              : profileDraft.empId || profileDraft.usn,
          portal: viewRole,
        });
        onToast('Profile and contact details updated.', 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
      }
    };

    const resolvedCampusId =
      viewRole === 'student'
        ? profileDraft.usn || profile.usn || privateInfo.campusId || ''
        : profileDraft.empId || profile.empId || profileDraft.usn || privateInfo.campusId || '';

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4 bg-[#1F3D2B] text-white rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-200">
                AIET Digital Campus ID
              </span>
              <ShieldCheck className="w-4 h-4 text-emerald-300" />
            </div>
            <div>
              <div className="text-base font-bold">{profileDraft.displayName || 'Campus User'}</div>
              <div className="text-xs text-emerald-100/80 font-mono">{email}</div>
            </div>
            <div className="pt-2 border-t border-white/15 grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-emerald-200/70">Role</div>
                <div className="font-semibold capitalize">{profile.role}</div>
              </div>
              <div>
                <div className="text-emerald-200/70">USN / ID</div>
                <div className="font-mono font-semibold">{resolvedCampusId || 'Verified'}</div>
              </div>
              <div>
                <div className="text-emerald-200/70">Branch</div>
                <div className="font-semibold">{profileDraft.branch || '—'}</div>
              </div>
              <div>
                <div className="text-emerald-200/70">Section</div>
                <div className="font-semibold">{profileDraft.section || '—'}</div>
              </div>
              <div>
                <div className="text-emerald-200/70">Auth Session</div>
                <div className="font-semibold uppercase">{authMethodLabel}</div>
              </div>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-bold text-slate-900">Campus Profile &amp; Private PII</h2>
              <GraduationCap className="w-4 h-4 text-[#1F3D2B]" />
            </div>
            {centralSessionMode && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                Viewing profile in persistent PIN/Face session. Sign in with Google to update personal details.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder="Full Name"
                value={profileDraft.displayName}
                onChange={(e) => setProfileDraft((p) => ({ ...p, displayName: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                placeholder="USN / Employee ID"
                readOnly={viewRole === 'student' && !isAdmin && Boolean(profile.usn)}
                title={
                  viewRole === 'student' && !isAdmin && Boolean(profile.usn)
                    ? 'Bound USN is locked to protect student privacy (contact Admin/HOD to change)'
                    : undefined
                }
                value={viewRole === 'student' ? profileDraft.usn : profileDraft.empId || profileDraft.usn}
                onChange={(e) =>
                  setProfileDraft((p) =>
                    viewRole === 'student'
                      ? { ...p, usn: e.target.value.toUpperCase() }
                      : { ...p, empId: e.target.value.toUpperCase() }
                  )
                }
                className={`rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono ${
                  viewRole === 'student' && !isAdmin && Boolean(profile.usn)
                    ? 'bg-slate-100 text-slate-600 cursor-not-allowed'
                    : ''
                }`}
              />
              <select
                value={profileDraft.branch}
                onChange={(e) => setProfileDraft((p) => ({ ...p, branch: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                {PX_BRANCHES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <select
                value={profileDraft.section}
                onChange={(e) => setProfileDraft((p) => ({ ...p, section: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                {PORTAL_SECTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                type="tel"
                placeholder="Phone Number"
                value={profileDraft.phone}
                onChange={(e) => setProfileDraft((p) => ({ ...p, phone: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={profileDraft.blood}
                onChange={(e) => setProfileDraft((p) => ({ ...p, blood: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              >
                {PX_BLOOD.map((b) => (
                  <option key={b || 'none'} value={b}>
                    {b || 'Blood Group'}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Guardian Name"
                value={profileDraft.guardian}
                onChange={(e) => setProfileDraft((p) => ({ ...p, guardian: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="tel"
                placeholder="Guardian Phone"
                value={profileDraft.guardianPhone}
                onChange={(e) => setProfileDraft((p) => ({ ...p, guardianPhone: e.target.value }))}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                placeholder="Residential Address"
                value={profileDraft.address}
                onChange={(e) => setProfileDraft((p) => ({ ...p, address: e.target.value }))}
                className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={centralSessionMode}
                className="px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] disabled:opacity-50 cursor-pointer"
              >
                Save Profile
              </button>
            </div>
          </form>
        </div>

        <PortalSecuritySetupCard
          uid={uid}
          portal={viewRole}
          campusId={resolvedCampusId}
          displayName={profileDraft.displayName || profile.displayName || email}
          email={email}
          branch={profileDraft.branch}
          section={profileDraft.section}
          semester={profileDraft.semester}
          department={profileDraft.department}
          designation={profileDraft.designation}
          office={profileDraft.office}
          canWriteStaffData={canWriteStaffData}
          hasPinInitial={hasPinConfigured}
          hasFaceInitial={hasFaceConfigured}
          centralSessionMode={centralSessionMode}
          onUpdated={onSecurityUpdated}
          onRevokeDone={onRevokeDone}
          onToast={onToast}
        />
      </div>
    );
  };

  // ── DASHBOARD (ALL PORTALS) ──────────────────────────────────────────

  if (activeNav === 'Dashboard') {
    const pendingLeaves = leaveRequests.filter((l) => l.status === 'Pending').length;
    const openTickets = helpTickets.filter((t) => t.status !== 'Resolved').length;

    const currentClass = todaysClasses.find((item) => {
      const s = toMinutes(item.startTime);
      const e = toMinutes(item.endTime);
      return ist.minutes >= s && ist.minutes < e;
    });
    const upcomingClass = todaysClasses.find((item) => toMinutes(item.startTime) > ist.minutes);
    const focusClass = upcomingClass || currentClass || null;
    const focusBuildingId = focusClass ? inferBuildingIdFromRoom(focusClass.room) : 'new';
    const focusBuilding =
      BUILDINGS.find((b) => b.id === focusBuildingId) || BUILDINGS.find((b) => b.id === 'new')!;
    const focusRoute = focusClass
      ? getRouteMetrics(walkOriginId, focusBuildingId, 1.35, 0, false, customDistances)
      : null;
    const minutesUntilStart = focusClass
      ? Math.max(0, toMinutes(focusClass.startTime) - ist.minutes)
      : 0;
    const isTightTransition =
      Boolean(upcomingClass && focusRoute) &&
      minutesUntilStart * 60 < (focusRoute?.etaSeconds || 0) + 60;

    return (
      <div className="space-y-3.5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-semibold text-slate-500">Classes Today</div>
            <div className="mt-0.5 text-xl font-bold text-slate-900 tabular-nums">
              {todaysClasses.length}
            </div>
            <div className="text-[11px] text-slate-500">{todayDay}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-semibold text-slate-500">
              {isStaffPortal ? 'Students in Sheet' : 'Announcements'}
            </div>
            <div className="mt-0.5 text-xl font-bold text-slate-900 tabular-nums">
              {isStaffPortal ? studentRecords.length : announcements.length}
            </div>
            <div className="text-[11px] text-slate-500">
              {isStaffPortal ? `${classroomDetails.length} mapped classrooms` : 'Up to date'}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-semibold text-slate-500">Assignments &amp; Tasks</div>
            <div className="mt-0.5 text-xl font-bold text-slate-900 tabular-nums">
              {assignments.length}
            </div>
            <div className="text-[11px] text-slate-500">{completedIds.size} completed</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-[11px] font-semibold text-slate-500">
              {viewRole === 'student' ? 'Personal Attendance' : 'Leaves / Tickets'}
            </div>
            <div className="mt-0.5 text-xl font-bold text-slate-900 tabular-nums">
              {viewRole === 'student'
                ? overallSelfAttendancePct !== null
                  ? `${overallSelfAttendancePct}%`
                  : '—'
                : pendingLeaves + openTickets}
            </div>
            <div className="text-[11px] text-slate-500">
              {viewRole === 'student'
                ? '75% minimum benchmark'
                : `${pendingLeaves} leaves · ${openTickets} tickets`}
            </div>
          </div>
        </div>

        {focusClass && focusRoute && (
          <div className="bg-gradient-to-r from-[#2563eb]/8 via-white to-[#0d9488]/8 border border-[#2563eb]/25 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#2563eb]">
                  <Clock className="w-3 h-3" />
                  {upcomingClass ? 'Next Class Transition' : 'Class In Progress'}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    !upcomingClass
                      ? 'bg-emerald-100 text-emerald-800'
                      : isTightTransition
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-teal-100 text-teal-800'
                  }`}
                >
                  {!upcomingClass
                    ? `Started · ends ${focusClass.endTime}`
                    : isTightTransition
                      ? `Tight · ${minutesUntilStart} min`
                      : `On Time · ${minutesUntilStart} min`}
                </span>
              </div>
              <div className="text-xs font-bold text-slate-900">
                {focusClass.subject} ({focusClass.startTime}–{focusClass.endTime}) · {focusBuilding.name} Room{' '}
                {focusClass.room} ·{' '}
                <span className="text-[#0d9488]">
                  {focusRoute.distanceMeters} m ({formatDuration(focusRoute.etaSeconds)})
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigateToRoomOnMap(focusClass.room)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
              >
                <Navigation className="w-3 h-3" />
                Navigate ↓
              </button>
              {isStaffPortal && (
                <button
                  type="button"
                  onClick={() => handleNotifyTimetableClass(focusClass)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:border-[#2563eb] cursor-pointer"
                >
                  <BellRing className="w-3 h-3 text-[#0d9488]" />
                  Notify Class
                </button>
              )}
            </div>
          </div>
        )}

        {isHodOrAdmin && lowAttendanceDefaulters.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 text-xs text-red-900">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>
                <strong>{lowAttendanceDefaulters.length} student(s)</strong> currently below{' '}
                <strong>{effectiveLowAlertConfig.thresholdPct}%</strong> attendance
                {pendingLowAttendanceDefaulters.length > 0
                  ? ` (${pendingLowAttendanceDefaulters.length} pending alert)`
                  : ' (all notified in cooldown window)'}
                .
              </span>
            </div>
            <button
              type="button"
              onClick={openLowAttendanceAlertTab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              Open Low Attendance Alerts (&lt;{effectiveLowAlertConfig.thresholdPct}%)
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Today&apos;s Schedule ({todayDay})
              </h2>
              <button
                type="button"
                onClick={() => onFocusCampusMap?.()}
                className="px-2.5 py-1 rounded bg-[#2563eb] text-white text-[11px] font-semibold cursor-pointer"
              >
                Map ↓
              </button>
            </div>
            {todaysClasses.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">No classes scheduled today.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {todaysClasses.slice(0, 5).map((item) => (
                  <div key={item.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">{item.subject}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.section} · Room {item.room} · {item.teacher}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigateToRoomOnMap(item.room)}
                        className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700 hover:border-[#2563eb] cursor-pointer"
                      >
                        Go
                      </button>
                      <span className="font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                        {item.startTime}–{item.endTime}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">Latest Notices</h2>
              <button
                type="button"
                onClick={() =>
                  onSelectNav(
                    viewRole === 'student'
                      ? 'Student Services'
                      : viewRole === 'lecturer'
                        ? 'Notices & Tasks'
                        : viewRole === 'security'
                          ? 'Notices & Alerts'
                          : 'Notices & Exams'
                  )
                }
                className="text-[11px] font-semibold text-[#1F3D2B] hover:underline cursor-pointer"
              >
                View all →
              </button>
            </div>
            <div className="space-y-2">
              {announcements.slice(0, 3).map((ann) => (
                <div key={ann.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
                  <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500">
                    <span>{ann.author}</span>
                    <span className="font-mono tabular-nums">{ann.date}</span>
                  </div>
                  <p className="text-xs text-slate-800 mt-0.5 leading-snug">{ann.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {viewRole === 'hod' && (
          <AttendanceTrendsChart
            mode="hod"
            attendanceEntries={attendanceEntries}
            students={studentRecords}
            thresholdPct={effectiveLowAlertConfig.thresholdPct}
          />
        )}

        {viewRole === 'student' && Boolean(profile.usn) && (
          <AttendanceTrendsChart
            mode="student"
            attendanceEntries={attendanceEntries}
            boundUsn={profile.usn}
            studentName={profile.displayName}
            thresholdPct={effectiveLowAlertConfig.thresholdPct}
          />
        )}
      </div>
    );
  }

  // ── STRICT PER-PORTAL ROUTING ────────────────────────────────────────

  // 1. STUDENT PORTAL ONLY
  if (viewRole === 'student') {
    if (activeNav === 'Schedule & Map') {
      const sub = getSubView('schedule', 'today');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'today', label: "Today's Classes" },
              { id: 'timetable', label: 'My Timetable' },
              { id: 'wayfinder', label: 'Campus Wayfinder' },
              { id: 'freerooms', label: 'Free Rooms' },
            ]}
            active={sub}
            onChange={(id) => setSubView('schedule', id)}
          />
          {sub === 'today' && renderTodaysClasses()}
          {sub === 'timetable' && (
            <div className="space-y-4">
              <WeeklyTimetableGridView
                weeklyTimetables={weeklyTimetables}
                defaultSection={profile.section}
              />
              {renderTimetable(false)}
            </div>
          )}
          {sub === 'wayfinder' && renderWayfinderQuick()}
          {sub === 'freerooms' && renderFreeRooms()}
        </div>
      );
    }

    if (activeNav === 'Academics') {
      const sub = getSubView('academics', initialRegistrationConfigId ? 'register' : 'assignments');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'assignments', label: 'Assignments & Tasks' },
              { id: 'faceatt', label: 'Face Recognition Attendance' },
              { id: 'marks', label: 'My Attendance & Marks' },
              { id: 'register', label: 'Batch Registration' },
              { id: 'selfatt', label: 'Self Tracker (75%)' },
              { id: 'exams', label: 'Exam Schedule' },
            ]}
            active={sub}
            onChange={(id) => setSubView('academics', id)}
          />
          {sub === 'assignments' && renderAssignments()}
          {sub === 'faceatt' && (
            <StudentFaceAttendance
              profile={profile}
              students={studentRecords}
              subjectsCatalog={subjectsCatalog}
              faceProfiles={faceProfiles}
              attendanceEntries={attendanceEntries}
              uid={uid}
              canWrite
              onUsnBound={onUsnBound}
              onToast={onToast}
            />
          )}
          {sub === 'register' && (
            <StudentRegistrationPortal
              configs={registrationConfigs}
              registrations={studentRegistrations}
              profile={profile}
              email={email}
              uid={uid}
              initialConfigId={initialRegistrationConfigId}
              onToast={onToast}
            />
          )}
          {sub === 'selfatt' && renderSelfAttendance()}
          {sub === 'marks' && (
            <StudentAttendanceMarksPortal
              profile={profile}
              students={studentRecords}
              attendanceEntries={attendanceEntries}
              subjectMarks={subjectMarks}
              subjectsCatalog={subjectsCatalog}
              campusConfig={campusConfig}
              uid={uid}
              canClaimUsn={!isAdmin || viewRole === 'student'}
              onUsnBound={onUsnBound}
              onToast={onToast}
            />
          )}
          {sub === 'exams' && renderExams(false)}
        </div>
      );
    }

    if (activeNav === 'Student Services') {
      const sub = getSubView('services', 'leaves');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'leaves', label: 'Leave Requests' },
              { id: 'helpdesk', label: 'Help Desk' },
              { id: 'calendar', label: 'Academic Calendar' },
              { id: 'notices', label: 'Campus Notices' },
            ]}
            active={sub}
            onChange={(id) => setSubView('services', id)}
          />
          {sub === 'leaves' && renderLeaves(false)}
          {sub === 'helpdesk' && renderHelpDesk(false)}
          {sub === 'calendar' && renderCalendar(false)}
          {sub === 'notices' && renderNoticesBroadcast()}
        </div>
      );
    }

    return renderProfile();
  }

  // 2. LECTURER PORTAL ONLY
  if (viewRole === 'lecturer') {
    if (activeNav === 'Classes & Map') {
      const sub = getSubView('schedule', 'today');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'today', label: "Today's Classes" },
              { id: 'timetable', label: 'Timetable' },
              { id: 'freerooms', label: 'Free Rooms' },
              { id: 'wayfinder', label: 'Campus Wayfinder' },
            ]}
            active={sub}
            onChange={(id) => setSubView('schedule', id)}
          />
          {sub === 'today' && renderTodaysClasses()}
          {sub === 'timetable' && (
            <div className="space-y-4">
              <WeeklyTimetableGridView weeklyTimetables={weeklyTimetables} />
              {renderTimetable(false)}
            </div>
          )}
          {sub === 'freerooms' && renderFreeRooms()}
          {sub === 'wayfinder' && renderWayfinderQuick()}
        </div>
      );
    }

    if (activeNav === 'Students, Marks & Attendance') {
      return (
        <StudentAcademicSheet
          students={studentRecords}
          attendanceRecords={attendanceRecords}
          subjectsCatalog={subjectsCatalog}
          attendanceEntries={attendanceEntries}
          subjectMarks={subjectMarks}
          lectureSessions={lectureSessions}
          events={events}
          faceProfiles={faceProfiles}
          attendanceAuditLogs={attendanceAuditLogs}
          campusConfig={campusConfig}
          isHodOrAdmin={isHodOrAdmin || isAdmin}
          lecturerName={profile.displayName || email || 'Lecturer'}
          uid={uid}
          canWrite={canWriteStaffData}
          subjectsList={subjectsList}
          onToast={onToast}
          onConfirmDelete={confirmDelete}
        />
      );
    }

    if (activeNav === 'Notices & Tasks') {
      const sub = getSubView('noticesExams', 'notices');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'notices', label: 'WhatsApp & Gmail Broadcast' },
              { id: 'assignments', label: 'Assignments' },
              { id: 'exams', label: 'Exam Schedule' },
              { id: 'calendar', label: 'Academic Calendar' },
            ]}
            active={sub}
            onChange={(id) => setSubView('noticesExams', id)}
          />
          {sub === 'notices' && renderNoticesBroadcast()}
          {sub === 'assignments' && renderAssignments()}
          {sub === 'exams' && renderExams(false)}
          {sub === 'calendar' && renderCalendar(false)}
        </div>
      );
    }

    if (activeNav === 'Settings & Profile') {
      const sub = getSubView('settingsProfile', 'groups');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'groups', label: 'Messaging Groups (Link / Phone)' },
              { id: 'profile', label: 'Lecturer Profile' },
            ]}
            active={sub}
            onChange={(id) => setSubView('settingsProfile', id)}
          />
          {sub === 'groups' && (
            <MessagingAndDistanceSettings
              campusConfig={campusConfig}
              uid={uid}
              canWrite={canWriteStaffData}
              showDistanceManager={false}
              onToast={onToast}
            />
          )}
          {sub === 'profile' && renderProfile()}
        </div>
      );
    }

    return renderProfile();
  }

  // 3. HOD PORTAL ONLY
  if (viewRole === 'hod') {
    if (activeNav === 'Department & Rooms') {
      const sub = getSubView('deptRooms', 'classrooms');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'classrooms', label: 'Classroom Details Management' },
              { id: 'matrix', label: 'Weekly Timetable Matrix' },
              { id: 'timetable', label: 'Daily Timetable Feed' },
              { id: 'freerooms', label: 'Free Rooms' },
              { id: 'wayfinder', label: 'Campus Wayfinder' },
            ]}
            active={sub}
            onChange={(id) => setSubView('deptRooms', id)}
          />
          {sub === 'classrooms' && (
            <ClassroomManagerView
              classrooms={classroomDetails}
              uid={uid}
              canWrite={canWriteStaffData}
              onLocateBuilding={(bId) => {
                selectBuilding(bId);
                onFocusCampusMap?.();
              }}
              onToast={onToast}
              onConfirmDelete={confirmDelete}
            />
          )}
          {sub === 'matrix' && (
            <HodTimetableMatrix
              weeklyTimetables={weeklyTimetables}
              uid={uid}
              staffName={profile.displayName || email || 'HOD'}
              canWrite={canWriteStaffData}
              onToast={onToast}
              onConfirmDelete={confirmDelete}
            />
          )}
          {sub === 'timetable' && renderTimetable(true)}
          {sub === 'freerooms' && renderFreeRooms()}
          {sub === 'wayfinder' && renderWayfinderQuick()}
        </div>
      );
    }

    if (activeNav === 'Students, Marks & Attendance') {
      const sub = getSubView('hodAcademics', 'sheets');
      return (
        <div className="space-y-3">
          {lowAttendanceDefaulters.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-red-900">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>
                  <strong>{lowAttendanceDefaulters.length} student(s)</strong> below{' '}
                  {effectiveLowAlertConfig.thresholdPct}% attendance threshold.
                </span>
              </div>
              <button
                type="button"
                onClick={openLowAttendanceAlertTab}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5" />
                Manage Auto Alerts (&lt;{effectiveLowAlertConfig.thresholdPct}%) →
              </button>
            </div>
          )}

          <SubTabBar
            tabs={[
              { id: 'sheets', label: 'Students, Marks & Attendance Sheets' },
              { id: 'face', label: 'Smart Face Attendance' },
              { id: 'reg', label: 'Registrations & USN Groups' },
              { id: 'trends', label: '6-Month Attendance Trends' },
            ]}
            active={sub}
            onChange={(id) => setSubView('hodAcademics', id)}
          />

          {sub === 'trends' ? (
            <AttendanceTrendsChart
              mode="hod"
              attendanceEntries={attendanceEntries}
              students={studentRecords}
              thresholdPct={effectiveLowAlertConfig.thresholdPct}
            />
          ) : sub === 'reg' ? (
            <HodRegistrationManager
              configs={registrationConfigs}
              registrations={studentRegistrations}
              uid={uid}
              canWrite={canWriteStaffData}
              onToast={onToast}
              onConfirmDelete={confirmDelete}
            />
          ) : sub === 'face' ? (
            <LecturerFaceAttendance
              students={studentRecords}
              subjectsCatalog={subjectsCatalog}
              faceProfiles={faceProfiles}
              attendanceEntries={attendanceEntries}
              uid={uid}
              lecturerName={profile.displayName || email || 'HOD'}
              canWrite={canWriteStaffData}
              onToast={onToast}
            />
          ) : (
            <StudentAcademicSheet
              students={studentRecords}
              attendanceRecords={attendanceRecords}
              subjectsCatalog={subjectsCatalog}
              attendanceEntries={attendanceEntries}
              subjectMarks={subjectMarks}
              lectureSessions={lectureSessions}
              events={events}
              faceProfiles={faceProfiles}
              attendanceAuditLogs={attendanceAuditLogs}
              campusConfig={campusConfig}
              isHodOrAdmin
              lecturerName={profile.displayName || email || 'HOD'}
              uid={uid}
              canWrite={canWriteStaffData}
              subjectsList={subjectsList}
              onToast={onToast}
              onConfirmDelete={confirmDelete}
            />
          )}
        </div>
      );
    }

    if (activeNav === 'Approvals & Desk') {
      const sub = getSubView('approvals', 'leaves');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'leaves', label: 'Leave Approvals' },
              { id: 'helpdesk', label: 'Help Desk' },
              { id: 'faculty', label: 'Faculty Directory' },
            ]}
            active={sub}
            onChange={(id) => setSubView('approvals', id)}
          />
          {sub === 'leaves' && renderLeaves(true)}
          {sub === 'helpdesk' && renderHelpDesk(true)}
          {sub === 'faculty' && renderFacultyAndDepts()}
        </div>
      );
    }

    if (activeNav === 'Notices & Exams') {
      const sub = getSubView('noticesExams', 'notices');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'notices', label: 'WhatsApp & Gmail Broadcast' },
              {
                id: 'lowatt',
                label: `Low Attendance Alerts (<${effectiveLowAlertConfig.thresholdPct}%)${
                  lowAttendanceDefaulters.length > 0 ? ` · ${lowAttendanceDefaulters.length}` : ''
                }`,
              },
              { id: 'assignments', label: 'Assignments' },
              { id: 'exams', label: 'Exam Schedule' },
              { id: 'calendar', label: 'Academic Calendar' },
            ]}
            active={sub}
            onChange={(id) => setSubView('noticesExams', id)}
          />
          {sub === 'notices' && renderNoticesBroadcast()}
          {sub === 'lowatt' && (
            <LowAttendanceAlertCenter
              students={studentRecords}
              attendanceEntries={attendanceEntries}
              attendanceAlertLogs={attendanceAlertLogs}
              campusConfig={campusConfig}
              uid={uid}
              hodName={profile.displayName || email || 'HOD'}
              canWrite={canWriteStaffData}
              gmailConnected={gmailConnected}
              onConnectGmail={onConnectGmail}
              onToast={onToast}
            />
          )}
          {sub === 'assignments' && renderAssignments()}
          {sub === 'exams' && renderExams(true)}
          {sub === 'calendar' && renderCalendar(true)}
        </div>
      );
    }

    if (activeNav === 'Settings & Profile') {
      const sub = getSubView('settingsProfile', 'groups');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'groups', label: 'Group Messaging & Real Distances' },
              { id: 'profile', label: 'HOD Profile' },
            ]}
            active={sub}
            onChange={(id) => setSubView('settingsProfile', id)}
          />
          {sub === 'groups' && (
            <MessagingAndDistanceSettings
              campusConfig={campusConfig}
              uid={uid}
              canWrite={canWriteStaffData}
              showDistanceManager
              onToast={onToast}
            />
          )}
          {sub === 'profile' && renderProfile()}
        </div>
      );
    }

    return renderProfile();
  }

  // 4. WARDEN PORTAL ONLY
  if (viewRole === 'warden') {
    if (activeNav === 'Hostel & Outings') {
      const sub = getSubView('wardenHostel', 'leaves');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'leaves', label: 'Hostel Outing & Leave Approvals' },
              { id: 'hostel', label: 'Hostel Allotment Register' },
              { id: 'helpdesk', label: 'Hostel Support Tickets' },
            ]}
            active={sub}
            onChange={(id) => setSubView('wardenHostel', id)}
          />
          {sub === 'leaves' && renderLeaves(true)}
          {sub === 'hostel' && (
            <ModulesView
              moduleName="Hostel Management"
              records={moduleRecords}
              uid={uid}
              canManage={canWriteStaffData}
              onToast={onToast}
              onConfirmDelete={confirmDelete}
            />
          )}
          {sub === 'helpdesk' && renderHelpDesk(true)}
        </div>
      );
    }

    if (activeNav === 'Student Roster') {
      return (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Hostel Student Contacts &amp; Outing Directory</h2>
              <p className="text-xs text-slate-500">Read-only hostel welfare roster ({studentRecords.length} records)</p>
            </div>
            <Users className="w-4 h-4 text-[#1F3D2B]" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                  <th className="px-3 py-2">USN</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Branch / Sec</th>
                  <th className="px-3 py-2">Student Phone</th>
                  <th className="px-3 py-2">Parent / Guardian Phone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {studentRecords.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                      Hostel roster loads when campus snapshot or Admin roster sync completes.
                    </td>
                  </tr>
                ) : (
                  studentRecords.map((stu) => (
                    <tr key={stu.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono font-bold text-[#1F3D2B]">{stu.usn}</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{stu.name}</td>
                      <td className="px-3 py-2 text-slate-600">{stu.branch} · {stu.section}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">{stu.phone || '—'}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">{stu.parentPhone || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (activeNav === 'Notices & Exams') {
      const sub = getSubView('wardenNotices', 'notices');
      return (
        <div>
          <SubTabBar
            tabs={[
              { id: 'notices', label: 'Campus & Hostel Broadcasts' },
              { id: 'calendar', label: 'Academic Calendar' },
            ]}
            active={sub}
            onChange={(id) => setSubView('wardenNotices', id)}
          />
          {sub === 'notices' && renderNoticesBroadcast()}
          {sub === 'calendar' && renderCalendar(false)}
        </div>
      );
    }

    return renderProfile();
  }

  // 5. SECURITY PORTAL ONLY
  if (viewRole === 'security') {
    if (activeNav === 'Gate & Outing Pass') {
      const approvedPasses = leaveRequests.filter((lr) => lr.status === 'Approved');
      return (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#1F3D2B]" />
                Main Gate Approved Outing &amp; Leave Passes ({approvedPasses.length})
              </h2>
              <p className="text-xs text-slate-500">
                Only Warden/HOD-approved passes appear here. Verify student ID and log gate exit or return.
              </p>
            </div>
            <MapPin className="w-4 h-4 text-[#0d9488]" />
          </div>

          {approvedPasses.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
              No approved outing passes active at this time.
            </div>
          ) : (
            <div className="space-y-2">
              {approvedPasses.map((lr) => {
                const gateStatus = (lr as LeaveRequest & { gateStatus?: string }).gateStatus || 'Pending Exit';
                return (
                  <div key={lr.id} className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{lr.studentName}</span>
                        <span className="text-[11px] font-mono text-[#1F3D2B] font-bold">{lr.usn}</span>
                        <span className="text-[11px] text-slate-500">{lr.section}</span>
                      </div>
                      <div className="text-xs text-slate-700">
                        {lr.leaveType} ({lr.fromDate} → {lr.toDate}): {lr.reason}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Gate Status: <strong className="text-slate-800">{gateStatus}</strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={gateUpdatingLeaveId === lr.id || gateStatus === 'Checked Out'}
                        onClick={() => void handleGateLeaveStatusUpdate(lr, 'Checked Out')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-[11px] font-bold hover:bg-[#172e20] disabled:opacity-50 cursor-pointer"
                      >
                        Check Out
                      </button>
                      <button
                        type="button"
                        disabled={gateUpdatingLeaveId === lr.id || gateStatus === 'Returned'}
                        onClick={() => void handleGateLeaveStatusUpdate(lr, 'Returned')}
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                      >
                        Mark Returned
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (activeNav === 'Schedule & Map') {
      return renderWayfinderQuick();
    }

    if (activeNav === 'Notices & Alerts') {
      return renderNoticesBroadcast();
    }

    return renderProfile();
  }

  // 6. PRINCIPAL & 7. ADMIN PORTAL WORKSPACE
  if (activeNav === 'Campus & Rooms') {
    const sub = getSubView('campusRooms', 'classrooms');
    return (
      <div>
        <SubTabBar
          tabs={[
            { id: 'classrooms', label: 'Classroom Details' },
            { id: 'matrix', label: 'Weekly Timetable Matrix' },
            { id: 'timetable', label: 'Daily Timetable Feed' },
            { id: 'freerooms', label: 'Free Rooms' },
            { id: 'modules', label: 'Campus Modules' },
            { id: 'gps', label: 'Live GPS Map' },
            { id: 'wayfinder', label: 'Wayfinder' },
          ]}
          active={sub}
          onChange={(id) => setSubView('campusRooms', id)}
        />
        {sub === 'classrooms' && (
          <ClassroomManagerView
            classrooms={classroomDetails}
            uid={uid}
            canWrite={canWriteStaffData}
            onLocateBuilding={(bId) => {
              selectBuilding(bId);
              onFocusCampusMap?.();
            }}
            onToast={onToast}
            onConfirmDelete={confirmDelete}
          />
        )}
        {sub === 'matrix' && (
          <HodTimetableMatrix
            weeklyTimetables={weeklyTimetables}
            uid={uid}
            staffName={profile.displayName || email || 'Admin'}
            canWrite={canWriteStaffData}
            onToast={onToast}
            onConfirmDelete={confirmDelete}
          />
        )}
        {sub === 'timetable' && renderTimetable(true)}
        {sub === 'freerooms' && renderFreeRooms()}
        {sub === 'modules' && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {MODULE_NAMES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedModuleName(m)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                    selectedModuleName === m
                      ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <ModulesView
              moduleName={selectedModuleName}
              records={moduleRecords}
              uid={uid}
              canManage={isAdmin}
              onToast={onToast}
              onConfirmDelete={confirmDelete}
            />
          </div>
        )}
        {sub === 'gps' && (
          <LiveGpsView
            config={campusConfig}
            uid={uid}
            canManage={isAdmin}
            onToast={onToast}
          />
        )}
        {sub === 'wayfinder' && renderWayfinderQuick()}
      </div>
    );
  }

  if (activeNav === 'Students & Staff') {
    const sub = getSubView('studentsStaff', 'sheet');
    return (
      <div>
        <SubTabBar
          tabs={[
            { id: 'sheet', label: 'Student Details Grid, Marks & Attendance' },
            { id: 'reg', label: 'Registrations & USN Groups' },
            { id: 'faculty', label: 'Faculty & Departments' },
            ...(isAdmin
              ? [
                  {
                    id: 'staffAccounts',
                    label: `Staff Portal Accounts${pendingStaffList.length > 0 ? ` · ${pendingStaffList.length} Pending` : ''}`,
                  },
                ]
              : []),
          ]}
          active={sub}
          onChange={(id) => setSubView('studentsStaff', id)}
        />
        {sub === 'sheet' && (
          <StudentAcademicSheet
            students={studentRecords}
            attendanceRecords={attendanceRecords}
            subjectsCatalog={subjectsCatalog}
            attendanceEntries={attendanceEntries}
            subjectMarks={subjectMarks}
            lectureSessions={lectureSessions}
            events={events}
            faceProfiles={faceProfiles}
            attendanceAuditLogs={attendanceAuditLogs}
            campusConfig={campusConfig}
            isHodOrAdmin
            lecturerName={profile.displayName || email || 'Admin'}
            uid={uid}
            canWrite={canWriteStaffData}
            subjectsList={subjectsList}
            onToast={onToast}
            onConfirmDelete={confirmDelete}
          />
        )}
        {sub === 'reg' && (
          <HodRegistrationManager
            configs={registrationConfigs}
            registrations={studentRegistrations}
            uid={uid}
            canWrite={canWriteStaffData}
            onToast={onToast}
            onConfirmDelete={confirmDelete}
          />
        )}
        {sub === 'faculty' && renderFacultyAndDepts()}
        {sub === 'staffAccounts' && isAdmin && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Pending Staff Portal Registration Approvals ({pendingStaffList.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Approve Google accounts requesting Lecturer, Warden, Security, HOD, Principal, or Admin access.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingAdminStaff}
                  onClick={() => void loadAdminStaffAccounts()}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  {loadingAdminStaff ? 'Refreshing...' : 'Refresh List'}
                </button>
              </div>

              {pendingStaffList.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  No pending staff registration requests right now.
                </p>
              ) : (
                <div className="space-y-2">
                  {pendingStaffList.map((reqItem) => {
                    const targetRole = (roleDrafts[reqItem.uid] || reqItem.portal) as PortalRole;
                    return (
                      <div
                        key={reqItem.uid}
                        className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="text-xs space-y-0.5">
                          <div className="font-bold text-slate-900">
                            {reqItem.displayName}{' '}
                            <span className="font-mono text-[#1F3D2B]">({reqItem.campusId})</span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-600">{reqItem.email}</div>
                          <div className="text-[11px] text-slate-500">
                            Requested: <strong className="uppercase">{reqItem.portal}</strong>
                            {reqItem.department ? ` · ${reqItem.department}` : ''}
                            {reqItem.office ? ` · ${reqItem.office}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <select
                            value={targetRole}
                            onChange={(e) =>
                              setRoleDrafts((prev) => ({
                                ...prev,
                                [reqItem.uid]: e.target.value as PortalRole,
                              }))
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                          >
                            <option value="lecturer">Lecturer</option>
                            <option value="warden">Warden</option>
                            <option value="security">Security</option>
                            <option value="hod">HOD</option>
                            <option value="principal">Principal</option>
                            <option value="student">Student</option>
                          </select>
                          <button
                            type="button"
                            disabled={approvingStaffUid === reqItem.uid}
                            onClick={async () => {
                              setApprovingStaffUid(reqItem.uid);
                              try {
                                await assignUserPortalRoleByAdmin(reqItem.uid, {
                                  role: targetRole,
                                  empId: reqItem.campusId,
                                  department: reqItem.department,
                                  designation: reqItem.designation,
                                  office: reqItem.office,
                                });
                                const resp = await authenticatedFetch(
                                  '/api/auth/central/admin/approve-staff',
                                  {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      uid: reqItem.uid,
                                      portal: targetRole,
                                      campusId: reqItem.campusId,
                                      displayName: reqItem.displayName,
                                      email: reqItem.email,
                                      department: reqItem.department,
                                      designation: reqItem.designation,
                                      office: reqItem.office,
                                    }),
                                  }
                                );
                                if (!resp.ok) {
                                  throw new Error('Could not approve staff portal enrollment.');
                                }
                                onToast(
                                  `Approved ${reqItem.displayName} for ${targetRole} portal.`,
                                  'success'
                                );
                                await loadAdminStaffAccounts();
                              } catch (err) {
                                onToast(
                                  err instanceof Error ? err.message : 'Approval failed.',
                                  'error'
                                );
                              } finally {
                                setApprovingStaffUid(null);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] disabled:opacity-50 cursor-pointer"
                          >
                            {approvingStaffUid === reqItem.uid ? 'Approving...' : 'Approve & Activate'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Pre-Provision Institutional PIN Account (Auto-Links on First Google Login)
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProvisioningStaff(true);
                  try {
                    const resp = await authenticatedFetch('/api/auth/central/admin/provision', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(provisionForm),
                    });
                    const json = (await resp.json().catch(() => ({}))) as {
                      ok?: boolean;
                      error?: string;
                    };
                    if (!resp.ok || !json.ok) {
                      throw new Error(json.error || 'Could not provision account.');
                    }
                    onToast(
                      `Provisioned ${provisionForm.portal}:${provisionForm.campusId}.`,
                      'success'
                    );
                    setProvisionForm({
                      portal: 'lecturer',
                      campusId: '',
                      displayName: '',
                      email: '',
                      pin: '',
                      department: PX_DEPARTMENTS[6],
                    });
                  } catch (err) {
                    onToast(err instanceof Error ? err.message : 'Provisioning failed.', 'error');
                  } finally {
                    setProvisioningStaff(false);
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs"
              >
                <select
                  value={provisionForm.portal}
                  onChange={(e) =>
                    setProvisionForm((p) => ({ ...p, portal: e.target.value as UiPortal }))
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white font-semibold"
                >
                  <option value="lecturer">Lecturer</option>
                  <option value="warden">Warden</option>
                  <option value="security">Security</option>
                  <option value="hod">HOD</option>
                  <option value="principal">Principal</option>
                  <option value="student">Student</option>
                </select>
                <input
                  type="text"
                  required
                  placeholder="ID (e.g. AIET-FAC-12)"
                  value={provisionForm.campusId}
                  onChange={(e) =>
                    setProvisionForm((p) => ({ ...p, campusId: e.target.value.toUpperCase() }))
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono uppercase"
                />
                <input
                  type="text"
                  required
                  placeholder="Full Name"
                  value={provisionForm.displayName}
                  onChange={(e) =>
                    setProvisionForm((p) => ({ ...p, displayName: e.target.value }))
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="email"
                  placeholder="Google Email"
                  value={provisionForm.email}
                  onChange={(e) => setProvisionForm((p) => ({ ...p, email: e.target.value }))}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
                />
                <input
                  type="password"
                  required
                  maxLength={4}
                  pattern="\d{4}"
                  placeholder="4-Digit PIN"
                  value={provisionForm.pin}
                  onChange={(e) =>
                    setProvisionForm((p) => ({
                      ...p,
                      pin: e.target.value.replace(/\D/g, '').slice(0, 4),
                    }))
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
                />
                <button
                  type="submit"
                  disabled={provisioningStaff}
                  className="rounded-lg bg-[#1F3D2B] text-white font-bold px-3 py-1.5 hover:bg-[#172e20] disabled:opacity-50 cursor-pointer"
                >
                  {provisioningStaff ? 'Saving...' : 'Provision ID'}
                </button>
              </form>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-900">
                Registered Campus Accounts ({adminUsers.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">USN / Emp ID</th>
                      <th className="px-3 py-2">Current Role</th>
                      <th className="px-3 py-2 text-right">Assign Role</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {adminUsers.map((u) => {
                      const nextRole = roleDrafts[u.uid] || u.role;
                      return (
                        <tr key={u.uid} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-semibold text-slate-900">{u.displayName}</td>
                          <td className="px-3 py-2 font-mono text-slate-700">{u.usn || u.empId || '—'}</td>
                          <td className="px-3 py-2 font-mono uppercase text-[#1F3D2B]">{u.role}</td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <select
                                value={nextRole}
                                onChange={(e) =>
                                  setRoleDrafts((prev) => ({
                                    ...prev,
                                    [u.uid]: e.target.value as PortalRole,
                                  }))
                                }
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="student">Student</option>
                                <option value="lecturer">Lecturer</option>
                                <option value="warden">Warden</option>
                                <option value="security">Security</option>
                                <option value="hod">HOD</option>
                                <option value="principal">Principal</option>
                              </select>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await assignUserPortalRoleByAdmin(u.uid, { role: nextRole });
                                    onToast(`Updated role for ${u.displayName} to ${nextRole}.`, 'success');
                                    await loadAdminStaffAccounts();
                                  } catch (err) {
                                    onToast(err instanceof Error ? err.message : 'Role update failed.', 'error');
                                  }
                                }}
                                className="px-2.5 py-1 rounded bg-[#1F3D2B] text-white text-[11px] font-bold hover:bg-[#172e20] cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (activeNav === 'Approvals & Desk') {
    const sub = getSubView('approvals', 'leaves');
    return (
      <div>
        <SubTabBar
          tabs={[
            { id: 'leaves', label: 'Leave Approvals' },
            { id: 'helpdesk', label: 'Help Desk' },
          ]}
          active={sub}
          onChange={(id) => setSubView('approvals', id)}
        />
        {sub === 'leaves' && renderLeaves(true)}
        {sub === 'helpdesk' && renderHelpDesk(true)}
      </div>
    );
  }

  if (activeNav === 'Notices & Exams') {
    const sub = getSubView('noticesExams', 'notices');
    return (
      <div>
        <SubTabBar
          tabs={[
            { id: 'notices', label: 'WhatsApp & Gmail Broadcast' },
            {
              id: 'lowatt',
              label: `Low Attendance Alerts (<${effectiveLowAlertConfig.thresholdPct}%)${
                lowAttendanceDefaulters.length > 0 ? ` · ${lowAttendanceDefaulters.length}` : ''
              }`,
            },
            { id: 'assignments', label: 'Assignments' },
            { id: 'exams', label: 'Exam Schedule' },
            { id: 'calendar', label: 'Academic Calendar' },
          ]}
          active={sub}
          onChange={(id) => setSubView('noticesExams', id)}
        />
        {sub === 'notices' && renderNoticesBroadcast()}
        {sub === 'lowatt' && (
          <LowAttendanceAlertCenter
            students={studentRecords}
            attendanceEntries={attendanceEntries}
            attendanceAlertLogs={attendanceAlertLogs}
            campusConfig={campusConfig}
            uid={uid}
            hodName={profile.displayName || email || 'Admin'}
            canWrite={canWriteStaffData}
            gmailConnected={gmailConnected}
            onConnectGmail={onConnectGmail}
            onToast={onToast}
          />
        )}
        {sub === 'assignments' && renderAssignments()}
        {sub === 'exams' && renderExams(true)}
        {sub === 'calendar' && renderCalendar(true)}
      </div>
    );
  }

  if (activeNav === 'System Settings') {
    const sub = getSubView('sysSettings', 'groups');
    return (
      <div>
        <SubTabBar
          tabs={[
            { id: 'groups', label: 'Messaging Groups & Real Distances' },
            { id: 'config', label: 'Academic Settings & Backup' },
            { id: 'profile', label: 'Admin Profile' },
          ]}
          active={sub}
          onChange={(id) => setSubView('sysSettings', id)}
        />
        {sub === 'groups' && (
          <MessagingAndDistanceSettings
            campusConfig={campusConfig}
            uid={uid}
            canWrite={canWriteStaffData}
            showDistanceManager={isHodOrAdmin}
            onToast={onToast}
          />
        )}
        {sub === 'config' && renderAdminConfigAndSupabase()}
        {sub === 'profile' && renderProfile()}
      </div>
    );
  }

  return renderProfile();
}
