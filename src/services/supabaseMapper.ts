import type {
  AcademicEvent,
  Announcement,
  AssignmentItem,
  AttendanceRecord,
  CampusConfig,
  CampusModuleRecord,
  ExamSchedule,
  HelpTicket,
  LeaveRequest,
  SelfAttendanceCount,
  TimetableEntry,
  UserPrivateInfo,
  UserProfile,
} from '../types/campus.ts';

export type SupabaseTableName =
  | 'campus_users'
  | 'user_private_profiles'
  | 'timetable_entries'
  | 'announcements'
  | 'assignments'
  | 'exams'
  | 'campus_events'
  | 'leave_requests'
  | 'help_tickets'
  | 'attendance_records'
  | 'campus_modules'
  | 'campus_settings';

export interface SupabaseUserRow {
  uid: string;
  display_name: string;
  role: 'student' | 'hod' | 'warden' | 'principal';
  usn: string | null;
  branch: string | null;
  section: string | null;
  semester: string | null;
  emp_id: string | null;
  department: string | null;
  designation: string | null;
  office: string | null;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabasePrivateProfileRow {
  owner_uid: string;
  email: string | null;
  phone: string | null;
  dob: string | null;
  blood: string | null;
  guardian: string | null;
  guardian_phone: string | null;
  address: string | null;
  self_attendance: Record<string, SelfAttendanceCount>;
  completed_assignment_ids: string[];
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseTimetableRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  entry_date: string;
  day_name: string;
  start_time: string;
  end_time: string;
  subject: string;
  teacher: string;
  room: string;
  section: string;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseAnnouncementRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  body: string;
  author: string;
  branch: string | null;
  section: string | null;
  recipient: string | null;
  published_date: string;
  webhook_status: string | null;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseAssignmentRow {
  id: string;
  owner_uid: string;
  owner_type: 'hod' | 'student';
  visibility: 'campus' | 'private';
  title: string;
  subject: string | null;
  section: string;
  due_date: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseExamRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  subject: string;
  exam_type: 'Internal' | 'Semester' | 'Lab' | 'Viva';
  exam_date: string;
  start_time: string;
  end_time: string;
  room: string;
  section: string;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseEventRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  title: string;
  event_date: string;
  event_type: 'Event' | 'Holiday' | 'Deadline';
  note: string | null;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseLeaveRequestRow {
  id: string;
  owner_uid: string;
  usn: string;
  student_name: string;
  section: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  remark: string | null;
  applied_date: string;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseHelpTicketRow {
  id: string;
  owner_uid: string;
  usn: string;
  student_name: string;
  section: string;
  category: string;
  subject: string;
  message: string;
  status: 'Open' | 'In progress' | 'Resolved';
  reply: string | null;
  ticket_date: string;
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseAttendanceRecordRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  record_date: string;
  subject: string;
  section: string;
  present_usns: string[];
  absent_usns: string[];
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseModuleRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  module_name: string;
  row_values: string[];
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface SupabaseSettingsRow {
  id: string;
  owner_uid: string;
  visibility: 'campus';
  academic_year: string | null;
  semester: string | null;
  working_days: string | null;
  gps_lat: number | null;
  gps_lng: number | null;
  gps_radius: number | null;
  gps_calibrated: boolean;
  subjects: string[];
  faculty: string[];
  facilities: string[];
  created_at: string;
  updated_at: string;
  synced_from_firestore_at: string;
}

export interface FirestoreCollectionsDataset {
  users?: UserProfile[];
  userPrivateProfiles?: UserPrivateInfo[];
  timetableEntries?: TimetableEntry[];
  announcements?: Announcement[];
  assignments?: AssignmentItem[];
  exams?: ExamSchedule[];
  campusEvents?: AcademicEvent[];
  leaveRequests?: LeaveRequest[];
  helpTickets?: HelpTicket[];
  attendanceRecords?: AttendanceRecord[];
  campusModules?: CampusModuleRecord[];
  campusSettings?: CampusConfig[];
}

export interface SupabaseTableBatch {
  table: SupabaseTableName;
  conflictKey: 'uid' | 'owner_uid' | 'id';
  rows: Record<string, unknown>[];
}

export interface SupabaseMigrationPayload {
  syncedAt: string;
  totalRecords: number;
  counts: Record<SupabaseTableName, number>;
  batches: SupabaseTableBatch[];
}

/**
 * Normalizes Firestore Timestamp objects, `{ seconds, nanoseconds }`, Date instances,
 * epoch numbers, and ISO strings into valid ISO-8601 UTC timestamps for Postgres `timestamptz`.
 */
export function toIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (!value) return fallbackIso;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallbackIso : value.toISOString();
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? fallbackIso : parsed.toISOString();
  }
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000;
    const parsed = new Date(ms);
    return Number.isNaN(parsed.getTime()) ? fallbackIso : parsed.toISOString();
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toDate === 'function') {
      try {
        const dt = (obj.toDate as () => Date)();
        return Number.isNaN(dt.getTime()) ? fallbackIso : dt.toISOString();
      } catch {
        return fallbackIso;
      }
    }
    if (typeof obj.seconds === 'number') {
      const ns = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return new Date(obj.seconds * 1000 + Math.floor(ns / 1e6)).toISOString();
    }
    if (typeof obj.timestampValue === 'string') {
      const parsed = new Date(obj.timestampValue);
      return Number.isNaN(parsed.getTime()) ? fallbackIso : parsed.toISOString();
    }
  }
  return fallbackIso;
}

function cleanString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : value == null ? fallback : String(value).trim();
}

