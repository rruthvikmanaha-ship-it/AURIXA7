export type PortalRole =
  | 'student'
  | 'lecturer'
  | 'hod'
  | 'warden'
  | 'security'
  | 'principal'
  | 'admin';

export type UiPortal =
  | 'student'
  | 'lecturer'
  | 'warden'
  | 'security'
  | 'hod'
  | 'principal'
  | 'admin';

export type CentralLoginMethod = 'google' | 'pin' | 'face';

export interface ApprovedUsnRecord {
  id: string;
  ownerUid: string;
  usn: string;
  branch: string;
  semester: string;
  section: string;
  academicYear?: string;
  approved: boolean;
  emailHash?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CentralSessionUser {
  uid: string;
  email: string;
  displayName: string;
  role: PortalRole;
  portal: UiPortal;
  campusId: string;
  usn?: string;
  branch?: string;
  section?: string;
  semester?: string;
  department?: string;
  designation?: string;
  authMethod: CentralLoginMethod;
  hasPin: boolean;
  faceEnrolled: boolean;
  googleLinked: boolean;
  expiresAtMs: number;
}

export interface SavedLoginEntry {
  id: string;
  email: string;
  displayName: string;
  portal: UiPortal;
  campusId?: string;
  savedAt: string;
}

export type CampusModuleName =
  | 'Academic Management'
  | 'Transport Management'
  | 'Hostel Management'
  | 'Library Management'
  | 'Canteen Management'
  | 'Event Management'
  | 'Roster Management';

export interface UserProfile {
  uid: string;
  displayName: string;
  role: PortalRole;
  usn?: string;
  branch?: string;
  section?: string;
  semester?: string;
  empId?: string;
  department?: string;
  designation?: string;
  office?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SelfAttendanceCount {
  attended: number;
  total: number;
}

export interface UserPrivateInfo {
  ownerUid: string;
  email?: string;
  phone?: string;
  dob?: string;
  blood?: string;
  guardian?: string;
  guardianPhone?: string;
  address?: string;
  campusId?: string;
  portal?: UiPortal;
  selfAttendance?: Record<string, SelfAttendanceCount>;
  completedAssignmentIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TimetableEntry {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  date: string;
  day: string;
  startTime: string;
  endTime: string;
  subject: string;
  teacher: string;
  room: string;
  section: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Announcement {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  text: string;
  author: string;
  branch?: string;
  section?: string;
  recipient?: string;
  date: string;
  webhookStatus?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssignmentItem {
  id: string;
  ownerUid: string;
  ownerType: 'hod' | 'student';
  visibility: 'campus' | 'private';
  title: string;
  subject?: string;
  section: string;
  due: string;
  description?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExamSchedule {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  subject: string;
  examType: 'Internal' | 'Semester' | 'Lab' | 'Viva';
  date: string;
  start: string;
  end: string;
  room: string;
  section: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AcademicEvent {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  title: string;
  date: string;
  eventType: 'Event' | 'Holiday' | 'Deadline';
  note?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeaveRequest {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  section: string;
  leaveType: string;
  fromDate: string;
  toDate: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  remark?: string;
  gateStatus?: 'Pending Exit' | 'Checked Out' | 'Returned';
  gateUpdatedAtIso?: string;
  gateOfficerName?: string;
  appliedDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HelpTicket {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  section: string;
  category: string;
  subject: string;
  message: string;
  status: 'Open' | 'In progress' | 'Resolved';
  reply?: string;
  date: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceRecord {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  date: string;
  subject: string;
  section: string;
  presentUsns: string[];
  absentUsns: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CampusModuleRecord {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  moduleName: CampusModuleName;
  values: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessagingGroupConfig {
  groupName: string;
  target: string; // WhatsApp group invite link OR phone number
  emails?: string;
}

export interface LowAttendanceAlertConfig {
  enabled: boolean;
  thresholdPct: number;
  channel: 'both' | 'email' | 'whatsapp';
  includeParentWhatsApp: boolean;
  cooldownHours: number;
  messageTemplate: string;
}

export interface AttendancePolicySettings {
  mode: 'standard' | 'deduction';
  deductionPerAbsentPct: number;
  minThresholdPct: number;
  subjectWise: boolean;
  updatedAtIso?: string;
  updatedBy?: string;
  auditNote?: string;
}

export interface CampusConfig {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  academicYear?: string;
  semester?: string;
  workingDays?: string;
  gpsLat?: number;
  gpsLng?: number;
  gpsRadius?: number;
  gpsCalibrated?: boolean;
  subjects?: string[];
  faculty?: string[];
  facilities?: string[];
  groupName?: string;
  groupTarget?: string;
  gmailGroupRecipients?: string;
  messagingGroups?: Record<string, MessagingGroupConfig>;
  routeDistances?: Record<string, number>;
  lowAttendanceAlertConfig?: LowAttendanceAlertConfig;
  attendanceSettings?: AttendancePolicySettings;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentRecord {
  id: string;
  ownerUid: string;
  usn: string;
  name: string;
  year: string;
  department: string;
  branch: string;
  section: string;
  semester: string;
  email?: string;
  phone?: string;
  parentPhone?: string;
  subject?: string;
  attendancePct: number;
  attendedClasses: number;
  totalClasses: number;
  ia1: number;
  ia2: number;
  ia3: number;
  labScore: number;
  status: 'Active' | 'Warning' | 'Detained';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClassroomDetail {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  roomNumber: string;
  buildingId: string;
  buildingName: string;
  floor: string;
  capacity: number;
  roomType: 'Classroom' | 'Computer Lab' | 'Seminar Hall' | 'Faculty Cabin';
  allottedSection?: string;
  facilities?: string;
  wheelchairAccessible: boolean;
  hasElevator: boolean;
  status: 'Available' | 'Occupied' | 'Maintenance';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AttendanceMarkStatus = 'P' | 'A';
export type AttendanceMarkingMethod = 'manual' | 'face-student' | 'face-lecturer';

export interface SubjectCatalogItem {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  subjectCode: string;
  subjectName: string;
  branch: string;
  semester: string;
  credits?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LectureSession {
  id: string;
  ownerUid: string;
  branch: string;
  semester: string;
  section: string;
  subjectCode: string;
  subjectName: string;
  date: string;
  period: number;
  lecturerName: string;
  presentCount: number;
  absentCount: number;
  submittedAtIso: string;
  sessionName?: string;
  startTime?: string;
  endTime?: string;
  topic?: string;
  notes?: string;
  markingMethod?: AttendanceMarkingMethod;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceEntry {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  branch: string;
  semester: string;
  section: string;
  subjectCode: string;
  subjectName: string;
  date: string;
  period: number;
  status: AttendanceMarkStatus;
  lecturerId: string;
  lecturerName: string;
  submittedAtIso: string;
  sessionName?: string;
  markingMethod?: AttendanceMarkingMethod;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceAuditLog {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  subjectCode: string;
  date: string;
  period: number;
  previousStatus: string;
  newStatus: string;
  updatedBy: string;
  updatedAtIso: string;
  reason: string;
  createdAt?: unknown;
}

export interface FaceProfile {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  branch: string;
  semester: string;
  section: string;
  descriptor: number[];
  previewDataUrl?: string;
  sampleCount: number;
  enrolledByRole: 'student' | 'staff';
  consentAccepted?: boolean;
  consentAtIso?: string;
  role?: PortalRole;
  campusId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UsnRangeGroupRule {
  id?: string;
  groupName: string;
  prefix?: string;
  startSuffix: string;
  endSuffix: string;
}

export interface RegistrationConfig {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  title: string;
  academicYear: string;
  branch: string;
  semester: string;
  section: string;
  groupName: string;
  startUsn: string;
  endUsn: string;
  maxStudents: number;
  openDate: string;
  closeDate: string;
  active: boolean;
  usnGroupRules?: UsnRangeGroupRule[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentRegistrationRecord {
  id: string;
  ownerUid: string;
  configId: string;
  usn: string;
  studentName: string;
  email: string;
  phone: string;
  parentPhone?: string;
  branch: string;
  semester: string;
  section: string;
  groupName: string;
  academicYear: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  remark?: string;
  submittedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WeeklyTimetableSlot {
  day: string;
  period: number;
  startTime: string;
  endTime: string;
  subject: string;
  subjectCode?: string;
  teacher: string;
  room: string;
  isBreak?: boolean;
}

export interface WeeklyTimetableRecord {
  id: string;
  ownerUid: string;
  visibility: 'campus';
  title: string;
  academicYear: string;
  branch: string;
  semester: string;
  section: string;
  groupName?: string;
  slots: WeeklyTimetableSlot[];
  updatedByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MarkExamTypeFilter =
  | 'ALL'
  | 'IA1'
  | 'IA2'
  | 'IA3'
  | 'ASSIGNMENT'
  | 'PRACTICAL'
  | 'MODEL'
  | 'OTHER';

export interface SubjectMarkRecord {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  branch: string;
  semester: string;
  section: string;
  subjectCode: string;
  subjectName: string;
  ia1: number;
  ia2: number;
  ia3: number;
  assignmentMarks: number;
  practicalMarks: number;
  modelMarks: number;
  otherLabel?: string;
  otherMarks: number;
  maxIa1?: number;
  maxIa2?: number;
  maxIa3?: number;
  maxAssignment?: number;
  maxPractical?: number;
  maxModel?: number;
  maxOther?: number;
  totalMarks: number;
  maxMarks: number;
  percentage: number;
  examDetails?: string;
  lecturerId: string;
  lecturerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceAlertLog {
  id: string;
  ownerUid: string;
  usn: string;
  studentName: string;
  branch: string;
  section: string;
  attendancePct: number;
  thresholdPct: number;
  attendedClasses: number;
  totalClasses: number;
  channel: 'email' | 'whatsapp' | 'both';
  recipientEmail?: string;
  recipientPhone?: string;
  emailStatus: string;
  whatsappStatus: string;
  status: 'sent' | 'partial' | 'failed';
  triggerMode: 'auto' | 'manual';
  triggeredByName: string;
  messagePreview: string;
  sentDate: string;
  sentAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BuildingFloor {
  name: string;
  rooms: string[];
  hod: string;
}

export interface RoomTimetableSpec {
  room: string;
  section: string;
  title: string;
  studentCount?: number;
  periodDetails?: Record<
    string,
    {
      status: string;
      location: string;
      reason: string;
    }
  >;
  rows: string[][];
}

export interface BuildingInfo {
  id: string;
  name: string;
  code: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: [string, string, string];
  directions: string[];
  rooms: string[];
  floors?: BuildingFloor[];
  timetables?: Record<string, RoomTimetableSpec>;
  summary: string;
  hasElevator?: boolean;
  wheelchairAccessible?: boolean;
  accessibilityNote?: string;
}

export interface PeriodSlot {
  label: string;
  start: number;
  end: number;
  isBreak?: boolean;
}

export interface ModuleFieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'time' | 'tel';
}

export interface ModuleDefinition {
  name: CampusModuleName;
  desc: string;
  fields: ModuleFieldDef[];
  seed: string[][];
}

export interface DiagnosticEntry {
  id: string;
  timestamp: string;
  level: 'error' | 'warn' | 'info';
  source: string;
  message: string;
  operationType?: string;
  path?: string | null;
  stack?: string;
  persistedRemote?: boolean;
}

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}
