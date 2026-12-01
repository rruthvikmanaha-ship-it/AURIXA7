import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  auth,
  db,
  handleFirestoreError,
  logFirestoreListenerError,
  OperationType,
} from '../lib/firebase';
import { AppLogger } from '../lib/logger';
import type {
  AcademicEvent,
  Announcement,
  AssignmentItem,
  AttendanceAlertLog,
  AttendanceAuditLog,
  AttendanceEntry,
  AttendanceMarkStatus,
  AttendanceMarkingMethod,
  AttendancePolicySettings,
  AttendanceRecord,
  CampusConfig,
  CampusModuleName,
  CampusModuleRecord,
  ClassroomDetail,
  DiagnosticEntry,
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
  UserPrivateInfo,
  UserProfile,
  UsnRangeGroupRule,
  WeeklyTimetableRecord,
  WeeklyTimetableSlot,
} from '../types/campus';
import {
  buildDefaultAnnouncements,
  buildDefaultAssignments,
  buildDefaultClassroomDetails,
  buildDefaultEvents,
  buildDefaultExams,
  buildDefaultStudentRecords,
  buildDefaultSubjectCatalog,
  buildDefaultTimetableEntries,
  CAMPUS_MODULES,
  DEFAULT_FACILITIES,
  DEFAULT_FACULTY,
  DEFAULT_SUBJECTS,
  getCurrentDateISO,
  GPS_DEFAULT,
  MODULE_NAMES,
} from '../data/campusData';

function makeSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function clampStr(val: unknown, max: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  return s.slice(0, max);
}

function toSafeSlug(val: string, fallback = 'item'): string {
  const cleaned = String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || fallback).slice(0, 32);
}

function padTime5(val: string): string {
  const m = String(val || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return '09:00';
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function normalizeDate10(val: string): string {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return getCurrentDateISO();
}

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  return Boolean(email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

function isOfflineFirestoreError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string }).code;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'unavailable' ||
    msg.toLowerCase().includes('client is offline') ||
    msg.toLowerCase().includes('failed to get document because the client is offline')
  );
}

async function commitMutation(
  promise: Promise<void>,
  operationType: OperationType,
  path: string
): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    promise.catch((error) => {
      handleFirestoreError(error, operationType, path);
    });
    return;
  }
  try {
    await promise;
  } catch (error) {
    handleFirestoreError(error, operationType, path);
  }
}

