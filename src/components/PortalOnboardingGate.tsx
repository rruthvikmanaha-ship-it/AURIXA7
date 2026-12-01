import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
  VideoOff,
} from 'lucide-react';
import {
  PORTAL_LABELS,
  PORTAL_SECTIONS,
  PX_BRANCHES,
  PX_DEPARTMENTS,
  UI_PORTALS,
} from '../data/campusData';
import { auth, authenticatedFetch } from '../lib/firebase';
import {
  averageDescriptors,
  captureLiveFaceSample,
  type LiveFaceSample,
} from '../lib/faceRecognition';
import {
  bindStudentUsnAtomic,
  checkApprovedStudentUsn,
  saveFaceProfileDoc,
  updateUserPrivateDoc,
  updateUserProfileDoc,
} from '../services/firestoreService';
import type {
  RegistrationConfig,
  StudentRegistrationRecord,
  UiPortal,
  UserPrivateInfo,
  UserProfile,
} from '../types/campus';
import { StudentRegistrationPortal } from './HodRegistrationManager';

const EMPTY_DIGITS = ['', '', '', ''];

interface PinDigitRowProps {
  label: string;
  digits: string[];
  onChange: (next: string[]) => void;
  showDigits: boolean;
  disabled?: boolean;
}

function PinDigitRow({ label, digits, onChange, showDigits, disabled }: PinDigitRowProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  const handleChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const next = [...digits];
      next[idx] = '';
      onChange(next);
      return;
    }
    if (clean.length > 1) {
      const next = [...EMPTY_DIGITS];
      for (let i = 0; i < 4; i += 1) {
        next[i] = clean[i] || '';
      }
      onChange(next);
      refs.current[Math.min(3, clean.length - 1)]?.focus();
      return;
    }
    const next = [...digits];
    next[idx] = clean;
    onChange(next);
    if (idx < 3) {
      refs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      refs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      refs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 3) {
      refs.current[idx + 1]?.focus();
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
        {label}
      </div>
      <div className="flex items-center gap-2.5">
        {[0, 1, 2, 3].map((idx) => (
          <input
            key={idx}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type={showDigits ? 'text' : 'password'}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            disabled={disabled}
            aria-label={`${label} digit ${idx + 1}`}
            value={digits[idx]}
            onChange={(e) => handleChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className="w-11 h-12 text-center text-lg font-mono font-bold rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:border-[#1F3D2B] focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/20 disabled:opacity-60"
          />
        ))}
      </div>
    </div>
  );
}

