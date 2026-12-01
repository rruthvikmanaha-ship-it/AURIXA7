import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  LogOut,
  QrCode,
  UserCheck,
  X,
} from 'lucide-react';
import {
  auth,
  authenticatedFetch,
  authPersistenceReady,
  authorizeGmailAccess,
  configureAuthPersistence,
  getGmailAccessToken,
  googleProvider,
  setGmailAccessToken,
  subscribeIdTokenLifecycle,
  testConnection,
} from './lib/firebase';
import { AppLogger } from './lib/logger';
import {
  BUILDINGS,
  buildDefaultAnnouncements,
  buildDefaultAssignments,
  buildDefaultClassroomDetails,
  buildDefaultEvents,
  buildDefaultExams,
  buildDefaultSubjectCatalog,
  buildDefaultTimetableEntries,
  mapDbRoleToUiPortal,
  NAV_BY_PORTAL,
  PORTAL_LABELS,
  UI_PORTALS,
} from './data/campusData';
import {
  ensureUserDocuments,
  isBootstrappedAdminEmail,
  saveErrorLogToFirestore,
  seedCampusBaselineIfEmpty,
  subscribeAttendanceAlertLogsForRole,
  subscribeAttendanceAuditLogsForStaff,
  subscribeAttendanceEntriesForRole,
  subscribeCampusCollection,
  subscribeFaceProfilesForRole,
  subscribeLectureSessionsForStaff,
  subscribeOwnerOrAdminCollection,
  subscribeRegistrationConfigs,
  subscribeStudentRecordsForRole,
  subscribeStudentRegistrationsForRole,
  subscribeSubjectMarksForRole,
  subscribeUserPrivateProfile,
  subscribeUserProfile,
  subscribeWeeklyTimetables,
  updateUserProfileDoc,
} from './services/firestoreService';
import type {
  AcademicEvent,
  Announcement,
  AssignmentItem,
  AttendanceAlertLog,
  AttendanceAuditLog,
  AttendanceEntry,
  AttendanceRecord,
  CampusConfig,
  CampusModuleRecord,
  ClassroomDetail,
  ExamSchedule,
  FaceProfile,
  HelpTicket,
  LeaveRequest,
  LectureSession,
  RegistrationConfig,
  SavedLoginEntry,
  StudentRecord,
  StudentRegistrationRecord,
  SubjectCatalogItem,
  SubjectMarkRecord,
  TimetableEntry,
  ToastMessage,
  UiPortal,
  UserPrivateInfo,
  UserProfile,
  WeeklyTimetableRecord,
} from './types/campus';
import { CampusMap } from './components/CampusMap';
import { ConfirmModal, type PromptModalState } from './components/ConfirmModal';
import { DirectionsPanel } from './components/DirectionsPanel';
import { PortalOnboardingGate } from './components/PortalOnboardingGate';
import { PortalWorkspace } from './components/PortalWorkspace';
import { QrScannerModal } from './components/QrScannerModal';
import { ToastHost } from './components/ToastHost';
import {
  UniversalAuthPanel,
  type CentralLoginSuccessPayload,
} from './components/UniversalAuthPanel';
import {
  resolveQrCampusPayload,
  type QrBreadcrumbStep,
  type ResolvedQrDestination,
} from './lib/qrCampusResolver';

function formatQrScanClock(): string {
  return new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function buildQrAnchorStep(originId: string): QrBreadcrumbStep {
  if (originId === 'gate') {
    return {
      id: `qr-anchor-gate-${Date.now()}`,
      buildingId: 'gate',
      buildingName: 'Main Gate',
      buildingCode: 'GATE',
      roomKey: null,
      roomLabel: null,
      floorIndex: null,
      targetView: 'map',
      scannedAt: formatQrScanClock(),
      isOriginAnchor: true,
    };
  }
  const originBuilding = BUILDINGS.find((b) => b.id === originId) || BUILDINGS[0];
  return {
    id: `qr-anchor-${originBuilding.id}-${Date.now()}`,
    buildingId: originBuilding.id,
    buildingName: originBuilding.name,
    buildingCode: originBuilding.code,
    roomKey: null,
    roomLabel: null,
    floorIndex: null,
    targetView: 'map',
    scannedAt: formatQrScanClock(),
    isOriginAnchor: true,
  };
}

function buildInitialQrTrail(): { steps: QrBreadcrumbStep[]; index: number } {
  if (typeof window === 'undefined' || !window.location.search) {
    return { steps: [], index: -1 };
  }
  const params = new URLSearchParams(window.location.search);
  const hasQrParams = Boolean(params.get('to') || params.get('room') || params.get('building'));
  if (!hasQrParams) {
    return { steps: [], index: -1 };
  }
  const resolved = resolveQrCampusPayload(
    window.location.search,
    buildDefaultClassroomDetails(),
    buildDefaultTimetableEntries()
  );
  if (!resolved) {
    return { steps: [], index: -1 };
  }
  const paramFrom = params.get('from');
  const originKey =
    paramFrom && (paramFrom === 'gate' || BUILDINGS.some((b) => b.id === paramFrom))
      ? paramFrom
      : 'gate';
  const anchor = buildQrAnchorStep(originKey);
  const firstStop: QrBreadcrumbStep = {
    id: `qr-step-init-${resolved.building.id}-${Date.now()}`,
    buildingId: resolved.building.id,
    buildingName: resolved.building.name,
    buildingCode: resolved.building.code,
    roomKey: resolved.roomKey,
    roomLabel: resolved.roomLabel,
    floorIndex: resolved.floorIndex,
    targetView: params.get('action') === 'timetable' ? 'timetable' : resolved.preferredAction,
    scannedAt: formatQrScanClock(),
  };
  return { steps: [anchor, firstStop], index: 1 };
}

const SAVED_LOGINS_KEY = 'alvas_saved_logins_v1';
const LOGIN_PREFS_KEY = 'alvas_login_prefs_v1';

interface LoginPrefs {
  portal: UiPortal;
  campusId: string;
  saveLogin: boolean;
}

function isValidPortal(value: unknown): value is UiPortal {
  return (
    value === 'student' ||
    value === 'lecturer' ||
    value === 'warden' ||
    value === 'security' ||
    value === 'hod' ||
    value === 'principal' ||
    value === 'admin'
  );
}

function loadSavedLogins(): SavedLoginEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_LOGINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedLoginEntry =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.email === 'string' &&
          typeof item.displayName === 'string' &&
          isValidPortal(item.portal)
      )
      .slice(0, 6);
  } catch {
    return [];
  }
}

function persistSavedLogins(entries: SavedLoginEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SAVED_LOGINS_KEY, JSON.stringify(entries.slice(0, 6)));
  } catch {
    // ignore storage quota failures
  }
}

function loadLoginPrefs(): LoginPrefs {
  if (typeof window === 'undefined') {
    return { portal: 'student', campusId: '', saveLogin: true };
  }
  try {
    const raw = window.localStorage.getItem(LOGIN_PREFS_KEY);
    if (!raw) return { portal: 'student', campusId: '', saveLogin: true };
    const parsed = JSON.parse(raw) as Partial<LoginPrefs>;
    return {
      portal: isValidPortal(parsed.portal) ? parsed.portal : 'student',
      campusId: typeof parsed.campusId === 'string' ? parsed.campusId : '',
      saveLogin: typeof parsed.saveLogin === 'boolean' ? parsed.saveLogin : true,
    };
  } catch {
    return { portal: 'student', campusId: '', saveLogin: true };
  }
}

function persistLoginPrefs(prefs: LoginPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOGIN_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage failures
  }
}



interface SearchHit {
  buildingId: string;
  buildingName: string;
  label: string;
}