export async function ensureUserDocuments(
  uid: string,
  displayName: string,
  email: string
): Promise<{ profile: UserProfile; privateInfo: UserPrivateInfo }> {
  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/profile`;
  const adminAccount = isBootstrappedAdminEmail(email);
  const initialRole: PortalRole = adminAccount ? 'principal' : 'student';
  const safeName = clampStr(
    displayName || email.split('@')[0] || 'Campus User',
    120,
    'Campus User'
  );

  let profile: UserProfile = {
    uid,
    displayName: safeName,
    role: initialRole,
    branch: 'AI/ML',
    section: 'AIML-B',
    semester: '5',
  };

  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) {
      profile = snap.data() as UserProfile;
    } else {
      const newProfile: Record<string, unknown> = {
        uid,
        displayName: safeName,
        role: initialRole,
        branch: 'AI/ML',
        section: 'AIML-B',
        semester: '5',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (adminAccount) {
        newProfile.designation = 'Campus Administrator';
        newProfile.department = 'Artificial Intelligence & Machine Learning';
      }
      await setDoc(doc(db, 'users', uid), newProfile);
      AppLogger.info('firestore', `Created Firestore user profile for ${email} (${initialRole})`);
    }
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      AppLogger.warn('firestore', `Offline while reading ${userPath}; using local session profile.`, {
        operationType: OperationType.GET,
        path: userPath,
      });
    } else {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
  }

  let privateInfo: UserPrivateInfo = {
    ownerUid: uid,
    email: clampStr(email, 180),
    selfAttendance: {},
    completedAssignmentIds: [],
  };

  try {
    const privSnap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    if (privSnap.exists()) {
      privateInfo = privSnap.data() as UserPrivateInfo;
    } else {
      const newPrivate = {
        ownerUid: uid,
        email: clampStr(email, 180),
        selfAttendance: {},
        completedAssignmentIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', uid, 'private', 'profile'), newPrivate);
    }
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      AppLogger.warn('firestore', `Offline while reading ${privatePath}; private defaults active.`, {
        operationType: OperationType.GET,
        path: privatePath,
      });
    } else {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }

  return { profile, privateInfo };
}

export async function bindStudentUsnAtomic(uid: string, rawUsn: string): Promise<string> {
  const cleanUsn = clampStr(rawUsn, 20).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleanUsn.length < 3) {
    throw new Error('USN must be at least 3 alphanumeric characters.');
  }
  const path = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    const existingUsn = userSnap.exists() ? String((userSnap.data() as UserProfile).usn || '').trim() : '';
    if (existingUsn) {
      return existingUsn;
    }
    const batch = writeBatch(db);
    batch.set(doc(db, 'usnClaims', cleanUsn), {
      ownerUid: uid,
      usn: cleanUsn,
      createdAt: serverTimestamp(),
    });
    batch.update(userRef, {
      usn: cleanUsn,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return cleanUsn;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileDoc(
  uid: string,
  updates: Partial<UserProfile>,
  allowRoleChange: boolean
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const existingSnap = await getDoc(doc(db, 'users', uid));
    const currentUsn = existingSnap.exists()
      ? String((existingSnap.data() as UserProfile).usn || '').trim().toUpperCase()
      : '';
    const requestedUsn =
      updates.usn !== undefined
        ? clampStr(updates.usn, 20).toUpperCase().replace(/[^A-Z0-9_-]/g, '')
        : undefined;

    if (!allowRoleChange && !currentUsn && requestedUsn && requestedUsn.length >= 3) {
      await bindStudentUsnAtomic(uid, requestedUsn);
    }

    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.displayName !== undefined) {
      payload.displayName = clampStr(updates.displayName, 120, 'Campus User') || 'Campus User';
    }
    if (allowRoleChange && updates.role !== undefined) {
      payload.role = updates.role;
    }
    if (allowRoleChange && requestedUsn !== undefined) {
      payload.usn = requestedUsn;
    } else if (currentUsn) {
      payload.usn = currentUsn;
    }
    if (updates.branch !== undefined) payload.branch = clampStr(updates.branch, 60);
    if (updates.section !== undefined) payload.section = clampStr(updates.section, 30);
    if (updates.semester !== undefined) payload.semester = clampStr(updates.semester, 10);
    if (updates.empId !== undefined) payload.empId = clampStr(updates.empId, 30);
    if (updates.department !== undefined) payload.department = clampStr(updates.department, 120);
    if (updates.designation !== undefined) payload.designation = clampStr(updates.designation, 80);
    if (updates.office !== undefined) payload.office = clampStr(updates.office, 80);

    await commitMutation(updateDoc(doc(db, 'users', uid), payload), OperationType.UPDATE, path);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserPrivateDoc(
  uid: string,
  updates: {
    email?: string;
    phone?: string;
    dob?: string;
    blood?: string;
    guardian?: string;
    guardianPhone?: string;
    address?: string;
    campusId?: string;
    portal?: string;
    selfAttendance?: Record<string, SelfAttendanceCount>;
    completedAssignmentIds?: string[];
  }
): Promise<void> {
  const path = `users/${uid}/private/profile`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.email !== undefined) payload.email = clampStr(updates.email, 180);
    if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, 20);
    if (updates.dob !== undefined) payload.dob = clampStr(updates.dob, 20);
    if (updates.blood !== undefined) payload.blood = clampStr(updates.blood, 10);
    if (updates.guardian !== undefined) payload.guardian = clampStr(updates.guardian, 120);
    if (updates.guardianPhone !== undefined) payload.guardianPhone = clampStr(updates.guardianPhone, 20);
    if (updates.address !== undefined) payload.address = clampStr(updates.address, 400);
    if (updates.campusId !== undefined) payload.campusId = clampStr(updates.campusId, 30);
    if (updates.portal !== undefined) payload.portal = clampStr(updates.portal, 30);
    if (updates.selfAttendance !== undefined) payload.selfAttendance = updates.selfAttendance;
    if (updates.completedAssignmentIds !== undefined) {
      payload.completedAssignmentIds = updates.completedAssignmentIds.slice(0, 200);
    }
    await commitMutation(
      updateDoc(doc(db, 'users', uid, 'private', 'profile'), payload),
      OperationType.UPDATE,
      path
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchRegisteredUsersForAdmin(): Promise<UserProfile[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs
      .map((d) => ({ ...(d.data() as UserProfile), uid: d.id }))
      .sort((a, b) => String(a.displayName || '').localeCompare(String(b.displayName || '')));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function assignUserPortalRoleByAdmin(
  targetUid: string,
  updates: {
    role: PortalRole;
    empId?: string;
    department?: string;
    designation?: string;
    office?: string;
  }
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const payload: Record<string, unknown> = {
      role: updates.role,
      updatedAt: serverTimestamp(),
    };
    if (updates.empId !== undefined) payload.empId = clampStr(updates.empId, 30);
    if (updates.department !== undefined) payload.department = clampStr(updates.department, 120);
    if (updates.designation !== undefined) payload.designation = clampStr(updates.designation, 80);
    if (updates.office !== undefined) payload.office = clampStr(updates.office, 80);
    await commitMutation(updateDoc(doc(db, 'users', targetUid), payload), OperationType.UPDATE, path);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ── Subscriptions ────────────────────────────────────────────────────────────

export interface SnapshotSyncMeta {
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export type ListenerErrorHandler = (error: unknown, path: string) => void;

export function subscribeCampusCollection<T>(
  collectionName: string,
  onData: (items: T[]) => void,
  onMeta?: (meta: SnapshotSyncMeta) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const q = query(collection(db, collectionName), where('visibility', '==', 'campus'));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })) as T[];
      onData(list);
      onMeta?.({
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, collectionName);
      onError?.(error, collectionName);
    }
  );
}

export function subscribeOwnerOrAdminCollection<T>(
  collectionName: string,
  uid: string,
  isAdmin: boolean,
  onData: (items: T[]) => void,
  onMeta?: (meta: SnapshotSyncMeta) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const q = isAdmin
    ? collection(db, collectionName)
    : query(collection(db, collectionName), where('ownerUid', '==', uid));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })) as T[];
      onData(list);
      onMeta?.({
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, collectionName);
      onError?.(error, collectionName);
    }
  );
}

export function subscribeAttendanceRecordsForRole(
  isAcademicStaff: boolean,
  uid: string,
  onData: (items: AttendanceRecord[]) => void,
  onMeta?: (meta: SnapshotSyncMeta) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => {};
  }
  const q = isAcademicStaff
    ? collection(db, 'attendanceRecords')
    : query(collection(db, 'attendanceRecords'), where('ownerUid', '==', uid));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      })) as AttendanceRecord[];
      onData(list);
      onMeta?.({
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'attendanceRecords');
      onError?.(error, 'attendanceRecords');
    }
  );
}

export function subscribeLeaveRequestsForRole(
  portalRole: PortalRole,
  uid: string,
  isAdmin: boolean,
  onData: (items: LeaveRequest[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => {};
  }
  const isStaffManager =
    isAdmin || ['lecturer', 'warden', 'hod', 'principal'].includes(portalRole);
  const q = isStaffManager
    ? collection(db, 'leaveRequests')
    : portalRole === 'security'
      ? query(collection(db, 'leaveRequests'), where('status', '==', 'Approved'))
      : query(collection(db, 'leaveRequests'), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = (
        snapshot.docs.map((d) => ({
          ...(d.data() as Record<string, unknown>),
          id: d.id,
        })) as LeaveRequest[]
      ).sort((a, b) => String(b.appliedDate || '').localeCompare(String(a.appliedDate || '')));
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'leaveRequests');
      onError?.(error, 'leaveRequests');
    }
  );
}

export function subscribeStudentRecordsForRole(
  isStaffUser: boolean,
  uid: string,
  boundUsn: string,
  onData: (items: StudentRecord[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const cleanUsn = boundUsn.trim().toUpperCase();
  const q = isStaffUser
    ? collection(db, 'studentRecords')
    : cleanUsn
      ? query(collection(db, 'studentRecords'), where('usn', '==', cleanUsn))
      : query(collection(db, 'studentRecords'), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      })) as StudentRecord[];
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'studentRecords');
      onError?.(error, 'studentRecords');
    }
  );
}

export function subscribeAttendanceEntriesForRole(
  isStaffUser: boolean,
  boundUsn: string,
  onData: (items: AttendanceEntry[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const cleanUsn = boundUsn.trim().toUpperCase();
  if (!isStaffUser && !cleanUsn) {
    onData([]);
    return () => {};
  }
  const q = isStaffUser
    ? collection(db, 'attendanceEntries')
    : query(collection(db, 'attendanceEntries'), where('usn', '==', cleanUsn));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      })) as AttendanceEntry[];
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'attendanceEntries');
      onError?.(error, 'attendanceEntries');
    }
  );
}

export function subscribeSubjectMarksForRole(
  isStaffUser: boolean,
  boundUsn: string,
  onData: (items: SubjectMarkRecord[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const cleanUsn = boundUsn.trim().toUpperCase();
  if (!isStaffUser && !cleanUsn) {
    onData([]);
    return () => {};
  }
  const q = isStaffUser
    ? collection(db, 'subjectMarks')
    : query(collection(db, 'subjectMarks'), where('usn', '==', cleanUsn));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      })) as SubjectMarkRecord[];
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'subjectMarks');
      onError?.(error, 'subjectMarks');
    }
  );
}

export function subscribeLectureSessionsForStaff(
  isStaffUser: boolean,
  onData: (items: LectureSession[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  if (!isStaffUser) {
    onData([]);
    return () => {};
  }
  return onSnapshot(
    collection(db, 'lectureSessions'),
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      })) as LectureSession[];
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'lectureSessions');
      onError?.(error, 'lectureSessions');
    }
  );
}

export function subscribeAttendanceAlertLogsForRole(
  isStaffUser: boolean,
  boundUsn: string,
  onData: (items: AttendanceAlertLog[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const cleanUsn = boundUsn.trim().toUpperCase();
  if (!isStaffUser && !cleanUsn) {
    onData([]);
    return () => {};
  }
  const q = isStaffUser
    ? collection(db, 'attendanceAlertLogs')
    : query(collection(db, 'attendanceAlertLogs'), where('usn', '==', cleanUsn));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = (
        snapshot.docs.map((d) => ({
          ...(d.data() as Record<string, unknown>),
          id: d.id,
        })) as AttendanceAlertLog[]
      ).sort((a, b) => String(b.sentAtIso || '').localeCompare(String(a.sentAtIso || '')));
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'attendanceAlertLogs');
      onError?.(error, 'attendanceAlertLogs');
    }
  );
}

export function subscribeUserPrivateProfile(
  uid: string,
  onData: (info: UserPrivateInfo) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const path = `users/${uid}/private/profile`;
  return onSnapshot(
    doc(db, 'users', uid, 'private', 'profile'),
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as UserPrivateInfo);
      }
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.GET, path);
      onError?.(error, path);
    }
  );
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (snap.exists()) {
        onData(snap.data() as UserProfile);
      }
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.GET, path);
      onError?.(error, path);
    }
  );
}

// ── Approved Student USN Index (Safe Pre-Bind HOD Approval Verification) ─────

export async function syncApprovedUsnIndexDoc(
  uid: string,
  input: {
    usn: string;
    approved: boolean;
    branch?: string;
    semester?: string;
    section?: string;
  }
): Promise<void> {
  const cleanUsn = clampStr(input.usn, 24)
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (!cleanUsn || cleanUsn.length < 3) return;
  const ref = doc(db, 'approvedUsnIndex', cleanUsn);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerUid: uid,
        usn: cleanUsn,
        approved: Boolean(input.approved),
        branch: clampStr(input.branch || '', 60),
        semester: clampStr(input.semester || '', 10),
        section: clampStr(input.section || '', 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        approved: Boolean(input.approved),
        branch: clampStr(input.branch || '', 60),
        semester: clampStr(input.semester || '', 10),
        section: clampStr(input.section || '', 40),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    AppLogger.warn(
      'firestore.approvedUsnIndex',
      `Skipped approvedUsnIndex sync for ${cleanUsn}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function checkApprovedStudentUsn(rawUsn: string): Promise<{
  found: boolean;
  approved: boolean;
  branch?: string;
  semester?: string;
  section?: string;
  claimedByOther?: boolean;
}> {
  const cleanUsn = clampStr(rawUsn, 24)
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  if (!cleanUsn || cleanUsn.length < 3) {
    return { found: false, approved: false };
  }

  let approved = false;
  let found = false;
  let branch: string | undefined;
  let semester: string | undefined;
  let section: string | undefined;

  try {
    const idxSnap = await getDoc(doc(db, 'approvedUsnIndex', cleanUsn));
    if (idxSnap.exists()) {
      const data = idxSnap.data() as {
        approved?: boolean;
        branch?: string;
        semester?: string;
        section?: string;
      };
      found = true;
      approved = Boolean(data.approved);
      branch = data.branch;
      semester = data.semester;
      section = data.section;
    }
  } catch {
    // fallback below
  }

  // Check if already claimed by another user
  let claimedByOther = false;
  try {
    const claimSnap = await getDoc(doc(db, 'usnClaims', cleanUsn));
    if (claimSnap.exists()) {
      const ownerUid = String((claimSnap.data() as { ownerUid?: string }).ownerUid || '');
      if (ownerUid && auth.currentUser?.uid && ownerUid !== auth.currentUser.uid) {
        claimedByOther = true;
      }
    }
  } catch (err) {
    // permission-denied on get(usnClaims/{usn}) when doc exists and belongs to someone else
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      claimedByOther = true;
    }
  }

  return { found, approved, branch, semester, section, claimedByOther };
}

