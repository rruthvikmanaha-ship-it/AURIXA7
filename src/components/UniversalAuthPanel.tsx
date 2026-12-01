import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ScanFace,
  ShieldCheck,
  Sun,
  Trash2,
  UserCheck,
  VideoOff,
  X,
} from 'lucide-react';
import { UI_PORTALS } from '../data/campusData';
import {
  averageDescriptors,
  captureLiveFaceSample,
  evaluateLivenessMotion,
  type LiveFaceSample,
} from '../lib/faceRecognition';
import type { CentralLoginMethod, SavedLoginEntry, UiPortal } from '../types/campus';

export interface CentralLoginSuccessPayload {
  user: {
    uid: string;
    portal: UiPortal;
    role: UiPortal;
    campusId: string;
    usn?: string;
    empId?: string;
    displayName: string;
    email: string;
    branch?: string;
    section?: string;
    semester?: string;
    department?: string;
    designation?: string;
    office?: string;
    hasPin: boolean;
    hasFace: boolean;
    facePreviewDataUrl?: string;
  };
  centralSessionToken: string;
  portalData: Record<string, unknown>;
  authMethod: CentralLoginMethod;
  similarity?: number;
}

interface UniversalAuthPanelProps {
  initialPortal: UiPortal;
  savedAccounts?: SavedLoginEntry[];
  saveLogin?: boolean;
  onToggleSaveLogin?: (next: boolean) => void;
  onRemoveSavedLogin?: (entryId: string) => void;
  sessionNotice?: string | null;
  firestoreStatus?: string;
  googleAuthLoading?: boolean;
  onGoogleSignIn: (
    portal: UiPortal,
    options?: { loginHint?: string; saveLogin?: boolean; campusId?: string }
  ) => void;
  onCentralLoginSuccess: (payload: CentralLoginSuccessPayload) => void;
  onClose?: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const EMPTY_PIN_DIGITS = ['', '', '', ''];

export function UniversalAuthPanel({
  initialPortal,
  savedAccounts = [],
  saveLogin = true,
  onToggleSaveLogin,
  onRemoveSavedLogin,
  sessionNotice,
  firestoreStatus,
  googleAuthLoading = false,
  onGoogleSignIn,
  onCentralLoginSuccess,
  onClose,
  onToast,
}: UniversalAuthPanelProps) {
  const [selectedPortal, setSelectedPortal] = useState<UiPortal>(initialPortal);
  const [authMethod, setAuthMethod] = useState<CentralLoginMethod>('google');
  const [campusIdInput, setCampusIdInput] = useState('');
  const [pinDigits, setPinDigits] = useState<string[]>([...EMPTY_PIN_DIGITS]);
  const [showPinDigits, setShowPinDigits] = useState(false);
  const [submittingPin, setSubmittingPin] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [localSaveLogin, setLocalSaveLogin] = useState(saveLogin);

  // Face login state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [livenessPct, setLivenessPct] = useState(0);
  const [faceStatus, setFaceStatus] = useState(
    'Open camera, ensure even lighting, and blink naturally.'
  );
  const [detectedBox, setDetectedBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [verifyingFace, setVerifyingFace] = useState(false);

  const pinRefs = useRef<Array<HTMLInputElement | null>>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sampleHistoryRef = useRef<LiveFaceSample[]>([]);
  const faceVerifyLockRef = useRef(false);

  const portalMeta = UI_PORTALS.find((p) => p.id === selectedPortal) || UI_PORTALS[0];
  const effectiveSaveLogin = onToggleSaveLogin ? saveLogin : localSaveLogin;

  const handleSaveLoginChange = (next: boolean) => {
    setLocalSaveLogin(next);
    onToggleSaveLogin?.(next);
  };

  useEffect(() => {
    setSelectedPortal(initialPortal);
  }, [initialPortal]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    sampleHistoryRef.current = [];
    faceVerifyLockRef.current = false;
    setCameraActive(false);
    setDetectedBox(null);
    setLivenessPct(0);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockSeconds((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockSeconds]);

  useEffect(() => {
    if (authMethod !== 'face') {
      stopCamera();
    }
    setErrorMsg(null);
  }, [authMethod, selectedPortal, stopCamera]);

  const handleDigitChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const next = [...pinDigits];
      next[idx] = '';
      setPinDigits(next);
      return;
    }
    if (clean.length > 1) {
      const next = [...EMPTY_PIN_DIGITS];
      for (let i = 0; i < 4; i += 1) {
        next[i] = clean[i] || '';
      }
      setPinDigits(next);
      pinRefs.current[Math.min(3, clean.length - 1)]?.focus();
      return;
    }
    const next = [...pinDigits];
    next[idx] = clean;
    setPinDigits(next);
    if (idx < 3) {
      pinRefs.current[idx + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !pinDigits[idx] && idx > 0) {
      pinRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      pinRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 3) {
      pinRefs.current[idx + 1]?.focus();
    }
  };

  const handlePinLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanId = campusIdInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const pin = pinDigits.join('');
    if (cleanId.length < 3) {
      setErrorMsg(`Enter your valid ${portalMeta.idLabel}.`);
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setErrorMsg('Please enter all 4 digits of your Portal PIN.');
      return;
    }

    setSubmittingPin(true);
    try {
      const resp = await fetch('/api/auth/central/login-pin', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portal: selectedPortal,
          campusId: cleanId,
          pin,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as Partial<CentralLoginSuccessPayload> & {
        ok?: boolean;
        error?: string;
        remainingSeconds?: number;
      };
      if (!resp.ok || !json.ok || !json.user || !json.centralSessionToken) {
        if (json.remainingSeconds && json.remainingSeconds > 0) {
          setLockSeconds(json.remainingSeconds);
        }
        setErrorMsg(json.error || 'Unable to verify credentials. Check your ID and 4-digit PIN.');
        setPinDigits([...EMPTY_PIN_DIGITS]);
        pinRefs.current[0]?.focus();
        return;
      }

      onToast(
        `Signed in to AURIXA ${portalMeta.label} as ${json.user.displayName}.`,
        'success'
      );
      onCentralLoginSuccess({
        user: json.user,
        centralSessionToken: json.centralSessionToken,
        portalData: json.portalData || {},
        authMethod: 'pin',
      });
    } catch {
      setErrorMsg('Network error reaching AURIXA login service. Please retry.');
    } finally {
      setSubmittingPin(false);
    }
  };

  const startFaceCamera = async () => {
    setErrorMsg(null);
    setCameraError(null);
    sampleHistoryRef.current = [];
    faceVerifyLockRef.current = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported in this browser.');
      return;
    }
    setCameraStarting(true);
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
      setFaceStatus('Hold steady inside the frame and blink naturally...');
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission denied. Enable camera access in your browser bar and retry.'
          : err instanceof Error
            ? err.message
            : 'Unable to open device camera.';
      setCameraError(msg);
      stopCamera();
    } finally {
      setCameraStarting(false);
    }
  };

