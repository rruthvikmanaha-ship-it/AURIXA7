import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  Building2,
  CalendarClock,
  Camera,
  CheckCircle2,
  Download,
  ImageUp,
  MapPin,
  QrCode,
  RefreshCw,
  SwitchCamera,
  X,
} from 'lucide-react';
import { BUILDINGS } from '../data/campusData';
import { AppLogger } from '../lib/logger';
import {
  getActiveClassSummaryForRoom,
  resolveQrCampusPayload,
  SAMPLE_QR_PLACARDS,
  type ResolvedQrDestination,
} from '../lib/qrCampusResolver';
import type { ClassroomDetail, TimetableEntry } from '../types/campus';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  classroomDetails: ClassroomDetail[];
  timetable: TimetableEntry[];
  onNavigateToDestination: (
    resolved: ResolvedQrDestination,
    targetView: 'map' | 'timetable'
  ) => void;
}

type ModalTab = 'camera' | 'placards';
type CameraState = 'idle' | 'starting' | 'active' | 'error';

export function QrScannerModal({
  open,
  onClose,
  classroomDetails,
  timetable,
  onNavigateToDestination,
}: QrScannerModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('camera');
  const [cameraState, setCameraState] = useState<CameraState>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [autoJumpEnabled, setAutoJumpEnabled] = useState<boolean>(false);

  const [manualInput, setManualInput] = useState<string>('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [resolvedResult, setResolvedResult] = useState<ResolvedQrDestination | null>(null);

  // Placard generator state
  const [placardBuildingId, setPlacardBuildingId] = useState<string>('new');
  const [placardRoom, setPlacardRoom] = useState<string>('103');
  const [placardAction, setPlacardAction] = useState<'timetable' | 'map'>('timetable');
  const [placardQrDataUrl, setPlacardQrDataUrl] = useState<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanCheckRef = useRef<number>(0);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore stop failures
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraState('idle');
  }, []);

  const handleDecodedPayload = useCallback(
    (payload: string, sourceLabel: string) => {
      const resolved = resolveQrCampusPayload(payload, classroomDetails, timetable);
      if (!resolved) {
        setScanError(
          `Scanned QR ("${payload.slice(0, 60)}") did not match an Alva's campus building or room.`
        );
        return false;
      }

      setScanError(null);
      setResolvedResult(resolved);
      AppLogger.info(
        'qr.scan',
        `Resolved ${sourceLabel} -> ${resolved.building.name}${resolved.roomKey ? ` (${resolved.roomKey})` : ''}`
      );

      if (autoJumpEnabled) {
        stopCamera();
        onNavigateToDestination(resolved, resolved.preferredAction);
        onClose();
      }
      return true;
    },
    [autoJumpEnabled, classroomDetails, onClose, onNavigateToDestination, stopCamera, timetable]
  );

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError(null);
    setScanError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraState('error');
      setCameraError(
        'Live camera access requires a secure browser context with camera hardware. Use "Upload QR Image" or "Placard Codes" below.'
      );
      return;
    }

    setCameraState('starting');
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      const videoEl = videoRef.current;
      if (!videoEl) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      videoEl.srcObject = stream;
      videoEl.setAttribute('playsinline', 'true');
      await videoEl.play();
      setCameraState('active');

      const scanFrame = (timestamp: number) => {
        if (!streamRef.current || !videoRef.current) return;
        const vid = videoRef.current;

        if (timestamp - lastScanCheckRef.current >= 90 && vid.readyState >= 2 && vid.videoWidth > 0) {
          lastScanCheckRef.current = timestamp;
          let canvas = canvasRef.current;
          if (!canvas) {
            canvas = document.createElement('canvas');
            canvasRef.current = canvas;
          }
          const targetW = Math.min(720, vid.videoWidth);
          const scale = targetW / vid.videoWidth;
          const targetH = Math.max(1, Math.round(vid.videoHeight * scale));
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(vid, 0, 0, targetW, targetH);
            const imgData = ctx.getImageData(0, 0, targetW, targetH);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'dontInvert',
            });
            if (decoded?.data) {
              const matched = handleDecodedPayload(decoded.data, 'camera QR');
              if (matched) {
                stopCamera();
                return;
              }
            }
          }
        }

        rafRef.current = window.requestAnimationFrame(scanFrame);
      };

      rafRef.current = window.requestAnimationFrame(scanFrame);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      const msg = err instanceof Error ? err.message : String(err);
      AppLogger.warn('qr.camera', `Camera start failed (${name}): ${msg}`);
      setCameraState('error');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was denied. Allow camera access in your browser site settings, or upload a QR placard photo below.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(
          'No camera device was detected on this machine. Upload a QR photo or test a placard code below.'
        );
      } else {
        setCameraError(
          `Unable to start device camera (${msg}). You can still upload a QR image or scan/generate placards.`
        );
      }
    }
  }, [facingMode, handleDecodedPayload, stopCamera]);

  // Start camera automatically when modal opens on Camera tab; always clean up on close/unmount
  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    if (activeTab === 'camera' && !resolvedResult) {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [open, activeTab, facingMode, resolvedResult, startCamera, stopCamera]);

  // Reset transient errors when modal closes
  useEffect(() => {
    if (!open) {
      setScanError(null);
      setCameraError(null);
      setResolvedResult(null);
    }
  }, [open]);

  // Generate QR placard preview PNG using `qrcode`
  const placardBuilding = useMemo(
    () => BUILDINGS.find((b) => b.id === placardBuildingId) || BUILDINGS[0],
    [placardBuildingId]
  );

  const placardPayload = useMemo(() => {
    const base =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : 'https://aiet-wayfinder.app/';
    const params = new URLSearchParams();
    params.set('to', placardBuilding.id);
    if (placardRoom.trim()) {
      params.set('room', placardRoom.trim());
    }
    params.set('action', placardAction);
    return `${base}?${params.toString()}`;
  }, [placardBuilding.id, placardRoom, placardAction]);

  useEffect(() => {
    if (!open || activeTab !== 'placards') return;
    let cancelled = false;
    QRCode.toDataURL(placardPayload, {
      width: 240,
      margin: 2,
      color: { dark: '#1a2340', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setPlacardQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPlacardQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, placardPayload]);

  const handleUploadQrImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxSide = 1200;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setScanError('Unable to decode image buffer.');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (!code?.data) {
          setScanError('No readable QR code found in the selected image. Try a clearer photo.');
          return;
        }
        handleDecodedPayload(code.data, 'uploaded QR image');
      };
      img.onerror = () => setScanError('Could not read the uploaded image file.');
      if (typeof reader.result === 'string') {
        img.src = reader.result;
      }
    };
    reader.readAsDataURL(file);
  };

  if (!open) return null;

  const activeSummary = resolvedResult
    ? getActiveClassSummaryForRoom(
        resolvedResult.building,
        resolvedResult.roomKey,
        resolvedResult.matchingTimetableEntries
      )
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scan Campus QR Placard"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-[#d4dae8] bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#e2e7f2] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#2563eb]/10 text-[#2563eb] flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#1a2340] truncate">
                QR Sign &amp; Room Placard Scanner
              </h2>
              <p className="text-xs text-[#4a5878] truncate">
                Scan any room placard or building sign to jump on the map or retrieve its timetable.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close QR scanner"
            className="p-1.5 rounded-md border border-[#d4dae8] text-[#4a5878] hover:text-[#1a2340] hover:bg-[#f5f7fc] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-3 pb-2 border-b border-[#e2e7f2] bg-[#f5f7fc]">
          <div className="inline-flex rounded-md border border-[#d4dae8] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('camera')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-bold cursor-pointer whitespace-nowrap ${
                activeTab === 'camera'
                  ? 'bg-[#2563eb] text-white'
                  : 'text-[#4a5878] hover:text-[#1a2340]'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              Camera Scanner
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('placards')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-bold cursor-pointer whitespace-nowrap ${
                activeTab === 'placards'
                  ? 'bg-[#1a2340] text-white'
                  : 'text-[#4a5878] hover:text-[#1a2340]'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              Campus QR Placards
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4a5878] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoJumpEnabled}
              onChange={(e) => setAutoJumpEnabled(e.target.checked)}
              className="rounded border-[#d4dae8] cursor-pointer"
            />
            Auto-jump immediately on scan
          </label>
        </div>

        <div className="p-5 space-y-4">
          {/* Decoded Destination Result Card */}
          {resolvedResult && (
            <div className="rounded-lg border border-[#0d9488]/40 bg-[#0d9488]/[0.06] p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0d9488]">
                    <CheckCircle2 className="w-4 h-4" />
                    Placard Verified · {resolvedResult.building.code}
                  </div>
                  <h3 className="text-base font-bold text-[#1a2340]">
                    {resolvedResult.building.name}
                    {resolvedResult.roomLabel ? ` · ${resolvedResult.roomLabel}` : ''}
                  </h3>
                  <div className="text-xs text-[#4a5878]">
                    {resolvedResult.floorName || 'Ground Level'}
                    {resolvedResult.classroomMeta
                      ? ` · Capacity ${resolvedResult.classroomMeta.capacity} · ${resolvedResult.classroomMeta.roomType}`
                      : ''}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setResolvedResult(null);
                    setScanError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#d4dae8] bg-white text-xs font-bold text-[#4a5878] hover:text-[#1a2340] cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Scan Another
                </button>
              </div>

              {activeSummary && (
                <div className="rounded-md border border-[#d4dae8] bg-white px-3 py-2 text-xs text-[#1a2340]">
                  <span className="font-bold text-[#2563eb]">Schedule Preview: </span>
                  {activeSummary}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    onNavigateToDestination(resolvedResult, 'map');
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Jump to Map Destination
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    onNavigateToDestination(resolvedResult, 'timetable');
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0d9488] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  Retrieve Room Timetable
                </button>
              </div>
            </div>
          )}

          {scanError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {scanError}
            </div>
          )}

          {activeTab === 'camera' ? (
            <>
              {/* Live Camera Feed */}
              {!resolvedResult && (
                <div className="space-y-2.5">
                  <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-[#d4dae8] bg-slate-950 flex items-center justify-center">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className={`h-full w-full object-cover ${cameraState === 'active' ? 'block' : 'hidden'}`}
                    />

                    {/* Reticle Guide */}
                    {cameraState === 'active' && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="w-44 h-44 sm:w-52 sm:h-52 border-2 border-white/85 rounded-xl shadow-[0_0_0_9999px_rgba(15,23,42,0.42)] relative">
                          <span className="absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold text-white bg-slate-900/80 px-2.5 py-0.5 rounded">
                            Align room or building QR inside frame
                          </span>
                        </div>
                      </div>
                    )}

                    {cameraState === 'starting' && (
                      <div className="text-center text-white space-y-1.5 px-4">
                        <Camera className="w-7 h-7 mx-auto text-blue-400 animate-pulse" />
                        <div className="text-xs font-bold">Requesting device camera...</div>
                      </div>
                    )}

                    {(cameraState === 'error' || cameraState === 'idle') && (
                      <div className="text-center text-slate-200 space-y-2.5 px-6 max-w-md">
                        <Camera className="w-8 h-8 mx-auto text-slate-400" />
                        <div className="text-xs font-semibold leading-relaxed">
                          {cameraError || 'Camera preview is paused.'}
                        </div>
                        <button
                          type="button"
                          onClick={() => void startCamera()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563eb] text-white text-xs font-bold hover:brightness-110 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Retry Camera
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Camera Controls Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#d4dae8] bg-[#f5f7fc] text-xs font-bold text-[#1a2340] hover:border-[#2563eb] cursor-pointer"
                      >
                        <SwitchCamera className="w-3.5 h-3.5 text-[#2563eb]" />
                        {facingMode === 'environment' ? 'Rear Camera' : 'Front Camera'}
                      </button>

                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#d4dae8] bg-white text-xs font-bold text-[#1a2340] hover:border-[#0d9488] cursor-pointer">
                        <ImageUp className="w-3.5 h-3.5 text-[#0d9488]" />
                        Upload QR Image
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUploadQrImage}
                          className="sr-only"
                        />
                      </label>
                    </div>

                    <span className="text-[11px] font-mono text-[#8a96b0]">
                      {cameraState === 'active' ? 'Scanning frames...' : 'Fallback image/code ready'}
                    </span>
                  </div>
                </div>
              )}

              {/* Direct Placard Code Entry & Quick Test Signs */}
              <div className="border-t border-[#e2e7f2] pt-3.5 space-y-2.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (manualInput.trim()) {
                      handleDecodedPayload(manualInput.trim(), 'manual sign code');
                    }
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    placeholder="Enter placard code or room (e.g. AIET:NB:103, Room 203 Lab, Library)"
                    className="flex-1 min-w-[220px] rounded-md border border-[#d4dae8] bg-white px-3 py-1.5 text-xs text-[#1a2340] outline-none focus:border-[#2563eb]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-md bg-[#1a2340] text-white text-xs font-bold hover:brightness-110 cursor-pointer"
                  >
                    Resolve Sign
                  </button>
                </form>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0] mb-1.5">
                    Quick Campus Door Placards
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {SAMPLE_QR_PLACARDS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleDecodedPayload(preset.payload, preset.label)}
                        className="flex items-center justify-between gap-2 rounded-md border border-[#d4dae8] bg-[#f5f7fc] px-2.5 py-1.5 text-left hover:border-[#2563eb] cursor-pointer transition"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#1a2340] truncate">
                            {preset.label}
                          </div>
                          <div className="text-[10px] text-[#4a5878] truncate">
                            {preset.subtitle}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] font-bold text-[#2563eb] shrink-0">
                          Open
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* Printable / Scannable Campus QR Placard Studio */
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              <div className="space-y-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4a5878] mb-1">
                    Building Sign
                  </label>
                  <select
                    value={placardBuildingId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setPlacardBuildingId(nextId);
                      const b = BUILDINGS.find((item) => item.id === nextId);
                      setPlacardRoom(b?.rooms[0] || '');
                    }}
                    className="w-full rounded-md border border-[#d4dae8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1a2340]"
                  >
                    {BUILDINGS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4a5878] mb-1">
                    Room / Hall Identifier (Optional)
                  </label>
                  <input
                    type="text"
                    value={placardRoom}
                    onChange={(e) => setPlacardRoom(e.target.value)}
                    placeholder="e.g. 103, 104, Room 203 Lab"
                    className="w-full rounded-md border border-[#d4dae8] bg-white px-2.5 py-1.5 text-xs text-[#1a2340]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4a5878] mb-1">
                    Default Scan Action
                  </label>
                  <div className="inline-flex rounded-md border border-[#d4dae8] bg-[#f5f7fc] p-0.5">
                    <button
                      type="button"
                      onClick={() => setPlacardAction('timetable')}
                      className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                        placardAction === 'timetable'
                          ? 'bg-[#0d9488] text-white'
                          : 'text-[#4a5878]'
                      }`}
                    >
                      Retrieve Timetable
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlacardAction('map')}
                      className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                        placardAction === 'map'
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#4a5878]'
                      }`}
                    >
                      Jump to Map
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleDecodedPayload(placardPayload, 'generated placard')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    Test Placard Now
                  </button>
                  {placardQrDataUrl && (
                    <a
                      href={placardQrDataUrl}
                      download={`AIET-${placardBuilding.code}${placardRoom ? `-${placardRoom.replace(/\s+/g, '_')}` : ''}-QR.png`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#d4dae8] bg-white text-xs font-bold text-[#1a2340] hover:border-[#2563eb]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PNG
                    </a>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[#d4dae8] bg-[#f5f7fc] p-4 text-center space-y-2">
                {placardQrDataUrl ? (
                  <img
                    src={placardQrDataUrl}
                    alt={`QR placard for ${placardBuilding.name} ${placardRoom}`}
                    className="w-44 h-44 mx-auto rounded-md border border-[#d4dae8] bg-white p-1.5"
                  />
                ) : (
                  <div className="w-44 h-44 mx-auto rounded-md border border-[#d4dae8] bg-white flex items-center justify-center text-xs text-[#8a96b0]">
                    Generating QR...
                  </div>
                )}
                <div className="text-xs font-bold text-[#1a2340]">
                  {placardBuilding.name}
                  {placardRoom.trim() ? ` · ${placardRoom.trim()}` : ''}
                </div>
                <div className="text-[10px] font-mono text-[#4a5878] break-all">
                  {placardPayload}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
