import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  RefreshCw,
  Save,
  ScanFace,
  ShieldCheck,
  Square,
  UserPlus,
  Users,
  VideoOff,
  X,
} from 'lucide-react';
import {
  getCurrentDateISO,
  PORTAL_SECTIONS,
  PX_BRANCHES,
} from '../data/campusData';
import {
  averageDescriptors,
  captureLiveFaceSample,
  evaluateLivenessMotion,
  extractDescriptorFromImageFile,
  findBestFaceMatch,
  type LiveFaceSample,
} from '../lib/faceRecognition';
import {
  saveFaceProfileDoc,
  saveLectureAttendanceBatch,
  saveStudentRecordDoc,
} from '../services/firestoreService';
import type {
  AttendanceEntry,
  AttendanceMarkStatus,
  FaceProfile,
  StudentRecord,
  SubjectCatalogItem,
} from '../types/campus';

interface LecturerFaceAttendanceProps {
  students: StudentRecord[];
  subjectsCatalog: SubjectCatalogItem[];
  faceProfiles: FaceProfile[];
  attendanceEntries: AttendanceEntry[];
  uid: string;
  lecturerName: string;
  canWrite: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface RecognitionEvent {
  usn: string;
  studentName: string;
  similarityPct: number;
  timeText: string;
}

export function LecturerFaceAttendance({
  students,
  subjectsCatalog,
  faceProfiles,
  attendanceEntries,
  uid,
  lecturerName,
  canWrite,
  onToast,
}: LecturerFaceAttendanceProps) {
  const todayIso = getCurrentDateISO();
  const [subMode, setSubMode] = useState<'scanner' | 'enroll'>('scanner');

  const [branchFilter, setBranchFilter] = useState('AI/ML');
  const [semesterFilter, setSemesterFilter] = useState('5');
  const [sectionFilter, setSectionFilter] = useState('AIML-B');
  const [lectureDate, setLectureDate] = useState(todayIso);
  const [lecturePeriod, setLecturePeriod] = useState<number>(1);
  const [selectedSubjectCode, setSelectedSubjectCode] = useState(
    subjectsCatalog[0]?.subjectCode || 'BCS501'
  );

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
      availableSubjects.find((s) => s.subjectCode === selectedSubjectCode) || {
        subjectCode: 'BCS501',
        subjectName: 'Data Structures & Applications',
        branch: 'AI/ML',
        semester: '5',
      },
    [availableSubjects, selectedSubjectCode]
  );

  const rosterStudents = useMemo(
    () =>
      students
        .filter(
          (stu) =>
            (branchFilter === 'ALL' || stu.branch === branchFilter) &&
            (semesterFilter === 'ALL' || stu.semester === semesterFilter) &&
            (sectionFilter === 'ALL' || stu.section === sectionFilter)
        )
        .sort((a, b) => a.usn.localeCompare(b.usn)),
    [students, branchFilter, semesterFilter, sectionFilter]
  );

  const faceProfileByUsn = useMemo(() => {
    const map = new Map<string, FaceProfile>();
    for (const fp of faceProfiles) {
      map.set(fp.usn.trim().toUpperCase(), fp);
    }
    return map;
  }, [faceProfiles]);

  const classFaceProfiles = useMemo(() => {
    const rosterUsns = new Set(rosterStudents.map((s) => s.usn.trim().toUpperCase()));
    return faceProfiles.filter((fp) => rosterUsns.has(fp.usn.trim().toUpperCase()));
  }, [faceProfiles, rosterStudents]);

  // Attendance state: defaults to 'A' (unrecognized/absent) and switches to 'P' automatically when recognized!
  const [marksMap, setMarksMap] = useState<Record<string, AttendanceMarkStatus>>({});
  const [recognizedFeed, setRecognizedFeed] = useState<RecognitionEvent[]>([]);
  const [unrecognizedFrames, setUnrecognizedFrames] = useState(0);
  const [savingBatch, setSavingBatch] = useState(false);