function cleanOptionalString(value: unknown): string | null {
  const s = cleanString(value, '');
  return s.length > 0 ? s : null;
}

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => cleanString(item)).filter((item) => item.length > 0);
}

export function mapUserProfileToSql(doc: UserProfile, syncedAt: string): SupabaseUserRow {
  const role =
    doc.role === 'hod' || doc.role === 'warden' || doc.role === 'principal' ? doc.role : 'student';
  return {
    uid: cleanString(doc.uid),
    display_name: cleanString(doc.displayName, 'Campus User'),
    role,
    usn: cleanOptionalString(doc.usn),
    branch: cleanOptionalString(doc.branch),
    section: cleanOptionalString(doc.section),
    semester: cleanOptionalString(doc.semester),
    emp_id: cleanOptionalString(doc.empId),
    department: cleanOptionalString(doc.department),
    designation: cleanOptionalString(doc.designation),
    office: cleanOptionalString(doc.office),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapUserPrivateToSql(
  doc: UserPrivateInfo,
  syncedAt: string
): SupabasePrivateProfileRow {
  return {
    owner_uid: cleanString(doc.ownerUid),
    email: cleanOptionalString(doc.email),
    phone: cleanOptionalString(doc.phone),
    dob: cleanOptionalString(doc.dob),
    blood: cleanOptionalString(doc.blood),
    guardian: cleanOptionalString(doc.guardian),
    guardian_phone: cleanOptionalString(doc.guardianPhone),
    address: cleanOptionalString(doc.address),
    self_attendance:
      doc.selfAttendance && typeof doc.selfAttendance === 'object' ? doc.selfAttendance : {},
    completed_assignment_ids: cleanStringArray(doc.completedAssignmentIds),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapTimetableEntryToSql(
  doc: TimetableEntry,
  syncedAt: string
): SupabaseTimetableRow {
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    entry_date: cleanString(doc.date),
    day_name: cleanString(doc.day),
    start_time: cleanString(doc.startTime),
    end_time: cleanString(doc.endTime),
    subject: cleanString(doc.subject),
    teacher: cleanString(doc.teacher),
    room: cleanString(doc.room),
    section: cleanString(doc.section, 'ALL'),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapAnnouncementToSql(
  doc: Announcement,
  syncedAt: string
): SupabaseAnnouncementRow {
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    body: cleanString(doc.text),
    author: cleanString(doc.author, 'Campus Staff'),
    branch: cleanOptionalString(doc.branch),
    section: cleanOptionalString(doc.section),
    recipient: cleanOptionalString(doc.recipient),
    published_date: cleanString(doc.date, syncedAt.slice(0, 10)),
    webhook_status: cleanOptionalString(doc.webhookStatus),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapAssignmentToSql(
  doc: AssignmentItem,
  syncedAt: string
): SupabaseAssignmentRow {
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    owner_type: doc.ownerType === 'student' ? 'student' : 'hod',
    visibility: doc.visibility === 'private' ? 'private' : 'campus',
    title: cleanString(doc.title),
    subject: cleanOptionalString(doc.subject),
    section: cleanString(doc.section, 'ALL'),
    due_date: cleanString(doc.due, syncedAt.slice(0, 10)),
    description: cleanOptionalString(doc.description),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapExamToSql(doc: ExamSchedule, syncedAt: string): SupabaseExamRow {
  const examType =
    doc.examType === 'Semester' || doc.examType === 'Lab' || doc.examType === 'Viva'
      ? doc.examType
      : 'Internal';
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    subject: cleanString(doc.subject),
    exam_type: examType,
    exam_date: cleanString(doc.date),
    start_time: cleanString(doc.start),
    end_time: cleanString(doc.end),
    room: cleanString(doc.room),
    section: cleanString(doc.section, 'ALL'),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapCampusEventToSql(doc: AcademicEvent, syncedAt: string): SupabaseEventRow {
  const eventType =
    doc.eventType === 'Holiday' || doc.eventType === 'Deadline' ? doc.eventType : 'Event';
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    title: cleanString(doc.title),
    event_date: cleanString(doc.date),
    event_type: eventType,
    note: cleanOptionalString(doc.note),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapLeaveRequestToSql(
  doc: LeaveRequest,
  syncedAt: string
): SupabaseLeaveRequestRow {
  const status =
    doc.status === 'Approved' || doc.status === 'Rejected' ? doc.status : 'Pending';
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid),
    usn: cleanString(doc.usn),
    student_name: cleanString(doc.studentName),
    section: cleanString(doc.section),
    leave_type: cleanString(doc.leaveType),
    from_date: cleanString(doc.fromDate),
    to_date: cleanString(doc.toDate),
    reason: cleanString(doc.reason),
    status,
    remark: cleanOptionalString(doc.remark),
    applied_date: cleanString(doc.appliedDate, syncedAt.slice(0, 10)),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapHelpTicketToSql(doc: HelpTicket, syncedAt: string): SupabaseHelpTicketRow {
  const status =
    doc.status === 'In progress' || doc.status === 'Resolved' ? doc.status : 'Open';
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid),
    usn: cleanString(doc.usn),
    student_name: cleanString(doc.studentName),
    section: cleanString(doc.section),
    category: cleanString(doc.category),
    subject: cleanString(doc.subject),
    message: cleanString(doc.message),
    status,
    reply: cleanOptionalString(doc.reply),
    ticket_date: cleanString(doc.date, syncedAt.slice(0, 10)),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapAttendanceRecordToSql(
  doc: AttendanceRecord,
  syncedAt: string
): SupabaseAttendanceRecordRow {
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    record_date: cleanString(doc.date),
    subject: cleanString(doc.subject),
    section: cleanString(doc.section),
    present_usns: cleanStringArray(doc.presentUsns),
    absent_usns: cleanStringArray(doc.absentUsns),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapCampusModuleToSql(
  doc: CampusModuleRecord,
  syncedAt: string
): SupabaseModuleRow {
  return {
    id: cleanString(doc.id),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    module_name: cleanString(doc.moduleName),
    row_values: Array.isArray(doc.values) ? doc.values.map((v) => cleanString(v)) : [],
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

export function mapCampusConfigToSql(
  doc: CampusConfig,
  syncedAt: string
): SupabaseSettingsRow {
  return {
    id: cleanString(doc.id, 'global'),
    owner_uid: cleanString(doc.ownerUid, 'seed'),
    visibility: 'campus',
    academic_year: cleanOptionalString(doc.academicYear),
    semester: cleanOptionalString(doc.semester),
    working_days: cleanOptionalString(doc.workingDays),
    gps_lat: typeof doc.gpsLat === 'number' ? doc.gpsLat : null,
    gps_lng: typeof doc.gpsLng === 'number' ? doc.gpsLng : null,
    gps_radius: typeof doc.gpsRadius === 'number' ? Math.round(doc.gpsRadius) : null,
    gps_calibrated: Boolean(doc.gpsCalibrated),
    subjects: cleanStringArray(doc.subjects),
    faculty: cleanStringArray(doc.faculty),
    facilities: cleanStringArray(doc.facilities),
    created_at: toIsoTimestamp(doc.createdAt, syncedAt),
    updated_at: toIsoTimestamp(doc.updatedAt, syncedAt),
    synced_from_firestore_at: syncedAt,
  };
}

/**
 * Maps an entire Firestore dataset (assignments, announcements, timetableEntries, users, etc.)
 * into topologically ordered relational batches ready for Supabase PostgreSQL upsert.
 */
export function mapFirestoreCollectionsToSupabase(
  dataset: FirestoreCollectionsDataset,
  syncedAt = new Date().toISOString()
): SupabaseMigrationPayload {
  const usersRows = (dataset.users || [])
    .filter((u) => Boolean(u?.uid))
    .map((u) => mapUserProfileToSql(u, syncedAt));

  // Ensure FK parent rows exist if private profiles are exported alongside users
  const knownUids = new Set(usersRows.map((u) => u.uid));
  const privateRows = (dataset.userPrivateProfiles || [])
    .filter((p) => Boolean(p?.ownerUid) && knownUids.has(p.ownerUid))
    .map((p) => mapUserPrivateToSql(p, syncedAt));

  const timetableRows = (dataset.timetableEntries || [])
    .filter((t) => Boolean(t?.id))
    .map((t) => mapTimetableEntryToSql(t, syncedAt));

  const announcementRows = (dataset.announcements || [])
    .filter((a) => Boolean(a?.id))
    .map((a) => mapAnnouncementToSql(a, syncedAt));

  const assignmentRows = (dataset.assignments || [])
    .filter((a) => Boolean(a?.id))
    .map((a) => mapAssignmentToSql(a, syncedAt));

  const examRows = (dataset.exams || [])
    .filter((e) => Boolean(e?.id))
    .map((e) => mapExamToSql(e, syncedAt));

  const eventRows = (dataset.campusEvents || [])
    .filter((ev) => Boolean(ev?.id))
    .map((ev) => mapCampusEventToSql(ev, syncedAt));

  const leaveRows = (dataset.leaveRequests || [])
    .filter((l) => Boolean(l?.id))
    .map((l) => mapLeaveRequestToSql(l, syncedAt));

  const ticketRows = (dataset.helpTickets || [])
    .filter((t) => Boolean(t?.id))
    .map((t) => mapHelpTicketToSql(t, syncedAt));

  const attendanceRows = (dataset.attendanceRecords || [])
    .filter((r) => Boolean(r?.id))
    .map((r) => mapAttendanceRecordToSql(r, syncedAt));

  const moduleRows = (dataset.campusModules || [])
    .filter((m) => Boolean(m?.id))
    .map((m) => mapCampusModuleToSql(m, syncedAt));

  const settingsRows = (dataset.campusSettings || [])
    .filter((s) => Boolean(s?.id))
    .map((s) => mapCampusConfigToSql(s, syncedAt));

  const batches: SupabaseTableBatch[] = [
    { table: 'campus_users', conflictKey: 'uid', rows: usersRows as unknown as Record<string, unknown>[] },
    {
      table: 'user_private_profiles',
      conflictKey: 'owner_uid',
      rows: privateRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'timetable_entries',
      conflictKey: 'id',
      rows: timetableRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'announcements',
      conflictKey: 'id',
      rows: announcementRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'assignments',
      conflictKey: 'id',
      rows: assignmentRows as unknown as Record<string, unknown>[],
    },
    { table: 'exams', conflictKey: 'id', rows: examRows as unknown as Record<string, unknown>[] },
    {
      table: 'campus_events',
      conflictKey: 'id',
      rows: eventRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'leave_requests',
      conflictKey: 'id',
      rows: leaveRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'help_tickets',
      conflictKey: 'id',
      rows: ticketRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'attendance_records',
      conflictKey: 'id',
      rows: attendanceRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'campus_modules',
      conflictKey: 'id',
      rows: moduleRows as unknown as Record<string, unknown>[],
    },
    {
      table: 'campus_settings',
      conflictKey: 'id',
      rows: settingsRows as unknown as Record<string, unknown>[],
    },
  ];

  const counts = batches.reduce(
    (acc, batch) => {
      acc[batch.table] = batch.rows.length;
      return acc;
    },
    {} as Record<SupabaseTableName, number>
  );

  const totalRecords = batches.reduce((sum, batch) => sum + batch.rows.length, 0);

  return {
    syncedAt,
    totalRecords,
    counts,
    batches,
  };
}

function sqlLiteral(value: unknown, isJsonColumn = false): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (Array.isArray(value)) {
    const escapedItems = value.map((item) => `'${String(item).replace(/'/g, "''")}'`);
    return `ARRAY[${escapedItems.join(', ')}]::text[]`;
  }
  if (typeof value === 'object' || isJsonColumn) {
    const json = JSON.stringify(value).replace(/'/g, "''");
    return `'${json}'::jsonb`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Generates an idempotent PostgreSQL UPSERT migration script from mapped Firestore documents
 * that can be executed directly inside Supabase SQL Editor or psql.
 */
export function generateSupabaseUpsertSql(dataset: FirestoreCollectionsDataset): string {
  const payload = mapFirestoreCollectionsToSupabase(dataset);
  const lines: string[] = [
    `-- One-way Firestore -> Supabase SQL Migration`,
    `-- Generated at: ${payload.syncedAt}`,
    `-- Total records mapped: ${payload.totalRecords}`,
    `BEGIN;`,
    '',
  ];

  for (const batch of payload.batches) {
    if (batch.rows.length === 0) continue;
    lines.push(`-- Table: public.${batch.table} (${batch.rows.length} rows)`);
    const columns = Object.keys(batch.rows[0]);
    const updateAssignments = columns
      .filter((col) => col !== batch.conflictKey && col !== 'created_at')
      .map((col) => `${col} = EXCLUDED.${col}`)
      .join(', ');

    for (const row of batch.rows) {
      const vals = columns.map((col) =>
        sqlLiteral(row[col], batch.table === 'user_private_profiles' && col === 'self_attendance')
      );
      lines.push(
        `INSERT INTO public.${batch.table} (${columns.join(', ')}) VALUES (${vals.join(', ')}) ` +
          `ON CONFLICT (${batch.conflictKey}) DO UPDATE SET ${updateAssignments};`
      );
    }
    lines.push('');
  }

  lines.push('COMMIT;');
  return lines.join('\n');
}