export interface PortalSecuritySetupCardProps {
  uid: string;
  portal: UiPortal;
  campusId: string;
  displayName: string;
  email: string;
  branch?: string;
  section?: string;
  semester?: string;
  department?: string;
  designation?: string;
  office?: string;
  canWriteStaffData?: boolean;
  hasPinInitial?: boolean;
  hasFaceInitial?: boolean;
  centralSessionMode?: boolean;
  onUpdated?: (status: { hasPin?: boolean; hasFace?: boolean }) => void;
  onRevokeDone?: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function PortalSecuritySetupCard({
  uid,
  portal,
  campusId,
  displayName,
  email,
  branch = 'AI/ML',
  section = 'AIML-B',
  semester = '5',
  department,
  designation,
  office,
  canWriteStaffData = false,
  hasPinInitial = false,
  hasFaceInitial = false,
  centralSessionMode = false,
  onUpdated,
  onRevokeDone,
  onToast,
}: PortalSecuritySetupCardProps) {
  const [hasPin, setHasPin] = useState(hasPinInitial);
  const [hasFace, setHasFace] = useState(hasFaceInitial);
  const [pinDigits, setPinDigits] = useState<string[]>([...EMPTY_DIGITS]);
  const [confirmDigits, setConfirmDigits] = useState<string[]>([...EMPTY_DIGITS]);
  const [showPin, setShowPin] = useState(false);
  const [savingPin, setSavingPin] = useState(false);

  // Face enrollment camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lightingLabel, setLightingLabel] = useState(
    'Center your face in even front lighting and capture 3 quick frames.'
  );
  const [faceSamples, setFaceSamples] = useState<LiveFaceSample[]>([]);
  const [faceConsent, setFaceConsent] = useState(false);
  const [savingFace, setSavingFace] = useState(false);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    setHasPin(hasPinInitial);
  }, [hasPinInitial]);

  useEffect(() => {
    setHasFace(hasFaceInitial);
  }, [hasFaceInitial]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const cleanCampusId = campusId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const firebaseActive = Boolean(auth.currentUser && !centralSessionMode);

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    const pin = pinDigits.join('');
    const confirm = confirmDigits.join('');
    if (!/^\d{4}$/.test(pin)) {
      onToast('Please enter a valid 4-digit numeric PIN.', 'error');
      return;
    }
    if (pin !== confirm) {
      onToast('PIN and Confirm PIN do not match.', 'error');
      return;
    }
    if (!firebaseActive) {
      onToast('Verify with Google once to create or reset your 4-digit PIN.', 'error');
      return;
    }
    if (!cleanCampusId || cleanCampusId.length < 3) {
      onToast('Complete your USN / Institutional ID registration before setting a PIN.', 'error');
      return;
    }

    setSavingPin(true);
    try {
      const resp = await authenticatedFetch('/api/auth/central/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portal,
          campusId: cleanCampusId,
          displayName,
          branch,
          section,
          semester,
          department,
          designation,
          office,
          pin,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        hasPin?: boolean;
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || 'Could not save 4-digit Portal PIN.');
      }
      setHasPin(true);
      setPinDigits([...EMPTY_DIGITS]);
      setConfirmDigits([...EMPTY_DIGITS]);
      onUpdated?.({ hasPin: true });
      onToast(`4-digit PIN saved for ${PORTAL_LABELS[portal]} (${cleanCampusId}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to configure PIN.', 'error');
    } finally {
      setSavingPin(false);
    }
  };

  const startFaceCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      setLightingLabel('Face centered? Capture 3 clear frames.');
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access and retry.'
          : err instanceof Error
            ? err.message
            : 'Unable to open camera.';
      setCameraError(msg);
      stopCamera();
    }
  };

  const handleCaptureSample = async () => {
    if (!videoRef.current) return;
    const sample = await captureLiveFaceSample(videoRef.current);
    if (!sample) {
      onToast('Camera frame not ready yet. Hold still briefly.', 'error');
      return;
    }
    if (sample.brightness < 28) {
      setLightingLabel('Lighting is too dim — move closer to light.');
      onToast('Lighting is too dim for clear capture.', 'error');
      return;
    }
    if (sample.sharpness < 0.08) {
      setLightingLabel('Blurry or off-center — look straight into the camera.');
      onToast('Please hold steady and look into the camera.', 'error');
      return;
    }
    const next = [...faceSamples, sample].slice(0, 3);
    setFaceSamples(next);
    setLightingLabel(
      next.length >= 3
        ? 'All 3 frames captured! Confirm biometric consent and save.'
        : `Captured frame ${next.length} of 3 — tilt slightly for next angle.`
    );
  };

  const handleSaveFace = async () => {
    if (!cleanCampusId || cleanCampusId.length < 3) {
      onToast('Valid USN / Institutional ID is required before registering your face.', 'error');
      return;
    }
    if (faceSamples.length < 3 || !faceConsent) return;

    setSavingFace(true);
    try {
      const mergedDescriptor = averageDescriptors(faceSamples.map((s) => s.descriptor));
      const preview = faceSamples[faceSamples.length - 1]?.thumbnailDataUrl || '';
      const consentIso = new Date().toISOString();

      // Mirror to Firestore faceProfiles only when Firestore rules allow (student bound USN or academic staff)
      if (
        firebaseActive &&
        ((portal === 'student' && cleanCampusId) || canWriteStaffData)
      ) {
        try {
          await saveFaceProfileDoc(uid, {
            usn: cleanCampusId,
            studentName: displayName || email || cleanCampusId,
            branch,
            semester,
            section,
            descriptor: mergedDescriptor,
            previewDataUrl: preview,
            sampleCount: faceSamples.length,
            enrolledByRole: portal === 'student' ? 'student' : 'staff',
            consentAccepted: true,
            consentAtIso: consentIso,
            role: portal,
            campusId: cleanCampusId,
          });
        } catch {
          // Non-fatal: central auth template still stores biometric login reliably across all 7 portals
        }
      }

      const resp = await authenticatedFetch('/api/auth/central/face/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portal,
          campusId: cleanCampusId,
          displayName,
          branch,
          section,
          semester,
          department,
          designation,
          office,
          descriptor: mergedDescriptor,
          previewDataUrl: preview,
          sampleCount: faceSamples.length,
          consentAccepted: true,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || 'Could not save face registration on server.');
      }

      stopCamera();
      setHasFace(true);
      setFaceSamples([]);
      setFaceConsent(false);
      onUpdated?.({ hasFace: true });
      onToast(`Face Verification enabled for ${PORTAL_LABELS[portal]} (${cleanCampusId}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save face profile.', 'error');
    } finally {
      setSavingFace(false);
    }
  };

  const handleRevokeAllSessions = async () => {
    if (!firebaseActive) {
      onToast('Sign in with Google to revoke all active PIN/Face sessions.', 'info');
      return;
    }
    setRevoking(true);
    try {
      const resp = await authenticatedFetch('/api/auth/central/revoke-sessions', {
        method: 'POST',
      });
      if (!resp.ok) {
        throw new Error('Could not revoke sessions right now.');
      }
      onToast('All active PIN & Face sessions revoked. Google reauthentication is active.', 'info');
      onRevokeDone?.();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Session revocation failed.', 'error');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#1F3D2B]" />
            Portal Security — Optional 4-Digit PIN &amp; Face Login
          </h3>
          <p className="text-xs text-slate-500">
            Linked to {PORTAL_LABELS[portal]} ({cleanCampusId || 'ID pending'}). Use either method as an alternative to Google sign-in.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-bold">
          <span
            className={`px-2 py-0.5 rounded border ${
              hasPin
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            PIN: {hasPin ? 'Configured' : 'Not Set'}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              hasFace
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            Face: {hasFace ? 'Enrolled' : 'Not Set'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* 4-Digit PIN Configuration */}
        <form
          onSubmit={handleSavePin}
          className="rounded-xl border border-slate-200 bg-[#FAF9F6] p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#1F3D2B]" />
              {hasPin ? 'Update 4-Digit Portal PIN' : 'Set Up 4-Digit Portal PIN'}
            </div>
            <button
              type="button"
              onClick={() => setShowPin((v) => !v)}
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
            >
              {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showPin ? 'Hide' : 'Show'}
            </button>
          </div>

          <PinDigitRow
            label={hasPin ? 'New 4-Digit PIN' : 'Create 4-Digit PIN'}
            digits={pinDigits}
            onChange={setPinDigits}
            showDigits={showPin}
            disabled={savingPin || !firebaseActive}
          />
          <PinDigitRow
            label="Confirm 4-Digit PIN"
            digits={confirmDigits}
            onChange={setConfirmDigits}
            showDigits={showPin}
            disabled={savingPin || !firebaseActive}
          />

          {!firebaseActive && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              Signed in via PIN/Face cookie. Reauthenticate with Google to change your 4-digit PIN.
            </p>
          )}

          <button
            type="submit"
            disabled={
              savingPin ||
              !firebaseActive ||
              pinDigits.join('').length !== 4 ||
              confirmDigits.join('').length !== 4
            }
            className="w-full py-2 px-3 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#173021] disabled:opacity-50 cursor-pointer"
          >
            {savingPin ? 'Saving PIN...' : hasPin ? 'Update 4-Digit PIN' : 'Save 4-Digit PIN'}
          </button>
        </form>

        {/* Face Verification Enrollment */}
        <div className="rounded-xl border border-slate-200 bg-[#FAF9F6] p-3.5 space-y-3">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <ScanFace className="w-3.5 h-3.5 text-[#1F3D2B]" />
            {hasFace ? 'Re-Enroll Face Verification' : 'Enable Face Verification'}
          </div>

          <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[16/10] flex items-center justify-center border border-slate-800">
            <video
              ref={videoRef}
              muted
              playsInline
              className={`w-full h-full object-cover scale-x-[-1] ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="text-center px-3 space-y-2">
                <Camera className="w-7 h-7 text-emerald-400 mx-auto" />
                <p className="text-[11px] text-slate-300">
                  {cameraError || 'Open camera to capture 3 live facial frames.'}
                </p>
              </div>
            )}
            {cameraActive && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-32 h-32 rounded-full border-2 border-dashed border-emerald-400/90" />
              </div>
            )}
          </div>

          <div className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span className="truncate">{lightingLabel}</span>
            <span className="font-mono font-bold text-[#1F3D2B] shrink-0">
              {faceSamples.length}/3
            </span>
          </div>

          {faceSamples.length > 0 && (
            <div className="flex items-center gap-2">
              {faceSamples.map((s, idx) => (
                <img
                  key={idx}
                  src={s.thumbnailDataUrl}
                  alt={`Captured frame ${idx + 1}`}
                  className="w-11 h-11 rounded-lg object-cover border-2 border-emerald-500"
                />
              ))}
              <button
                type="button"
                onClick={() => setFaceSamples([])}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 ml-auto cursor-pointer"
              >
                Retake
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {!cameraActive ? (
              <button
                type="button"
                onClick={() => void startFaceCamera()}
                className="flex-1 py-2 px-3 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Camera className="w-3.5 h-3.5" />
                Open Camera
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleCaptureSample()}
                  disabled={faceSamples.length >= 3 || savingFace}
                  className="flex-1 py-2 px-3 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#173021] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {faceSamples.length >= 3 ? '3/3 Ready' : `Capture (${faceSamples.length + 1}/3)`}
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer flex items-center gap-1"
                >
                  <VideoOff className="w-3.5 h-3.5" />
                  Stop
                </button>
              </>
            )}
          </div>

          <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={faceConsent}
              onChange={(e) => setFaceConsent(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              I consent to storing my encrypted facial template linked to{' '}
              <strong className="font-mono">{cleanCampusId || 'my account'}</strong> for quick Face Login.
            </span>
          </label>

          <button
            type="button"
            disabled={savingFace || faceSamples.length < 3 || !faceConsent}
            onClick={() => void handleSaveFace()}
            className="w-full py-2 px-3 rounded-xl bg-[#C89B3C] hover:bg-[#b58a31] text-[#1F3D2B] text-xs font-bold disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {savingFace ? 'Saving Face Profile...' : 'Save Face Verification'}
          </button>
        </div>
      </div>

      {firebaseActive && (
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 text-slate-500">
            <Sun className="w-3.5 h-3.5 text-[#C89B3C]" />
            <span>Need to lock out another browser? Revoke all active PIN &amp; Face sessions.</span>
          </div>
          <button
            type="button"
            disabled={revoking}
            onClick={() => void handleRevokeAllSessions()}
            className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 cursor-pointer disabled:opacity-50"
          >
            {revoking ? 'Revoking...' : 'Revoke PIN & Face Sessions'}
          </button>
        </div>
      )}
    </div>
  );
}

interface PortalOnboardingGateProps {
  uid: string;
  email: string;
  displayName: string;
  initialPortal: UiPortal;
  isAdmin: boolean;
  canWriteStaffData: boolean;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  registrationConfigs: RegistrationConfig[];
  studentRegistrations: StudentRegistrationRecord[];
  initialStep?: 'register' | 'security-setup';
  pendingStaffRegistration?: {
    portal: UiPortal;
    campusId: string;
    status: string;
  } | null;
  onRegistered: (updates: {
    portal: UiPortal;
    campusId: string;
    displayName: string;
    branch?: string;
    section?: string;
    semester?: string;
    department?: string;
    designation?: string;
    office?: string;
    phone?: string;
    pendingApproval?: boolean;
  }) => void;
  onComplete: () => void;
  onSignOut: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function PortalOnboardingGate({
  uid,
  email,
  displayName,
  initialPortal,
  isAdmin,
  canWriteStaffData,
  profile,
  privateInfo,
  registrationConfigs,
  studentRegistrations,
  initialStep = 'register',
  pendingStaffRegistration,
  onRegistered,
  onComplete,
  onSignOut,
  onToast,
}: PortalOnboardingGateProps) {
  const [step, setStep] = useState<'register' | 'security-setup'>(initialStep);
  const [selectedPortal, setSelectedPortal] = useState<UiPortal>(initialPortal);
  const [fullName, setFullName] = useState(profile?.displayName || displayName || '');
  const [campusIdInput, setCampusIdInput] = useState(
    (profile?.usn || profile?.empId || privateInfo?.campusId || '').toUpperCase()
  );
  const [branch, setBranch] = useState(profile?.branch || 'AI/ML');
  const [section, setSection] = useState(profile?.section || 'AIML-B');
  const [semester, setSemester] = useState(profile?.semester || '5');
  const [department, setDepartment] = useState(profile?.department || PX_DEPARTMENTS[6]);
  const [designation, setDesignation] = useState(profile?.designation || '');
  const [office, setOffice] = useState(profile?.office || '');
  const [phone, setPhone] = useState(privateInfo?.phone || '');
  const [showBatchRegistration, setShowBatchRegistration] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<string | null>(
    pendingStaffRegistration
      ? `Your staff registration (${pendingStaffRegistration.campusId} for ${PORTAL_LABELS[pendingStaffRegistration.portal]}) is awaiting Campus Admin approval.`
      : null
  );

  const portalMeta = UI_PORTALS.find((p) => p.id === selectedPortal) || UI_PORTALS[0];

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanId = campusIdInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const safeName = fullName.trim() || displayName || email.split('@')[0] || 'Campus User';

    if (cleanId.length < 3 || cleanId.length > 24) {
      setErrorMsg(`Please enter a valid ${portalMeta.idLabel} (at least 3 characters).`);
      return;
    }

    setSubmitting(true);
    try {
      let resolvedBranch = branch;
      let resolvedSection = section;
      let resolvedSemester = semester;

      if (selectedPortal === 'student') {
        const check = await checkApprovedStudentUsn(cleanId);
        if (check.claimedByOther) {
          throw new Error(
            `USN ${cleanId} is already bound to another Google account. Please sign in with that account or contact your HOD.`
          );
        }
        if (!check.approved) {
          throw new Error(
            `USN ${cleanId} was not found in the HOD-approved student list. Expand "New student batch registration" below to submit your USN for approval.`
          );
        }
        const boundUsn = await bindStudentUsnAtomic(uid, cleanId);
        if (check.branch) resolvedBranch = check.branch;
        if (check.section) resolvedSection = check.section;
        if (check.semester) resolvedSemester = check.semester;
        setCampusIdInput(boundUsn);

        await updateUserProfileDoc(
          uid,
          {
            displayName: safeName,
            branch: resolvedBranch,
            section: resolvedSection,
            semester: resolvedSemester,
          },
          isAdmin
        );
        await updateUserPrivateDoc(uid, {
          email,
          phone,
          campusId: boundUsn,
          portal: 'student',
        });
      } else {
        await updateUserProfileDoc(
          uid,
          {
            displayName: safeName,
            empId: cleanId,
            department,
            designation: designation || portalMeta.label,
            office,
            ...(isAdmin ? { role: selectedPortal } : {}),
          },
          isAdmin
        );
        await updateUserPrivateDoc(uid, {
          email,
          phone,
          campusId: cleanId,
          portal: selectedPortal,
        });
      }

      const resp = await authenticatedFetch('/api/auth/central/register-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portal: selectedPortal,
          campusId: cleanId,
          displayName: safeName,
          branch: resolvedBranch,
          section: resolvedSection,
          semester: resolvedSemester,
          department,
          designation: designation || portalMeta.label,
          office,
          phone,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        authorized?: boolean;
        pendingApproval?: boolean;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || 'Could not save portal registration.');
      }

      onRegistered({
        portal: selectedPortal,
        campusId: cleanId,
        displayName: safeName,
        branch: resolvedBranch,
        section: resolvedSection,
        semester: resolvedSemester,
        department,
        designation: designation || portalMeta.label,
        office,
        phone,
        pendingApproval: Boolean(json.pendingApproval),
      });

      if (json.pendingApproval) {
        setPendingNotice(
          json.message ||
            `Staff profile (${cleanId}) submitted. Your Campus Admin will activate ${portalMeta.label} permissions shortly.`
        );
        onToast('Staff registration saved and sent for Admin approval.', 'info');
        return;
      }

      onToast(
        `${portalMeta.label} registration complete! Configure optional PIN or Face Login next.`,
        'success'
      );
      setStep('security-setup');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete registration.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-6">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
        {/* Top Banner */}
        <div className="px-5 py-4 bg-[#1F3D2B] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C89B3C] text-[#1F3D2B] flex items-center justify-center font-extrabold text-sm">
              {step === 'register' ? '1/2' : '2/2'}
            </div>
            <div>
              <div className="text-sm font-bold">
                {step === 'register'
                  ? `First-Time ${portalMeta.label} Registration`
                  : 'Optional Quick Sign-In Setup (PIN & Face)'}
              </div>
              <div className="text-xs text-emerald-100/85 font-mono">
                {email} · {displayName}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>

        {/* Step Indicator */}
        <div className="px-5 pt-4 grid grid-cols-2 gap-2 text-[11px] font-bold">
          <div
            className={`rounded-xl px-3 py-2 border flex items-center gap-2 ${
              step === 'register'
                ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5 shrink-0" />
            1. Register Campus Profile
          </div>
          <div
            className={`rounded-xl px-3 py-2 border flex items-center gap-2 ${
              step === 'security-setup'
                ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            2. Configure PIN / Face Login (Optional)
          </div>
        </div>

        <div className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {pendingNotice && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-3">
              <div className="flex items-start gap-2 text-xs font-semibold">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{pendingNotice}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onComplete}
                  className="px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#173021] cursor-pointer"
                >
                  Continue with Standard Portal Access →
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Switch Google Account
                </button>
              </div>
            </div>
          )}

          {step === 'register' ? (
            <>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Confirm Portal Role to Register For
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {UI_PORTALS.map((p) => {
                    const active = p.id === selectedPortal;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPortal(p.id);
                          setErrorMsg(null);
                        }}
                        className={`px-2.5 py-2 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                            : 'bg-[#FAF9F6] text-slate-700 border-slate-200 hover:border-[#1F3D2B]/40'
                        }`}
                      >
                        <div className="text-xs font-bold">{p.shortLabel}</div>
                        <div
                          className={`text-[10px] truncate ${
                            active ? 'text-emerald-100/80' : 'text-slate-500'
                          }`}
                        >
                          {p.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleSubmitRegistration} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Your full institutional name"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {portalMeta.idLabel}
                    </label>
                    <input
                      type="text"
                      required
                      value={campusIdInput}
                      onChange={(e) => setCampusIdInput(e.target.value.toUpperCase())}
                      placeholder={portalMeta.idPlaceholder}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono font-bold uppercase"
                    />
                  </div>

                  {selectedPortal === 'student' ? (
                    <>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Branch
                        </label>
                        <select
                          value={branch}
                          onChange={(e) => setBranch(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                        >
                          {PX_BRANCHES.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Section
                          </label>
                          <select
                            value={section}
                            onChange={(e) => setSection(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                          >
                            {PORTAL_SECTIONS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Semester
                          </label>
                          <select
                            value={semester}
                            onChange={(e) => setSemester(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                          >
                            {['1', '2', '3', '4', '5', '6', '7', '8'].map((sem) => (
                              <option key={sem} value={sem}>
                                Sem {sem}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Department / Campus Unit
                        </label>
                        <select
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                        >
                          {PX_DEPARTMENTS.map((dept) => (
                            <option key={dept} value={dept}>
                              {dept}
                            </option>
                          ))}
                          <option value="Hostel & Student Welfare">Hostel &amp; Student Welfare</option>
                          <option value="Campus Gate & Security">Campus Gate &amp; Security</option>
                          <option value="Central Administration">Central Administration</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Designation
                        </label>
                        <input
                          type="text"
                          value={designation}
                          onChange={(e) => setDesignation(e.target.value)}
                          placeholder={`e.g. ${portalMeta.shortLabel}`}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Office / Block
                        </label>
                        <input
                          type="text"
                          value={office}
                          onChange={(e) => setOffice(e.target.value)}
                          placeholder="e.g. New Building Room 101"
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Mobile Number
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98450 00000"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                  {selectedPortal === 'student' ? (
                    <button
                      type="button"
                      onClick={() => setShowBatchRegistration((v) => !v)}
                      className="text-xs font-semibold text-[#1F3D2B] hover:underline cursor-pointer"
                    >
                      {showBatchRegistration
                        ? 'Hide Student Batch Registration'
                        : 'New student or USN not yet approved? Register USN batch →'}
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500 flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5 text-[#1F3D2B]" />
                      Linked securely to {email}
                    </span>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2.5 rounded-xl bg-[#1F3D2B] hover:bg-[#173021] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {submitting
                      ? 'Saving Registration...'
                      : `Complete ${portalMeta.shortLabel} Registration →`}
                  </button>
                </div>
              </form>

              {selectedPortal === 'student' && showBatchRegistration && (
                <div className="pt-2 border-t border-slate-200">
                  <StudentRegistrationPortal
                    configs={registrationConfigs}
                    registrations={studentRegistrations}
                    profile={
                      profile || {
                        uid,
                        displayName: fullName || displayName,
                        role: 'student',
                        usn: campusIdInput,
                        branch,
                        section,
                        semester,
                      }
                    }
                    email={email}
                    uid={uid}
                    onToast={onToast}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Profile registered for <strong>{PORTAL_LABELS[selectedPortal]}</strong> (
                  <span className="font-mono font-bold">{campusIdInput || 'Verified'}</span>). You
                  can optionally configure a 4-digit PIN, Face Verification, or both right now.
                </span>
                <button
                  type="button"
                  onClick={onComplete}
                  className="px-4 py-2 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#173021] cursor-pointer shrink-0"
                >
                  Enter {portalMeta.shortLabel} Portal →
                </button>
              </div>

              <PortalSecuritySetupCard
                uid={uid}
                portal={selectedPortal}
                campusId={campusIdInput}
                displayName={fullName || displayName}
                email={email}
                branch={branch}
                section={section}
                semester={semester}
                department={department}
                designation={designation}
                office={office}
                canWriteStaffData={canWriteStaffData}
                onUpdated={() => {
                  // Stay on setup screen so user can configure both PIN & Face if desired, or click Enter Portal
                }}
                onToast={onToast}
              />

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={onComplete}
                  className="px-5 py-2.5 rounded-xl bg-[#1F3D2B] hover:bg-[#173021] text-white text-xs font-bold cursor-pointer"
                >
                  Continue to {portalMeta.label} →
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