  // Sync marksMap when class roster changes (keeping already saved lecture entries if present)
  useEffect(() => {
    const next: Record<string, AttendanceMarkStatus> = {};
    for (const stu of rosterStudents) {
      const usnKey = stu.usn.trim().toUpperCase();
      const existing = attendanceEntries.find(
        (e) =>
          e.usn.trim().toUpperCase() === usnKey &&
          e.date === lectureDate &&
          e.period === lecturePeriod &&
          e.subjectCode === activeSubject.subjectCode
      );
      next[usnKey] = existing ? existing.status : 'A';
    }
    setMarksMap(next);
    setRecognizedFeed([]);
    setUnrecognizedFrames(0);
  }, [rosterStudents, attendanceEntries, lectureDate, lecturePeriod, activeSubject.subjectCode]);

  // Webcam state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameHistoryRef = useRef<LiveFaceSample[]>([]);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState('Scanner standby');
  const [detectedBox, setDetectedBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
    label: string;
    matched: boolean;
  } | null>(null);

  // Enrollment state
  const [enrollTargetUsn, setEnrollTargetUsn] = useState(rosterStudents[0]?.usn || '');
  const [enrollSamples, setEnrollSamples] = useState<LiveFaceSample[]>([]);
  const [savingEnroll, setSavingEnroll] = useState(false);

