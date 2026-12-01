import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Clock,
  Footprints,
  LocateFixed,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  Share2,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BUILDINGS, GATE, getIstNow, PERIOD_TIMES } from '../data/campusData';
import { AppLogger } from '../lib/logger';
import {
  formatDuration,
  formatEtaMinutesShort,
  getArrivalClockIst,
  getBuildingGpsCoords,
  getCurrentClockIst,
  getDynamicWalkingDirections,
  getRouteMetrics,
  haversineDistanceMeters,
  WALKING_PACE_OPTIONS,
  type WalkingPace,
} from '../lib/wayfinding';
import type { TimetableEntry } from '../types/campus';

interface DirectionsPanelProps {
  selectedId: string;
  originId?: string;
  accessibilityView?: boolean;
  onToggleAccessibilityView?: (next: boolean) => void;
  customDistances?: Record<string, number>;
  onOriginChange?: (originId: string) => void;
  onSelectBuilding?: (buildingId: string) => void;
  onLiveWalkProgressChange?: (progress: number | null) => void;
  requestedRoomKey?: string | null;
  requestedFloorIdx?: number | null;
  requestedTargetView?: 'map' | 'timetable' | null;
  requestedActionToken?: number;
  liveTimetableEntries?: TimetableEntry[];
  onOpenQrScanner?: () => void;
}

type SpeechStatus = 'idle' | 'speaking' | 'paused';
type LiveWalkStatus = 'idle' | 'walking' | 'paused' | 'arrived';

