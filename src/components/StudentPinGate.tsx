import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
  VideoOff,
} from 'lucide-react';
import { authenticatedFetch } from '../lib/firebase';
import {
  averageDescriptors,
  captureLiveFaceSample,
  type LiveFaceSample,
} from '../lib/faceRecognition';
import {
  bindStudentUsnAtomic,
  checkApprovedStudentUsn,
  saveFaceProfileDoc,
  updateUserProfileDoc,
} from '../services/firestoreService';
import type { PortalRole, UserProfile } from '../types/campus';

interface StudentPinGateProps {
  uid: string;
  email: string;
  displayName: string;
  portalRole?: PortalRole;
  profile: UserProfile | null;
  getIdToken: () => Promise<string | null>;
  onVerified: (pinSessionToken: string, centralSessionToken?: string) => void;
  onUsnBound?: (usn: string) => void;
  onSignOut: () => void;
  onSwitchPortal?: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type PinGateMode = 'loading' | 'verify-usn' | 'setup' | 'verify' | 'reset' | 'register-face';

const EMPTY_DIGITS = ['', '', '', ''];

function PinDigitInputs({
  digits,
  onChange,
  showDigits,
  disabled,
  autoFocusFirst = false,
  label,
}: {
  digits: string[];
  onChange: (next: string[]) => void;
  showDigits: boolean;
  disabled?: boolean;
  autoFocusFirst?: boolean;
  label: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (autoFocusFirst) {
      refs.current[0]?.focus();
    }
  }, [autoFocusFirst]);

  const handleDigitChange = (idx: number, raw: string) => {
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
      const focusIdx = Math.min(3, clean.length - 1);
      refs.current[focusIdx]?.focus();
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
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 text-center">
        {label}
      </div>
      <div className="flex items-center justify-center gap-3">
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
            onChange={(e) => handleDigitChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className="w-12 h-14 text-center text-2xl font-mono font-bold rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:border-[#1F3D2B] focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/20 disabled:opacity-60"
          />
        ))}
      </div>
    </div>
  );
}