  useEffect(() => {
    if (
      rosterStudents.length > 0 &&
      !rosterStudents.some((s) => s.usn === enrollTargetUsn)
    ) {
      setEnrollTargetUsn(rosterStudents[0].usn);
    }
  }, [rosterStudents, enrollTargetUsn]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    frameHistoryRef.current = [];
    setCameraActive(false);
    setDetectedBox(null);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async () => {
    setCameraError(null);
    frameHistoryRef.current = [];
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
        await videoRef.current.play();
      }
      setCameraActive(true);
      setLiveStatus(
        subMode === 'scanner'
          ? `Live recognition running (${classFaceProfiles.length} enrolled faces in class)...`
          : 'Position student face in center frame and capture 3 samples'
      );
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Unable to start webcam.');
      stopCamera();
    }
  };

  // Continuous recognition loop in 'scanner' mode
  useEffect(() => {
    if (!cameraActive || subMode !== 'scanner') return;
    let cancelled = false;

    const timer = window.setInterval(async () => {
      if (cancelled || !videoRef.current) return;
      const sample = await captureLiveFaceSample(videoRef.current);
      if (!sample || cancelled) return;

      const history = [...frameHistoryRef.current, sample].slice(-5);
      frameHistoryRef.current = history;

      const liveness = evaluateLivenessMotion(history);
      const match = findBestFaceMatch(sample.descriptor, classFaceProfiles, 0.85);

      if (!liveness.passed) {
        setDetectedBox({
          x: (sample.box.x / 360) * 100,
          y: (sample.box.y / 270) * 100,
          width: (sample.box.width / 360) * 100,
          height: (sample.box.height / 270) * 100,
          label: 'Verifying live motion...',
          matched: false,
        });
        setLiveStatus(liveness.reason);
        return;
      }

      if (match) {
        const usnKey = match.profile.usn.trim().toUpperCase();
        const simPct = Math.round(match.similarity * 100);
        setDetectedBox({
          x: (sample.box.x / 360) * 100,
          y: (sample.box.y / 270) * 100,
          width: (sample.box.width / 360) * 100,
          height: (sample.box.height / 270) * 100,
          label: `${match.profile.studentName} (${usnKey}) · ${simPct}%`,
          matched: true,
        });
        setLiveStatus(`Recognized ${match.profile.studentName} (${usnKey}) — Marked Present`);

        setMarksMap((prev) => {
          if (prev[usnKey] === 'P') return prev;
          return { ...prev, [usnKey]: 'P' };
        });

        setRecognizedFeed((prev) => {
          if (prev.some((item) => item.usn === usnKey)) return prev;
          return [
            {
              usn: usnKey,
              studentName: match.profile.studentName,
              similarityPct: simPct,
              timeText: new Date().toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              }),
            },
            ...prev,
          ];
        });
      } else {
        setUnrecognizedFrames((n) => n + 1);
        setDetectedBox({
          x: (sample.box.x / 360) * 100,
          y: (sample.box.y / 270) * 100,
          width: (sample.box.width / 360) * 100,
          height: (sample.box.height / 270) * 100,
          label: 'Unrecognized face',
          matched: false,
        });
        setLiveStatus('Face detected — not enrolled in selected class.');
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [cameraActive, subMode, classFaceProfiles]);

  const handleManualToggle = (usn: string) => {
    if (!canWrite) return;
    const key = usn.trim().toUpperCase();
    setMarksMap((prev) => ({
      ...prev,
      [key]: prev[key] === 'P' ? 'A' : 'P',
    }));
  };

  const handleSaveClassAttendance = async () => {
    if (!canWrite) {
      onToast('Verified staff sign-in required to save attendance.', 'info');
      return;
    }
    if (rosterStudents.length === 0) {
      onToast('No students found in selected class filters.', 'error');
      return;
    }
    setSavingBatch(true);
    try {
      const payloadEntries = rosterStudents.map((stu) => {
        const key = stu.usn.trim().toUpperCase();
        return {
          studentRecordId: stu.id,
          usn: key,
          studentName: stu.name,
          status: marksMap[key] || 'A',
        };
      });

      const res = await saveLectureAttendanceBatch(uid, lecturerName, {
        branch: branchFilter === 'ALL' ? activeSubject.branch : branchFilter,
        semester: semesterFilter === 'ALL' ? activeSubject.semester : semesterFilter,
        section: sectionFilter === 'ALL' ? rosterStudents[0]?.section || 'AIML-B' : sectionFilter,
        subjectCode: activeSubject.subjectCode,
        subjectName: activeSubject.subjectName,
        date: lectureDate,
        period: lecturePeriod,
        sessionName: `Smart Face Scan P${lecturePeriod}`,
        markingMethod: 'face-lecturer',
        entries: payloadEntries,
      });

      for (const stu of rosterStudents) {
        if (stu.id.startsWith('seed-') || stu.id.startsWith('local-')) continue;
        const usnKey = stu.usn.trim().toUpperCase();
        const entryMap = new Map<string, AttendanceMarkStatus>();
        for (const e of attendanceEntries) {
          if (e.usn.trim().toUpperCase() === usnKey) {
            entryMap.set(`${e.date}_P${e.period}_${e.subjectCode}`, e.status);
          }
        }
        entryMap.set(
          `${lectureDate}_P${lecturePeriod}_${activeSubject.subjectCode}`,
          marksMap[usnKey] || 'A'
        );
        const totalConducted = entryMap.size;
        let totalPresent = 0;
        for (const st of entryMap.values()) {
          if (st === 'P') totalPresent += 1;
        }
        const pct = totalConducted > 0 ? Math.round((totalPresent / totalConducted) * 100) : stu.attendancePct;
        await saveStudentRecordDoc(uid, {
          ...stu,
          attendedClasses: totalPresent,
          totalClasses: totalConducted,
          attendancePct: pct,
        });
      }

      onToast(
        `Saved Smart Face Attendance (${activeSubject.subjectCode} P${lecturePeriod}): ${res.presentCount} Present, ${res.absentCount} Absent.`,
        'success'
      );
      stopCamera();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save attendance batch.', 'error');
    } finally {
      setSavingBatch(false);
    }
  };

  const handleCaptureEnrollSample = async () => {
    if (!videoRef.current || !enrollTargetUsn) return;
    const targetStu = rosterStudents.find((s) => s.usn === enrollTargetUsn);
    if (!targetStu) return;

    const sample = await captureLiveFaceSample(videoRef.current);
    if (!sample) {
      onToast('Camera frame not ready yet.', 'error');
      return;
    }
    const next = [...enrollSamples, sample].slice(0, 3);
    setEnrollSamples(next);

    if (next.length >= 3) {
      setSavingEnroll(true);
      try {
        await saveFaceProfileDoc(uid, {
          usn: targetStu.usn,
          studentName: targetStu.name,
          branch: targetStu.branch,
          semester: targetStu.semester,
          section: targetStu.section,
          descriptor: averageDescriptors(next.map((s) => s.descriptor)),
          previewDataUrl: next[next.length - 1].thumbnailDataUrl,
          sampleCount: next.length,
          enrolledByRole: 'staff',
        });
        setEnrollSamples([]);
        onToast(`Enrolled live webcam face template for ${targetStu.name} (${targetStu.usn}).`, 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to save enrollment.', 'error');
      } finally {
        setSavingEnroll(false);
      }
    } else {
      onToast(`Captured sample ${next.length}/3 for ${targetStu.usn}.`, 'info');
    }
  };

  const handleUploadEnrollPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !enrollTargetUsn) return;
    const targetStu = rosterStudents.find((s) => s.usn === enrollTargetUsn);
    if (!targetStu) return;

    setSavingEnroll(true);
    try {
      const sample = await extractDescriptorFromImageFile(file);
      if (!sample) throw new Error('Could not extract facial features from image.');
      await saveFaceProfileDoc(uid, {
        usn: targetStu.usn,
        studentName: targetStu.name,
        branch: targetStu.branch,
        semester: targetStu.semester,
        section: targetStu.section,
        descriptor: sample.descriptor,
        previewDataUrl: sample.thumbnailDataUrl,
        sampleCount: 1,
        enrolledByRole: 'staff',
      });
      onToast(`Enrolled uploaded photo for ${targetStu.name} (${targetStu.usn}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Photo enrollment failed.', 'error');
    } finally {
      setSavingEnroll(false);
    }
  };

  const totalCount = rosterStudents.length;
  const presentCount = rosterStudents.filter(
    (s) => (marksMap[s.usn.trim().toUpperCase()] || 'A') === 'P'
  ).length;
  const absentCount = totalCount - presentCount;
  const pct = totalCount > 0 ? Math.round((presentCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Header & Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#1F3D2B] text-white flex items-center justify-center shrink-0">
              <ScanFace className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Smart Classroom Face Attendance
              </h2>
              <p className="text-xs text-slate-500">
                Real-time camera matching against enrolled student face templates with liveness verification.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                setSubMode('scanner');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                subMode === 'scanner'
                  ? 'bg-[#1F3D2B] text-white border-[#1F3D2B]'
                  : 'bg-slate-50 text-slate-700 border-slate-200'
              }`}
            >
              Live Face Scanner
            </button>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                setSubMode('enroll');
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                subMode === 'enroll'
                  ? 'bg-[#2563eb] text-white border-[#2563eb]'
                  : 'bg-slate-50 text-slate-700 border-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Enroll Student Faces ({classFaceProfiles.length}/{totalCount})
            </button>
          </div>
        </div>

        {/* Class & Subject Selectors */}
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
          >
            <option value="ALL">All Branches</option>
            {PX_BRANCHES.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
          <select
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
          >
            <option value="ALL">All Sem</option>
            {['1', '2', '3', '4', '5', '6', '7', '8'].map((s) => (
              <option key={s} value={s}>Sem {s}</option>
            ))}
          </select>
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
          >
            <option value="ALL">All Sections</option>
            {PORTAL_SECTIONS.map((sec) => (
              <option key={sec} value={sec}>{sec}</option>
            ))}
          </select>
          <select
            value={activeSubject.subjectCode}
            onChange={(e) => setSelectedSubjectCode(e.target.value)}
            className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
          >
            {availableSubjects.map((s) => (
              <option key={s.id} value={s.subjectCode}>
                {s.subjectCode} — {s.subjectName}
              </option>
            ))}
          </select>
          <div className="flex gap-1.5">
            <input
              type="date"
              value={lectureDate}
              onChange={(e) => setLectureDate(e.target.value)}
              className="flex-1 min-w-0 rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono bg-white"
            />
            <select
              value={lecturePeriod}
              onChange={(e) => setLecturePeriod(Number(e.target.value))}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold bg-white"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                <option key={p} value={p}>P{p}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Live Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase text-slate-500">Total Class</div>
          <div className="text-lg font-bold font-mono text-slate-900">{totalCount}</div>
        </div>
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase text-emerald-700">Present</div>
          <div className="text-lg font-bold font-mono text-emerald-800">{presentCount}</div>
        </div>
        <div className="bg-red-50/70 border border-red-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase text-red-700">Absent</div>
          <div className="text-lg font-bold font-mono text-red-800">{absentCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase text-blue-700">Recognized</div>
          <div className="text-lg font-bold font-mono text-blue-800">{recognizedFeed.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase text-amber-700">Unrecognized Alerts</div>
          <div className="text-lg font-bold font-mono text-amber-800">{unrecognizedFrames}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[10px] font-bold uppercase text-slate-600">Attendance %</div>
          <div className="text-lg font-bold font-mono text-[#1F3D2B]">{pct}%</div>
        </div>
      </div>

      {subMode === 'scanner' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Live Webcam Feed */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[#1F3D2B]" />
                Classroom Recognition Camera
              </div>
              <div className="flex items-center gap-2">
                {!cameraActive ? (
                  <button
                    type="button"
                    disabled={!canWrite}
                    onClick={() => void startCamera()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Start Scanner
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop
                  </button>
                )}
              </div>
            </div>

            {cameraError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                {cameraError}
              </div>
            )}

            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-900 border border-slate-800 flex items-center justify-center">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              {!cameraActive && (
                <div className="text-center px-5 space-y-2 text-slate-400">
                  <VideoOff className="w-8 h-8 mx-auto" />
                  <p className="text-xs">
                    Start camera to detect &amp; auto-mark enrolled students in {sectionFilter}.
                  </p>
                </div>
              )}

              {cameraActive && detectedBox && (
                <div
                  className={`absolute border-2 rounded-lg pointer-events-none transition-all duration-150 ${
                    detectedBox.matched ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                  style={{
                    left: `${detectedBox.x}%`,
                    top: `${detectedBox.y}%`,
                    width: `${detectedBox.width}%`,
                    height: `${detectedBox.height}%`,
                  }}
                >
                  <span
                    className={`absolute -top-6 left-0 px-2 py-0.5 rounded text-[10px] font-bold text-white whitespace-nowrap ${
                      detectedBox.matched ? 'bg-emerald-600' : 'bg-amber-600'
                    }`}
                  >
                    {detectedBox.label}
                  </span>
                </div>
              )}
              {cameraActive && (
                <div className="absolute inset-x-0 bottom-0 bg-slate-950/80 px-3 py-2 text-xs text-white font-medium">
                  {liveStatus}
                </div>
              )}
            </div>

            {/* Live Recognized Stream */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Live Recognized Students ({recognizedFeed.length})
              </div>
              {recognizedFeed.length === 0 ? (
                <div className="text-xs text-slate-400 py-2">
                  Recognized students will appear here automatically.
                </div>
              ) : (
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {recognizedFeed.map((ev) => (
                    <div
                      key={ev.usn}
                      className="px-3 py-1.5 flex items-center justify-between text-xs bg-emerald-50/40"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{ev.studentName}</span>{' '}
                        <span className="font-mono text-slate-500">({ev.usn})</span>
                      </div>
                      <span className="font-mono text-emerald-700 font-bold">
                        {ev.similarityPct}% · {ev.timeText}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Class Attendance Sheet + Manual Override */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#1F3D2B]" />
                Session Attendance Roster ({totalCount} students)
              </div>
              <button
                type="button"
                disabled={savingBatch || !canWrite}
                onClick={() => void handleSaveClassAttendance()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingBatch
                  ? 'Saving...'
                  : `Save Lecture Attendance (${presentCount}✓ / ${absentCount}✗)`}
              </button>
            </div>

            <div className="max-h-[430px] overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-200">
              {rosterStudents.map((stu) => {
                const key = stu.usn.trim().toUpperCase();
                const status = marksMap[key] || 'A';
                const enrolled = faceProfileByUsn.has(key);
                return (
                  <div
                    key={stu.id}
                    className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                      status === 'P' ? 'bg-emerald-50/50' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      {faceProfileByUsn.get(key)?.previewDataUrl ? (
                        <img
                          src={faceProfileByUsn.get(key)!.previewDataUrl}
                          alt={stu.name}
                          className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-500 shrink-0">
                          {stu.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{stu.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 flex items-center gap-2">
                          <span>{stu.usn}</span>
                          {enrolled ? (
                            <span className="text-emerald-700 font-semibold">· Face Enrolled</span>
                          ) : (
                            <span className="text-amber-600">· Not Enrolled</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!canWrite}
                      onClick={() => handleManualToggle(stu.usn)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-xs border cursor-pointer shrink-0 ${
                        status === 'P'
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                      }`}
                    >
                      {status === 'P' ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                      {status === 'P' ? 'Present' : 'Absent'}
                    </button>
                  </div>
                );
              })}
              {rosterStudents.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  No student records match the active Branch / Semester / Section filters.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Enroll Student Faces Panel */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#2563eb]" />
                Student Biometric Enrollment
              </div>
              {!cameraActive ? (
                <button
                  type="button"
                  disabled={!canWrite || !enrollTargetUsn}
                  onClick={() => void startCamera()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Start Camera
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop Camera
                </button>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Select Student to Enroll
              </label>
              <select
                value={enrollTargetUsn}
                onChange={(e) => {
                  setEnrollTargetUsn(e.target.value);
                  setEnrollSamples([]);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
              >
                {rosterStudents.map((s) => (
                  <option key={s.id} value={s.usn}>
                    {s.usn} — {s.name} ({faceProfileByUsn.has(s.usn.toUpperCase()) ? 'Enrolled ✓' : 'Pending'})
                  </option>
                ))}
              </select>
            </div>

            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-900 border border-slate-800 flex items-center justify-center">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              {!cameraActive && (
                <div className="text-center px-4 text-xs text-slate-400">
                  Start webcam to capture 3 samples OR upload a clear portrait photo below.
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {cameraActive && (
                <button
                  type="button"
                  disabled={savingEnroll || !enrollTargetUsn}
                  onClick={() => void handleCaptureEnrollSample()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-50"
                >
                  {savingEnroll ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  Capture Sample ({enrollSamples.length + 1}/3)
                </button>
              )}

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800 hover:bg-slate-100 cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5 text-[#1F3D2B]" />
                Upload Student Photo
                <input
                  type="file"
                  accept="image/*"
                  disabled={savingEnroll || !enrollTargetUsn || !canWrite}
                  onChange={(e) => void handleUploadEnrollPhoto(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">
              Enrolled Face Directory ({classFaceProfiles.length} / {rosterStudents.length})
            </div>
            <div className="max-h-[430px] overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-200">
              {rosterStudents.map((stu) => {
                const fp = faceProfileByUsn.get(stu.usn.trim().toUpperCase());
                return (
                  <div
                    key={stu.id}
                    onClick={() => setEnrollTargetUsn(stu.usn)}
                    className={`px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer ${
                      enrollTargetUsn === stu.usn ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {fp?.previewDataUrl ? (
                        <img
                          src={fp.previewDataUrl}
                          alt={stu.name}
                          className="w-8 h-8 rounded-full object-cover border border-emerald-300 shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-500 shrink-0">
                          {stu.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{stu.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {stu.usn} · {stu.section}
                        </div>
                      </div>
                    </div>

                    {fp ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                        <CheckCircle2 className="w-3 h-3" />
                        Enrolled ({fp.sampleCount}x)
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-[11px] font-semibold">
                        Not Enrolled
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