export function DirectionsPanel({
  selectedId,
  originId: controlledOriginId,
  accessibilityView = false,
  onToggleAccessibilityView,
  customDistances,
  onOriginChange,
  onSelectBuilding,
  onLiveWalkProgressChange,
  requestedRoomKey = null,
  requestedFloorIdx = null,
  requestedTargetView = null,
  requestedActionToken = 0,
  liveTimetableEntries = [],
  onOpenQrScanner,
}: DirectionsPanelProps) {
  const building = useMemo(
    () => BUILDINGS.find((b) => b.id === selectedId) || BUILDINGS.find((b) => b.id === 'new')!,
    [selectedId]
  );

  const [localOriginId, setLocalOriginId] = useState<string>('gate');
  const originId = controlledOriginId ?? localOriginId;
  const setOriginId = useCallback(
    (next: string) => {
      setLocalOriginId(next);
      onOriginChange?.(next);
    },
    [onOriginChange]
  );

  const [walkingPace, setWalkingPace] = useState<WalkingPace>('normal');
  const [includeFloorBuffer, setIncludeFloorBuffer] = useState<boolean>(true);
  const [stepFreeRoute, setStepFreeRoute] = useState<boolean>(false);
  const effectiveStepFree = Boolean(accessibilityView || stepFreeRoute);
  const [copiedRoute, setCopiedRoute] = useState<boolean>(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [selectedFloorIdx, setSelectedFloorIdx] = useState(0);
  const [selectedRoomKey, setSelectedRoomKey] = useState<string>('103');
  const [selectedPeriodIdx, setSelectedPeriodIdx] = useState<number>(0);
  const timetableSectionRef = useRef<HTMLDivElement | null>(null);

  // Live Walk + Real-Time ETA Countdown State
  const [liveWalkStatus, setLiveWalkStatus] = useState<LiveWalkStatus>('idle');
  const [elapsedWalkSeconds, setElapsedWalkSeconds] = useState<number>(0);
  const [useLiveGps, setUseLiveGps] = useState<boolean>(false);
  const [gpsStatusText, setGpsStatusText] = useState<string | null>(null);
  const [gpsDistanceMeters, setGpsDistanceMeters] = useState<number | null>(null);
  const [autoSpeakLiveSteps, setAutoSpeakLiveSteps] = useState<boolean>(false);
  const gpsWatchIdRef = useRef<number | null>(null);
  const lastAnnouncedStepRef = useRef<number>(-1);

  // Web Speech API state for hands-free campus navigation
  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [speechRate, setSpeechRate] = useState<number>(1);
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>('idle');
  const [speakingStepIdx, setSpeakingStepIdx] = useState<number | null>(null);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const sessionTokenRef = useRef<number>(0);

  // Keep IST clock & ETA arrival time ticking smoothly every second
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const ist = getIstNow();
  const liveClockIst = getCurrentClockIst(nowMs);
  const activeTimetable = building.timetables?.[selectedRoomKey] || null;
  const matchingLiveRoomEntries = useMemo(() => {
    const rk = (requestedRoomKey || selectedRoomKey || '').trim().toLowerCase();
    return liveTimetableEntries.filter((tt) => {
      const r = tt.room.toLowerCase();
      if (rk && (r === rk || r.includes(rk) || rk.includes(r))) return true;
      return building.rooms.some((br) => r.includes(br.toLowerCase()));
    });
  }, [liveTimetableEntries, requestedRoomKey, selectedRoomKey, building.rooms]);
  const currentDayCode = ist.weekday.slice(0, 3);
  const movedDetail =
    activeTimetable?.periodDetails?.[`${currentDayCode}-${selectedPeriodIdx}`] ||
    activeTimetable?.periodDetails?.[`MON-${selectedPeriodIdx}`];

  const paceSpeedMps =
    WALKING_PACE_OPTIONS.find((p) => p.id === walkingPace)?.speedMps ?? 1.35;
  const floorBufferSeconds =
    includeFloorBuffer && originId !== building.id && (building.floors?.length || 0) > 1 ? 30 : 0;

  const routeMetrics = useMemo(
    () =>
      getRouteMetrics(
        originId,
        building.id,
        paceSpeedMps,
        floorBufferSeconds,
        effectiveStepFree,
        customDistances
      ),
    [originId, building.id, paceSpeedMps, floorBufferSeconds, effectiveStepFree, customDistances]
  );

  // Dynamic walking steps tailored to the chosen origin -> destination
  const dynamicDirections = useMemo(
    () =>
      getDynamicWalkingDirections(
        originId,
        building,
        routeMetrics.distanceMeters,
        effectiveStepFree
      ),
    [originId, building, routeMetrics.distanceMeters, effectiveStepFree]
  );

  const originLabel = useMemo(() => {
    if (originId === 'gate') return GATE.name;
    return BUILDINGS.find((b) => b.id === originId)?.name || GATE.name;
  }, [originId]);

  const gpsActiveOnCampus = useLiveGps && gpsDistanceMeters !== null && gpsDistanceMeters <= 2500;

  const effectiveTotalDistance = gpsActiveOnCampus
    ? gpsDistanceMeters!
    : routeMetrics.distanceMeters;

  const baseEtaSeconds = gpsActiveOnCampus
    ? gpsDistanceMeters! > 8
      ? Math.max(8, Math.round(gpsDistanceMeters! / paceSpeedMps)) +
        floorBufferSeconds +
        (effectiveStepFree ? 15 : 0)
      : 0
    : routeMetrics.etaSeconds;

  const remainingEtaSeconds =
    liveWalkStatus === 'idle'
      ? baseEtaSeconds
      : liveWalkStatus === 'arrived'
        ? 0
        : gpsActiveOnCampus
          ? baseEtaSeconds
          : Math.max(0, routeMetrics.etaSeconds - elapsedWalkSeconds);

  const walkProgress = useMemo(() => {
    if (liveWalkStatus === 'idle') return 0;
    if (liveWalkStatus === 'arrived') return 1;
    if (routeMetrics.etaSeconds <= 0) return 1;
    return Math.min(1, Math.max(0, elapsedWalkSeconds / routeMetrics.etaSeconds));
  }, [elapsedWalkSeconds, liveWalkStatus, routeMetrics.etaSeconds]);

  const remainingDistanceMeters =
    liveWalkStatus === 'idle'
      ? effectiveTotalDistance
      : liveWalkStatus === 'arrived'
        ? 0
        : gpsActiveOnCampus
          ? gpsDistanceMeters!
          : Math.max(0, Math.round(routeMetrics.distanceMeters * (1 - walkProgress)));

  const walkedDistanceMeters = Math.max(0, effectiveTotalDistance - remainingDistanceMeters);
  const arrivalClock = getArrivalClockIst(remainingEtaSeconds, nowMs);

  const activeLiveStepIndex = useMemo(() => {
    if (dynamicDirections.length === 0) return 0;
    const idx = Math.floor(walkProgress * dynamicDirections.length);
    return Math.min(dynamicDirections.length - 1, Math.max(0, idx));
  }, [dynamicDirections.length, walkProgress]);

  const stopGpsWatch = useCallback(() => {
    if (
      typeof navigator !== 'undefined' &&
      navigator.geolocation &&
      gpsWatchIdRef.current !== null
    ) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
  }, []);

  const stopSpeech = useCallback(() => {
    sessionTokenRef.current += 1;
    setSpeechStatus('idle');
    setSpeakingStepIdx(null);
    if (!speechSupported) return;
    try {
      window.speechSynthesis.cancel();
    } catch (err) {
      AppLogger.warn(
        'speech.cancel',
        `Unable to cancel active speech: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [speechSupported]);

  // Populate available Web Speech voices
  useEffect(() => {
    if (!speechSupported) return;
    const loadVoices = () => {
      try {
        const rawList = window.speechSynthesis.getVoices();
        if (rawList.length > 0) {
          const seen = new Set<string>();
          const list = rawList.filter((v) => {
            const id = v.voiceURI || `${v.name}::${v.lang}`;
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          });
          setVoices(list);
          setSelectedVoiceUri((prev) => {
            if (prev && list.some((v) => v.voiceURI === prev)) return prev;
            const preferred =
              list.find((v) => v.lang.toLowerCase() === 'en-in') ||
              list.find((v) => v.lang.toLowerCase().startsWith('en')) ||
              list[0];
            return preferred?.voiceURI || '';
          });
        }
      } catch (err) {
        AppLogger.warn(
          'speech.voices',
          `Failed loading voices: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [speechSupported]);

  // Reset floor tab, live walk, and speech when destination changes
  useEffect(() => {
    setSelectedFloorIdx(0);
    setLiveWalkStatus('idle');
    setElapsedWalkSeconds(0);
    lastAnnouncedStepRef.current = -1;
    onLiveWalkProgressChange?.(null);
    stopSpeech();
  }, [selectedId, onLiveWalkProgressChange, stopSpeech]);

  // Sync room, floor, and scroll target when triggered from QR scanner or deep link
  useEffect(() => {
    if (!requestedActionToken) return;
    if (
      typeof requestedFloorIdx === 'number' &&
      requestedFloorIdx >= 0 &&
      requestedFloorIdx < (building.floors?.length || 1)
    ) {
      setSelectedFloorIdx(requestedFloorIdx);
    }
    if (requestedRoomKey) {
      setSelectedRoomKey(requestedRoomKey);
    }
    if (requestedTargetView === 'timetable') {
      window.setTimeout(() => {
        timetableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 140);
    }
  }, [requestedActionToken, requestedFloorIdx, requestedRoomKey, requestedTargetView, building.floors]);

  // Reset live walk when origin changes
  useEffect(() => {
    setLiveWalkStatus('idle');
    setElapsedWalkSeconds(0);
    lastAnnouncedStepRef.current = -1;
    onLiveWalkProgressChange?.(null);
  }, [originId, onLiveWalkProgressChange]);

  // Push live walk progress to CampusMap
  useEffect(() => {
    if (liveWalkStatus === 'idle') {
      onLiveWalkProgressChange?.(null);
    } else {
      onLiveWalkProgressChange?.(walkProgress);
    }
  }, [liveWalkStatus, walkProgress, onLiveWalkProgressChange]);

  // 1-second timer for Live Walk countdown & progress
  useEffect(() => {
    if (liveWalkStatus !== 'walking') return;
    if (routeMetrics.etaSeconds <= 0) {
      setLiveWalkStatus('arrived');
      return;
    }

    const timer = window.setInterval(() => {
      setElapsedWalkSeconds((prev) => {
        const next = prev + 1;
        if (next >= routeMetrics.etaSeconds) {
          setLiveWalkStatus('arrived');
          return routeMetrics.etaSeconds;
        }
        return next;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [liveWalkStatus, routeMetrics.etaSeconds]);

  // Optional live GPS tracking via navigator.geolocation.watchPosition
  useEffect(() => {
    if (!useLiveGps) {
      stopGpsWatch();
      setGpsDistanceMeters(null);
      setGpsStatusText(null);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusText('GPS sensor unavailable in this browser; using live blueprint pacer.');
      setUseLiveGps(false);
      return;
    }

    setGpsStatusText('Acquiring live GPS fix...');
    const targetGps = getBuildingGpsCoords(building.id);
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const dist = haversineDistanceMeters(
          pos.coords.latitude,
          pos.coords.longitude,
          targetGps.lat,
          targetGps.lng
        );
        setGpsDistanceMeters(dist);
        if (dist > 2500) {
          setGpsStatusText(
            `Off-campus (${(dist / 1000).toFixed(1)} km away) · Using live blueprint pacer`
          );
        } else if (dist <= 12) {
          setGpsStatusText(`Live GPS: Within ${dist} m of ${building.name}`);
          setLiveWalkStatus('arrived');
        } else {
          setGpsStatusText(
            `Live GPS active (±${Math.round(pos.coords.accuracy)} m accuracy)`
          );
        }
      },
      (err) => {
        AppLogger.warn('directions.liveGps', err.message);
        setGpsStatusText(`GPS unavailable (${err.message}); using live blueprint pacer.`);
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 10000 }
    );
    gpsWatchIdRef.current = watchId;

    return () => {
      stopGpsWatch();
    };
  }, [useLiveGps, building.id, building.name, stopGpsWatch]);

  // Clean up speech & GPS on unmount
  useEffect(() => {
    return () => {
      stopSpeech();
      stopGpsWatch();
    };
  }, [stopSpeech, stopGpsWatch]);

  const speakUtteranceQueue = useCallback(
    (items: Array<{ stepIndex: number | null; text: string }>, token: number, cursor = 0) => {
      if (!speechSupported || sessionTokenRef.current !== token) return;
      if (cursor >= items.length) {
        setSpeechStatus('idle');
        setSpeakingStepIdx(null);
        return;
      }

      const item = items[cursor];
      try {
        const utterance = new SpeechSynthesisUtterance(item.text);
        utterance.rate = speechRate;
        utterance.pitch = 1;
        const chosenVoice = voices.find((v) => v.voiceURI === selectedVoiceUri);
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang;
        } else {
          utterance.lang = 'en-IN';
        }

        utterance.onstart = () => {
          if (sessionTokenRef.current !== token) return;
          setSpeechError(null);
          setSpeechStatus('speaking');
          setSpeakingStepIdx(item.stepIndex);
        };

        utterance.onend = () => {
          if (sessionTokenRef.current !== token) return;
          speakUtteranceQueue(items, token, cursor + 1);
        };

        utterance.onerror = (event) => {
          if (sessionTokenRef.current !== token) return;
          if (event.error === 'canceled' || event.error === 'interrupted') {
            setSpeechStatus('idle');
            setSpeakingStepIdx(null);
            return;
          }
          const msg = `Voice narration error (${event.error || 'unknown'}).`;
          setSpeechError(msg);
          setSpeechStatus('idle');
          setSpeakingStepIdx(null);
          AppLogger.warn('speech.utterance', msg);
        };

        window.speechSynthesis.speak(utterance);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setSpeechError(`Unable to start voice guidance: ${msg}`);
        setSpeechStatus('idle');
        setSpeakingStepIdx(null);
        AppLogger.warn('speech.speak', msg);
      }
    },
    [selectedVoiceUri, speechRate, speechSupported, voices]
  );

  // Automatically read each new direction step aloud during Live Walk if enabled
  useEffect(() => {
    if (!autoSpeakLiveSteps || !speechSupported) return;
    if (liveWalkStatus === 'walking' && activeLiveStepIndex !== lastAnnouncedStepRef.current) {
      lastAnnouncedStepRef.current = activeLiveStepIndex;
      const stepText = dynamicDirections[activeLiveStepIndex];
      if (stepText) {
        stopSpeech();
        const token = sessionTokenRef.current;
        setSpeechStatus('speaking');
        speakUtteranceQueue(
          [
            {
              stepIndex: activeLiveStepIndex,
              text: `Step ${activeLiveStepIndex + 1}. ${stepText}`,
            },
          ],
          token,
          0
        );
      }
    } else if (liveWalkStatus === 'arrived' && lastAnnouncedStepRef.current !== 999) {
      lastAnnouncedStepRef.current = 999;
      stopSpeech();
      const token = sessionTokenRef.current;
      setSpeechStatus('speaking');
      speakUtteranceQueue(
        [{ stepIndex: null, text: `You have arrived at ${building.name}.` }],
        token,
        0
      );
    }
  }, [
    activeLiveStepIndex,
    autoSpeakLiveSteps,
    building.name,
    dynamicDirections,
    liveWalkStatus,
    speakUtteranceQueue,
    speechSupported,
    stopSpeech,
  ]);

  const handleSpeakRoute = (startAtStep = 0) => {
    if (!speechSupported) {
      setSpeechError('Text-to-speech is not supported in this browser.');
      return;
    }

    stopSpeech();
    const token = sessionTokenRef.current;
    setSpeechError(null);

    const etaSummary =
      remainingEtaSeconds > 0
        ? `Estimated distance ${remainingDistanceMeters} meters, about ${formatDuration(remainingEtaSeconds)}.`
        : `You are already at ${building.name}.`;

    const queue: Array<{ stepIndex: number | null; text: string }> = [];
    if (startAtStep === 0) {
      queue.push({
        stepIndex: null,
        text: `Walking from ${originLabel} to ${building.name}. ${etaSummary}`,
      });
    }
    dynamicDirections.slice(startAtStep).forEach((step, offset) => {
      const idx = startAtStep + offset;
      queue.push({
        stepIndex: idx,
        text: `Step ${idx + 1}. ${step}`,
      });
    });

    if (queue.length === 0) return;
    setSpeechStatus('speaking');
    speakUtteranceQueue(queue, token, 0);
  };

  const handleSpeakSingleStep = (stepIdx: number, stepText: string) => {
    if (!speechSupported) {
      setSpeechError('Text-to-speech is not supported in this browser.');
      return;
    }
    stopSpeech();
    const token = sessionTokenRef.current;
    setSpeechError(null);
    setSpeechStatus('speaking');
    speakUtteranceQueue(
      [{ stepIndex: stepIdx, text: `Step ${stepIdx + 1} to ${building.name}. ${stepText}` }],
      token,
      0
    );
  };

  const handleTogglePauseResume = () => {
    if (!speechSupported) return;
    try {
      if (speechStatus === 'speaking') {
        window.speechSynthesis.pause();
        setSpeechStatus('paused');
      } else if (speechStatus === 'paused') {
        window.speechSynthesis.resume();
        setSpeechStatus('speaking');
      }
    } catch (err) {
      AppLogger.warn(
        'speech.pauseResume',
        `Unable to pause or resume speech: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleSwapOriginAndDest = () => {
    if (originId === 'gate' || !onSelectBuilding) return;
    const prevOrigin = originId;
    setOriginId(building.id);
    onSelectBuilding(prevOrigin);
  };

  const handleStartLiveWalk = () => {
    if (routeMetrics.etaSeconds <= 0) {
      setLiveWalkStatus('arrived');
      return;
    }
    lastAnnouncedStepRef.current = -1;
    if (liveWalkStatus === 'arrived') {
      setElapsedWalkSeconds(0);
    }
    setLiveWalkStatus('walking');
  };

  const handlePauseLiveWalk = () => {
    setLiveWalkStatus((prev) => (prev === 'walking' ? 'paused' : prev === 'paused' ? 'walking' : prev));
  };

  const handleResetLiveWalk = () => {
    setLiveWalkStatus('idle');
    setElapsedWalkSeconds(0);
    lastAnnouncedStepRef.current = -1;
    onLiveWalkProgressChange?.(null);
  };

  const handleCopyShareRoute = async () => {
    const baseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : '';
    const shareUrl = `${baseUrl}?from=${encodeURIComponent(originId)}&to=${encodeURIComponent(building.id)}`;
    const summary = `AIET Campus Route: ${originLabel} -> ${building.name} (${remainingDistanceMeters} m · ${formatDuration(remainingEtaSeconds)}, reach by ${arrivalClock})${stepFreeRoute ? ' [Step-Free]' : ''}\n${shareUrl}`;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
      } else {
        const el = document.createElement('textarea');
        el.value = summary;
        el.setAttribute('readonly', '');
        el.style.position = 'absolute';
        el.style.left = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopiedRoute(true);
      setShareFeedback('Route summary & deep link copied to clipboard.');
      window.setTimeout(() => {
        setCopiedRoute(false);
        setShareFeedback(null);
      }, 2800);
    } catch (err) {
      AppLogger.warn('directions.share', err instanceof Error ? err.message : String(err));
      setShareFeedback('Unable to copy automatically; copy the address bar link.');
    }
  };

  return (
    <div className="panel directions-panel" id="directionsPanel">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="dp-head">
            <span className="dp-num">{building.code}</span>
            <h2 className="dp-name">{building.name}</h2>
          </div>
          <p className="dp-sub">{building.summary}</p>
          {building.accessibilityNote && (
            <p className="text-[11px] font-semibold text-[#0d9488] mt-0.5">
              {building.hasElevator ? '♿ Elevator + Ramp: ' : 'Access: '}
              {building.accessibilityNote}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className="font-mono text-[11px] font-semibold text-[#8a96b0] tabular-nums">
            {liveClockIst}
          </span>
          {onOpenQrScanner && (
            <button
              type="button"
              onClick={onOpenQrScanner}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#2563eb]/35 bg-[#2563eb]/8 text-[11px] font-bold text-[#2563eb] hover:bg-[#2563eb] hover:text-white transition cursor-pointer"
            >
              <QrCode className="w-3 h-3" />
              Scan QR
            </button>
          )}
        </div>
      </div>

      {/* Walking Distance, Transition ETA & Live Walk Tracker */}
      <div className="mb-3 rounded-lg border border-[#2563eb]/25 bg-[#2563eb]/[0.04] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1a2340]">
            <Footprints className="w-3.5 h-3.5 text-[#0d9488]" />
            <span>Live Walk &amp; Class Transition ETA</span>
          </div>
          <span className="font-mono text-[11px] font-bold text-[#0d9488] tabular-nums">
            {liveWalkStatus === 'arrived'
              ? `Arrived · ${liveClockIst}`
              : remainingEtaSeconds > 0
                ? `Reach by ${arrivalClock}`
                : 'At destination'}
          </span>
        </div>

        {/* Origin & Pace Selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label
              htmlFor="walkOriginSelect"
              className="block text-[10px] font-bold uppercase tracking-wider text-[#4a5878] mb-1"
            >
              Walking From
            </label>
            <div className="flex items-center gap-1">
              <select
                id="walkOriginSelect"
                value={originId}
                onChange={(e) => setOriginId(e.target.value)}
                className="flex-1 min-w-0 rounded border border-[#d4dae8] bg-white px-2 py-1.5 text-xs font-semibold text-[#1a2340] cursor-pointer"
              >
                <option value="gate">Main Gate Entrance</option>
                {BUILDINGS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
              {originId !== 'gate' && originId !== building.id && onSelectBuilding && (
                <button
                  type="button"
                  onClick={handleSwapOriginAndDest}
                  title="Swap origin and destination"
                  aria-label="Swap origin and destination"
                  className="p-1.5 rounded border border-[#d4dae8] bg-white text-[#4a5878] hover:border-[#2563eb] hover:text-[#2563eb] cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="walkPaceSelect"
              className="block text-[10px] font-bold uppercase tracking-wider text-[#4a5878] mb-1"
            >
              Walking Speed
            </label>
            <select
              id="walkPaceSelect"
              value={walkingPace}
              onChange={(e) => setWalkingPace(e.target.value as WalkingPace)}
              className="w-full rounded border border-[#d4dae8] bg-white px-2 py-1.5 text-xs font-semibold text-[#1a2340] cursor-pointer"
            >
              {WALKING_PACE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {(building.floors?.length || 0) > 1 && originId !== building.id && (
            <label className="flex items-center gap-2 text-[11px] text-[#4a5878] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeFloorBuffer}
                onChange={(e) => setIncludeFloorBuffer(e.target.checked)}
                className="rounded border-[#d4dae8] cursor-pointer"
              />
              <span>+30s stairs/floor buffer</span>
            </label>
          )}
          <label className="flex items-center gap-2 text-[11px] text-[#4a5878] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={effectiveStepFree}
              onChange={(e) => {
                setStepFreeRoute(e.target.checked);
                onToggleAccessibilityView?.(e.target.checked);
              }}
              className="rounded border-[#d4dae8] cursor-pointer"
            />
            <span>Step-Free / Ramp Access (+15s)</span>
          </label>
        </div>

        {/* Key ETA Readout Tiles */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-md border border-[#d4dae8] bg-white px-2.5 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
              {liveWalkStatus === 'walking' || liveWalkStatus === 'paused'
                ? 'Remaining ETA'
                : 'Est. Time'}
            </div>
            <div className="text-sm font-bold text-[#1a2340] font-mono tabular-nums mt-0.5">
              {liveWalkStatus === 'arrived'
                ? '0 sec'
                : formatDuration(remainingEtaSeconds)}
            </div>
          </div>
          <div className="rounded-md border border-[#d4dae8] bg-white px-2.5 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
              {liveWalkStatus === 'walking' || liveWalkStatus === 'paused'
                ? 'Left to Walk'
                : 'Distance'}
            </div>
            <div className="text-sm font-bold text-[#2563eb] font-mono tabular-nums mt-0.5">
              {remainingDistanceMeters} m
            </div>
          </div>
          <div className="rounded-md border border-[#d4dae8] bg-white px-2.5 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
              {liveWalkStatus !== 'idle' ? 'Walked' : 'Quick Read'}
            </div>
            <div className="text-sm font-bold text-[#0d9488] font-mono tabular-nums mt-0.5">
              {liveWalkStatus !== 'idle'
                ? `${walkedDistanceMeters} m`
                : formatEtaMinutesShort(remainingEtaSeconds)}
            </div>
          </div>
        </div>

        {/* Live Walk Progress & Action Bar */}
        {liveWalkStatus !== 'idle' && (
          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#1a2340]">
                {liveWalkStatus === 'arrived'
                  ? `Arrived at ${building.name}!`
                  : `Live Walk · Step ${activeLiveStepIndex + 1} of ${dynamicDirections.length}`}
              </span>
              <span className="font-mono font-bold text-[#0d9488] tabular-nums">
                {Math.round(walkProgress * 100)}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#e2e7f2] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#2563eb] to-[#0d9488] transition-all duration-500"
                style={{ width: `${Math.round(walkProgress * 100)}%` }}
              />
            </div>
            {liveWalkStatus !== 'arrived' && dynamicDirections[activeLiveStepIndex] && (
              <p className="text-[11px] text-[#4a5878] leading-snug">
                <strong className="text-[#1a2340]">Go:</strong>{' '}
                {dynamicDirections[activeLiveStepIndex]}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {liveWalkStatus === 'idle' || liveWalkStatus === 'arrived' ? (
            <button
              type="button"
              disabled={originId === building.id}
              onClick={handleStartLiveWalk}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#0d9488] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Play className="w-3.5 h-3.5" />
              {liveWalkStatus === 'arrived' ? 'Walk Again' : 'Start Live Walk'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handlePauseLiveWalk}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#d97706] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
              >
                {liveWalkStatus === 'paused' ? (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Resume Walk
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    Pause Walk
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleResetLiveWalk}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#d4dae8] bg-white text-[#4a5878] text-xs font-bold hover:text-[#1a2340] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setUseLiveGps((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-xs font-bold ml-auto cursor-pointer transition ${
              useLiveGps
                ? 'border-[#0d9488] bg-[#0d9488]/10 text-[#0d9488]'
                : 'border-[#d4dae8] bg-white text-[#4a5878] hover:border-[#2563eb]'
            }`}
          >
            <LocateFixed className="w-3.5 h-3.5" />
            {useLiveGps ? 'Live GPS On' : 'Use Live GPS'}
          </button>

          <button
            type="button"
            onClick={handleCopyShareRoute}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-xs font-bold cursor-pointer transition ${
              copiedRoute
                ? 'border-[#0d9488] bg-[#0d9488]/10 text-[#0d9488]'
                : 'border-[#d4dae8] bg-white text-[#4a5878] hover:border-[#2563eb]'
            }`}
            title="Copy route, ETA & shareable map link"
          >
            {copiedRoute ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
            {copiedRoute ? 'Copied' : 'Share Route'}
          </button>
        </div>

        {speechSupported && (
          <label className="flex items-center gap-2 text-[11px] text-[#4a5878] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSpeakLiveSteps}
              onChange={(e) => setAutoSpeakLiveSteps(e.target.checked)}
              className="rounded border-[#d4dae8] cursor-pointer"
            />
            <span>Auto-speak turn-by-turn directions while walking live</span>
          </label>
        )}

        {shareFeedback && (
          <p className="text-[11px] font-semibold text-[#0d9488]">{shareFeedback}</p>
        )}

        {gpsStatusText && (
          <p className="text-[11px] font-mono text-[#4a5878]">{gpsStatusText}</p>
        )}
      </div>

      {/* Hands-Free Voice Navigation Controls (Web Speech API) */}
      <div className="mb-3 rounded-lg border border-[#d4dae8] bg-[#f5f7fc] p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1a2340]">
            {speechSupported ? (
              <Volume2 className="w-3.5 h-3.5 text-[#2563eb]" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-[#8a96b0]" />
            )}
            <span>Hands-Free Voice Guide</span>
          </div>

          {speechStatus !== 'idle' && (
            <span className="text-[11px] font-mono font-semibold text-[#0d9488] tabular-nums">
              {speechStatus === 'paused'
                ? 'Paused'
                : speakingStepIdx !== null
                  ? `Speaking step ${speakingStepIdx + 1} of ${dynamicDirections.length}`
                  : 'Announcing route...'}
            </span>
          )}
        </div>

        {speechSupported ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {speechStatus === 'idle' ? (
              <button
                type="button"
                onClick={() => handleSpeakRoute(0)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Read Route Aloud
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleTogglePauseResume}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#d97706] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
                >
                  {speechStatus === 'paused' ? (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Pause
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={stopSpeech}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#dc2626]/40 bg-white text-[#dc2626] text-xs font-bold hover:bg-red-50 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Stop
                </button>
              </>
            )}

            <label className="inline-flex items-center gap-1 ml-auto text-[11px] font-semibold text-[#4a5878]">
              <span>Speed</span>
              <select
                aria-label="Voice speed"
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="rounded border border-[#d4dae8] bg-white px-1.5 py-1 text-[11px] font-mono text-[#1a2340] cursor-pointer"
              >
                <option value={0.85}>0.85x</option>
                <option value={1}>1.0x</option>
                <option value={1.2}>1.2x</option>
              </select>
            </label>

            {voices.length > 0 && (
              <select
                aria-label="Navigation voice"
                value={selectedVoiceUri}
                onChange={(e) => setSelectedVoiceUri(e.target.value)}
                className="w-full sm:w-auto max-w-full rounded border border-[#d4dae8] bg-white px-2 py-1 text-[11px] text-[#1a2340] cursor-pointer truncate"
              >
                {voices.map((v, idx) => (
                  <option key={`${v.voiceURI || v.name}-${v.lang}-${idx}`} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-[#4a5878]">
            Web Speech synthesis is unavailable in this browser environment.
          </p>
        )}

        {speechError && (
          <p className="text-[11px] font-semibold text-[#dc2626]">{speechError}</p>
        )}
      </div>

      {/* Dynamic Route Header + Walking Directions */}
      <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
        Route Directions: {originLabel} → {building.name}
      </div>
      <ol className="steps">
        {dynamicDirections.map((step, idx) => {
          const isSpeakingThisStep = speakingStepIdx === idx && speechStatus !== 'idle';
          const isCurrentLiveStep = liveWalkStatus === 'walking' && activeLiveStepIndex === idx;
          return (
            <li
              key={`${originId}-${building.id}-${idx}-${step}`}
              className={
                isSpeakingThisStep
                  ? 'bg-[#2563eb]/8 rounded-md px-2 -mx-2 border-l-2 border-l-[#2563eb]'
                  : isCurrentLiveStep
                    ? 'bg-[#0d9488]/8 rounded-md px-2 -mx-2 border-l-2 border-l-[#0d9488]'
                    : ''
              }
            >
              <span className="n">{idx + 1}</span>
              <span className="route-arrow" aria-hidden="true" />
              <div className="flex items-start justify-between gap-2">
                <span
                  className={
                    isSpeakingThisStep || isCurrentLiveStep
                      ? 'text-[#1a2340] font-semibold'
                      : 'text-[#1a2340]'
                  }
                >
                  {step}
                </span>
                {speechSupported && (
                  <button
                    type="button"
                    onClick={() => handleSpeakSingleStep(idx, step)}
                    title={`Speak step ${idx + 1}`}
                    aria-label={`Speak step ${idx + 1}`}
                    className={`shrink-0 p-1 rounded border transition cursor-pointer ${
                      isSpeakingThisStep
                        ? 'border-[#2563eb] bg-[#2563eb] text-white'
                        : 'border-[#d4dae8] bg-[#f5f7fc] text-[#4a5878] hover:border-[#2563eb] hover:text-[#2563eb]'
                    }`}
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {/* Rooms / Key Spaces */}
      <div className="mt-3.5 pt-3.5 border-t border-[#d4dae8]">
        <h4 className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0] mb-2">
          Key Rooms &amp; Counters
        </h4>
        <div className="flex flex-wrap">
          {building.rooms.map((room) => (
            <span key={room} className="room-chip">
              {room}
            </span>
          ))}
        </div>
      </div>

      {/* Floor Directory (e.g. New Building) */}
      {building.floors && building.floors.length > 0 && (
        <div className="mt-4 pt-3.5 border-t border-[#d4dae8] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
              Floor Directory
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {building.floors.map((fl, idx) => (
                <button
                  key={fl.name}
                  type="button"
                  onClick={() => setSelectedFloorIdx(idx)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold border transition cursor-pointer ${
                    selectedFloorIdx === idx
                      ? 'border-[#d97706] text-[#d97706] bg-[#d97706]/10'
                      : 'border-[#d4dae8] bg-[#f5f7fc] text-[#4a5878] hover:border-[#d97706]'
                  }`}
                >
                  {fl.name}
                </button>
              ))}
            </div>
          </div>

          <div className="text-xs text-[#4a5878]">
            Head Wing: <strong className="text-[#1a2340]">{building.floors[selectedFloorIdx]?.hod}</strong>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(building.floors[selectedFloorIdx]?.rooms || []).map((roomLabel) => {
              const roomCode = roomLabel.split(' ')[0];
              const hasTimetable = Boolean(building.timetables?.[roomCode]);
              return (
                <button
                  key={roomLabel}
                  type="button"
                  disabled={!hasTimetable}
                  onClick={() => hasTimetable && setSelectedRoomKey(roomCode)}
                  className={`text-left px-3 py-2 rounded-md border text-xs transition ${
                    hasTimetable
                      ? selectedRoomKey === roomCode
                        ? 'border-[#d97706] bg-[#d97706]/10 font-bold text-[#1a2340] cursor-pointer'
                        : 'border-[#d4dae8] bg-[#f5f7fc] hover:border-[#d97706] text-[#1a2340] cursor-pointer'
                      : 'border-[#e2e7f2] bg-[#f5f7fc]/70 text-[#4a5878] cursor-default'
                  }`}
                >
                  <div>{roomLabel}</div>
                  {hasTimetable && (
                    <span className="text-[10px] font-bold text-[#d97706]">View Timetable</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Room Timetable Grid */}
      {(activeTimetable || matchingLiveRoomEntries.length > 0) && (
        <div
          id="roomTimetableSection"
          ref={timetableSectionRef}
          className="mt-4 pt-3.5 border-t border-[#d4dae8] space-y-2.5"
        >
          {activeTimetable ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#1a2340]">{activeTimetable.title}</h3>
                  <p className="text-xs text-[#4a5878]">
                    Section {activeTimetable.section}
                    {activeTimetable.studentCount ? ` · ${activeTimetable.studentCount} students` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {Object.keys(building.timetables || {}).map((rk) => (
                    <button
                      key={rk}
                      type="button"
                      onClick={() => setSelectedRoomKey(rk)}
                      className={`px-2.5 py-1 rounded text-xs font-bold border cursor-pointer ${
                        selectedRoomKey === rk
                          ? 'bg-[#2563eb] text-white border-[#2563eb]'
                          : 'bg-[#f5f7fc] text-[#4a5878] border-[#d4dae8]'
                      }`}
                    >
                      Room {rk}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-1">
                {PERIOD_TIMES.map((p, i) => {
                  const isNow = ist.minutes >= p.start && ist.minutes < p.end;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setSelectedPeriodIdx(i)}
                      className={`px-2 py-1 rounded border text-[10px] font-mono tabular-nums cursor-pointer ${
                        selectedPeriodIdx === i
                          ? 'bg-[#d97706] text-white border-[#d97706]'
                          : isNow
                            ? 'bg-[#0d9488]/10 text-[#0d9488] border-[#0d9488]/40'
                            : 'bg-[#f5f7fc] text-[#4a5878] border-[#d4dae8]'
                      }`}
                    >
                      P{i + 1} · {p.label}
                    </button>
                  );
                })}
              </div>

              {movedDetail && (
                <div className="border-l-4 border-[#d97706] bg-[#d97706]/10 px-3 py-2 text-xs text-[#1a2340] flex items-start gap-2 rounded-r">
                  <Clock className="w-4 h-4 text-[#d97706] shrink-0 mt-0.5" />
                  <div>
                    <strong>Room Relocated ({movedDetail.reason}):</strong> {movedDetail.location}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto border border-[#d4dae8] rounded-md">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-[#eef1f8] text-[#2563eb] border-b border-[#d4dae8]">
                      <th className="px-2 py-1.5 text-left font-bold">Day</th>
                      {PERIOD_TIMES.map((p, idx) => (
                        <th
                          key={p.label}
                          className={`px-2 py-1.5 text-left font-mono whitespace-nowrap ${
                            idx === selectedPeriodIdx ? 'bg-[#d97706]/15 text-[#b45309]' : ''
                          }`}
                        >
                          P{idx + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e2e7f2]">
                    {activeTimetable.rows.map((row) => {
                      const isTodayRow = row[0] === currentDayCode;
                      return (
                        <tr key={row[0]} className={isTodayRow ? 'bg-[#d97706]/5' : 'bg-white'}>
                          <td className="px-2 py-1.5 font-mono font-bold text-[#1a2340]">{row[0]}</td>
                          {row.slice(1).map((cell, cIdx) => (
                            <td
                              key={`${row[0]}-${cIdx}`}
                              className={`px-2 py-1.5 text-[#4a5878] whitespace-nowrap ${
                                cIdx === selectedPeriodIdx ? 'bg-[#d97706]/10 font-bold text-[#1a2340]' : ''
                              }`}
                            >
                              {cell || '—'}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {matchingLiveRoomEntries.length > 0 && (
            <div className="rounded-md border border-[#d4dae8] bg-[#f5f7fc] p-2.5 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#2563eb]">
                Live Room Schedule ({requestedRoomKey || building.name})
              </div>
              <div className="space-y-1">
                {matchingLiveRoomEntries.slice(0, 6).map((tt) => (
                  <div
                    key={tt.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-white border border-[#e2e7f2] px-2.5 py-1.5 text-xs"
                  >
                    <div>
                      <span className="font-bold text-[#1a2340]">{tt.subject}</span>
                      <span className="text-[#4a5878]"> · {tt.section} · {tt.teacher}</span>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-[#0d9488] tabular-nums">
                      {tt.day} {tt.startTime}–{tt.endTime} · {tt.room}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
