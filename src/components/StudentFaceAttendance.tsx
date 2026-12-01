import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Lock,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Square,
  UserCheck,
  VideoOff,
} from 'lucide-react';
import { getCurrentDateISO, PERIOD_TIMES } from '../data/campusData';
import {
  averageDescriptors,
  captureLiveFaceSample,
  cosineSimilarity,
  evaluateLivenessMotion,
  type LiveFaceSample,
} from '../lib/faceRecognition';
import { authenticatedFetch } from '../lib/firebase';
import {
  bindStudentUsnAtomic,
  recordStudentSelfFaceAttendance,
  saveFaceProfileDoc,
} from '../services/firestoreService';
import type {
  AttendanceEntry,
  FaceProfile,
  StudentRecord,
  SubjectCatalogItem,
  UserProfile,
} from '../types/campus';

interface StudentFaceAttendanceProps {
  profile: UserProfile;
  students: StudentRecord[];
  subjectsCatalog: SubjectCatalogItem[];
  faceProfiles: FaceProfile[];
  attendanceEntries: AttendanceEntry[];
  uid: string;
  canWrite: boolean;
  onUsnBound?: (boundUsn: string) => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface MarkedSuccessReceipt {
  usn: string;
  studentName: string;
  branch: string;
  section: string;
  subjectCode: string;
  subjectName: string;
  date: string;
  period: number;
  timeText: string;
  similarityPct: number;
  alreadyMarked: boolean;
}

function getSuggestedCurrentPeriod(): number {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  let periodCounter = 0;
  for (const slot of PERIOD_TIMES) {
    if (slot.isBreak) continue;
    periodCounter += 1;
    if (mins >= slot.start - 10 && mins <= slot.end + 10) {
      return periodCounter;
    }
  }
  return 1;
}

export function StudentFaceAttendance({
  profile,
  students,
  subjectsCatalog,
  faceProfiles,
  attendanceEntries,
  uid,
  canWrite,
  onUsnBound,
  onToast,
}: StudentFaceAttendanceProps) {
  const boundUsn = (profile.usn || '').trim().toUpperCase();
  const todayIso = getCurrentDateISO();

  const ownStudentRecord = useMemo(
    () => (boundUsn ? students.find((s) => s.usn.trim().toUpperCase() === boundUsn) || null : null),
    [students, boundUsn]
  );

  const enrolledProfile = useMemo(
    () => (boundUsn ? faceProfiles.find((fp) => fp.usn.trim().toUpperCase() === boundUsn) || null : null),
    [faceProfiles, boundUsn]
  );

  const studentBranch = ownStudentRecord?.branch || profile.branch || 'AI/ML';
  const studentSem = ownStudentRecord?.semester || profile.semester || '5';
  const studentSection = ownStudentRecord?.section || profile.section || 'AIML-B';
  const studentName = ownStudentRecord?.name || profile.displayName || 'Student';

  const branchSubjects = useMemo(() => {
    const filtered = subjectsCatalog.filter(
      (s) =>
        s.branch.toLowerCase() === studentBranch.toLowerCase() &&
        String(s.semester) === String(studentSem)
    );
    return filtered.length > 0 ? filtered : subjectsCatalog;
  }, [subjectsCatalog, studentBranch, studentSem]);

  const [selectedSubjectCode, setSelectedSubjectCode] = useState(
    branchSubjects[0]?.subjectCode || 'BCS501'
  );
  const [selectedPeriod, setSelectedPeriod] = useState<number>(getSuggestedCurrentPeriod);

  useEffect(() => {
    if (
      branchSubjects.length > 0 &&
      !branchSubjects.some((s) => s.subjectCode === selectedSubjectCode)
    ) {
      setSelectedSubjectCode(branchSubjects[0].subjectCode);
    }
  }, [branchSubjects, selectedSubjectCode]);

  const activeSubject = useMemo(
    () =>
      branchSubjects.find((s) => s.subjectCode === selectedSubjectCode) || {
        subjectCode: 'BCS501',
        subjectName: 'Data Structures & Applications',
      },
    [branchSubjects, selectedSubjectCode]
  );

  // USN quick-bind state when USN is missing
  const [usnInput, setUsnInput] = useState('');
  const [bindingUsn, setBindingUsn] = useState(false);

  // Camera & detection loop state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sampleHistoryRef = useRef<LiveFaceSample[]>([]);
  const markingLockRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState('Click Start Biometric Scanner to begin');
  const [livenessPct, setLivenessPct] = useState(0);
  const [similarityPct, setSimilarityPct] = useState<number | null>(null);
  const [detectedBox, setDetectedBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  // Enrollment samples state
  const [enrollSamples, setEnrollSamples] = useState<LiveFaceSample[]>([]);
  const [savingEnrollment, setSavingEnrollment] = useState(false);

  // Confirmation card state
  const [receipt, setReceipt] = useState<MarkedSuccessReceipt | null>(null);

  const alreadyMarkedEntry = useMemo(
    () =>
      attendanceEntries.find(
        (e) =>
          e.usn.trim().toUpperCase() === boundUsn &&
          e.date === todayIso &&
          e.period === selectedPeriod &&
          e.subjectCode === activeSubject.subjectCode
      ) || null,
    [attendanceEntries, boundUsn, todayIso, selectedPeriod, activeSubject.subjectCode]
  );

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    sampleHistoryRef.current = [];
    setCameraActive(false);
    setDetectedBox(null);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = async () => {
    setCameraError(null);
    setReceipt(null);
    sampleHistoryRef.current = [];
    markingLockRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported by this browser.');
      return;
    }
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      setCameraError('Camera access requires HTTPS or localhost.');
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
      setScanStatus(
        enrolledProfile
          ? 'Scanning live camera feed... Blink naturally or look slightly left/right'
          : 'Position your face inside the green frame and capture 3 enrollment samples'
      );
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in your browser address bar and try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to open camera.';
      setCameraError(msg);
      stopCamera();
    }
  };