  useEffect(() => {
    if (authMethod !== 'face' || !cameraActive) return;
    let cancelled = false;

    const timer = window.setInterval(async () => {
      if (cancelled || faceVerifyLockRef.current || !videoRef.current) return;
      const sample = await captureLiveFaceSample(videoRef.current);
      if (!sample || cancelled) return;

      setDetectedBox({
        x: (sample.box.x / 360) * 100,
        y: (sample.box.y / 270) * 100,
        width: (sample.box.width / 360) * 100,
        height: (sample.box.height / 270) * 100,
      });

      const history = [...sampleHistoryRef.current, sample].slice(-6);
      sampleHistoryRef.current = history;

      const liveness = evaluateLivenessMotion(history);
      setLivenessPct(liveness.progressPct);

      if (!liveness.passed) {
        setFaceStatus(liveness.reason);
        return;
      }

      faceVerifyLockRef.current = true;
      setVerifyingFace(true);
      setFaceStatus('Liveness confirmed. Verifying facial identity...');

      try {
        const descriptor = averageDescriptors(history.slice(-4).map((s) => s.descriptor));
        const cleanId = campusIdInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        const resp = await fetch('/api/auth/central/login-face', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            portal: selectedPortal,
            campusId: cleanId || undefined,
            descriptor,
            liveness: {
              passed: true,
              motionScore: liveness.motionScore,
              blinkSignal: liveness.blinkSignal,
              sampleCount: history.length,
            },
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as Partial<CentralLoginSuccessPayload> & {
          ok?: boolean;
          error?: string;
          similarity?: number;
        };
        if (!resp.ok || !json.ok || !json.user || !json.centralSessionToken) {
          setErrorMsg(
            json.error ||
              'Face did not match an enrolled profile for this portal. Try better lighting or use PIN Login.'
          );
          setFaceStatus('Verification failed. Adjust lighting or try PIN Login.');
          sampleHistoryRef.current = [];
          setTimeout(() => {
            faceVerifyLockRef.current = false;
          }, 1400);
          return;
        }

        stopCamera();
        onToast(
          `Welcome back, ${json.user.displayName} (${json.similarity ?? 92}% facial match).`,
          'success'
        );
        onCentralLoginSuccess({
          user: json.user,
          centralSessionToken: json.centralSessionToken,
          portalData: json.portalData || {},
          authMethod: 'face',
          similarity: json.similarity,
        });
      } catch {
        setErrorMsg('Network error verifying face login. Please retry.');
        sampleHistoryRef.current = [];
        faceVerifyLockRef.current = false;
      } finally {
        if (!cancelled) {
          setVerifyingFace(false);
        }
      }
    }, 340);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authMethod, cameraActive, campusIdInput, onCentralLoginSuccess, onToast, selectedPortal, stopCamera]);

  const portalSavedLogins = savedAccounts.filter((s) => s.portal === selectedPortal);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden w-full max-w-2xl">
      {/* Header */}
      <div className="px-6 py-4 bg-[#1F3D2B] text-white flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#C89B3C] text-[#1F3D2B] flex items-center justify-center font-extrabold text-sm shadow-sm">
            AX
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold tracking-tight">AURIXA Central Portal Access</h2>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/15 text-[#F6E2A5]">
                AIET Mijar
              </span>
            </div>
            <p className="text-xs text-emerald-100/90">
              Sign in with 4-Digit PIN, Live Face Recognition, or Google Account
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg text-emerald-100 hover:bg-white/10 transition-colors"
            aria-label="Close Sign-In"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="p-6 space-y-5">
        {/* Step 1: 7 Portal Role Selector */}
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            1. Select Campus Portal
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {UI_PORTALS.map((portal) => {
              const active = portal.id === selectedPortal;
              return (
                <button
                  key={portal.id}
                  type="button"
                  onClick={() => setSelectedPortal(portal.id)}
                  className={`px-2.5 py-2 rounded-xl border text-left transition-all ${
                    active
                      ? 'bg-[#1F3D2B] text-white border-[#1F3D2B] shadow-sm'
                      : 'bg-[#FAF9F6] text-slate-700 border-slate-200 hover:border-[#1F3D2B]/40'
                  }`}
                >
                  <div className="text-xs font-bold leading-tight">{portal.shortLabel}</div>
                  <div
                    className={`text-[10px] leading-tight mt-0.5 truncate ${
                      active ? 'text-emerald-100/80' : 'text-slate-500'
                    }`}
                  >
                    {portal.subtitle}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Session expiration / revocation notice */}
        {sessionNotice && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{sessionNotice}</span>
          </div>
        )}

        {/* Step 2: 3 Authentication Method Tabs */}
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            2. Choose Authentication Method
          </label>
          <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setAuthMethod('google')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                authMethod === 'google'
                  ? 'bg-white text-[#1F3D2B] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Google SSO
            </button>
            <button
              type="button"
              onClick={() => setAuthMethod('pin')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                authMethod === 'pin'
                  ? 'bg-white text-[#1F3D2B] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              PIN Login
            </button>
            <button
              type="button"
              onClick={() => setAuthMethod('face')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                authMethod === 'face'
                  ? 'bg-white text-[#1F3D2B] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ScanFace className="w-3.5 h-3.5" />
              Face Login
            </button>
          </div>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Saved Campus ID quick pills for PIN / Face */}
        {portalSavedLogins.length > 0 && authMethod !== 'google' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500">Recent IDs:</span>
            {portalSavedLogins.map((entry) =>
              entry.campusId ? (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setCampusIdInput(entry.campusId || '')}
                  className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-[11px] font-mono font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  {entry.campusId} · {entry.displayName.split(' ')[0]}
                </button>
              ) : null
            )}
          </div>
        )}

        {/* Method 1: Chrome-Style Google SSO */}
        {authMethod === 'google' && (
          <div className="space-y-4">
            {/* Saved Google Accounts Picker (Chrome-style 1-click re-selection) */}
            {savedAccounts.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-500">
                    <BookmarkCheck className="w-3.5 h-3.5 text-[#1F3D2B]" />
                    Choose a Saved Account
                  </span>
                  <span className="text-slate-400">1-click Google SSO</span>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {savedAccounts.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#FAF9F6] px-3 py-2 hover:border-[#1F3D2B]/40 transition-colors"
                    >
                      <button
                        type="button"
                        disabled={googleAuthLoading}
                        onClick={() => {
                          setSelectedPortal(entry.portal);
                          onGoogleSignIn(entry.portal, {
                            loginHint: entry.email,
                            saveLogin: true,
                            campusId: entry.campusId,
                          });
                        }}
                        className="flex-1 text-left min-w-0 flex items-center gap-2.5 cursor-pointer disabled:opacity-60"
                      >
                        <div className="w-8 h-8 rounded-full bg-[#1F3D2B] text-white flex items-center justify-center text-xs font-bold shrink-0">
                          {(entry.displayName || entry.email).slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {entry.displayName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-[#1F3D2B] text-[10px] font-bold uppercase shrink-0">
                              {entry.portal}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            {entry.email}
                            {entry.campusId ? ` · ${entry.campusId}` : ''}
                          </div>
                        </div>
                      </button>
                      {onRemoveSavedLogin && (
                        <button
                          type="button"
                          onClick={() => onRemoveSavedLogin(entry.id)}
                          title="Remove saved account from this browser"
                          aria-label={`Remove saved account ${entry.email}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="p-4 rounded-xl bg-[#FAF9F6] border border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1F3D2B]">
                <UserCheck className="w-4 h-4" />
                {selectedPortal === 'student'
                  ? 'Google SSO & First-Time Student Verification'
                  : `${portalMeta.label} Google Single Sign-On`}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {selectedPortal === 'student'
                  ? 'Select your Google account. Registered students go straight to the Student Portal; new students verify their USN and optionally set a 4-digit PIN or Face Login.'
                  : `Sign in with Google for ${portalMeta.label}. Your session stays active across tab closures and browser restarts, or you can configure a 4-digit PIN and Face Login.`}
              </p>

              <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={effectiveSaveLogin}
                  onChange={(e) => handleSaveLoginChange(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#1F3D2B] cursor-pointer"
                />
                <span className="text-[11px] text-slate-600 leading-snug">
                  <strong className="text-slate-800">Keep me signed in on this browser</strong> — restore your Firebase session automatically after closing tabs or restarting Chrome.
                </span>
              </label>
            </div>

            <button
              type="button"
              onClick={() =>
                onGoogleSignIn(selectedPortal, {
                  saveLogin: effectiveSaveLogin,
                  campusId: campusIdInput.trim().toUpperCase() || undefined,
                })
              }
              disabled={googleAuthLoading}
              className="w-full py-3 px-4 rounded-xl bg-[#1F3D2B] hover:bg-[#173021] text-white text-sm font-bold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4 text-[#C89B3C]" />
              {googleAuthLoading
                ? 'Connecting Google Sign-In...'
                : savedAccounts.length > 0
                  ? `Use Another Google Account (${portalMeta.shortLabel})`
                  : `Continue with Google (${portalMeta.shortLabel})`}
            </button>
          </div>
        )}

        {/* Method 2: 4-Digit PIN Login */}
        {authMethod === 'pin' && (
          <form onSubmit={handlePinLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {portalMeta.idLabel}
              </label>
              <input
                type="text"
                value={campusIdInput}
                onChange={(e) => setCampusIdInput(e.target.value.toUpperCase())}
                placeholder={portalMeta.idPlaceholder}
                autoComplete="username"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/30 focus:border-[#1F3D2B]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">4-Digit Portal PIN</label>
                <button
                  type="button"
                  onClick={() => setShowPinDigits((v) => !v)}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  {showPinDigits ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showPinDigits ? 'Hide PIN' : 'Show PIN'}
                </button>
              </div>
              <div className="flex items-center justify-center gap-3">
                {[0, 1, 2, 3].map((idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      pinRefs.current[idx] = el;
                    }}
                    type={showPinDigits ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    value={pinDigits[idx]}
                    disabled={submittingPin || lockSeconds > 0}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    aria-label={`PIN digit ${idx + 1}`}
                    className="w-12 h-13 text-center text-lg font-bold rounded-xl border-2 border-slate-200 focus:border-[#1F3D2B] focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/20 bg-[#FAF9F6]"
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() =>
                  onGoogleSignIn(selectedPortal, {
                    saveLogin: effectiveSaveLogin,
                    campusId: campusIdInput.trim().toUpperCase() || undefined,
                  })
                }
                className="text-xs font-semibold text-[#1F3D2B] hover:underline text-left cursor-pointer"
              >
                First time here or forgot PIN? Verify via Google →
              </button>
              <button
                type="submit"
                disabled={submittingPin || lockSeconds > 0}
                className="px-5 py-2.5 rounded-xl bg-[#1F3D2B] hover:bg-[#173021] text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {lockSeconds > 0
                  ? `Locked (${lockSeconds}s)`
                  : submittingPin
                    ? 'Verifying PIN...'
                    : `Sign In to ${portalMeta.shortLabel}`}
              </button>
            </div>
          </form>
        )}

        {/* Method 3: Face Recognition Login */}
        {authMethod === 'face' && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {portalMeta.idLabel} (Optional — speeds up &amp; narrows match)
              </label>
              <input
                type="text"
                value={campusIdInput}
                onChange={(e) => setCampusIdInput(e.target.value.toUpperCase())}
                placeholder={`Optional (${portalMeta.idPlaceholder})`}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/30 focus:border-[#1F3D2B]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-start">
              <div className="sm:col-span-3 relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className={`w-full h-full object-cover scale-x-[-1] ${cameraActive ? 'block' : 'hidden'}`}
                />
                {cameraActive && detectedBox && (
                  <div
                    className="absolute border-2 border-emerald-400 rounded-lg pointer-events-none transition-all duration-150"
                    style={{
                      left: `${Math.max(0, 100 - detectedBox.x - detectedBox.width)}%`,
                      top: `${detectedBox.y}%`,
                      width: `${detectedBox.width}%`,
                      height: `${detectedBox.height}%`,
                    }}
                  />
                )}
                {!cameraActive && (
                  <div className="text-center px-4 space-y-2.5">
                    <ScanFace className="w-10 h-10 text-emerald-400 mx-auto" />
                    <p className="text-xs text-slate-300">
                      Live server-verified biometric sign-in for {portalMeta.label}.
                    </p>
                    <button
                      type="button"
                      onClick={startFaceCamera}
                      disabled={cameraStarting}
                      className="px-4 py-2 rounded-lg bg-[#C89B3C] hover:bg-[#b88c31] text-[#1F3D2B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {cameraStarting ? 'Opening Camera...' : 'Open Camera for Face Login'}
                    </button>
                  </div>
                )}
                {cameraActive && (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="absolute top-2 right-2 px-2.5 py-1 rounded-md bg-black/70 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <VideoOff className="w-3 h-3" /> Stop
                  </button>
                )}
              </div>

              <div className="sm:col-span-2 space-y-2.5 text-xs">
                <div className="p-3 rounded-xl bg-[#FAF9F6] border border-slate-200 space-y-2">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-[#C89B3C]" />
                    Positioning Guide
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-600">
                    <li>• Center your face inside the frame</li>
                    <li>• Use even front lighting (avoid backlight)</li>
                    <li>• Blink naturally to confirm liveness</li>
                  </ul>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span>Liveness Progress</span>
                    <span>{livenessPct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-[#1F3D2B] transition-all duration-200"
                      style={{ width: `${livenessPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    {verifyingFace ? 'Matching securely on AURIXA server...' : faceStatus}
                  </p>
                </div>

                {cameraError && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">
                    {cameraError}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {firestoreStatus && (
          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span className="truncate">{firestoreStatus}</span>
            <span className="font-mono text-[#1F3D2B] font-semibold">AIET Shobhavana Campus</span>
          </div>
        )}
      </div>
    </div>
  );
}