// ── Admin Campus Seed Helper ─────────────────────────────────────────────────

export async function seedCampusBaselineIfEmpty(uid: string): Promise<void> {
  try {
    const ttSnap = await getDocs(
      query(collection(db, 'timetableEntries'), where('visibility', '==', 'campus'))
    );
    if (ttSnap.empty) {
      const seeds = buildDefaultTimetableEntries(uid);
      for (const item of seeds) {
        await setDoc(doc(db, 'timetableEntries', item.id), {
          ownerUid: uid,
          visibility: 'campus',
          date: normalizeDate10(item.date),
          day: clampStr(item.day, 20),
          startTime: padTime5(item.startTime),
          endTime: padTime5(item.endTime),
          subject: clampStr(item.subject, 120),
          teacher: clampStr(item.teacher, 120),
          room: clampStr(item.room, 40),
          section: clampStr(item.section, 40),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const annSnap = await getDocs(
      query(collection(db, 'announcements'), where('visibility', '==', 'campus'))
    );
    if (annSnap.empty) {
      for (const ann of buildDefaultAnnouncements(uid)) {
        await setDoc(doc(db, 'announcements', ann.id), {
          ownerUid: uid,
          visibility: 'campus',
          text: clampStr(ann.text, 2000),
          author: clampStr(ann.author, 80),
          branch: clampStr(ann.branch, 60),
          section: clampStr(ann.section, 40),
          recipient: clampStr(ann.recipient, 160),
          date: normalizeDate10(ann.date),
          webhookStatus: clampStr(ann.webhookStatus, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const asgSnap = await getDocs(
      query(collection(db, 'assignments'), where('visibility', '==', 'campus'))
    );
    if (asgSnap.empty) {
      for (const asg of buildDefaultAssignments(uid)) {
        await setDoc(doc(db, 'assignments', asg.id), {
          ownerUid: uid,
          ownerType: 'hod',
          visibility: 'campus',
          title: clampStr(asg.title, 160),
          subject: clampStr(asg.subject, 120),
          section: clampStr(asg.section, 40),
          due: normalizeDate10(asg.due),
          description: clampStr(asg.description, 1000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const examSnap = await getDocs(query(collection(db, 'exams'), where('visibility', '==', 'campus')));
    if (examSnap.empty) {
      for (const ex of buildDefaultExams(uid)) {
        await setDoc(doc(db, 'exams', ex.id), {
          ownerUid: uid,
          visibility: 'campus',
          subject: clampStr(ex.subject, 120),
          examType: ex.examType,
          date: normalizeDate10(ex.date),
          start: padTime5(ex.start),
          end: padTime5(ex.end),
          room: clampStr(ex.room, 60),
          section: clampStr(ex.section, 40),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const evtSnap = await getDocs(
      query(collection(db, 'campusEvents'), where('visibility', '==', 'campus'))
    );
    if (evtSnap.empty) {
      for (const ev of buildDefaultEvents(uid)) {
        await setDoc(doc(db, 'campusEvents', ev.id), {
          ownerUid: uid,
          visibility: 'campus',
          title: clampStr(ev.title, 160),
          date: normalizeDate10(ev.date),
          eventType: ev.eventType,
          note: clampStr(ev.note, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const modSnap = await getDocs(
      query(collection(db, 'campusModules'), where('visibility', '==', 'campus'))
    );
    if (modSnap.empty) {
      for (const modName of MODULE_NAMES) {
        const def = CAMPUS_MODULES[modName];
        for (let idx = 0; idx < def.seed.length; idx++) {
          const recId = makeSafeId(`seed_mod_${idx}`);
          await setDoc(doc(db, 'campusModules', recId), {
            ownerUid: uid,
            visibility: 'campus',
            moduleName: modName,
            values: def.seed[idx].slice(0, 10),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    const cfgSnap = await getDoc(doc(db, 'campusSettings', 'main'));
    if (!cfgSnap.exists()) {
      await setDoc(doc(db, 'campusSettings', 'main'), {
        ownerUid: uid,
        visibility: 'campus',
        academicYear: '2026-27',
        semester: 'Odd Semester',
        workingDays: 'Mon – Sat (9:00 AM to 4:20 PM)',
        gpsLat: GPS_DEFAULT.lat,
        gpsLng: GPS_DEFAULT.lng,
        gpsRadius: GPS_DEFAULT.radius,
        gpsCalibrated: false,
        subjects: DEFAULT_SUBJECTS,
        faculty: DEFAULT_FACULTY,
        facilities: DEFAULT_FACILITIES,
        groupName: 'AIML-B Official Group',
        groupTarget: '+91 98450 11200',
        gmailGroupRecipients: 'aiml-b@aiet.org.in',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const stuSnap = await getDocs(collection(db, 'studentRecords'));
    if (stuSnap.empty) {
      for (const s of buildDefaultStudentRecords(uid)) {
        await setDoc(doc(db, 'studentRecords', s.id), {
          ownerUid: uid,
          usn: s.usn,
          name: s.name,
          year: s.year,
          department: s.department,
          branch: s.branch,
          section: s.section,
          semester: s.semester,
          email: s.email || '',
          phone: s.phone || '',
          parentPhone: s.parentPhone || '',
          subject: s.subject || '',
          attendancePct: s.attendancePct,
          attendedClasses: s.attendedClasses,
          totalClasses: s.totalClasses,
          ia1: s.ia1,
          ia2: s.ia2,
          ia3: s.ia3,
          labScore: s.labScore,
          status: s.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await syncApprovedUsnIndexDoc(uid, {
          usn: s.usn,
          approved: true,
          branch: s.branch,
          semester: s.semester,
          section: s.section,
        });
      }
    } else {
      // Backfill approvedUsnIndex for pre-existing studentRecords if not yet indexed
      for (const d of stuSnap.docs.slice(0, 200)) {
        const data = d.data() as { usn?: string; branch?: string; semester?: string; section?: string };
        if (data.usn) {
          const idxSnap = await getDoc(doc(db, 'approvedUsnIndex', data.usn.trim().toUpperCase()));
          if (!idxSnap.exists()) {
            await syncApprovedUsnIndexDoc(uid, {
              usn: data.usn,
              approved: true,
              branch: data.branch,
              semester: data.semester,
              section: data.section,
            });
          }
        }
      }
    }

    const roomSnap = await getDocs(
      query(collection(db, 'classroomDetails'), where('visibility', '==', 'campus'))
    );
    if (roomSnap.empty) {
      for (const r of buildDefaultClassroomDetails(uid)) {
        await setDoc(doc(db, 'classroomDetails', r.id), {
          ownerUid: uid,
          visibility: 'campus',
          roomNumber: r.roomNumber,
          buildingId: r.buildingId,
          buildingName: r.buildingName,
          floor: r.floor,
          capacity: r.capacity,
          roomType: r.roomType,
          allottedSection: r.allottedSection || '',
          facilities: r.facilities || '',
          wheelchairAccessible: r.wheelchairAccessible,
          hasElevator: r.hasElevator,
          status: r.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const subjSnap = await getDocs(
      query(collection(db, 'subjectsCatalog'), where('visibility', '==', 'campus'))
    );
    if (subjSnap.empty) {
      for (const subj of buildDefaultSubjectCatalog(uid)) {
        await setDoc(doc(db, 'subjectsCatalog', subj.id), {
          ownerUid: uid,
          visibility: 'campus',
          subjectCode: subj.subjectCode,
          subjectName: subj.subjectName,
          branch: subj.branch,
          semester: subj.semester,
          credits: subj.credits,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    AppLogger.info('firestore.seed', 'Verified shared campus Firestore collections.');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'campusSettings/main');
  }
}

// ── Domain Write Operations ──────────────────────────────────────────────────

export async function createTimetableEntryDoc(
  uid: string,
  input: Omit<TimetableEntry, 'id' | 'ownerUid' | 'visibility' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const id = makeSafeId('tt');
  const path = `timetableEntries/${id}`;
  try {
    await setDoc(doc(db, 'timetableEntries', id), {
      ownerUid: uid,
      visibility: 'campus',
      date: normalizeDate10(input.date),
      day: clampStr(input.day, 20, 'Monday'),
      startTime: padTime5(input.startTime),
      endTime: padTime5(input.endTime),
      subject: clampStr(input.subject, 120, 'Untitled Subject'),
      teacher: clampStr(input.teacher, 120, 'Faculty'),
      room: clampStr(input.room, 40, '103'),
      section: clampStr(input.section, 40, 'AIML-B'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteTimetableEntryDoc(id: string): Promise<void> {
  const path = `timetableEntries/${id}`;
  try {
    await deleteDoc(doc(db, 'timetableEntries', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createAnnouncementDoc(
  uid: string,
  input: {
    text: string;
    author: string;
    branch?: string;
    section?: string;
    recipient?: string;
    webhookStatus?: string;
  }
): Promise<void> {
  const id = makeSafeId('ann');
  const path = `announcements/${id}`;
  try {
    await setDoc(doc(db, 'announcements', id), {
      ownerUid: uid,
      visibility: 'campus',
      text: clampStr(input.text, 2000),
      author: clampStr(input.author, 80, 'Campus Staff'),
      branch: clampStr(input.branch, 60),
      section: clampStr(input.section, 40),
      recipient: clampStr(input.recipient, 160),
      date: getCurrentDateISO(),
      webhookStatus: clampStr(input.webhookStatus, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAnnouncementDoc(id: string): Promise<void> {
  const path = `announcements/${id}`;
  try {
    await deleteDoc(doc(db, 'announcements', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createAssignmentDoc(
  uid: string,
  input: {
    ownerType: 'hod' | 'student';
    visibility: 'campus' | 'private';
    title: string;
    subject?: string;
    section: string;
    due: string;
    description?: string;
  }
): Promise<void> {
  const id = makeSafeId('asg');
  const path = `assignments/${id}`;
  try {
    await commitMutation(
      setDoc(doc(db, 'assignments', id), {
        ownerUid: uid,
        ownerType: input.ownerType,
        visibility: input.visibility,
        title: clampStr(input.title, 160),
        subject: clampStr(input.subject, 120),
        section: clampStr(input.section, 40, 'AIML-B'),
        due: normalizeDate10(input.due),
        description: clampStr(input.description, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      OperationType.CREATE,
      path
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAssignmentDoc(id: string): Promise<void> {
  const path = `assignments/${id}`;
  try {
    await commitMutation(deleteDoc(doc(db, 'assignments', id)), OperationType.DELETE, path);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createExamDoc(
  uid: string,
  input: Omit<ExamSchedule, 'id' | 'ownerUid' | 'visibility' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const id = makeSafeId('exam');
  const path = `exams/${id}`;
  try {
    await setDoc(doc(db, 'exams', id), {
      ownerUid: uid,
      visibility: 'campus',
      subject: clampStr(input.subject, 120),
      examType: input.examType,
      date: normalizeDate10(input.date),
      start: padTime5(input.start),
      end: padTime5(input.end),
      room: clampStr(input.room, 60),
      section: clampStr(input.section, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteExamDoc(id: string): Promise<void> {
  const path = `exams/${id}`;
  try {
    await deleteDoc(doc(db, 'exams', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCampusEventDoc(
  uid: string,
  input: Omit<AcademicEvent, 'id' | 'ownerUid' | 'visibility' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const id = makeSafeId('evt');
  const path = `campusEvents/${id}`;
  try {
    await setDoc(doc(db, 'campusEvents', id), {
      ownerUid: uid,
      visibility: 'campus',
      title: clampStr(input.title, 160),
      date: normalizeDate10(input.date),
      eventType: input.eventType,
      note: clampStr(input.note, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCampusEventDoc(id: string): Promise<void> {
  const path = `campusEvents/${id}`;
  try {
    await deleteDoc(doc(db, 'campusEvents', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createLeaveRequestDoc(
  uid: string,
  input: {
    usn: string;
    studentName: string;
    section: string;
    leaveType: string;
    fromDate: string;
    toDate: string;
    reason: string;
  }
): Promise<void> {
  const id = makeSafeId('leave');
  const path = `leaveRequests/${id}`;
  try {
    await setDoc(doc(db, 'leaveRequests', id), {
      ownerUid: uid,
      usn: clampStr(input.usn, 20, 'STUDENT'),
      studentName: clampStr(input.studentName, 120, 'Student'),
      section: clampStr(input.section, 40, 'AIML-B'),
      leaveType: clampStr(input.leaveType, 60, 'Medical'),
      fromDate: normalizeDate10(input.fromDate),
      toDate: normalizeDate10(input.toDate),
      reason: clampStr(input.reason, 500),
      status: 'Pending',
      remark: '',
      appliedDate: getCurrentDateISO(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function decideLeaveRequestDoc(
  id: string,
  status: 'Approved' | 'Rejected',
  remark: string
): Promise<void> {
  const path = `leaveRequests/${id}`;
  try {
    await updateDoc(doc(db, 'leaveRequests', id), {
      status,
      remark: clampStr(remark, 400),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLeaveGateStatusDoc(
  id: string,
  gateStatus: 'Pending Exit' | 'Checked Out' | 'Returned',
  gateOfficerName: string
): Promise<void> {
  const path = `leaveRequests/${id}`;
  try {
    await updateDoc(doc(db, 'leaveRequests', id), {
      gateStatus,
      gateUpdatedAtIso: new Date().toISOString().slice(0, 32),
      gateOfficerName: clampStr(gateOfficerName, 120, 'Security Officer'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLeaveRequestDoc(id: string): Promise<void> {
  const path = `leaveRequests/${id}`;
  try {
    await deleteDoc(doc(db, 'leaveRequests', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createHelpTicketDoc(
  uid: string,
  input: {
    usn: string;
    studentName: string;
    section: string;
    category: string;
    subject: string;
    message: string;
  }
): Promise<void> {
  const id = makeSafeId('ticket');
  const path = `helpTickets/${id}`;
  try {
    await setDoc(doc(db, 'helpTickets', id), {
      ownerUid: uid,
      usn: clampStr(input.usn, 20, 'STUDENT'),
      studentName: clampStr(input.studentName, 120, 'Student'),
      section: clampStr(input.section, 40, 'AIML-B'),
      category: clampStr(input.category, 80, 'Academic'),
      subject: clampStr(input.subject, 160),
      message: clampStr(input.message, 1500),
      status: 'Open',
      reply: '',
      date: getCurrentDateISO(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateHelpTicketDoc(
  id: string,
  status: 'Open' | 'In progress' | 'Resolved',
  reply: string
): Promise<void> {
  const path = `helpTickets/${id}`;
  try {
    await updateDoc(doc(db, 'helpTickets', id), {
      status,
      reply: clampStr(reply, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createAttendanceRecordDoc(
  uid: string,
  input: {
    date: string;
    subject: string;
    section: string;
    presentUsns: string[];
    absentUsns: string[];
  }
): Promise<void> {
  const id = makeSafeId('att');
  const path = `attendanceRecords/${id}`;
  try {
    await setDoc(doc(db, 'attendanceRecords', id), {
      ownerUid: uid,
      visibility: 'campus',
      date: normalizeDate10(input.date),
      subject: clampStr(input.subject, 120),
      section: clampStr(input.section, 40),
      presentUsns: input.presentUsns.slice(0, 200),
      absentUsns: input.absentUsns.slice(0, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createCampusModuleRecordDoc(
  uid: string,
  moduleName: CampusModuleName,
  values: string[]
): Promise<void> {
  const id = makeSafeId('mod');
  const path = `campusModules/${id}`;
  try {
    const cleanValues = values.map((v) => clampStr(v, 240, '—') || '—').slice(0, 10);
    await setDoc(doc(db, 'campusModules', id), {
      ownerUid: uid,
      visibility: 'campus',
      moduleName,
      values: cleanValues.length > 0 ? cleanValues : ['Entry'],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCampusModuleRecordDoc(id: string): Promise<void> {
  const path = `campusModules/${id}`;
  try {
    await deleteDoc(doc(db, 'campusModules', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCampusConfigDoc(
  uid: string,
  updates: Partial<CampusConfig>
): Promise<void> {
  const path = 'campusSettings/main';
  try {
    const existing = await getDoc(doc(db, 'campusSettings', 'main'));
    if (!existing.exists()) {
      await setDoc(doc(db, 'campusSettings', 'main'), {
        ownerUid: uid,
        visibility: 'campus',
        academicYear: clampStr(updates.academicYear || '2026-27', 40),
        semester: clampStr(updates.semester || 'Odd Semester', 40),
        workingDays: clampStr(updates.workingDays || 'Mon – Sat (9:00 AM to 4:20 PM)', 80),
        gpsLat: updates.gpsLat ?? GPS_DEFAULT.lat,
        gpsLng: updates.gpsLng ?? GPS_DEFAULT.lng,
        gpsRadius: updates.gpsRadius ?? GPS_DEFAULT.radius,
        gpsCalibrated: updates.gpsCalibrated ?? false,
        subjects: (updates.subjects || DEFAULT_SUBJECTS).slice(0, 100),
        faculty: (updates.faculty || DEFAULT_FACULTY).slice(0, 200),
        facilities: (updates.facilities || DEFAULT_FACILITIES).slice(0, 100),
        groupName: clampStr(updates.groupName || 'AIML-B Official Group', 100),
        groupTarget: clampStr(updates.groupTarget || '+91 98450 11200', 240),
        gmailGroupRecipients: clampStr(updates.gmailGroupRecipients || 'aiml-b@aiet.org.in', 500),
        messagingGroups: updates.messagingGroups || {},
        routeDistances: updates.routeDistances || {},
        ...(updates.lowAttendanceAlertConfig
          ? { lowAttendanceAlertConfig: updates.lowAttendanceAlertConfig }
          : {}),
        ...(updates.attendanceSettings
          ? { attendanceSettings: updates.attendanceSettings }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (updates.academicYear !== undefined) payload.academicYear = clampStr(updates.academicYear, 40);
      if (updates.semester !== undefined) payload.semester = clampStr(updates.semester, 40);
      if (updates.workingDays !== undefined) payload.workingDays = clampStr(updates.workingDays, 80);
      if (updates.gpsLat !== undefined) payload.gpsLat = updates.gpsLat;
      if (updates.gpsLng !== undefined) payload.gpsLng = updates.gpsLng;
      if (updates.gpsRadius !== undefined) payload.gpsRadius = updates.gpsRadius;
      if (updates.gpsCalibrated !== undefined) payload.gpsCalibrated = updates.gpsCalibrated;
      if (updates.subjects !== undefined) payload.subjects = updates.subjects.slice(0, 100);
      if (updates.faculty !== undefined) payload.faculty = updates.faculty.slice(0, 200);
      if (updates.facilities !== undefined) payload.facilities = updates.facilities.slice(0, 100);
      if (updates.groupName !== undefined) payload.groupName = clampStr(updates.groupName, 100);
      if (updates.groupTarget !== undefined) payload.groupTarget = clampStr(updates.groupTarget, 240);
      if (updates.gmailGroupRecipients !== undefined) {
        payload.gmailGroupRecipients = clampStr(updates.gmailGroupRecipients, 500);
      }
      if (updates.messagingGroups !== undefined) payload.messagingGroups = updates.messagingGroups;
      if (updates.routeDistances !== undefined) payload.routeDistances = updates.routeDistances;
      if (updates.lowAttendanceAlertConfig !== undefined) {
        payload.lowAttendanceAlertConfig = {
          enabled: Boolean(updates.lowAttendanceAlertConfig.enabled),
          thresholdPct: Math.max(
            50,
            Math.min(95, Math.round(Number(updates.lowAttendanceAlertConfig.thresholdPct) || 75))
          ),
          channel: updates.lowAttendanceAlertConfig.channel || 'both',
          includeParentWhatsApp: Boolean(updates.lowAttendanceAlertConfig.includeParentWhatsApp),
          cooldownHours: Math.max(
            1,
            Math.min(168, Math.round(Number(updates.lowAttendanceAlertConfig.cooldownHours) || 24))
          ),
          messageTemplate: clampStr(updates.lowAttendanceAlertConfig.messageTemplate, 600),
        };
      }
      if (updates.attendanceSettings !== undefined) {
        payload.attendanceSettings = {
          mode: updates.attendanceSettings.mode === 'deduction' ? 'deduction' : 'standard',
          deductionPerAbsentPct: Math.max(
            0,
            Math.min(15, Number(updates.attendanceSettings.deductionPerAbsentPct) || 0)
          ),
          minThresholdPct: Math.max(
            50,
            Math.min(95, Math.round(Number(updates.attendanceSettings.minThresholdPct) || 75))
          ),
          subjectWise: Boolean(updates.attendanceSettings.subjectWise),
          updatedBy: clampStr(updates.attendanceSettings.updatedBy || 'Admin', 120),
          updatedAtIso: clampStr(
            updates.attendanceSettings.updatedAtIso || new Date().toISOString(),
            40
          ),
        };
      }
      await updateDoc(doc(db, 'campusSettings', 'main'), payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveStudentRecordDoc(
  uid: string,
  input: Omit<StudentRecord, 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const safeId = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeSafeId('stu');
  const path = `studentRecords/${safeId}`;
  try {
    const existing = await getDoc(doc(db, 'studentRecords', safeId));
    const attended = Math.max(0, Math.min(1000, Math.round(Number(input.attendedClasses) || 0)));
    const total = Math.max(attended, Math.min(1000, Math.round(Number(input.totalClasses) || 0)));
    const computedPct =
      total > 0
        ? Math.round((attended / total) * 100)
        : Math.max(0, Math.min(100, Math.round(Number(input.attendancePct) || 0)));

    const basePayload = {
      usn: clampStr(input.usn, 24, '4AL23AI000').toUpperCase(),
      name: clampStr(input.name, 120, 'Student Name'),
      year: clampStr(input.year, 20, '3rd Year'),
      department: clampStr(input.department, 120, 'Artificial Intelligence & Machine Learning'),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      section: clampStr(input.section, 40, 'AIML-B'),
      semester: clampStr(input.semester, 10, '5'),
      email: clampStr(input.email, 180),
      phone: clampStr(input.phone, 24),
      parentPhone: clampStr(input.parentPhone, 24),
      subject: clampStr(input.subject, 120),
      attendancePct: computedPct,
      attendedClasses: attended,
      totalClasses: total,
      ia1: Math.max(0, Math.min(30, Math.round(Number(input.ia1) || 0))),
      ia2: Math.max(0, Math.min(30, Math.round(Number(input.ia2) || 0))),
      ia3: Math.max(0, Math.min(30, Math.round(Number(input.ia3) || 0))),
      labScore: Math.max(0, Math.min(25, Math.round(Number(input.labScore) || 0))),
      status: input.status || 'Active',
      updatedAt: serverTimestamp(),
    };

    if (!existing.exists()) {
      await setDoc(doc(db, 'studentRecords', safeId), {
        ownerUid: uid,
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'studentRecords', safeId), basePayload);
    }
    await syncApprovedUsnIndexDoc(uid, {
      usn: basePayload.usn,
      approved: true,
      branch: basePayload.branch,
      semester: basePayload.semester,
      section: basePayload.section,
    });
    return safeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteStudentRecordDoc(id: string): Promise<void> {
  const path = `studentRecords/${id}`;
  try {
    await deleteDoc(doc(db, 'studentRecords', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveClassroomDetailDoc(
  uid: string,
  input: Omit<ClassroomDetail, 'ownerUid' | 'visibility' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const safeId = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeSafeId('room');
  const path = `classroomDetails/${safeId}`;
  try {
    const existing = await getDoc(doc(db, 'classroomDetails', safeId));
    const basePayload = {
      roomNumber: clampStr(input.roomNumber, 40, '101'),
      buildingId: clampStr(input.buildingId, 40, 'new'),
      buildingName: clampStr(input.buildingName, 80, 'New Building'),
      floor: clampStr(input.floor, 40, 'Floor 1'),
      capacity: Math.max(1, Math.min(1000, Math.round(Number(input.capacity) || 60))),
      roomType: input.roomType || 'Classroom',
      allottedSection: clampStr(input.allottedSection, 40),
      facilities: clampStr(input.facilities, 200),
      wheelchairAccessible: Boolean(input.wheelchairAccessible),
      hasElevator: Boolean(input.hasElevator),
      status: input.status || 'Available',
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(doc(db, 'classroomDetails', safeId), {
        ownerUid: uid,
        visibility: 'campus',
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'classroomDetails', safeId), basePayload);
    }
    return safeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteClassroomDetailDoc(id: string): Promise<void> {
  const path = `classroomDetails/${id}`;
  try {
    await deleteDoc(doc(db, 'classroomDetails', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveSubjectCatalogDoc(
  uid: string,
  input: {
    subjectCode: string;
    subjectName: string;
    branch: string;
    semester: string;
    credits?: number;
  }
): Promise<string> {
  const code = clampStr(input.subjectCode, 24).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (code.length < 2) {
    throw new Error('Subject code must be at least 2 alphanumeric characters.');
  }
  const safeId = `subj_${toSafeSlug(code)}_${toSafeSlug(input.branch)}_${toSafeSlug(input.semester)}`.slice(0, 100);
  const path = `subjectsCatalog/${safeId}`;
  try {
    const existing = await getDoc(doc(db, 'subjectsCatalog', safeId));
    const payload = {
      subjectCode: code,
      subjectName: clampStr(input.subjectName, 120, code),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      credits: Math.max(0, Math.min(20, Number(input.credits ?? 3) || 0)),
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(doc(db, 'subjectsCatalog', safeId), {
        ownerUid: uid,
        visibility: 'campus',
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'subjectsCatalog', safeId), payload);
    }
    return safeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSubjectCatalogDoc(id: string): Promise<void> {
  const path = `subjectsCatalog/${id}`;
  try {
    await deleteDoc(doc(db, 'subjectsCatalog', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveLectureAttendanceBatch(
  uid: string,
  lecturerName: string,
  input: {
    branch: string;
    semester: string;
    section: string;
    subjectCode: string;
    subjectName: string;
    date: string;
    period: number;
    sessionName?: string;
    startTime?: string;
    endTime?: string;
    topic?: string;
    notes?: string;
    markingMethod?: AttendanceMarkingMethod;
    entries: Array<{
      studentRecordId?: string;
      usn: string;
      studentName: string;
      status: AttendanceMarkStatus;
    }>;
  }
): Promise<{ sessionId: string; presentCount: number; absentCount: number; isUpdate: boolean }> {
  const dateStr = normalizeDate10(input.date);
  const periodNum = Math.max(1, Math.min(12, Math.round(Number(input.period) || 1)));
  const subjectCode = clampStr(input.subjectCode, 24).toUpperCase();
  const subjectName = clampStr(input.subjectName, 120);
  const branch = clampStr(input.branch, 60, 'AI/ML');
  const semester = clampStr(input.semester, 10, '5');
  const section = clampStr(input.section, 40, 'AIML-B');
  const safeLecturerName = clampStr(lecturerName, 120, 'Faculty');
  const submittedAtIso = new Date().toISOString().slice(0, 32);
  const markingMethod: AttendanceMarkingMethod = input.markingMethod || 'manual';

  const sessionId = `${toSafeSlug(branch)}_${toSafeSlug(semester)}_${toSafeSlug(section)}_${toSafeSlug(subjectCode)}_${dateStr}_P${periodNum}`.slice(0, 120);
  const sessionRef = doc(db, 'lectureSessions', sessionId);
  const sessionPath = `lectureSessions/${sessionId}`;

  try {
    const existingSession = await getDoc(sessionRef);
    const presentUsns: string[] = [];
    const absentUsns: string[] = [];
    for (const row of input.entries) {
      const cleanUsn = clampStr(row.usn, 24).toUpperCase();
      if (!cleanUsn) continue;
      if (row.status === 'P') presentUsns.push(cleanUsn);
      else absentUsns.push(cleanUsn);
    }

    const batch = writeBatch(db);
    const sessionOptional: Record<string, unknown> = {
      sessionName: clampStr(input.sessionName || `Period ${periodNum} Lecture`, 80),
      startTime: clampStr(input.startTime || '', 10),
      endTime: clampStr(input.endTime || '', 10),
      topic: clampStr(input.topic || '', 200),
      notes: clampStr(input.notes || '', 400),
      markingMethod,
    };

    if (!existingSession.exists()) {
      batch.set(sessionRef, {
        ownerUid: uid,
        branch,
        semester,
        section,
        subjectCode,
        subjectName,
        date: dateStr,
        period: periodNum,
        lecturerName: safeLecturerName,
        presentCount: presentUsns.length,
        absentCount: absentUsns.length,
        submittedAtIso,
        ...sessionOptional,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(sessionRef, {
        lecturerName: safeLecturerName,
        presentCount: presentUsns.length,
        absentCount: absentUsns.length,
        submittedAtIso,
        ...sessionOptional,
        updatedAt: serverTimestamp(),
      });
    }

    for (const row of input.entries) {
      const cleanUsn = clampStr(row.usn, 24).toUpperCase();
      if (!cleanUsn) continue;
      const entryId = `${dateStr}_P${periodNum}_${toSafeSlug(subjectCode)}_${toSafeSlug(cleanUsn)}`.slice(0, 120);
      const entryRef = doc(db, 'attendanceEntries', entryId);
      const existingEntry = await getDoc(entryRef);

      if (!existingEntry.exists()) {
        batch.set(entryRef, {
          ownerUid: uid,
          usn: cleanUsn,
          studentName: clampStr(row.studentName, 120, cleanUsn),
          branch,
          semester,
          section,
          subjectCode,
          subjectName,
          date: dateStr,
          period: periodNum,
          status: row.status,
          lecturerId: uid,
          lecturerName: safeLecturerName,
          submittedAtIso,
          sessionName: sessionOptional.sessionName,
          markingMethod,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(entryRef, {
          studentName: clampStr(row.studentName, 120, cleanUsn),
          branch,
          semester,
          section,
          subjectName,
          status: row.status,
          lecturerId: uid,
          lecturerName: safeLecturerName,
          submittedAtIso,
          sessionName: sessionOptional.sessionName,
          markingMethod,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const legacyAttId = `att_${sessionId}`.slice(0, 120);
    const legacyRef = doc(db, 'attendanceRecords', legacyAttId);
    const existingLegacy = await getDoc(legacyRef);
    if (!existingLegacy.exists()) {
      batch.set(legacyRef, {
        ownerUid: uid,
        visibility: 'campus',
        date: dateStr,
        subject: `${subjectName} (${subjectCode} · P${periodNum})`.slice(0, 120),
        section,
        presentUsns: presentUsns.slice(0, 200),
        absentUsns: absentUsns.slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(legacyRef, {
        presentUsns: presentUsns.slice(0, 200),
        absentUsns: absentUsns.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    return {
      sessionId,
      presentCount: presentUsns.length,
      absentCount: absentUsns.length,
      isUpdate: existingSession.exists(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sessionPath);
  }
}

export async function saveSubjectMarkDoc(
  uid: string,
  lecturerName: string,
  input: Omit<
    SubjectMarkRecord,
    'id' | 'ownerUid' | 'totalMarks' | 'maxMarks' | 'percentage' | 'lecturerId' | 'lecturerName' | 'createdAt' | 'updatedAt'
  >
): Promise<string> {
  const cleanUsn = clampStr(input.usn, 24).toUpperCase();
  const subjectCode = clampStr(input.subjectCode, 24).toUpperCase();
  const markId = `${toSafeSlug(subjectCode)}_${toSafeSlug(cleanUsn)}`.slice(0, 120);
  const path = `subjectMarks/${markId}`;

  const clampNum = (v: unknown, max: number) => Math.max(0, Math.min(max, Number(v) || 0));
  const maxIa1 = Math.max(1, clampNum(input.maxIa1 ?? 30, 200));
  const maxIa2 = Math.max(1, clampNum(input.maxIa2 ?? 30, 200));
  const maxIa3 = Math.max(1, clampNum(input.maxIa3 ?? 30, 200));
  const maxAssignment = Math.max(1, clampNum(input.maxAssignment ?? 10, 200));
  const maxPractical = Math.max(1, clampNum(input.maxPractical ?? 25, 200));
  const maxModel = Math.max(1, clampNum(input.maxModel ?? 100, 200));
  const maxOther = clampNum(input.maxOther ?? 0, 200);

  const ia1 = clampNum(input.ia1, maxIa1);
  const ia2 = clampNum(input.ia2, maxIa2);
  const ia3 = clampNum(input.ia3, maxIa3);
  const assignmentMarks = clampNum(input.assignmentMarks, maxAssignment);
  const practicalMarks = clampNum(input.practicalMarks, maxPractical);
  const modelMarks = clampNum(input.modelMarks, maxModel);
  const otherMarks = maxOther > 0 ? clampNum(input.otherMarks, maxOther) : 0;

  const totalMarks = ia1 + ia2 + ia3 + assignmentMarks + practicalMarks + modelMarks + otherMarks;
  const maxMarks = Math.max(
    1,
    maxIa1 + maxIa2 + maxIa3 + maxAssignment + maxPractical + maxModel + maxOther
  );
  const percentage = Math.round((totalMarks / maxMarks) * 1000) / 10;

  try {
    const existing = await getDoc(doc(db, 'subjectMarks', markId));
    const commonPayload = {
      studentName: clampStr(input.studentName, 120, cleanUsn),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      section: clampStr(input.section, 40, 'AIML-B'),
      subjectName: clampStr(input.subjectName, 120, subjectCode),
      ia1,
      ia2,
      ia3,
      assignmentMarks,
      practicalMarks,
      modelMarks,
      otherLabel: clampStr(input.otherLabel || 'Other Assessment', 60),
      otherMarks,
      maxIa1,
      maxIa2,
      maxIa3,
      maxAssignment,
      maxPractical,
      maxModel,
      maxOther,
      totalMarks,
      maxMarks,
      percentage,
      examDetails: clampStr(input.examDetails || '', 240),
      lecturerId: uid,
      lecturerName: clampStr(lecturerName, 120, 'Faculty'),
      updatedAt: serverTimestamp(),
    };

    if (!existing.exists()) {
      await setDoc(doc(db, 'subjectMarks', markId), {
        ownerUid: uid,
        usn: cleanUsn,
        subjectCode,
        ...commonPayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'subjectMarks', markId), commonPayload);
    }
    return markId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createAttendanceAlertLogDoc(
  uid: string,
  input: Omit<AttendanceAlertLog, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('alert');
  const path = `attendanceAlertLogs/${id}`;
  try {
    await setDoc(doc(db, 'attendanceAlertLogs', id), {
      ownerUid: uid,
      usn: clampStr(input.usn, 24).toUpperCase(),
      studentName: clampStr(input.studentName, 120, 'Student'),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      section: clampStr(input.section, 40, 'AIML-B'),
      attendancePct: Math.max(0, Math.min(100, Number(input.attendancePct) || 0)),
      thresholdPct: Math.max(1, Math.min(100, Number(input.thresholdPct) || 75)),
      attendedClasses: Math.max(0, Math.min(10000, Math.round(Number(input.attendedClasses) || 0))),
      totalClasses: Math.max(0, Math.min(10000, Math.round(Number(input.totalClasses) || 0))),
      channel: input.channel || 'both',
      recipientEmail: clampStr(input.recipientEmail || '', 180),
      recipientPhone: clampStr(input.recipientPhone || '', 40),
      emailStatus: clampStr(input.emailStatus || 'Skipped', 240),
      whatsappStatus: clampStr(input.whatsappStatus || 'Skipped', 240),
      status: input.status || 'sent',
      triggerMode: input.triggerMode || 'manual',
      triggeredByName: clampStr(input.triggeredByName || 'HOD', 120),
      messagePreview: clampStr(input.messagePreview || 'Attendance warning alert', 1000),
      sentDate: normalizeDate10(input.sentDate),
      sentAtIso: clampStr(input.sentAtIso || new Date().toISOString(), 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveErrorLogToFirestore(entry: DiagnosticEntry): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const logId = makeSafeId('err');
  await setDoc(doc(db, 'errorLogs', logId), {
    ownerUid: user.uid,
    level: entry.level,
    source: clampStr(entry.source, 80, 'app'),
    message: clampStr(entry.message, 1200, 'Logged event'),
    operationType: clampStr(entry.operationType, 30),
    path: clampStr(entry.path, 200),
    stack: clampStr(entry.stack, 2000),
    createdAt: serverTimestamp(),
  });
}

// ── Face Recognition Biometrics & Self-Attendance ────────────────────────────

export async function saveFaceProfileDoc(
  uid: string,
  input: {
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
  }
): Promise<string> {
  const cleanUsn = clampStr(input.usn, 24).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanUsn) {
    throw new Error('Valid USN is required for face enrollment.');
  }
  const path = `faceProfiles/${cleanUsn}`;
  const safeDescriptor = input.descriptor
    .slice(0, 256)
    .map((n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : 0));
  if (safeDescriptor.length < 16) {
    throw new Error('Face descriptor sample could not be extracted.');
  }
  try {
    const existing = await getDoc(doc(db, 'faceProfiles', cleanUsn));
    const payload: Record<string, unknown> = {
      studentName: clampStr(input.studentName, 120, cleanUsn),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      section: clampStr(input.section, 40, 'AIML-B'),
      descriptor: safeDescriptor,
      sampleCount: Math.max(1, Math.min(20, Math.round(input.sampleCount || 1))),
      enrolledByRole: input.enrolledByRole,
      ...(input.consentAccepted !== undefined ? { consentAccepted: Boolean(input.consentAccepted) } : {}),
      ...(input.consentAtIso ? { consentAtIso: clampStr(input.consentAtIso, 40) } : {}),
      ...(input.role ? { role: clampStr(input.role, 30) } : {}),
      ...(input.campusId ? { campusId: clampStr(input.campusId, 30) } : {}),
      updatedAt: serverTimestamp(),
    };
    if (input.previewDataUrl) {
      payload.previewDataUrl = clampStr(input.previewDataUrl, 240000);
    }
    if (!existing.exists()) {
      await setDoc(doc(db, 'faceProfiles', cleanUsn), {
        ownerUid: uid,
        usn: cleanUsn,
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'faceProfiles', cleanUsn), payload);
    }
    return cleanUsn;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeFaceProfilesForRole(
  isStaffUser: boolean,
  boundUsn: string,
  onData: (items: FaceProfile[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const cleanUsn = boundUsn.trim().toUpperCase();
  if (!isStaffUser && !cleanUsn) {
    onData([]);
    return () => {};
  }
  const q = isStaffUser
    ? collection(db, 'faceProfiles')
    : query(collection(db, 'faceProfiles'), where('usn', '==', cleanUsn));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Record<string, unknown>),
        id: d.id,
      })) as FaceProfile[];
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'faceProfiles');
      onError?.(error, 'faceProfiles');
    }
  );
}

export async function recordStudentSelfFaceAttendance(
  uid: string,
  input: {
    usn: string;
    studentName: string;
    branch: string;
    semester: string;
    section: string;
    subjectCode: string;
    subjectName: string;
    date: string;
    period: number;
    sessionName?: string;
  }
): Promise<{ alreadyMarked: boolean; entryId: string; submittedAtIso: string }> {
  const cleanUsn = clampStr(input.usn, 24).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const subjectCode = clampStr(input.subjectCode, 24).toUpperCase();
  const dateStr = normalizeDate10(input.date);
  const periodNum = Math.max(1, Math.min(12, Math.round(Number(input.period) || 1)));
  const entryId = `${dateStr}_P${periodNum}_${toSafeSlug(subjectCode)}_${toSafeSlug(cleanUsn)}`.slice(0, 120);
  const path = `attendanceEntries/${entryId}`;

  try {
    const existing = await getDoc(doc(db, 'attendanceEntries', entryId));
    if (existing.exists()) {
      const prev = existing.data() as AttendanceEntry;
      return {
        alreadyMarked: true,
        entryId,
        submittedAtIso: prev.submittedAtIso || new Date().toISOString(),
      };
    }

    const submittedAtIso = new Date().toISOString().slice(0, 32);
    await setDoc(doc(db, 'attendanceEntries', entryId), {
      ownerUid: uid,
      usn: cleanUsn,
      studentName: clampStr(input.studentName, 120, cleanUsn),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      section: clampStr(input.section, 40, 'AIML-B'),
      subjectCode,
      subjectName: clampStr(input.subjectName, 120, subjectCode),
      date: dateStr,
      period: periodNum,
      status: 'P',
      lecturerId: uid,
      lecturerName: 'Face Biometric Verification',
      submittedAtIso,
      sessionName: clampStr(input.sessionName || `Period ${periodNum} Biometric`, 80),
      markingMethod: 'face-student',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { alreadyMarked: false, entryId, submittedAtIso };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ── Historical Attendance Correction Audit Logs & Policy ─────────────────────

export async function createAttendanceAuditLogDoc(
  uid: string,
  input: Omit<AttendanceAuditLog, 'id' | 'ownerUid' | 'createdAt'>
): Promise<string> {
  const id = makeSafeId('audit');
  const path = `attendanceAuditLogs/${id}`;
  try {
    await setDoc(doc(db, 'attendanceAuditLogs', id), {
      ownerUid: uid,
      usn: clampStr(input.usn, 24).toUpperCase(),
      studentName: clampStr(input.studentName, 120, 'Student'),
      subjectCode: clampStr(input.subjectCode, 24).toUpperCase(),
      date: normalizeDate10(input.date),
      period: Math.max(0, Math.min(12, Math.round(Number(input.period) || 0))),
      previousStatus: clampStr(input.previousStatus, 20),
      newStatus: clampStr(input.newStatus, 20),
      updatedBy: clampStr(input.updatedBy, 120, 'Staff'),
      updatedAtIso: clampStr(input.updatedAtIso || new Date().toISOString(), 40),
      reason: clampStr(input.reason, 400),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeAttendanceAuditLogsForStaff(
  isStaffUser: boolean,
  onData: (items: AttendanceAuditLog[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  if (!isStaffUser) {
    onData([]);
    return () => {};
  }
  return onSnapshot(
    collection(db, 'attendanceAuditLogs'),
    (snapshot) => {
      const list = (
        snapshot.docs.map((d) => ({
          ...(d.data() as Record<string, unknown>),
          id: d.id,
        })) as AttendanceAuditLog[]
      ).sort((a, b) => String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || '')));
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'attendanceAuditLogs');
      onError?.(error, 'attendanceAuditLogs');
    }
  );
}

export async function saveAttendancePolicySettingsDoc(
  uid: string,
  staffName: string,
  previousSettings: AttendancePolicySettings | undefined,
  nextSettings: AttendancePolicySettings
): Promise<void> {
  await saveCampusConfigDoc(uid, { attendanceSettings: nextSettings });
  await createAttendanceAuditLogDoc(uid, {
    usn: 'POLICY',
    studentName: 'Campus Attendance Policy',
    subjectCode: 'POLICY',
    date: getCurrentDateISO(),
    period: 0,
    previousStatus: `${previousSettings?.mode || 'standard'}:${previousSettings?.minThresholdPct ?? 75}%`,
    newStatus: `${nextSettings.mode}:${nextSettings.minThresholdPct}%`,
    updatedBy: staffName,
    updatedAtIso: new Date().toISOString(),
    reason: `Updated policy mode=${nextSettings.mode}, deduction=${nextSettings.deductionPerAbsentPct}%, threshold=${nextSettings.minThresholdPct}%`,
  });
}

// ── HOD Registration Configs & Student Registrations ─────────────────────────

export async function saveRegistrationConfigDoc(
  uid: string,
  input: Omit<RegistrationConfig, 'ownerUid' | 'visibility' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const safeId =
    input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeSafeId('regcfg');
  const path = `registrationConfigs/${safeId}`;
  try {
    const existing = await getDoc(doc(db, 'registrationConfigs', safeId));
    const cleanRules: UsnRangeGroupRule[] = (input.usnGroupRules || [])
      .slice(0, 20)
      .map((r) => ({
        startSuffix: clampStr(r.startSuffix, 16).toUpperCase(),
        endSuffix: clampStr(r.endSuffix, 16).toUpperCase(),
        groupName: clampStr(r.groupName, 40, 'Group A'),
      }));

    const payload = {
      title: clampStr(input.title, 120, 'Batch Registration'),
      academicYear: clampStr(input.academicYear, 30, '2026-27'),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      section: clampStr(input.section, 40, 'AIML-B'),
      groupName: clampStr(input.groupName, 60, 'Group A'),
      startUsn: clampStr(input.startUsn, 24, '4AL23AI001').toUpperCase(),
      endUsn: clampStr(input.endUsn, 24, '4AL23AI060').toUpperCase(),
      maxStudents: Math.max(1, Math.min(2000, Math.round(Number(input.maxStudents) || 60))),
      openDate: normalizeDate10(input.openDate),
      closeDate: normalizeDate10(input.closeDate),
      active: Boolean(input.active),
      usnGroupRules: cleanRules,
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(doc(db, 'registrationConfigs', safeId), {
        ownerUid: uid,
        visibility: 'campus',
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'registrationConfigs', safeId), payload);
    }
    return safeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteRegistrationConfigDoc(id: string): Promise<void> {
  const path = `registrationConfigs/${id}`;
  try {
    await deleteDoc(doc(db, 'registrationConfigs', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeRegistrationConfigs(
  onData: (items: RegistrationConfig[]) => void
): Unsubscribe {
  return subscribeCampusCollection<RegistrationConfig>('registrationConfigs', onData);
}

export async function submitStudentRegistrationDoc(
  uid: string,
  input: {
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
  }
): Promise<string> {
  const cleanUsn = clampStr(input.usn, 24).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const regId = `reg_${toSafeSlug(input.configId)}_${toSafeSlug(cleanUsn)}`.slice(0, 120);
  const path = `studentRegistrations/${regId}`;
  try {
    await setDoc(doc(db, 'studentRegistrations', regId), {
      ownerUid: uid,
      configId: clampStr(input.configId, 128),
      usn: cleanUsn,
      studentName: clampStr(input.studentName, 120, cleanUsn),
      email: clampStr(input.email, 180),
      phone: clampStr(input.phone, 24),
      parentPhone: clampStr(input.parentPhone || '', 24),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      section: clampStr(input.section, 40, 'AIML-B'),
      groupName: clampStr(input.groupName, 60, 'Group A'),
      academicYear: clampStr(input.academicYear, 30, '2026-27'),
      status: 'Pending',
      remark: '',
      submittedAtIso: new Date().toISOString().slice(0, 32),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return regId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStudentRegistrationDecisionDoc(
  uid: string,
  reg: StudentRegistrationRecord,
  updates: {
    status: 'Pending' | 'Approved' | 'Rejected';
    remark?: string;
    groupName?: string;
    section?: string;
  },
  syncToStudentRoster: boolean
): Promise<void> {
  const path = `studentRegistrations/${reg.id}`;
  const nextGroup = clampStr(updates.groupName ?? reg.groupName, 60);
  const nextSection = clampStr(updates.section ?? reg.section, 40);
  try {
    await updateDoc(doc(db, 'studentRegistrations', reg.id), {
      status: updates.status,
      remark: clampStr(updates.remark ?? reg.remark ?? '', 300),
      groupName: nextGroup,
      section: nextSection,
      branch: reg.branch,
      semester: reg.semester,
      updatedAt: serverTimestamp(),
    });

    if (updates.status === 'Approved') {
      await syncApprovedUsnIndexDoc(uid, {
        usn: reg.usn,
        approved: true,
        branch: reg.branch,
        semester: reg.semester,
        section: nextSection,
      });
    }

    if (syncToStudentRoster && updates.status === 'Approved') {
      const stuId = `stu_${toSafeSlug(reg.usn)}`.slice(0, 120);
      await saveStudentRecordDoc(uid, {
        id: stuId,
        usn: reg.usn,
        name: reg.studentName,
        year: `${Math.ceil(Number(reg.semester || 5) / 2)} Year`,
        department: reg.branch,
        branch: reg.branch,
        section: nextSection,
        semester: reg.semester,
        email: reg.email,
        phone: reg.phone,
        parentPhone: reg.parentPhone || '',
        subject: nextGroup,
        attendancePct: 100,
        attendedClasses: 0,
        totalClasses: 0,
        ia1: 0,
        ia2: 0,
        ia3: 0,
        labScore: 0,
        status: 'Active',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeStudentRegistrationsForRole(
  isStaffUser: boolean,
  uid: string,
  boundUsn: string,
  onData: (items: StudentRegistrationRecord[]) => void,
  onError?: ListenerErrorHandler
): Unsubscribe {
  const cleanUsn = boundUsn.trim().toUpperCase();
  const q = isStaffUser
    ? collection(db, 'studentRegistrations')
    : cleanUsn
      ? query(collection(db, 'studentRegistrations'), where('usn', '==', cleanUsn))
      : query(collection(db, 'studentRegistrations'), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = (
        snapshot.docs.map((d) => ({
          ...(d.data() as Record<string, unknown>),
          id: d.id,
        })) as StudentRegistrationRecord[]
      ).sort((a, b) =>
        String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || ''))
      );
      onData(list);
    },
    (error) => {
      logFirestoreListenerError(error, OperationType.LIST, 'studentRegistrations');
      onError?.(error, 'studentRegistrations');
    }
  );
}

// ── HOD Weekly Timetable Matrix ──────────────────────────────────────────────

export async function saveWeeklyTimetableDoc(
  uid: string,
  staffName: string,
  input: Omit<WeeklyTimetableRecord, 'ownerUid' | 'visibility' | 'updatedByName' | 'createdAt' | 'updatedAt'>,
  syncToDailyFeed: boolean
): Promise<string> {
  const safeId =
    input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeSafeId('wtt');
  const path = `weeklyTimetables/${safeId}`;
  const cleanSlots: WeeklyTimetableSlot[] = (input.slots || []).slice(0, 80).map((s) => ({
    day: s.day,
    period: Math.max(1, Math.min(10, Math.round(Number(s.period) || 1))),
    startTime: padTime5(s.startTime),
    endTime: padTime5(s.endTime),
    subject: clampStr(s.subject, 120),
    teacher: clampStr(s.teacher, 120),
    room: clampStr(s.room, 40),
    isBreak: Boolean(s.isBreak),
  }));

  try {
    const existing = await getDoc(doc(db, 'weeklyTimetables', safeId));
    const payload = {
      title: clampStr(input.title, 120, 'Weekly Timetable'),
      academicYear: clampStr(input.academicYear, 30, '2026-27'),
      branch: clampStr(input.branch, 60, 'AI/ML'),
      semester: clampStr(input.semester, 10, '5'),
      section: clampStr(input.section, 40, 'AIML-B'),
      groupName: clampStr(input.groupName || '', 60),
      slots: cleanSlots,
      updatedByName: clampStr(staffName, 120, 'HOD'),
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(doc(db, 'weeklyTimetables', safeId), {
        ownerUid: uid,
        visibility: 'campus',
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'weeklyTimetables', safeId), payload);
    }

    if (syncToDailyFeed) {
      const todayIso = getCurrentDateISO();
      const batch = writeBatch(db);
      for (const slot of cleanSlots) {
        if (slot.isBreak || !slot.subject.trim()) continue;
        const ttId = `w_${toSafeSlug(safeId)}_${toSafeSlug(slot.day)}_P${slot.period}`.slice(0, 120);
        const ttRef = doc(db, 'timetableEntries', ttId);
        const prevTt = await getDoc(ttRef);
        const fields = {
          date: todayIso,
          day: slot.day,
          startTime: slot.startTime,
          endTime: slot.endTime,
          subject: clampStr(slot.subject, 120),
          teacher: clampStr(slot.teacher || 'Faculty', 120),
          room: clampStr(slot.room || '103', 40),
          section: clampStr(input.section, 40),
          updatedAt: serverTimestamp(),
        };
        if (!prevTt.exists()) {
          batch.set(ttRef, {
            ownerUid: uid,
            visibility: 'campus',
            ...fields,
            createdAt: serverTimestamp(),
          });
        } else {
          batch.update(ttRef, fields);
        }
      }
      await batch.commit();
    }

    return safeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteWeeklyTimetableDoc(id: string): Promise<void> {
  const path = `weeklyTimetables/${id}`;
  try {
    await deleteDoc(doc(db, 'weeklyTimetables', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeWeeklyTimetables(
  onData: (items: WeeklyTimetableRecord[]) => void
): Unsubscribe {
  return subscribeCampusCollection<WeeklyTimetableRecord>('weeklyTimetables', onData);
}