export function StudentPinGate({
  uid,
  email,
  displayName,
  portalRole = 'student',
  profile,
  getIdToken,
  onVerified,
  onUsnBound,
  onSignOut,
  onSwitchPortal,
  onToast,
}: StudentPinGateProps) {
  const [mode, setMode] = useState<PinGateMode>('loading');
  const [pinDigits, setPinDigits] = useState<string[]>([...EMPTY_DIGITS]);
  const [confirmDigits, setConfirmDigits] = useState<string[]>([...EMPTY_DIGITS]);
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [usnInput, setUsnInput] = useState((profile?.usn || profile?.empId || '').toUpperCase());
  const [verifiedStudentMeta, setVerifiedStudentMeta] = useState<{
    usn: string;
    branch?: string;
    semester?: string;
    section?: string;
  } | null>(
    profile?.usn
      ? {
          usn: profile.usn,
          branch: profile.branch,
          semester: profile.semester,
          section: profile.section,
        }
      : null
  );
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [pendingTokens, setPendingTokens] = useState<{
    pinSessionToken: string;
    centralSessionToken?: string;
  } | null>(null);

  // Step 3: Face registration camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lightingLabel, setLightingLabel] = useState('Position your face centered in even front light');
  const [faceSamples, setFaceSamples] = useState<LiveFaceSample[]>([]);
  const [faceConsent, setFaceConsent] = useState(false);
  const [savingFace, setSavingFace] = useState(false);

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

  const loadPinStatus = async () => {
    setMode('loading');
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) {
        setErrorMsg('Active Google session expired. Please sign in again.');
        setMode('verify');
        return;
      }
      const res = await authenticatedFetch('/api/auth/pin/status', { method: 'GET' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        hasPin?: boolean;
        hasFace?: boolean;
        pinVerified?: boolean;
        sessionVerified?: boolean;
        locked?: boolean;
        remainingSeconds?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to verify Portal PIN status.');
      }

      const verifiedNow = Boolean(data.sessionVerified || data.pinVerified);
      if (verifiedNow) {
        onVerified('cookie-verified');
        return;
      }

      if (data.locked && data.remainingSeconds) {
        setLockMessage(`Too many failed attempts. Try again in ${data.remainingSeconds}s.`);
      } else {
        setLockMessage(null);
      }

      if (data.hasPin) {
        setMode('verify');
      } else if (portalRole === 'student' && !profile?.usn) {
        setMode('verify-usn');
      } else {
        setMode('setup');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach PIN security service.');
      setMode('verify');
    }
  };

  useEffect(() => {
    void loadPinStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  const pinString = pinDigits.join('');
  const confirmString = confirmDigits.join('');

  const handleKeypadPress = (digit: string) => {
    const emptyIdx = pinDigits.findIndex((d) => !d);
    if (emptyIdx === -1) return;
    const next = [...pinDigits];
    next[emptyIdx] = digit;
    setPinDigits(next);
  };

  const handleKeypadBackspace = () => {
    for (let i = 3; i >= 0; i -= 1) {
      if (pinDigits[i]) {
        const next = [...pinDigits];
        next[i] = '';
        setPinDigits(next);
        break;
      }
    }
  };

  const handleVerifyStudentUsn = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUsn = usnInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanedUsn.length < 3) {
      setErrorMsg('Please enter your valid institutional USN (e.g. 4AL23AI001).');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const check = await checkApprovedStudentUsn(cleanedUsn);
      if (check.claimedByOther) {
        throw new Error(
          `USN ${cleanedUsn} is already registered to another Google account. Please sign in with your linked account or contact your HOD.`
        );
      }
      if (!check.approved) {
        throw new Error(
          `USN ${cleanedUsn} was not found in the HOD-approved student database. Complete department registration or ask your HOD to approve your USN.`
        );
      }

      const bound = await bindStudentUsnAtomic(uid, cleanedUsn);
      if (check.branch || check.semester || check.section) {
        await updateUserProfileDoc(
          uid,
          {
            ...(check.branch ? { branch: check.branch } : {}),
            ...(check.semester ? { semester: check.semester } : {}),
            ...(check.section ? { section: check.section } : {}),
          },
          false
        ).catch(() => {});
      }
      setVerifiedStudentMeta({
        usn: bound,
        branch: check.branch || profile?.branch || 'AI/ML',
        semester: check.semester || profile?.semester || '5',
        section: check.section || profile?.section || 'AIML-B',
      });
      onUsnBound?.(bound);
      onToast(`USN ${bound} verified with HOD database.`, 'success');
      setPinDigits([...EMPTY_DIGITS]);
      setConfirmDigits([...EMPTY_DIGITS]);
      setMode('setup');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to verify USN.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pinString)) {
      setErrorMsg('Please enter all 4 numeric digits.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Session expired. Please sign in with Google again.');
      const res = await authenticatedFetch('/api/auth/pin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinString }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        pinSessionToken?: string;
        message?: string;
        error?: string;
        locked?: boolean;
        remainingSeconds?: number;
      };
      if (!res.ok || !data.ok || !data.pinSessionToken) {
        setPinDigits([...EMPTY_DIGITS]);
        if (data.locked && data.remainingSeconds) {
          setLockMessage(`Too many failed attempts. Locked for ${data.remainingSeconds}s.`);
        }
        throw new Error(data.message || data.error || 'Incorrect 4-digit PIN.');
      }
      onToast('4-digit Portal PIN verified. Portal unlocked.', 'success');
      onVerified(data.pinSessionToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PIN verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupOrReset = async (e: React.FormEvent, isReset: boolean) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pinString)) {
      setErrorMsg('Your Portal PIN must be exactly 4 digits.');
      return;
    }
    if (pinString !== confirmString) {
      setErrorMsg('PIN and Confirm PIN do not match.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const campusId =
        verifiedStudentMeta?.usn ||
        profile?.usn ||
        profile?.empId ||
        usnInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

      if (portalRole === 'student' && !profile?.usn && campusId.length >= 3) {
        const bound = await bindStudentUsnAtomic(uid, campusId);
        onUsnBound?.(bound);
      }

      const token = await getIdToken();
      if (!token) throw new Error('Session expired. Please sign in with Google again.');

      if (isReset) {
        const res = await authenticatedFetch('/api/auth/pin/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPin: pinString }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          pinSessionToken?: string;
          message?: string;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.pinSessionToken) {
          throw new Error(data.message || data.error || 'Could not reset Portal PIN.');
        }
        onToast('Portal PIN updated and unlocked.', 'success');
        onVerified(data.pinSessionToken);
        return;
      }

      // First-time enrollment: save PIN as salted scrypt hash in central auth + Firestore
      if (campusId.length >= 3) {
        const enrollRes = await authenticatedFetch('/api/auth/central/enroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            portal: portalRole,
            campusId,
            displayName: profile?.displayName || displayName,
            branch: verifiedStudentMeta?.branch || profile?.branch || 'AI/ML',
            section: verifiedStudentMeta?.section || profile?.section || 'AIML-B',
            semester: verifiedStudentMeta?.semester || profile?.semester || '5',
            pin: pinString,
          }),
        });
        const enrollData = (await enrollRes.json().catch(() => ({}))) as {
          ok?: boolean;
          hasFace?: boolean;
          pinSessionToken?: string;
          centralSessionToken?: string;
          error?: string;
          message?: string;
        };
        if (!enrollRes.ok || !enrollData.ok || !enrollData.pinSessionToken) {
          throw new Error(
            enrollData.error || enrollData.message || 'Could not save Portal PIN.'
          );
        }

        onToast('4-digit Portal PIN created and linked to your USN.', 'success');
        if (portalRole === 'student' && !enrollData.hasFace) {
          setPendingTokens({
            pinSessionToken: enrollData.pinSessionToken,
            centralSessionToken: enrollData.centralSessionToken,
          });
          setMode('register-face');
          return;
        }
        onVerified(enrollData.pinSessionToken, enrollData.centralSessionToken);
        return;
      }

      // Fallback when campusId not provided (staff role before Staff ID assignment)
      const res = await authenticatedFetch('/api/auth/pin/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinString }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        pinSessionToken?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.pinSessionToken) {
        throw new Error(data.message || data.error || 'Could not save Portal PIN.');
      }
      onToast('4-digit Portal PIN saved and verified.', 'success');
      onVerified(data.pinSessionToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to configure Portal PIN.');
    } finally {
      setSubmitting(false);
    }
  };

  // Camera controls for "Register Your Face for Quick Login"
  const startFaceCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported by this browser.');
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
        await videoRef.current.play();
      }
      setCameraActive(true);
      setLightingLabel('Face centered in frame? Capture 3 samples in even lighting.');
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in your browser bar and retry.'
          : err instanceof Error
            ? err.message
            : 'Unable to open camera.';
      setCameraError(msg);
      stopCamera();
    }
  };

  const handleCaptureFaceSample = async () => {
    if (!videoRef.current) return;
    const sample = await captureLiveFaceSample(videoRef.current);
    if (!sample) {
      onToast('Camera frame not ready yet. Hold still briefly.', 'error');
      return;
    }
    if (sample.brightness < 28) {
      setLightingLabel('Too dark — move closer to light or turn on room lighting.');
      onToast('Lighting is too dim for clear capture. Move to a brighter area.', 'error');
      return;
    }
    if (sample.sharpness < 0.08) {
      setLightingLabel('Blurry/off-center — look directly into the camera lens.');
      onToast('Please look straight at the camera and hold steady.', 'error');
      return;
    }

    const next = [...faceSamples, sample].slice(0, 3);
    setFaceSamples(next);
    setLightingLabel(
      next.length >= 3
        ? 'All 3 clear samples captured! Check biometric consent and save.'
        : `Good lighting! Sample ${next.length} of 3 captured — tilt slightly for next angle.`
    );
  };

  const handleSaveFaceRegistration = async () => {
    const usn = (verifiedStudentMeta?.usn || profile?.usn || usnInput || '')
      .trim()
      .toUpperCase();
    if (!usn || faceSamples.length < 3 || !faceConsent) return;

    setSavingFace(true);
    setErrorMsg(null);
    try {
      const mergedDescriptor = averageDescriptors(faceSamples.map((s) => s.descriptor));
      const preview = faceSamples[faceSamples.length - 1]?.thumbnailDataUrl || '';
      const consentIso = new Date().toISOString();

      await saveFaceProfileDoc(uid, {
        usn,
        studentName: profile?.displayName || displayName || usn,
        branch: verifiedStudentMeta?.branch || profile?.branch || 'AI/ML',
        semester: verifiedStudentMeta?.semester || profile?.semester || '5',
        section: verifiedStudentMeta?.section || profile?.section || 'AIML-B',
        descriptor: mergedDescriptor,
        previewDataUrl: preview,
        sampleCount: faceSamples.length,
        enrolledByRole: 'student',
        consentAccepted: true,
        consentAtIso: consentIso,
        role: portalRole,
        campusId: usn,
      });

      const resp = await authenticatedFetch(
        '/api/auth/central/face/enroll',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            descriptor: mergedDescriptor,
            previewDataUrl: preview,
            sampleCount: faceSamples.length,
            consentAccepted: true,
          }),
        },
        pendingTokens?.centralSessionToken
          ? { 'X-Central-Session': pendingTokens.centralSessionToken }
          : {}
      );

      if (!resp.ok) {
        const j = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || 'Could not save face registration on server.');
      }

      stopCamera();
      onToast('Face registered for Quick Login! Entering AURIXA Student Portal.', 'success');
      onVerified(
        pendingTokens?.pinSessionToken || 'cookie-verified',
        pendingTokens?.centralSessionToken
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save face registration.');
    } finally {
      setSavingFace(false);
    }
  };

  const handleSkipFaceForNow = () => {
    stopCamera();
    onToast('PIN active. You can complete Face Registration anytime inside Profile.', 'info');
    onVerified(
      pendingTokens?.pinSessionToken || 'cookie-verified',
      pendingTokens?.centralSessionToken
    );
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 sm:p-8 flex items-center justify-center">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-lg p-6 space-y-5">
        {/* Step Header Banner */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1F3D2B] text-white flex items-center justify-center shrink-0">
              {mode === 'register-face' ? (
                <ScanFace className="w-4 h-4" />
              ) : mode === 'verify-usn' ? (
                <UserCheck className="w-4 h-4" />
              ) : (
                <KeyRound className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {mode === 'verify-usn'
                  ? 'Verify Your Approved USN'
                  : mode === 'setup'
                    ? 'Create Your 4-Digit Portal PIN'
                    : mode === 'reset'
                      ? 'Reset Portal PIN'
                      : mode === 'register-face'
                        ? 'Register Your Face for Quick Login'
                        : 'Enter Your 4-Digit Portal PIN'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">{email || displayName}</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800 shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            Google Verified
          </span>
        </div>

        {/* Onboarding step indicator for first-time flow */}
        {(mode === 'verify-usn' || mode === 'setup' || mode === 'register-face') && (
          <div className="grid grid-cols-3 gap-2 text-[10px] font-bold">
            <div
              className={`rounded-lg px-2.5 py-1.5 border ${
                mode === 'verify-usn'
                  ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              1. Verify USN
            </div>
            <div
              className={`rounded-lg px-2.5 py-1.5 border ${
                mode === 'setup'
                  ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                  : mode === 'register-face'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
            >
              2. Create 4-Digit PIN
            </div>
            <div
              className={`rounded-lg px-2.5 py-1.5 border ${
                mode === 'register-face'
                  ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                  : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
            >
              3. Face Quick Login
            </div>
          </div>
        )}

        {mode !== 'register-face' && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1F3D2B] shrink-0" />
            <span>
              {mode === 'verify-usn'
                ? 'AURIXA matches your official USN with the HOD-approved student database before setting up your permanent PIN and face profile.'
                : mode === 'setup'
                  ? 'Set your personal 4-digit PIN once. It is stored as a salted cryptographic hash and lets you sign in without Google popups later.'
                  : 'Enter your personal 4-digit AURIXA Portal PIN to unlock your records.'}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            {errorMsg}
          </div>
        )}

        {lockMessage && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
            {lockMessage}
          </div>
        )}

        {mode === 'loading' ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <RefreshCw className="w-5 h-5 animate-spin text-[#1F3D2B]" />
            <span>Checking AURIXA Portal status...</span>
          </div>
        ) : mode === 'verify-usn' ? (
          <form onSubmit={handleVerifyStudentUsn} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Confirm Your Official USN
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={usnInput}
                  onChange={(e) => setUsnInput(e.target.value.toUpperCase())}
                  placeholder="e.g. 4AL23AI001"
                  className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2.5 text-sm font-mono font-bold uppercase focus:border-[#1F3D2B] focus:outline-none"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Verified Email: <span className="font-semibold text-slate-700">{email}</span>
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting || usnInput.trim().length < 3}
              className="w-full py-2.5 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Matching HOD Student Database...' : 'Verify USN & Continue'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={onSignOut}
                className="text-slate-500 font-semibold hover:text-slate-800 cursor-pointer"
              >
                Sign out
              </button>
              {onSwitchPortal && (
                <button
                  type="button"
                  onClick={onSwitchPortal}
                  className="text-[#2563eb] font-semibold hover:underline cursor-pointer"
                >
                  Switch Portal
                </button>
              )}
            </div>
          </form>
        ) : mode === 'register-face' ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-50/70 border border-amber-200 px-3 py-2.5 text-xs text-amber-950 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <Sun className="w-4 h-4 text-amber-700" />
                Simple Positioning &amp; Lighting Tips
              </div>
              <ul className="list-disc pl-5 text-[11px] space-y-0.5 text-amber-900">
                <li>Face a clear light source — avoid bright windows directly behind you.</li>
                <li>Keep your full face centered without masks or dark sunglasses.</li>
                <li>Capture 3 quick frames so returning Face Login unlocks accurately.</li>
              </ul>
            </div>

            <div className="relative rounded-xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center border border-slate-300">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              {!cameraActive && (
                <div className="text-center text-slate-300 p-4 space-y-2">
                  <Camera className="w-8 h-8 mx-auto text-slate-400" />
                  <p className="text-xs">
                    {cameraError || 'Camera is off. Click Open Device Camera to begin.'}
                  </p>
                </div>
              )}
              {cameraActive && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-44 h-44 rounded-full border-2 border-dashed border-emerald-400/90" />
                </div>
              )}
            </div>

            <div className="text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <span>{lightingLabel}</span>
              <span className="font-mono text-[#1F3D2B] shrink-0">
                {faceSamples.length}/3 samples
              </span>
            </div>

            {faceSamples.length > 0 && (
              <div className="flex items-center gap-2">
                {faceSamples.map((s, idx) => (
                  <img
                    key={idx}
                    src={s.thumbnailDataUrl}
                    alt={`Face sample ${idx + 1}`}
                    className="w-14 h-14 rounded-lg object-cover border-2 border-emerald-500"
                  />
                ))}
                <button
                  type="button"
                  onClick={() => setFaceSamples([])}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 ml-auto cursor-pointer"
                >
                  Retake samples
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={() => void startFaceCamera()}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Camera className="w-4 h-4" />
                  Open Device Camera
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCaptureFaceSample()}
                    disabled={faceSamples.length >= 3 || savingFace}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className="w-4 h-4" />
                    {faceSamples.length >= 3
                      ? '3 Samples Ready'
                      : `Capture Face (${faceSamples.length + 1}/3)`}
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer flex items-center gap-1"
                  >
                    <VideoOff className="w-4 h-4" />
                    Stop
                  </button>
                </>
              )}
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={faceConsent}
                onChange={(e) => setFaceConsent(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                I consent to storing my encrypted facial template linked to{' '}
                <strong className="font-mono">
                  {verifiedStudentMeta?.usn || profile?.usn || usnInput}
                </strong>{' '}
                for AURIXA Quick Login and biometric attendance verification.
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={savingFace || faceSamples.length < 3 || !faceConsent}
                onClick={() => void handleSaveFaceRegistration()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                {savingFace ? 'Saving Face Registration...' : 'Confirm & Save Face Registration'}
              </button>
              <button
                type="button"
                onClick={handleSkipFaceForNow}
                className="py-2.5 px-3 rounded-xl border border-slate-300 text-slate-600 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Skip for Now
              </button>
            </div>
          </div>
        ) : mode === 'verify' ? (
          <form onSubmit={handleVerifySubmit} className="space-y-4">
            <PinDigitInputs
              digits={pinDigits}
              onChange={setPinDigits}
              showDigits={showPin}
              disabled={submitting}
              autoFocusFirst
              label="4-Digit Portal PIN"
            />

            <div className="grid grid-cols-3 gap-2 max-w-[240px] mx-auto">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleKeypadPress(d)}
                  className="py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-sm font-bold text-slate-800 cursor-pointer"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                className="py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 flex items-center justify-center gap-1 cursor-pointer"
                title="Show/Hide PIN"
              >
                {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleKeypadPress('0')}
                className="py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-sm font-bold text-slate-800 cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleKeypadBackspace}
                className="py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
              >
                ⌫
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || pinString.length !== 4}
              className="w-full py-2.5 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {submitting ? 'Verifying PIN...' : 'Unlock Portal'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={() => {
                  setPinDigits([...EMPTY_DIGITS]);
                  setConfirmDigits([...EMPTY_DIGITS]);
                  setErrorMsg(null);
                  setMode('reset');
                }}
                className="text-[#2563eb] font-semibold hover:underline cursor-pointer"
              >
                Forgot / Reset PIN
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="text-slate-500 font-semibold hover:text-slate-800 cursor-pointer"
              >
                Sign out
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSetupOrReset(e, mode === 'reset')} className="space-y-4">
            {mode === 'setup' && (verifiedStudentMeta?.usn || profile?.usn) ? (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-900 flex items-center justify-between">
                <span>Approved Institutional ID:</span>
                <span className="font-mono font-bold">
                  {verifiedStudentMeta?.usn || profile?.usn}
                </span>
              </div>
            ) : mode === 'setup' && portalRole !== 'student' ? (
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Institutional Staff ID
                </label>
                <div className="relative">
                  <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={usnInput}
                    onChange={(e) => setUsnInput(e.target.value.toUpperCase())}
                    placeholder="e.g. FAC-CS01"
                    className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-xs font-mono font-semibold uppercase"
                  />
                </div>
              </div>
            ) : null}

            <PinDigitInputs
              digits={pinDigits}
              onChange={setPinDigits}
              showDigits={showPin}
              disabled={submitting}
              autoFocusFirst
              label={mode === 'reset' ? 'New 4-Digit PIN' : 'Create 4-Digit PIN'}
            />

            <PinDigitInputs
              digits={confirmDigits}
              onChange={setConfirmDigits}
              showDigits={showPin}
              disabled={submitting}
              label="Confirm 4-Digit PIN"
            />

            <div className="flex items-center justify-center">
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {showPin ? 'Hide digits' : 'Show digits'}
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || pinString.length !== 4 || confirmString.length !== 4}
              className="w-full py-2.5 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] transition cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Securing PIN...'
                : mode === 'reset'
                  ? 'Save New PIN & Unlock'
                  : portalRole === 'student'
                    ? 'Save PIN & Continue to Face Registration'
                    : 'Save 4-Digit PIN & Enter Portal'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              {mode === 'reset' ? (
                <button
                  type="button"
                  onClick={() => {
                    setPinDigits([...EMPTY_DIGITS]);
                    setErrorMsg(null);
                    setMode('verify');
                  }}
                  className="text-slate-600 font-semibold hover:underline cursor-pointer"
                >
                  Back to PIN Entry
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">Stored securely as salted scrypt hash</span>
              )}
              {onSwitchPortal && (
                <button
                  type="button"
                  onClick={onSwitchPortal}
                  className="text-slate-500 font-semibold hover:text-slate-800 cursor-pointer"
                >
                  Switch Portal
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