  // Automatic real-time detection + liveness + verification loop when enrolled
  useEffect(() => {
    if (!cameraActive || !enrolledProfile || receipt) return;
    let cancelled = false;

    const timer = window.setInterval(async () => {
      if (cancelled || markingLockRef.current || !videoRef.current) return;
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

      const sim = cosineSimilarity(sample.descriptor, enrolledProfile.descriptor);
      const simPct = Math.round(sim * 100);
      setSimilarityPct(simPct);

      const liveness = evaluateLivenessMotion(history);
      setLivenessPct(liveness.progressPct);

      if (!liveness.passed) {
        setScanStatus(liveness.reason);
        return;
      }

      if (sim < 0.86) {
        setScanStatus(`Face mismatch (${simPct}% match) — ensure only ${studentName} is in frame.`);
        return;
      }

      // Match + Liveness Verified -> Automatically record attendance immediately
      markingLockRef.current = true;
      setScanStatus(`Verified ${boundUsn} (${simPct}%). Marking attendance...`);
      try {
        const res = await recordStudentSelfFaceAttendance(uid, {
          usn: boundUsn,
          studentName,
          branch: studentBranch,
          semester: studentSem,
          section: studentSection,
          subjectCode: activeSubject.subjectCode,
          subjectName: activeSubject.subjectName,
          date: todayIso,
          period: selectedPeriod,
          sessionName: `Period ${selectedPeriod} Face Scan`,
        });

        const formattedTime = new Date(res.submittedAtIso).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        setReceipt({
          usn: boundUsn,
          studentName,
          branch: studentBranch,
          section: studentSection,
          subjectCode: activeSubject.subjectCode,
          subjectName: activeSubject.subjectName,
          date: todayIso,
          period: selectedPeriod,
          timeText: formattedTime,
          similarityPct: simPct,
          alreadyMarked: res.alreadyMarked,
        });
        stopCamera();
        onToast(
          res.alreadyMarked
            ? `Attendance already marked for ${activeSubject.subjectCode} Period ${selectedPeriod} today.`
            : `Attendance automatically marked for ${boundUsn} (${activeSubject.subjectCode}).`,
          res.alreadyMarked ? 'info' : 'success'
        );
      } catch (err) {
        markingLockRef.current = false;
        setScanStatus(
          err instanceof Error ? err.message : 'Unable to mark attendance right now.'
        );
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    cameraActive,
    enrolledProfile,
    receipt,
    uid,
    boundUsn,
    studentName,
    studentBranch,
    studentSem,
    studentSection,
    activeSubject.subjectCode,
    activeSubject.subjectName,
    todayIso,
    selectedPeriod,
    stopCamera,
    onToast,
  ]);

  const handleCaptureEnrollSample = async () => {
    if (!videoRef.current || !boundUsn) return;
    const sample = await captureLiveFaceSample(videoRef.current);
    if (!sample) {
      onToast('Camera frame not ready yet. Please hold steady.', 'error');
      return;
    }
    if (sample.brightness < 26) {
      onToast('Lighting is too dim for clear enrollment. Please improve lighting.', 'error');
      return;
    }
    const nextSamples = [...enrollSamples, sample].slice(0, 3);
    setEnrollSamples(nextSamples);
    if (nextSamples.length >= 3) {
      setSavingEnrollment(true);
      try {
        const mergedDescriptor = averageDescriptors(nextSamples.map((s) => s.descriptor));
        const consentIso = new Date().toISOString();
        await saveFaceProfileDoc(uid, {
          usn: boundUsn,
          studentName,
          branch: studentBranch,
          semester: studentSem,
          section: studentSection,
          descriptor: mergedDescriptor,
          previewDataUrl: nextSamples[nextSamples.length - 1].thumbnailDataUrl,
          sampleCount: nextSamples.length,
          enrolledByRole: 'student',
          consentAccepted: true,
          consentAtIso: consentIso,
          role: profile.role || 'student',
          campusId: boundUsn,
        });
        await authenticatedFetch('/api/auth/central/face/enroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            descriptor: mergedDescriptor,
            previewDataUrl: nextSamples[nextSamples.length - 1].thumbnailDataUrl,
            sampleCount: nextSamples.length,
            consentAccepted: true,
          }),
        }).catch(() => {});
        onToast(`Face biometric profile enrolled for ${boundUsn}.`, 'success');
        setEnrollSamples([]);
        sampleHistoryRef.current = [];
        setScanStatus('Enrollment complete! Hold steady to auto-mark your attendance.');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Enrollment save failed.', 'error');
      } finally {
        setSavingEnrollment(false);
      }
    } else {
      onToast(`Captured sample ${nextSamples.length} of 3.`, 'info');
    }
  };