export default function App() {
  const initialPrefs = useMemo(() => loadLoginPrefs(), []);

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Login portal selection & Save Login state
  const [loginPortal, setLoginPortal] = useState<UiPortal>(initialPrefs.portal);
  const [loginCampusId, setLoginCampusId] = useState<string>(initialPrefs.campusId);
  const [saveLoginChecked, setSaveLoginChecked] = useState<boolean>(initialPrefs.saveLogin);
  const [savedLogins, setSavedLogins] = useState<SavedLoginEntry[]>(() => loadSavedLogins());
  const pendingLoginContextRef = useRef<{
    portal: UiPortal;
    campusId: string;
    saveLogin: boolean;
  } | null>(null);

  const [firestoreStatus, setFirestoreStatus] = useState('Campus Sync Active');
  const [supabaseConfigured, setSupabaseConfigured] = useState(false);
  const [gmailConnected, setGmailConnected] = useState<boolean>(() => Boolean(getGmailAccessToken()));

  // Central Multi-Portal Auth + Onboarding + PIN/Face Session State
  const [centralSessionUser, setCentralSessionUser] = useState<
    CentralLoginSuccessPayload['user'] | null
  >(null);
  const [centralSessionToken, setCentralSessionToken] = useState<string | null>(null);
  const [centralPortalData, setCentralPortalData] = useState<Record<string, unknown> | null>(null);
  const [authMethodLabel, setAuthMethodLabel] = useState<'google' | 'pin' | 'face'>('google');
  const [hasPinConfigured, setHasPinConfigured] = useState(false);
  const [hasFaceConfigured, setHasFaceConfigured] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [onboardingInitialStep, setOnboardingInitialStep] = useState<'register' | 'security-setup'>(
    'register'
  );
  const [pendingStaffReg, setPendingStaffReg] = useState<{
    portal: UiPortal;
    campusId: string;
    status: string;
  } | null>(null);
  const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [initialRegistrationConfigId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('register') || '';
  });

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [viewRole, setViewRole] = useState<UiPortal>(initialPrefs.portal);
  const [activeNav, setActiveNav] = useState<string>(
    initialRegistrationConfigId ? 'Academics' : NAV_BY_PORTAL[initialPrefs.portal][0]
  );

  // Original Wayfinder Map + Search State (always visible below .role-dashboard)
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'new';
    const paramTo = new URLSearchParams(window.location.search).get('to');
    return paramTo && BUILDINGS.some((b) => b.id === paramTo) ? paramTo : 'new';
  });
  const [walkOriginId, setWalkOriginId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'gate';
    const paramFrom = new URLSearchParams(window.location.search).get('from');
    if (paramFrom === 'gate') return 'gate';
    return paramFrom && BUILDINGS.some((b) => b.id === paramFrom) ? paramFrom : 'gate';
  });
  const [liveWalkProgress, setLiveWalkProgress] = useState<number | null>(null);
  const [accessibilityView, setAccessibilityView] = useState<boolean>(false);
  const [mapSearch, setMapSearch] = useState<string>('');
  const [qrScannerOpen, setQrScannerOpen] = useState<boolean>(false);
  const [qrTargetRequest, setQrTargetRequest] = useState<{
    roomKey: string | null;
    floorIndex: number | null;
    targetView: 'map' | 'timetable' | null;
    token: number;
  }>(() => {
    if (typeof window === 'undefined') {
      return { roomKey: null, floorIndex: null, targetView: null, token: 0 };
    }
    const params = new URLSearchParams(window.location.search);
    const paramRoom = params.get('room');
    const paramAction = params.get('action') === 'timetable' ? 'timetable' : params.get('to') ? 'map' : null;
    return {
      roomKey: paramRoom,
      floorIndex: null,
      targetView: paramAction,
      token: paramRoom || paramAction ? 1 : 0,
    };
  });
  const initialQrTrail = useMemo(() => buildInitialQrTrail(), []);
  const [qrBreadcrumbs, setQrBreadcrumbs] = useState<QrBreadcrumbStep[]>(initialQrTrail.steps);
  const [qrBreadcrumbIndex, setQrBreadcrumbIndex] = useState<number>(initialQrTrail.index);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mapLayoutRef = useRef<HTMLDivElement | null>(null);

  // Firestore Collections
  const [timetable, setTimetable] = useState<TimetableEntry[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [campusAssignments, setCampusAssignments] = useState<AssignmentItem[]>([]);
  const [ownAssignments, setOwnAssignments] = useState<AssignmentItem[]>([]);
  const [exams, setExams] = useState<ExamSchedule[]>([]);
  const [events, setEvents] = useState<AcademicEvent[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [helpTickets, setHelpTickets] = useState<HelpTicket[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [studentRecords, setStudentRecords] = useState<StudentRecord[]>([]);
  const [subjectsCatalog, setSubjectsCatalog] = useState<SubjectCatalogItem[]>([]);
  const [attendanceEntries, setAttendanceEntries] = useState<AttendanceEntry[]>([]);
  const [subjectMarks, setSubjectMarks] = useState<SubjectMarkRecord[]>([]);
  const [lectureSessions, setLectureSessions] = useState<LectureSession[]>([]);
  const [classroomDetails, setClassroomDetails] = useState<ClassroomDetail[]>([]);
  const [moduleRecords, setModuleRecords] = useState<CampusModuleRecord[]>([]);
  const [campusSettingsList, setCampusSettingsList] = useState<CampusConfig[]>([]);
  const [attendanceAlertLogs, setAttendanceAlertLogs] = useState<AttendanceAlertLog[]>([]);
  const [alertLogsLoaded, setAlertLogsLoaded] = useState(false);
  const [faceProfiles, setFaceProfiles] = useState<FaceProfile[]>([]);
  const [attendanceAuditLogs, setAttendanceAuditLogs] = useState<AttendanceAuditLog[]>([]);
  const [registrationConfigs, setRegistrationConfigs] = useState<RegistrationConfig[]>([]);
  const [studentRegistrations, setStudentRegistrations] = useState<StudentRegistrationRecord[]>([]);
  const [weeklyTimetables, setWeeklyTimetables] = useState<WeeklyTimetableRecord[]>([]);

  // Modals & Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmModal, setConfirmModal] = useState<PromptModalState | null>(null);

  const pushToast = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'info') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  // Boot global error handlers, network listeners, and backend status probe
  useEffect(() => {
    AppLogger.bindGlobalErrorHandlers();

    testConnection().then((res) => {
      setFirestoreStatus(res.ok ? 'Campus Sync Active' : 'Sync Pending');
    });

    const handleOffline = () => {
      setFirestoreStatus('Local Mode · Working Offline');
      pushToast('Network connection dropped. Showing saved schedule & records.', 'info');
    };

    const handleOnline = () => {
      testConnection().then((res) => {
        setFirestoreStatus(res.ok ? 'Campus Sync Active' : 'Sync Pending');
      });
      pushToast('Network reconnected. Campus portal synced.', 'success');
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    let active = true;
    let timedOut = false;
    const healthController = new AbortController();
    const healthTimer = window.setTimeout(() => {
      timedOut = true;
      healthController.abort();
    }, 6000);
    fetch('/api/health', { signal: healthController.signal })
      .then(async (r) => {
        if (!r.ok) return null;
        const txt = await r.text().catch(() => '');
        if (!txt) return null;
        try {
          return JSON.parse(txt) as { supabaseConfigured?: boolean };
        } catch {
          return null;
        }
      })
      .then((data) => {
        if (!active || !data) return;
        if (typeof data.supabaseConfigured === 'boolean') {
          setSupabaseConfigured(data.supabaseConfigured);
        }
      })
      .catch((err) => {
        if (!active && !timedOut) return;
        if (!timedOut && err instanceof DOMException && err.name === 'AbortError') return;
        AppLogger.warn(
          'api.health',
          timedOut
            ? 'Backend probe timed out after 6s.'
            : `Backend probe failed: ${err instanceof Error ? err.message : String(err)}`
        );
      })
      .finally(() => {
        window.clearTimeout(healthTimer);
      });

    return () => {
      active = false;
      healthController.abort();
      window.clearTimeout(healthTimer);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [pushToast]);

  // '/' keyboard shortcut for campus destination search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === '/' && !inInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        setMapSearch('');
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auth listener: waits for browserLocalPersistence hydration, restores Firebase OR Central PIN/Face session
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;

    const initAuth = async () => {
      await authPersistenceReady;
      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady().catch(() => {});
      }
      if (!active) return;

      unsub = onAuthStateChanged(auth, async (user) => {
        if (!active) return;
        setFirebaseUser(user);

        if (user && user.emailVerified) {
          AppLogger.setRemotePersister(saveErrorLogToFirestore);
          const pendingCtx = pendingLoginContextRef.current;
          pendingLoginContextRef.current = null;
          const prefs = loadLoginPrefs();
          const chosenPortal: UiPortal = pendingCtx?.portal ?? prefs.portal;
          const chosenCampusId = (pendingCtx?.campusId ?? prefs.campusId).trim().toUpperCase();
          const shouldSaveLogin = pendingCtx?.saveLogin ?? prefs.saveLogin;

          try {
            const { profile: p, privateInfo: priv } = await ensureUserDocuments(
              user.uid,
              user.displayName || 'Campus User',
              user.email || ''
            );

            // Persist optional USN / Employee ID supplied on login overlay onto own Firestore profile
            if (chosenCampusId) {
              const fieldPatch =
                chosenPortal === 'student' ? { usn: chosenCampusId } : { empId: chosenCampusId };
              try {
                await updateUserProfileDoc(
                  user.uid,
                  fieldPatch,
                  isBootstrappedAdminEmail(user.email)
                );
                p.usn = fieldPatch.usn ?? p.usn;
                p.empId = fieldPatch.empId ?? p.empId;
              } catch (patchErr) {
                AppLogger.warn(
                  'auth.syncCampusId',
                  `Could not update ID field: ${patchErr instanceof Error ? patchErr.message : String(patchErr)}`
                );
              }
            }

            // Link pre-provisioned central account / check registration & biometric enrollment
            let linkedAccount: CentralLoginSuccessPayload['user'] | null = null;
            let statusEnrollment: CentralLoginSuccessPayload['user'] | null = null;
            let pendingReg: { portal: UiPortal; campusId: string; status: string } | null = null;

            try {
              const linkResp = await authenticatedFetch('/api/auth/central/link-session', {
                method: 'POST',
              });
              if (linkResp.ok) {
                const linkJson = (await linkResp.json().catch(() => ({}))) as {
                  ok?: boolean;
                  linked?: boolean;
                  centralSessionToken?: string;
                  user?: CentralLoginSuccessPayload['user'] | null;
                  pendingRegistration?: { portal: UiPortal; campusId: string; status: string } | null;
                };
                if (linkJson.linked && linkJson.user) {
                  linkedAccount = linkJson.user;
                  if (linkJson.centralSessionToken) {
                    setCentralSessionToken(linkJson.centralSessionToken);
                  }
                }
                if (linkJson.pendingRegistration) {
                  pendingReg = linkJson.pendingRegistration;
                }
              }

              const stResp = await authenticatedFetch('/api/auth/central/status');
              if (stResp.ok) {
                const stJson = (await stResp.json().catch(() => ({}))) as {
                  firebaseEnrollment?: CentralLoginSuccessPayload['user'] | null;
                  pendingRegistration?: { portal: UiPortal; campusId: string; status: string } | null;
                };
                statusEnrollment = stJson.firebaseEnrollment || null;
                if (!pendingReg && stJson.pendingRegistration) {
                  pendingReg = stJson.pendingRegistration;
                }
              }
            } catch {
              // Offline or backend unavailable: gracefully rely on Firestore docs
            }

            const enrollmentUser = linkedAccount || statusEnrollment;
            const bootAdmin = isBootstrappedAdminEmail(user.email);
            const hasRegisteredProfile = Boolean(
              bootAdmin ||
                p.usn ||
                p.empId ||
                priv.campusId ||
                enrollmentUser ||
                pendingReg
            );

            // Determine appropriate portal without allowing unauthorized role self-escalation
            let resolvedPortal: UiPortal = 'student';
            if (bootAdmin) {
              resolvedPortal = pendingCtx?.portal
                ? chosenPortal
                : isValidPortal(priv.portal)
                  ? priv.portal
                  : 'admin';
            } else if (enrollmentUser?.portal) {
              resolvedPortal = enrollmentUser.portal;
            } else if (p.role && p.role !== 'student') {
              resolvedPortal = mapDbRoleToUiPortal(p.role);
            } else if (pendingCtx?.portal) {
              resolvedPortal = chosenPortal;
            } else if (isValidPortal(priv.portal)) {
              resolvedPortal = priv.portal;
            } else if (pendingReg?.portal) {
              resolvedPortal = 'student';
            } else {
              resolvedPortal = mapDbRoleToUiPortal(p.role);
            }

            // Save non-sensitive quick-login entry for Chrome-style account re-selection
            if (shouldSaveLogin && user.email) {
              const effectiveId =
                chosenCampusId ||
                enrollmentUser?.campusId ||
                (resolvedPortal === 'student' ? p.usn || '' : p.empId || '');
              const newEntry: SavedLoginEntry = {
                id: `${user.uid}_${resolvedPortal}`,
                email: user.email,
                displayName:
                  enrollmentUser?.displayName ||
                  p.displayName ||
                  user.displayName ||
                  user.email.split('@')[0],
                portal: resolvedPortal,
                campusId: effectiveId || undefined,
                savedAt: new Date().toISOString(),
              };
              setSavedLogins((prev) => {
                const filtered = prev.filter(
                  (item) => item.email.toLowerCase() !== newEntry.email.toLowerCase()
                );
                const next = [newEntry, ...filtered].slice(0, 6);
                persistSavedLogins(next);
                return next;
              });
            }

            setProfile(p);
            setPrivateInfo(priv);
            setCentralSessionUser(null);
            setCentralPortalData(null);
            setAuthMethodLabel('google');
            setHasPinConfigured(Boolean(enrollmentUser?.hasPin));
            setHasFaceConfigured(Boolean(enrollmentUser?.hasFace));
            setPendingStaffReg(pendingReg);
            setNeedsOnboarding(!hasRegisteredProfile);
            setOnboardingInitialStep('register');
            setShowAccountSwitcher(false);
            setSessionNotice(null);
            setViewRole(resolvedPortal);
            setActiveNav(
              initialRegistrationConfigId && resolvedPortal === 'student'
                ? 'Academics'
                : NAV_BY_PORTAL[resolvedPortal][0]
            );

            if (bootAdmin && navigator.onLine) {
              await seedCampusBaselineIfEmpty(user.uid);
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            setAuthError(msg);
            pushToast('Signed in, but profile sync encountered an issue.', 'error');
          }
        } else {
          // No active Firebase user: check whether an HttpOnly Central PIN/Face session cookie is persisted
          setGmailAccessToken(null);
          setGmailConnected(false);
          AppLogger.setRemotePersister(null);
          setProfile(null);
          setPrivateInfo(null);
          setNeedsOnboarding(false);
          setPendingStaffReg(null);

          try {
            const stResp = await fetch('/api/auth/central/status', {
              credentials: 'include',
            });
            if (stResp.ok) {
              const stJson = (await stResp.json().catch(() => ({}))) as {
                ok?: boolean;
                authenticated?: boolean;
                sessionUser?: CentralLoginSuccessPayload['user'] | null;
              };
              if (stJson.ok && stJson.authenticated && stJson.sessionUser) {
                const portalResp = await fetch('/api/auth/central/portal-data', {
                  credentials: 'include',
                });
                const portalJson = portalResp.ok
                  ? ((await portalResp.json().catch(() => ({}))) as {
                      portalData?: Record<string, unknown>;
                    })
                  : {};
                const restoredUser = stJson.sessionUser;
                setCentralSessionUser(restoredUser);
                setCentralPortalData(portalJson.portalData || {});
                setHasPinConfigured(Boolean(restoredUser.hasPin));
                setHasFaceConfigured(Boolean(restoredUser.hasFace));
                setAuthMethodLabel(restoredUser.hasPin ? 'pin' : 'face');
                setViewRole(restoredUser.portal);
                setActiveNav(NAV_BY_PORTAL[restoredUser.portal][0]);
                setShowAccountSwitcher(false);
              } else {
                setCentralSessionUser(null);
                setCentralPortalData(null);
                setCentralSessionToken(null);
                setHasPinConfigured(false);
                setHasFaceConfigured(false);
              }
            }
          } catch {
            // Keep signed-out state if status check fails
          }
        }

        if (active) {
          setAuthReady(true);
        }
      });
    };

    void initAuth();

    return () => {
      active = false;
      unsub?.();
    };
  }, [pushToast, initialRegistrationConfigId]);

  const isAdmin = useMemo(
    () =>
      Boolean(
        (firebaseUser?.emailVerified && isBootstrappedAdminEmail(firebaseUser.email)) ||
          centralSessionUser?.role === 'admin'
      ),
    [firebaseUser, centralSessionUser]
  );

  const isAcademicStaffRole = useMemo(
    () =>
      Boolean(
        firebaseUser?.emailVerified &&
          (isBootstrappedAdminEmail(firebaseUser.email) ||
            ['lecturer', 'hod', 'principal', 'admin'].includes(profile?.role || ''))
      ),
    [firebaseUser, profile?.role]
  );

  const canWriteStaffData = useMemo(
    () =>
      isAcademicStaffRole ||
      Boolean(firebaseUser?.emailVerified && profile?.role === 'warden'),
    [isAcademicStaffRole, firebaseUser, profile?.role]
  );

  const boundUsn = (profile?.usn || centralSessionUser?.usn || '').trim().toUpperCase();

  // Real-time Campus Subscriptions guarded by authReady + verified user
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) {
      return;
    }
    const uid = firebaseUser.uid;
    const handleMeta = (meta: { fromCache: boolean; hasPendingWrites: boolean }) => {
      if (meta.fromCache) {
        setFirestoreStatus(
          meta.hasPendingWrites ? 'Sync Pending' : 'Local Mode · Saved Locally'
        );
      } else {
        setFirestoreStatus('Campus Sync Active');
      }
    };

    const unsubs = [
      subscribeUserProfile(uid, setProfile),
      subscribeUserPrivateProfile(uid, setPrivateInfo),
      subscribeCampusCollection<TimetableEntry>('timetableEntries', setTimetable, handleMeta),
      subscribeCampusCollection<Announcement>('announcements', setAnnouncements),
      subscribeCampusCollection<AssignmentItem>('assignments', setCampusAssignments, handleMeta),
      subscribeOwnerOrAdminCollection<AssignmentItem>('assignments', uid, false, setOwnAssignments),
      subscribeCampusCollection<ExamSchedule>('exams', setExams),
      subscribeCampusCollection<AcademicEvent>('campusEvents', setEvents),
      subscribeOwnerOrAdminCollection<LeaveRequest>('leaveRequests', uid, canWriteStaffData, setLeaveRequests),
      subscribeOwnerOrAdminCollection<HelpTicket>('helpTickets', uid, canWriteStaffData, setHelpTickets),
      subscribeCampusCollection<AttendanceRecord>('attendanceRecords', setAttendanceRecords),
      subscribeStudentRecordsForRole(isAcademicStaffRole, uid, boundUsn, setStudentRecords),
      subscribeCampusCollection<SubjectCatalogItem>('subjectsCatalog', setSubjectsCatalog),
      subscribeAttendanceEntriesForRole(isAcademicStaffRole, boundUsn, setAttendanceEntries),
      subscribeSubjectMarksForRole(isAcademicStaffRole, boundUsn, setSubjectMarks),
      subscribeLectureSessionsForStaff(isAcademicStaffRole, setLectureSessions),
      subscribeCampusCollection<ClassroomDetail>('classroomDetails', setClassroomDetails),
      subscribeCampusCollection<CampusModuleRecord>('campusModules', setModuleRecords),
      subscribeCampusCollection<CampusConfig>('campusSettings', setCampusSettingsList),
      subscribeAttendanceAlertLogsForRole(isAcademicStaffRole, boundUsn, (items) => {
        setAttendanceAlertLogs(items);
        setAlertLogsLoaded(true);
      }),
      subscribeFaceProfilesForRole(isAcademicStaffRole, boundUsn, setFaceProfiles),
      subscribeAttendanceAuditLogsForStaff(isAcademicStaffRole, setAttendanceAuditLogs),
      subscribeRegistrationConfigs(setRegistrationConfigs),
      subscribeStudentRegistrationsForRole(isAcademicStaffRole, uid, boundUsn, setStudentRegistrations),
      subscribeWeeklyTimetables(setWeeklyTimetables),
    ];

    return () => {
      setAlertLogsLoaded(false);
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, firebaseUser, isAdmin, canWriteStaffData, boundUsn]);

  // Keep Firebase Auth persistence aligned outside the click gesture so signInWithPopup retains browser popup activation
  useEffect(() => {
    void configureAuthPersistence(saveLoginChecked);
  }, [saveLoginChecked]);

  const startGoogleSignIn = async (options?: {
    portal?: UiPortal;
    campusId?: string;
    saveLogin?: boolean;
    loginHint?: string;
  }) => {
    if (signingIn) return;
    const portalToUse = options?.portal ?? loginPortal;
    const campusIdToUse = (options?.campusId ?? loginCampusId).trim().toUpperCase();
    const shouldSave = options?.saveLogin ?? saveLoginChecked;

    setAuthError(null);
    setSigningIn(true);
    pendingLoginContextRef.current = {
      portal: portalToUse,
      campusId: campusIdToUse,
      saveLogin: shouldSave,
    };

    if (shouldSave) {
      persistLoginPrefs({
        portal: portalToUse,
        campusId: campusIdToUse,
        saveLogin: true,
      });
    } else {
      persistLoginPrefs({
        portal: portalToUse,
        campusId: '',
        saveLogin: false,
      });
    }

    try {
      if (options?.loginHint) {
        googleProvider.setCustomParameters({
          prompt: 'select_account',
          login_hint: options.loginHint,
        });
      } else {
        googleProvider.setCustomParameters({ prompt: 'select_account' });
      }
      const cred = await signInWithPopup(auth, googleProvider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      if (oauthCred?.accessToken) {
        setGmailAccessToken(oauthCred.accessToken);
        setGmailConnected(true);
      }
      AppLogger.info(
        'auth.googleSignIn',
        `Signed in as ${cred.user.email || cred.user.uid} (${PORTAL_LABELS[portalToUse]})`
      );
      pushToast(
        `Welcome to ${PORTAL_LABELS[portalToUse]}, ${cred.user.displayName || cred.user.email}`,
        'success'
      );
    } catch (err) {
      pendingLoginContextRef.current = null;
      const code = (err as { code?: string } | null)?.code || '';
      const rawMsg = err instanceof Error ? err.message : String(err);

      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        rawMsg.includes('popup-closed-by-user') ||
        rawMsg.includes('cancelled-popup-request')
      ) {
        AppLogger.info('auth.googleSignIn', 'Google sign-in popup was closed before completion.');
        setAuthError(null);
        pushToast('Google sign-in window closed. Click Continue with Google to try again.', 'info');
      } else if (code === 'auth/popup-blocked' || rawMsg.includes('popup-blocked')) {
        const friendly =
          'Your browser blocked the Google sign-in window. Please allow popups for this site and click Continue with Google again.';
        AppLogger.warn('auth.googleSignIn', friendly);
        setAuthError(friendly);
        pushToast(friendly, 'error');
      } else {
        AppLogger.error(
          'auth.googleSignIn',
          rawMsg,
          err instanceof Error ? err.stack : undefined
        );
        setAuthError(rawMsg);
        pushToast(`Sign-in error: ${rawMsg}`, 'error');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleCentralLoginSuccess = useCallback(
    (payload: CentralLoginSuccessPayload) => {
      setCentralSessionUser(payload.user);
      setCentralSessionToken(payload.centralSessionToken);
      setCentralPortalData(payload.portalData || {});
      setAuthMethodLabel(payload.authMethod);
      setHasPinConfigured(Boolean(payload.user.hasPin));
      setHasFaceConfigured(Boolean(payload.user.hasFace));
      setNeedsOnboarding(false);
      setPendingStaffReg(null);
      setShowAccountSwitcher(false);
      setSessionNotice(null);
      setViewRole(payload.user.portal);
      setActiveNav(NAV_BY_PORTAL[payload.user.portal][0]);

      if (saveLoginChecked && payload.user.email) {
        const entry: SavedLoginEntry = {
          id: `${payload.user.uid}_${payload.user.portal}`,
          email: payload.user.email,
          displayName: payload.user.displayName || payload.user.campusId,
          portal: payload.user.portal,
          campusId: payload.user.campusId || undefined,
          savedAt: new Date().toISOString(),
        };
        setSavedLogins((prev) => {
          const filtered = prev.filter(
            (item) => item.email.toLowerCase() !== entry.email.toLowerCase()
          );
          const next = [entry, ...filtered].slice(0, 6);
          persistSavedLogins(next);
          return next;
        });
      }
    },
    [saveLoginChecked]
  );

  const handleRemoveSavedLogin = (entryId: string) => {
    setSavedLogins((prev) => {
      const next = prev.filter((item) => item.id !== entryId);
      persistSavedLogins(next);
      return next;
    });
    pushToast('Saved login removed from this device.', 'info');
  };

  const handleConnectGmail = useCallback(async () => {
    try {
      await authorizeGmailAccess();
      setGmailConnected(true);
      AppLogger.info('auth.gmail', 'Gmail sending permission connected in memory.');
      pushToast('Gmail connected for background HOD & Lecturer alerts.', 'success');
    } catch (err) {
      const code = (err as { code?: string } | null)?.code || '';
      const msg = err instanceof Error ? err.message : String(err);
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.includes('popup-closed-by-user')
      ) {
        AppLogger.info('auth.gmail', 'Gmail permission popup was closed by user.');
        pushToast('Gmail connection window closed.', 'info');
        return;
      }
      AppLogger.warn('auth.gmail', `Gmail authorization cancelled/failed: ${msg}`);
      pushToast(`Gmail authorization failed: ${msg}`, 'error');
    }
  }, [pushToast]);

  const handleSignOut = useCallback(
    async (opts?: { keepNotice?: boolean }) => {
      try {
        setGmailAccessToken(null);
        setGmailConnected(false);
        setCentralSessionUser(null);
        setCentralPortalData(null);
        setHasPinConfigured(false);
        setHasFaceConfigured(false);
        setNeedsOnboarding(false);
        setPendingStaffReg(null);
        setShowAccountSwitcher(false);
        setProfile(null);
        setPrivateInfo(null);
        if (!opts?.keepNotice) {
          setSessionNotice(null);
        }

        const headers: Record<string, string> = centralSessionToken
          ? { 'x-central-session': centralSessionToken }
          : {};
        setCentralSessionToken(null);

        await Promise.allSettled([
          fetch('/api/auth/central/logout', {
            method: 'POST',
            credentials: 'include',
            headers,
          }),
          fetch('/api/auth/pin/logout', {
            method: 'POST',
            credentials: 'include',
          }),
        ]);
        await signOut(auth);
        AppLogger.info('auth.signOut', 'User signed out cleanly.');
        if (!opts?.keepNotice) {
          pushToast('Signed out cleanly from campus session.', 'info');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        AppLogger.error('auth.signOut', msg);
        pushToast(`Sign-out failed: ${msg}`, 'error');
      }
    },
    [centralSessionToken, pushToast]
  );

  // Automatic Firebase ID token lifecycle refresh & revocation sign-out
  useEffect(() => {
    if (!firebaseUser) return;
    return subscribeIdTokenLifecycle((reason) => {
      setSessionNotice(
        reason || 'Your Google session expired or was revoked. Please sign in again.'
      );
      void handleSignOut({ keepNotice: true });
    });
  }, [firebaseUser, handleSignOut]);

  // Debounced role-scoped snapshot sync for PIN/Face portal mode
  useEffect(() => {
    if (!authReady || !firebaseUser?.emailVerified || (!canWriteStaffData && !isAdmin)) {
      return;
    }
    const timer = window.setTimeout(() => {
      void authenticatedFetch('/api/auth/central/sync-snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          students: studentRecords,
          attendanceEntries,
          subjectMarks,
          leaveRequests,
          announcements,
          timetableEntries: timetable,
          weeklyTimetables,
          assignments: campusAssignments,
          exams,
          campusEvents: events,
          campusModules: moduleRecords,
          classroomDetails,
          helpTickets,
          attendanceAlertLogs,
          subjectsCatalog,
          studentRegistrations,
          registrationConfigs,
          faceProfiles,
          campusConfig: campusSettingsList[0] || null,
        }),
      }).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    authReady,
    firebaseUser,
    canWriteStaffData,
    isAdmin,
    studentRecords,
    attendanceEntries,
    subjectMarks,
    leaveRequests,
    announcements,
    timetable,
    weeklyTimetables,
    campusAssignments,
    exams,
    events,
    moduleRecords,
    classroomDetails,
    helpTickets,
    attendanceAlertLogs,
    subjectsCatalog,
    studentRegistrations,
    registrationConfigs,
    faceProfiles,
    campusSettingsList,
  ]);

  const handleRoleSwitch = (nextPortal: UiPortal) => {
    setViewRole(nextPortal);
    if (saveLoginChecked) {
      persistLoginPrefs({
        portal: nextPortal,
        campusId: loginCampusId,
        saveLogin: true,
      });
    }
    const allowed = NAV_BY_PORTAL[nextPortal];
    if (!allowed.includes(activeNav)) {
      setActiveNav(allowed[0]);
    }
  };

  const focusCampusMap = useCallback(() => {
    mapLayoutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleQrNavigate = useCallback(
    (resolved: ResolvedQrDestination, targetView: 'map' | 'timetable') => {
      if (accessibilityView && !resolved.building.hasElevator) {
        setAccessibilityView(false);
      }

      const activeStep =
        qrBreadcrumbIndex >= 0 && qrBreadcrumbIndex < qrBreadcrumbs.length
          ? qrBreadcrumbs[qrBreadcrumbIndex]
          : null;

      const isSameAsActive =
        Boolean(activeStep) &&
        !activeStep?.isOriginAnchor &&
        activeStep?.buildingId === resolved.building.id &&
        (activeStep?.roomKey || null) === (resolved.roomKey || null);

      if (isSameAsActive && activeStep) {
        setQrBreadcrumbs((prev) =>
          prev.map((step, idx) =>
            idx === qrBreadcrumbIndex
              ? { ...step, targetView, scannedAt: formatQrScanClock() }
              : step
          )
        );
      } else {
        const nextStop: QrBreadcrumbStep = {
          id: `qr-step-${resolved.building.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          buildingId: resolved.building.id,
          buildingName: resolved.building.name,
          buildingCode: resolved.building.code,
          roomKey: resolved.roomKey,
          roomLabel: resolved.roomLabel,
          floorIndex: resolved.floorIndex,
          targetView,
          scannedAt: formatQrScanClock(),
        };

        if (qrBreadcrumbs.length === 0) {
          const anchor = buildQrAnchorStep(walkOriginId);
          setQrBreadcrumbs([anchor, nextStop]);
          setQrBreadcrumbIndex(1);
        } else {
          const baseTrail =
            qrBreadcrumbIndex >= 0 ? qrBreadcrumbs.slice(0, qrBreadcrumbIndex + 1) : qrBreadcrumbs;
          const prevStop = baseTrail[baseTrail.length - 1];
          if (prevStop && prevStop.buildingId !== resolved.building.id) {
            setWalkOriginId(prevStop.buildingId === 'gate' ? 'gate' : prevStop.buildingId);
          }
          setQrBreadcrumbs([...baseTrail, nextStop]);
          setQrBreadcrumbIndex(baseTrail.length);
        }
      }

      setSelectedBuildingId(resolved.building.id);
      setQrTargetRequest((prev) => ({
        roomKey: resolved.roomKey,
        floorIndex: resolved.floorIndex,
        targetView,
        token: prev.token + 1,
      }));
      if (targetView === 'map') {
        focusCampusMap();
      }
      pushToast(
        targetView === 'timetable'
          ? `Opened ${resolved.building.name}${resolved.roomLabel ? ` · ${resolved.roomLabel}` : ''} timetable.`
          : `Navigated to ${resolved.building.name}${resolved.roomLabel ? ` · ${resolved.roomLabel}` : ''} on campus map.`,
        'success'
      );
    },
    [
      accessibilityView,
      focusCampusMap,
      pushToast,
      qrBreadcrumbIndex,
      qrBreadcrumbs,
      walkOriginId,
    ]
  );

  const handleSelectQrBreadcrumb = useCallback(
    (targetIndex: number) => {
      const targetStep = qrBreadcrumbs[targetIndex];
      if (!targetStep) return;

      const currentStep =
        qrBreadcrumbIndex >= 0 && qrBreadcrumbIndex < qrBreadcrumbs.length
          ? qrBreadcrumbs[qrBreadcrumbIndex]
          : null;
      const isRetracingBack = targetIndex < qrBreadcrumbIndex;

      const destinationBuildingId =
        targetStep.buildingId === 'gate' ? 'gatehouse' : targetStep.buildingId;
      const targetBuilding = BUILDINGS.find((b) => b.id === destinationBuildingId);

      if (accessibilityView && targetBuilding && !targetBuilding.hasElevator) {
        setAccessibilityView(false);
      }

      if (isRetracingBack && currentStep) {
        const fromId = currentStep.buildingId === 'gate' ? 'gate' : currentStep.buildingId;
        if (fromId !== destinationBuildingId) {
          setWalkOriginId(fromId);
        } else if (targetIndex > 0) {
          const prior = qrBreadcrumbs[targetIndex - 1];
          setWalkOriginId(prior.buildingId === 'gate' ? 'gate' : prior.buildingId);
        }
      } else if (targetIndex > 0) {
        const prior = qrBreadcrumbs[targetIndex - 1];
        const fromId = prior.buildingId === 'gate' ? 'gate' : prior.buildingId;
        if (fromId !== destinationBuildingId) {
          setWalkOriginId(fromId);
        }
      }

      setSelectedBuildingId(destinationBuildingId);
      setQrBreadcrumbIndex(targetIndex);
      setQrTargetRequest((prev) => ({
        roomKey: targetStep.roomKey,
        floorIndex: targetStep.floorIndex,
        targetView: 'map',
        token: prev.token + 1,
      }));

      const roomSuffix = targetStep.roomLabel
        ? ` · ${targetStep.roomLabel}`
        : targetStep.roomKey
          ? ` · Room ${targetStep.roomKey}`
          : '';
      pushToast(
        isRetracingBack
          ? `Retraced step to ${targetStep.buildingName}${roomSuffix}.`
          : `Jumped to ${targetStep.buildingName}${roomSuffix}.`,
        'info'
      );
    },
    [accessibilityView, pushToast, qrBreadcrumbIndex, qrBreadcrumbs]
  );

  const handleClearQrBreadcrumbs = useCallback(() => {
    setQrBreadcrumbs([]);
    setQrBreadcrumbIndex(-1);
    pushToast('Cleared QR navigation breadcrumb trail.', 'info');
  }, [pushToast]);

  const searchHits = useMemo<SearchHit[]>(() => {
    const q = mapSearch.trim().toLowerCase();
    if (!q) return [];
    const hits: SearchHit[] = [];
    for (const b of BUILDINGS) {
      if (b.name.toLowerCase().includes(q) || b.code.toLowerCase().includes(q)) {
        hits.push({ buildingId: b.id, buildingName: b.name, label: `${b.name} (${b.code})` });
      }
      for (const room of b.rooms) {
        if (room.toLowerCase().includes(q)) {
          hits.push({ buildingId: b.id, buildingName: b.name, label: room });
        }
      }
      for (const fl of b.floors || []) {
        if (fl.hod.toLowerCase().includes(q)) {
          hits.push({ buildingId: b.id, buildingName: b.name, label: `${fl.name} · ${fl.hod}` });
        }
        for (const r of fl.rooms) {
          if (r.toLowerCase().includes(q)) {
            hits.push({ buildingId: b.id, buildingName: b.name, label: `${fl.name} · ${r}` });
          }
        }
      }
    }
    return hits.slice(0, 12);
  }, [mapSearch]);

  const matchedBuildingIds = useMemo(
    () => new Set(searchHits.map((h) => h.buildingId)),
    [searchHits]
  );

  const snapArr = useCallback(
    <T,>(live: T[], key: string, defaultFallback: T[] = []): T[] => {
      if (firebaseUser?.emailVerified) {
        return live.length > 0 ? live : defaultFallback;
      }
      const fromSnap = centralPortalData?.[key];
      if (Array.isArray(fromSnap) && fromSnap.length > 0) {
        return fromSnap as T[];
      }
      return defaultFallback;
    },
    [firebaseUser, centralPortalData]
  );

  const mergedAssignments = useMemo(() => {
    if (!firebaseUser?.emailVerified && Array.isArray(centralPortalData?.assignments)) {
      const snapList = centralPortalData.assignments as AssignmentItem[];
      return snapList.length > 0 ? snapList : buildDefaultAssignments();
    }
    const map = new Map<string, AssignmentItem>();
    for (const a of campusAssignments) map.set(a.id, a);
    for (const a of ownAssignments) map.set(a.id, a);
    const list = Array.from(map.values());
    return list.length > 0 ? list : buildDefaultAssignments();
  }, [firebaseUser, centralPortalData, campusAssignments, ownAssignments]);

  const effectiveTimetable = snapArr(timetable, 'timetableEntries', buildDefaultTimetableEntries());
  const effectiveAnnouncements = snapArr(
    announcements,
    'announcements',
    buildDefaultAnnouncements()
  );
  const effectiveExams = snapArr(exams, 'exams', buildDefaultExams());
  const effectiveEvents = snapArr(events, 'campusEvents', buildDefaultEvents());
  const effectiveLeaveRequests = snapArr(leaveRequests, 'leaveRequests', []);
  const effectiveHelpTickets = snapArr(helpTickets, 'helpTickets', []);
  const effectiveStudentRecords = snapArr(studentRecords, 'students', []);
  const effectiveSubjectsCatalog = useMemo(
    () => snapArr(subjectsCatalog, 'subjectsCatalog', buildDefaultSubjectCatalog()),
    [subjectsCatalog, snapArr]
  );
  const effectiveAttendanceEntries = snapArr(attendanceEntries, 'attendanceEntries', []);
  const effectiveSubjectMarks = snapArr(subjectMarks, 'subjectMarks', []);
  const effectiveClassroomDetails = useMemo(
    () => snapArr(classroomDetails, 'classroomDetails', buildDefaultClassroomDetails()),
    [classroomDetails, snapArr]
  );
  const effectiveModuleRecords = snapArr(moduleRecords, 'campusModules', []);
  const effectiveFaceProfiles = snapArr(faceProfiles, 'faceProfiles', []);
  const effectiveAlertLogs = snapArr(attendanceAlertLogs, 'attendanceAlertLogs', []);
  const effectiveRegConfigs = snapArr(registrationConfigs, 'registrationConfigs', []);
  const effectiveStudentRegs = snapArr(studentRegistrations, 'studentRegistrations', []);
  const effectiveWeeklyTimetables = snapArr(weeklyTimetables, 'weeklyTimetables', []);

  const campusConfig =
    campusSettingsList[0] ||
    ((centralPortalData?.campusConfig as CampusConfig | null) || null);

  const navItems = NAV_BY_PORTAL[viewRole] || NAV_BY_PORTAL.student;

  useEffect(() => {
    if (!navItems.includes(activeNav)) {
      setActiveNav(navItems[0]);
    }
  }, [navItems, activeNav]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#f0f4fa] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <img
            src="/assets/aiet-logo.png"
            alt="Alva's Education Foundation"
            className="w-16 h-16 object-contain mx-auto"
          />
          <p className="text-sm font-bold text-[#1a2340]">
            Loading Alva&apos;s Smart Campus Portal...
          </p>
        </div>
      </div>
    );
  }

  const isAuthenticatedSession = Boolean(
    (firebaseUser && firebaseUser.emailVerified) || centralSessionUser
  );
  const centralSessionMode = Boolean(!firebaseUser?.emailVerified && centralSessionUser);
  const effectiveUid = firebaseUser?.uid || centralSessionUser?.uid || '';
  const effectiveEmail = firebaseUser?.email || centralSessionUser?.email || '';
  const effectiveDisplayName =
    profile?.displayName ||
    centralSessionUser?.displayName ||
    firebaseUser?.displayName ||
    effectiveEmail ||
    'Campus User';
  const effectiveProfile: UserProfile =
    profile ||
    (centralSessionUser
      ? {
          uid: centralSessionUser.uid,
          displayName: centralSessionUser.displayName,
          role: centralSessionUser.role,
          usn: centralSessionUser.usn,
          empId: centralSessionUser.empId,
          branch: centralSessionUser.branch,
          section: centralSessionUser.section,
          semester: centralSessionUser.semester,
          department: centralSessionUser.department,
          designation: centralSessionUser.designation,
          office: centralSessionUser.office,
        }
      : {
          uid: effectiveUid,
          displayName: effectiveDisplayName,
          role: isAdmin ? 'principal' : 'student',
        });
  const effectivePrivateInfo: UserPrivateInfo = privateInfo || {
    ownerUid: effectiveUid,
    email: effectiveEmail,
    campusId: centralSessionUser?.campusId,
    portal: centralSessionUser?.portal,
  };

  const showAuthModal = !isAuthenticatedSession || showAccountSwitcher;

  return (
    <div className="wrap">
      {/* 7-Portal Google SSO + Chrome Saved Accounts + PIN & Face Sign-In Overlay */}
      {showAuthModal && (
        <div className="login-overlay" role="dialog" aria-modal="true" aria-label="Campus Portal Sign-In">
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto space-y-2">
            {authError && (
              <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800 break-words shadow-sm">
                {authError}
              </div>
            )}
            <UniversalAuthPanel
              initialPortal={loginPortal}
              savedAccounts={savedLogins}
              saveLogin={saveLoginChecked}
              onToggleSaveLogin={(next) => {
                setSaveLoginChecked(next);
                persistLoginPrefs({
                  portal: loginPortal,
                  campusId: next ? loginCampusId : '',
                  saveLogin: next,
                });
              }}
              onRemoveSavedLogin={handleRemoveSavedLogin}
              sessionNotice={sessionNotice}
              firestoreStatus={firestoreStatus}
              googleAuthLoading={signingIn}
              onGoogleSignIn={(portal, opts) => {
                setLoginPortal(portal);
                if (opts?.campusId) {
                  setLoginCampusId(opts.campusId);
                }
                void startGoogleSignIn({
                  portal,
                  campusId: opts?.campusId,
                  saveLogin: opts?.saveLogin ?? saveLoginChecked,
                  loginHint: opts?.loginHint,
                });
              }}
              onCentralLoginSuccess={handleCentralLoginSuccess}
              onClose={isAuthenticatedSession ? () => setShowAccountSwitcher(false) : undefined}
              onToast={pushToast}
            />
          </div>
        </div>
      )}

      {/* Original Header Structure */}
      <header className="campus-header">
        <div className="brand-lockup">
          <a
            className="brand-home"
            href="#campusMapLayout"
            aria-label="Alva's Smart Campus Wayfinder home"
          >
            <img src="/assets/aiet-logo.png" alt="Alva's Education Foundation logo" />
          </a>
          <div className="title-block">
            <div className="campus-tag">Alva&apos;s Education Foundation</div>
            <h1>Campus Wayfinder</h1>
            <p>
              Find buildings, classrooms, offices, and student facilities across the Alva&apos;s campus.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 ml-auto">
          {isAuthenticatedSession && isAdmin && (
            <select
              aria-label="Switch portal workspace"
              value={viewRole}
              onChange={(e) => handleRoleSwitch(e.target.value as UiPortal)}
              className="rounded-md border border-[#d4dae8] bg-[#f5f7fc] px-2.5 py-1.5 text-xs font-bold text-[#1a2340] cursor-pointer"
            >
              {UI_PORTALS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          )}

          {isAuthenticatedSession && !isAdmin && (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#d4dae8] bg-[#f5f7fc] px-2.5 py-1.5 text-xs font-bold text-[#1a2340]">
                <UserCheck className="w-3.5 h-3.5 text-[#1F3D2B]" />
                {PORTAL_LABELS[viewRole]}
              </span>
              <button
                type="button"
                onClick={() => setShowAccountSwitcher(true)}
                className="rounded-md border border-[#d4dae8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1a2340] hover:bg-[#f5f7fc] cursor-pointer"
              >
                Switch Account
              </button>
            </div>
          )}

          <div className="scale-note">
            CAMPUS DIRECTORY
            <br />
            <span>
              {isAuthenticatedSession
                ? `${PORTAL_LABELS[viewRole]} · ${firestoreStatus}`
                : 'navigation made simple'}
            </span>
          </div>
        </div>
      </header>

      {/* Original Hero Strip */}
      <div className="hero-photo">
        <span>Welcome to Alva&apos;s campus · explore every destination</span>
        <a
          className="hero-cta"
          href="#searchBox"
          onClick={(e) => {
            e.preventDefault();
            focusCampusMap();
            window.setTimeout(() => searchInputRef.current?.focus(), 250);
          }}
        >
          Find a destination
        </a>
      </div>

      {/* Original Horizontal Role Dashboard directly above the Map + Side Layout */}
      {isAuthenticatedSession && (
        <div id="roleDashboard" className="role-dashboard">
          <div id="roleMenu" className="role-menu">
            {!needsOnboarding &&
              navItems.map((item) => {
                const active = activeNav === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      setActiveNav(item);
                      if (item === 'Campus Navigation') {
                        focusCampusMap();
                      }
                    }}
                    className={`role-menu-item ${active ? 'active' : ''}`}
                  >
                    {item}
                  </button>
                );
              })}

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="role-menu-item logout"
              title="Sign out"
            >
              <LogOut className="w-3 h-3" />
              Sign Out
            </button>
          </div>

          <div id="dashboardPanel" className="dashboard-panel">
            <div className="mb-3 pb-2.5 border-b border-[#e2e7f2] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4a5878]">
              <span>
                Signed in as <strong className="text-[#1a2340]">{effectiveDisplayName}</strong>
                {centralSessionMode && (
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-bold uppercase text-emerald-800">
                    {authMethodLabel === 'face' ? 'Face Session' : 'PIN Session'}
                  </span>
                )}
              </span>
              <span className="font-mono text-[11px] text-[#0d9488] font-semibold">
                {firestoreStatus}
              </span>
            </div>

            {pendingStaffReg && !needsOnboarding && viewRole === 'student' && (
              <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
                <span>
                  Your staff registration ({pendingStaffReg.campusId} for{' '}
                  <strong>{PORTAL_LABELS[pendingStaffReg.portal]}</strong>) is awaiting Campus Admin approval.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardingInitialStep('register');
                    setNeedsOnboarding(true);
                  }}
                  className="text-xs font-bold text-[#1F3D2B] underline cursor-pointer"
                >
                  View Registration Status
                </button>
              </div>
            )}

            {firebaseUser && needsOnboarding ? (
              <PortalOnboardingGate
                uid={firebaseUser.uid}
                email={firebaseUser.email || ''}
                displayName={firebaseUser.displayName || 'Campus User'}
                initialPortal={viewRole}
                isAdmin={isAdmin}
                canWriteStaffData={canWriteStaffData}
                profile={profile}
                privateInfo={privateInfo}
                registrationConfigs={effectiveRegConfigs}
                studentRegistrations={effectiveStudentRegs}
                initialStep={onboardingInitialStep}
                pendingStaffRegistration={pendingStaffReg}
                onRegistered={(updates) => {
                  setProfile((prev) => ({
                    ...(prev || { uid: firebaseUser.uid, displayName: updates.displayName, role: 'student' }),
                    displayName: updates.displayName,
                    usn: updates.portal === 'student' ? updates.campusId : prev?.usn,
                    empId: updates.portal !== 'student' ? updates.campusId : prev?.empId,
                    branch: updates.branch ?? prev?.branch,
                    section: updates.section ?? prev?.section,
                    semester: updates.semester ?? prev?.semester,
                    department: updates.department ?? prev?.department,
                    designation: updates.designation ?? prev?.designation,
                    office: updates.office ?? prev?.office,
                  }));
                  setPrivateInfo((prev) => ({
                    ...(prev || { ownerUid: firebaseUser.uid }),
                    campusId: updates.campusId,
                    portal: updates.portal,
                    phone: updates.phone ?? prev?.phone,
                  }));
                  if (updates.pendingApproval) {
                    setPendingStaffReg({
                      portal: updates.portal,
                      campusId: updates.campusId,
                      status: 'Pending',
                    });
                  } else {
                    setPendingStaffReg(null);
                    setViewRole(updates.portal);
                    setActiveNav(NAV_BY_PORTAL[updates.portal][0]);
                  }
                  if (firebaseUser.email) {
                    setSavedLogins((prev) => {
                      const entry: SavedLoginEntry = {
                        id: `${firebaseUser.uid}_${updates.portal}`,
                        email: firebaseUser.email!,
                        displayName: updates.displayName,
                        portal: updates.pendingApproval ? 'student' : updates.portal,
                        campusId: updates.campusId,
                        savedAt: new Date().toISOString(),
                      };
                      const filtered = prev.filter(
                        (item) => item.email.toLowerCase() !== firebaseUser.email!.toLowerCase()
                      );
                      const next = [entry, ...filtered].slice(0, 6);
                      persistSavedLogins(next);
                      return next;
                    });
                  }
                }}
                onComplete={() => setNeedsOnboarding(false)}
                onSignOut={() => void handleSignOut()}
                onToast={pushToast}
              />
            ) : (
              <PortalWorkspace
                activeNav={activeNav}
                onSelectNav={setActiveNav}
                viewRole={viewRole}
                isAdmin={isAdmin}
                canWriteStaffData={canWriteStaffData}
                uid={effectiveUid}
                email={effectiveEmail}
                profile={effectiveProfile}
                privateInfo={effectivePrivateInfo}
                timetable={effectiveTimetable}
                announcements={effectiveAnnouncements}
                assignments={mergedAssignments}
                exams={effectiveExams}
                events={effectiveEvents}
                leaveRequests={effectiveLeaveRequests}
                helpTickets={effectiveHelpTickets}
                attendanceRecords={attendanceRecords}
                studentRecords={effectiveStudentRecords}
                subjectsCatalog={effectiveSubjectsCatalog}
                attendanceEntries={effectiveAttendanceEntries}
                subjectMarks={effectiveSubjectMarks}
                lectureSessions={lectureSessions}
                classroomDetails={effectiveClassroomDetails}
                moduleRecords={effectiveModuleRecords}
                campusConfig={campusConfig}
                attendanceAlertLogs={effectiveAlertLogs}
                alertLogsLoaded={alertLogsLoaded}
                faceProfiles={effectiveFaceProfiles}
                attendanceAuditLogs={attendanceAuditLogs}
                registrationConfigs={effectiveRegConfigs}
                studentRegistrations={effectiveStudentRegs}
                weeklyTimetables={effectiveWeeklyTimetables}
                initialRegistrationConfigId={initialRegistrationConfigId}
                supabaseConfigured={supabaseConfigured}
                gmailConnected={gmailConnected}
                onConnectGmail={handleConnectGmail}
                onUsnBound={(usn) =>
                  setProfile((prev) => (prev ? { ...prev, usn } : prev))
                }
                centralSessionMode={centralSessionMode}
                centralSessionToken={centralSessionToken}
                authMethodLabel={authMethodLabel}
                hasPinConfigured={hasPinConfigured}
                hasFaceConfigured={hasFaceConfigured}
                onSecurityUpdated={(status) => {
                  if (typeof status.hasPin === 'boolean') setHasPinConfigured(status.hasPin);
                  if (typeof status.hasFace === 'boolean') setHasFaceConfigured(status.hasFace);
                }}
                onRevokeDone={() => {
                  setCentralSessionToken(null);
                  setHasPinConfigured(hasPinConfigured);
                }}
                onCentralLeaveUpdated={(updatedLeave) => {
                  setCentralPortalData((prev) => {
                    if (!prev) return prev;
                    const existing = Array.isArray(prev.leaveRequests)
                      ? (prev.leaveRequests as LeaveRequest[])
                      : [];
                    return {
                      ...prev,
                      leaveRequests: existing.map((item) =>
                        item.id === updatedLeave.id ? { ...item, ...updatedLeave } : item
                      ),
                    };
                  });
                }}
                selectedBuildingId={selectedBuildingId}
                walkOriginId={walkOriginId}
                onSelectBuilding={setSelectedBuildingId}
                onFocusCampusMap={focusCampusMap}
                onToast={pushToast}
                onOpenModal={setConfirmModal}
              />
            )}
          </div>
        </div>
      )}

      {/* Persistent Original 2-Column Campus Map + Search + Directions Layout */}
      <div id="campusMapLayout" ref={mapLayoutRef} className="layout">
        <CampusMap
          selectedId={selectedBuildingId}
          originId={walkOriginId}
          liveWalkProgress={liveWalkProgress}
          timetable={effectiveTimetable}
          accessibilityView={accessibilityView}
          onToggleAccessibilityView={setAccessibilityView}
          customDistances={campusConfig?.routeDistances}
          classroomDetails={effectiveClassroomDetails}
          onSelectBuilding={setSelectedBuildingId}
          onOpenQrScanner={() => setQrScannerOpen(true)}
          qrBreadcrumbs={qrBreadcrumbs}
          qrBreadcrumbIndex={qrBreadcrumbIndex}
          onSelectQrBreadcrumb={handleSelectQrBreadcrumb}
          onClearQrBreadcrumbs={handleClearQrBreadcrumbs}
          matchedIds={matchedBuildingIds}
          searchQuery={mapSearch}
        />

        <div className="side">
          <div className="view-note">
            <span aria-hidden="true">◈</span>
            <div>
              <strong>Road view is live</strong>
              Choose a building on the bright campus plan to trace a route from the Main Gate, then
              explore its rooms and classes here.
            </div>
          </div>

          <div className="panel search-panel">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label htmlFor="searchBox" className="!mb-0">
                FIND A ROOM, OFFICE, OR BUILDING
              </label>
              <button
                type="button"
                onClick={() => setQrScannerOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#2563eb]/35 bg-white text-[11px] font-bold text-[#2563eb] hover:bg-[#2563eb] hover:text-white transition cursor-pointer shrink-0"
              >
                <QrCode className="w-3 h-3" />
                Scan QR Sign
              </button>
            </div>
            <div className="relative">
              <input
                ref={searchInputRef}
                id="searchBox"
                className="search-input pr-8"
                type="text"
                value={mapSearch}
                onChange={(e) => setMapSearch(e.target.value)}
                placeholder="e.g. Principal's office, Room 103, Library... (Press /)"
                autoComplete="off"
              />
              {mapSearch && (
                <button
                  type="button"
                  onClick={() => setMapSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8a96b0] hover:text-[#1a2340] cursor-pointer"
                  aria-label="Clear destination search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {searchHits.length > 0 && (
              <div id="results" className="results">
                {searchHits.map((hit, idx) => (
                  <button
                    key={`${hit.buildingId}-${hit.label}-${idx}`}
                    type="button"
                    onClick={() => setSelectedBuildingId(hit.buildingId)}
                    className="result-item"
                  >
                    <span className="rname">{hit.label}</span>
                    <span className="rbldg">{hit.buildingName}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <DirectionsPanel
            selectedId={selectedBuildingId}
            originId={walkOriginId}
            accessibilityView={accessibilityView}
            onToggleAccessibilityView={setAccessibilityView}
            customDistances={campusConfig?.routeDistances}
            onOriginChange={setWalkOriginId}
            onSelectBuilding={setSelectedBuildingId}
            onLiveWalkProgressChange={setLiveWalkProgress}
            requestedRoomKey={qrTargetRequest.roomKey}
            requestedFloorIdx={qrTargetRequest.floorIndex}
            requestedTargetView={qrTargetRequest.targetView}
            requestedActionToken={qrTargetRequest.token}
            liveTimetableEntries={effectiveTimetable}
            onOpenQrScanner={() => setQrScannerOpen(true)}
          />
        </div>
      </div>

      {/* Original Footer */}
      <footer className="campus-footer">
        Alva&apos;s Campus Wayfinder · Building locations, offices, classrooms, facilities, and
        timetable information in one place.
      </footer>

      <QrScannerModal
        open={qrScannerOpen}
        onClose={() => setQrScannerOpen(false)}
        classroomDetails={effectiveClassroomDetails}
        timetable={effectiveTimetable}
        onNavigateToDestination={handleQrNavigate}
      />
      <ConfirmModal modal={confirmModal} onClose={() => setConfirmModal(null)} />
      <ToastHost
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
      />
    </div>
  );
}