  const handleBindUsn = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = usnInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleaned.length < 3) {
      onToast('Enter a valid USN (e.g. 4AL23AI001).', 'error');
      return;
    }
    setBindingUsn(true);
    try {
      const bound = await bindStudentUsnAtomic(uid, cleaned);
      onUsnBound?.(bound);
      onToast(`Verified USN ${bound}. You can now enroll your face.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to link USN.', 'error');
    } finally {
      setBindingUsn(false);
    }
  };

  if (!boundUsn) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5 max-w-xl space-y-3">
        <div className="flex items-center gap-2 text-slate-900">
          <Lock className="w-5 h-5 text-[#1F3D2B]" />
          <h2 className="text-sm font-bold">Bind Your USN for Biometric Attendance</h2>
        </div>
        <p className="text-xs text-slate-600">
          Your facial template and automatic attendance marks are strictly tied to your official USN. Verify your USN once to activate Face Recognition Attendance.
        </p>
        <form onSubmit={handleBindUsn} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            required
            value={usnInput}
            onChange={(e) => setUsnInput(e.target.value.toUpperCase())}
            placeholder="Official USN (e.g. 4AL23AI001)"
            className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono uppercase"
          />
          <button
            type="submit"
            disabled={bindingUsn}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
          >
            <UserCheck className="w-4 h-4" />
            {bindingUsn ? 'Linking...' : 'Verify USN'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header + Subject & Period Selection */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#1F3D2B] text-white flex items-center justify-center shrink-0">
              <ScanFace className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Face Recognition Attendance
              </h2>
              <p className="text-xs text-slate-500">
                {studentName} · <span className="font-mono font-semibold text-slate-700">{boundUsn}</span> · {studentBranch} ({studentSection})
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
              enrolledProfile
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {enrolledProfile ? 'Biometric Profile Active' : 'Enrollment Required'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Lecture Subject
            </label>
            <select
              value={activeSubject.subjectCode}
              onChange={(e) => {
                setSelectedSubjectCode(e.target.value);
                setReceipt(null);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
            >
              {branchSubjects.map((s) => (
                <option key={s.id} value={s.subjectCode}>
                  {s.subjectCode} — {s.subjectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Period ({todayIso})
            </label>
            <select
              value={selectedPeriod}
              onChange={(e) => {
                setSelectedPeriod(Number(e.target.value));
                setReceipt(null);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold bg-white"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                <option key={p} value={p}>
                  Period {p}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Already Marked Notice for Selected Subject & Period */}
      {alreadyMarkedEntry && !receipt && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            <div>
              <div className="text-xs font-bold text-emerald-900">
                Attendance Already Recorded Today ({todayIso})
              </div>
              <div className="text-xs text-emerald-800">
                {activeSubject.subjectCode} · Period {selectedPeriod} · Marked as{' '}
                <strong>{alreadyMarkedEntry.status === 'P' ? 'Present' : 'Absent'}</strong> by{' '}
                {alreadyMarkedEntry.lecturerName}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Receipt Card After Auto-Mark */}
      {receipt && (
        <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50/90 p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-emerald-950">
                  {receipt.alreadyMarked
                    ? 'Attendance Already Marked for This Session'
                    : 'Attendance Successfully Marked'}
                </h3>
                <p className="text-xs text-emerald-800">
                  Liveness verified &amp; {receipt.similarityPct}% biometric match confirmed automatically.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold">
              PRESENT
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-white/80 rounded-xl p-3 border border-emerald-200 text-xs">
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">Student Name</div>
              <div className="font-bold text-slate-900">{receipt.studentName}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">USN</div>
              <div className="font-mono font-bold text-slate-900">{receipt.usn}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">Branch / Sec</div>
              <div className="font-semibold text-slate-800">
                {receipt.branch} ({receipt.section})
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">Date &amp; Time</div>
              <div className="font-mono font-semibold text-slate-800">
                {receipt.date} · {receipt.timeText}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">Status / Session</div>
              <div className="font-bold text-emerald-700">
                {receipt.subjectCode} · P{receipt.period} (Present)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Live Camera Scanner Frame */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#1F3D2B]" />
            <span>
              {enrolledProfile
                ? 'Live Automatic Face Verification'
                : 'Step 1: Enroll Your Face Biometric (3 Quick Captures)'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!cameraActive ? (
              <button
                type="button"
                disabled={!canWrite || (Boolean(alreadyMarkedEntry) && Boolean(enrolledProfile))}
                onClick={() => void startCamera()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-4 h-4" />
                {enrolledProfile ? 'Start Automatic Face Scan' : 'Open Camera to Enroll'}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Camera
              </button>
            )}
          </div>
        </div>

        {cameraError && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-center justify-between gap-2">
            <span>{cameraError}</span>
            <button
              type="button"
              onClick={() => void startCamera()}
              className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold cursor-pointer shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Large Live Scanning Viewport */}
        <div className="relative mx-auto max-w-xl aspect-[4/3] rounded-2xl overflow-hidden bg-slate-900 border-2 border-slate-800 flex items-center justify-center">
          <video
            ref={videoRef}
            muted
            playsInline
            className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
          />
          {!cameraActive && (
            <div className="text-center px-6 space-y-2 text-slate-300">
              <VideoOff className="w-10 h-10 mx-auto text-slate-500" />
              <div className="text-xs font-semibold">
                {alreadyMarkedEntry && enrolledProfile
                  ? `Already marked Present for ${activeSubject.subjectCode} Period ${selectedPeriod}. Switch period or subject above if needed.`
                  : 'Camera preview paused. Click "Start Automatic Face Scan" above.'}
              </div>
            </div>
          )}

          {/* Live Detection Bounding Frame */}
          {cameraActive && detectedBox && (
            <div
              className="absolute border-2 border-emerald-400 rounded-xl pointer-events-none transition-all duration-150 shadow-[0_0_20px_rgba(52,211,153,0.45)]"
              style={{
                left: `${detectedBox.x}%`,
                top: `${detectedBox.y}%`,
                width: `${detectedBox.width}%`,
                height: `${detectedBox.height}%`,
              }}
            >
              <span className="absolute -top-6 left-0 px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-mono font-bold whitespace-nowrap">
                {boundUsn}
                {similarityPct !== null ? ` · ${similarityPct}%` : ''}
              </span>
            </div>
          )}

          {/* Static center guide overlay */}
          {cameraActive && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent p-3.5 text-white space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  {scanStatus}
                </span>
                {enrolledProfile && (
                  <span className="font-mono text-[11px] text-emerald-300">
                    Liveness {livenessPct}%
                  </span>
                )}
              </div>
              {enrolledProfile && (
                <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-200"
                    style={{ width: `${livenessPct}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Enrollment Action Strip when Profile Does Not Exist */}
        {!enrolledProfile && cameraActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-xl p-3">
            <div className="text-xs text-amber-900">
              Captured <strong>{enrollSamples.length} / 3</strong> face samples. Look straight at the camera and capture 3 frames.
            </div>
            <button
              type="button"
              disabled={savingEnrollment}
              onClick={() => void handleCaptureEnrollSample()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-60"
            >
              {savingEnrollment ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Saving Biometric...
                </>
              ) : (
                <>
                  <Camera className="w-3.5 h-3.5" />
                  Capture Sample ({enrollSamples.length + 1}/3)
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
