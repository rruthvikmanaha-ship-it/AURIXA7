import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Accessibility, Box, ChevronDown, ChevronRight, ChevronUp, Eye, Flame, Globe, Map as MapIcon, MapPin, Navigation, QrCode, Undo2, Users, X } from 'lucide-react';
import { motion } from 'motion/react';
import { BUILDINGS, GATE } from '../data/campusData';
import {
  computeCampusCrowdSnapshot,
  CROWD_PREVIEW_SLOTS,
  getCrowdTierColors,
} from '../lib/crowdSimulation';
import type { QrBreadcrumbStep } from '../lib/qrCampusResolver';
import {
  formatEtaMinutesShort,
  getRouteMetrics,
  interpolateAlongPolyline,
  isBuildingElevatorEquipped,
} from '../lib/wayfinding';
import type { ClassroomDetail, TimetableEntry } from '../types/campus';

const Campus3DView = lazy(() =>
  import('./Campus3DView').then((m) => ({ default: m.Campus3DView }))
);
const SatelliteCampusView = lazy(() =>
  import('./SatelliteCampusView').then((m) => ({ default: m.SatelliteCampusView }))
);

interface CampusMapProps {
  selectedId: string;
  originId?: string;
  liveWalkProgress?: number | null;
  timetable?: TimetableEntry[];
  accessibilityView?: boolean;
  onToggleAccessibilityView?: (next: boolean) => void;
  customDistances?: Record<string, number>;
  classroomDetails?: ClassroomDetail[];
  onSelectBuilding: (id: string) => void;
  onOpenQrScanner?: () => void;
  qrBreadcrumbs?: QrBreadcrumbStep[];
  qrBreadcrumbIndex?: number;
  onSelectQrBreadcrumb?: (index: number) => void;
  onClearQrBreadcrumbs?: () => void;
  matchedIds?: Set<string>;
  searchQuery?: string;
}

export function CampusMap({
  selectedId,
  originId = 'gate',
  liveWalkProgress = null,
  timetable = [],
  accessibilityView = false,
  onToggleAccessibilityView,
  customDistances,
  classroomDetails = [],
  onSelectBuilding,
  onOpenQrScanner,
  qrBreadcrumbs = [],
  qrBreadcrumbIndex = -1,
  onSelectQrBreadcrumb,
  onClearQrBreadcrumbs,
  matchedIds = new Set<string>(),
  searchQuery = '',
}: CampusMapProps) {
  const [mapMode, setMapMode] = useState<'2d' | 'satellite' | '3d'>('2d');
  const [localAccessibilityView, setLocalAccessibilityView] = useState(false);
  const isAccessibilityView = accessibilityView ?? localAccessibilityView;
  const activeCrumbRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (qrBreadcrumbIndex >= 0 && activeCrumbRef.current) {
      activeCrumbRef.current.scrollIntoView({
        behavior: 'smooth',
        inline: 'nearest',
        block: 'nearest',
      });
    }
  }, [qrBreadcrumbIndex, qrBreadcrumbs.length]);

  const setAccessibilityMode = (next: boolean) => {
    setLocalAccessibilityView(next);
    onToggleAccessibilityView?.(next);
    if (next && !isBuildingElevatorEquipped(selectedId)) {
      onSelectBuilding('new');
    }
  };

  const selectedBuilding =
    BUILDINGS.find((b) => b.id === selectedId) || BUILDINGS.find((b) => b.id === 'new')!;
  const originBuilding =
    originId === 'gate' ? null : BUILDINGS.find((b) => b.id === originId) || null;
  const originLabel = originBuilding ? originBuilding.name : GATE.name;

  // Crowd Intensity Overlay controls & simulated live heartbeat (compact collapsible strip)
  const [showCrowdOverlay, setShowCrowdOverlay] = useState<boolean>(true);
  const [showCrowdDetails, setShowCrowdDetails] = useState<boolean>(false);
  const [previewSlotId, setPreviewSlotId] = useState<string>('live');
  const [pulseTick, setPulseTick] = useState<number>(0);

  useEffect(() => {
    if (!showCrowdOverlay) return;
    const interval = window.setInterval(() => {
      setPulseTick((t) => (t + 1) % 10000);
    }, 3500);
    return () => window.clearInterval(interval);
  }, [showCrowdOverlay]);

  const activeSlot =
    CROWD_PREVIEW_SLOTS.find((s) => s.id === previewSlotId) || CROWD_PREVIEW_SLOTS[0];

  const crowdSnapshot = useMemo(
    () => computeCampusCrowdSnapshot(timetable, activeSlot.minutes, pulseTick),
    [timetable, activeSlot.minutes, pulseTick]
  );

  const zoneById = useMemo(
    () => new Map(crowdSnapshot.zones.map((z) => [z.id, z])),
    [crowdSnapshot.zones]
  );
  const selectedZoneCrowd = zoneById.get(selectedBuilding.id);
  const topPopulatedZones = useMemo(
    () =>
      crowdSnapshot.zones
        .slice()
        .sort((a, b) => b.intensity - a.intensity)
        .slice(0, 3),
    [crowdSnapshot.zones]
  );
  const quietestZones = useMemo(
    () =>
      crowdSnapshot.zones
        .filter((z) => z.kind === 'building')
        .slice()
        .sort((a, b) => a.intensity - b.intensity)
        .slice(0, 3),
    [crowdSnapshot.zones]
  );

  const { waypoints, svgPath, distanceMeters, etaSeconds, isAccessible } = getRouteMetrics(
    originId,
    selectedBuilding.id,
    1.35,
    0,
    isAccessibilityView,
    customDistances
  );
  const routeKey = `${originId}->${selectedBuilding.id}->${isAccessibilityView ? 'acc' : 'full'}`;
  const startPoint = waypoints[0];
  const endPoint = waypoints[waypoints.length - 1];
  const walkerPos =
    liveWalkProgress !== null && waypoints.length > 0
      ? interpolateAlongPolyline(waypoints, liveWalkProgress)
      : null;

  const visibleChips = useMemo(
    () =>
      isAccessibilityView
        ? BUILDINGS.filter((b) => Boolean(b.hasElevator))
        : BUILDINGS,
    [isAccessibilityView]
  );

  const elevatorCount = useMemo(
    () => BUILDINGS.filter((b) => Boolean(b.hasElevator)).length,
    []
  );

  const q = searchQuery.trim();
  const routeColor = isAccessibilityView ? '#0d9488' : '#2563eb';
  const routeGlow = isAccessibilityView ? 'rgba(13, 148, 136, 0.25)' : 'rgba(37, 99, 235, 0.24)';

  return (
    <div className="panel map-panel">
      <div className="map-caption flex-wrap gap-2 rounded-lg bg-gradient-to-r from-[#0b1f44] via-[#15315f] to-[#6a5223] px-3 py-2 text-white mb-2">
        <strong className="text-white">
          <span className="dot" />
          AIET Shobhavana Campus
        </strong>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* 2D Map vs 2D Satellite vs 3D Campus View Toggle */}
          <div
            className="inline-flex rounded-md border border-white/20 bg-white/95 p-0.5"
            role="group"
            aria-label="Map dimension mode"
          >
            <button
              type="button"
              onClick={() => setMapMode('2d')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                mapMode === '2d'
                  ? 'bg-[#2563eb] text-white'
                  : 'text-[#4a5878] hover:text-[#1a2340]'
              }`}
            >
              <MapIcon className="w-3 h-3" />
              2D Map
            </button>
            <button
              type="button"
              onClick={() => setMapMode('satellite')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                mapMode === 'satellite'
                  ? 'bg-[#0f766e] text-white'
                  : 'text-[#4a5878] hover:text-[#1a2340]'
              }`}
            >
              <Globe className="w-3 h-3" />
              2D Satellite
            </button>
            <button
              type="button"
              onClick={() => setMapMode('3d')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                mapMode === '3d'
                  ? 'bg-[#0b1f44] text-amber-300'
                  : 'text-[#4a5878] hover:text-[#1a2340]'
              }`}
            >
              <Box className="w-3 h-3" />
              3D Campus View
            </button>
          </div>

          {/* Full View vs Accessibility View Toggle */}
          <div
            className="inline-flex rounded-md border border-[#d4dae8] bg-white p-0.5"
            role="group"
            aria-label="Campus map view mode"
          >
            <button
              type="button"
              onClick={() => setAccessibilityMode(false)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer ${
                !isAccessibilityView
                  ? 'bg-[#1a2340] text-white'
                  : 'text-[#4a5878] hover:text-[#1a2340]'
              }`}
            >
              <Eye className="w-3 h-3" />
              Full View
            </button>
            <button
              type="button"
              onClick={() => setAccessibilityMode(true)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer ${
                isAccessibilityView
                  ? 'bg-[#0d9488] text-white'
                  : 'text-[#4a5878] hover:text-[#0d9488]'
              }`}
            >
              <Accessibility className="w-3 h-3" />
              Accessibility View
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowCrowdOverlay((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold border transition cursor-pointer ${
              showCrowdOverlay
                ? 'bg-[#dc2626] text-white border-[#dc2626]'
                : 'bg-white text-[#4a5878] border-[#d4dae8] hover:border-[#dc2626]'
            }`}
          >
            <Flame className="w-3 h-3" />
            {showCrowdOverlay ? 'Crowd: ON' : 'Crowd: OFF'}
          </button>

          {onOpenQrScanner && (
            <button
              type="button"
              onClick={onOpenQrScanner}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold border border-[#2563eb] bg-[#2563eb] text-white hover:brightness-105 transition cursor-pointer"
            >
              <QrCode className="w-3 h-3" />
              Scan QR
            </button>
          )}

          <span className="text-[11px] font-semibold text-amber-200">
            {isAccessibilityView
              ? `${elevatorCount} elevator-equipped`
              : `${BUILDINGS.length} destinations`}
          </span>
        </div>
      </div>

      {/* QR Scan Navigation Breadcrumb Trail */}
      {qrBreadcrumbs.length > 0 && (
        <nav
          aria-label="QR navigation breadcrumb trail"
          className="relative z-10 mb-2 rounded-md border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="inline-flex items-center gap-1 rounded bg-[#2563eb] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shrink-0">
                <QrCode className="w-3 h-3" />
                QR Trail
              </span>

              <ol className="flex items-center gap-1 overflow-x-auto py-0.5 min-w-0">
                {qrBreadcrumbs.map((step, idx) => {
                  const isActive = idx === qrBreadcrumbIndex;
                  const isAhead = qrBreadcrumbIndex >= 0 && idx > qrBreadcrumbIndex;
                  const roomText = step.roomLabel
                    ? step.roomLabel
                    : step.roomKey
                      ? `Room ${step.roomKey}`
                      : null;

                  return (
                    <li key={step.id} className="flex items-center gap-1 shrink-0">
                      {idx > 0 && (
                        <ChevronRight
                          className="w-3.5 h-3.5 text-[#64748b] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <button
                        ref={isActive ? activeCrumbRef : null}
                        type="button"
                        aria-current={isActive ? 'step' : undefined}
                        onClick={() => onSelectQrBreadcrumb?.(idx)}
                        title={
                          step.isOriginAnchor
                            ? `Return to starting point: ${step.buildingName}`
                            : `${isAhead ? 'Jump forward' : isActive ? 'Current stop' : 'Retrace'} to ${step.buildingName}${roomText ? ` · ${roomText}` : ''} (${step.scannedAt})`
                        }
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold border transition cursor-pointer whitespace-nowrap ${
                          isActive
                            ? isAccessibilityView
                              ? 'bg-[#0d9488] text-white border-[#0d9488] shadow-xs'
                              : 'bg-[#1a2340] text-white border-[#1a2340] shadow-xs'
                            : isAhead
                              ? 'bg-white/70 text-[#64748b] border-[#cbd5e1] hover:border-[#2563eb] hover:text-[#1a2340]'
                              : 'bg-white text-[#1a2340] border-[#cbd5e1] hover:border-[#2563eb] hover:bg-[#f8fafc]'
                        }`}
                      >
                        {step.isOriginAnchor ? (
                          <MapPin className="w-3 h-3 text-[#0d9488] shrink-0" />
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded text-[9px] font-mono tabular-nums ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : 'bg-[#dbeafe] text-[#1d4ed8]'
                            }`}
                          >
                            {idx}
                          </span>
                        )}
                        <span>{step.buildingName}</span>
                        {roomText && (
                          <span
                            className={`font-mono text-[10px] ${
                              isActive ? 'text-amber-200' : 'text-[#2563eb]'
                            }`}
                          >
                            · {roomText}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="hidden sm:inline font-mono text-[10px] font-semibold text-[#475569] tabular-nums">
                Step {Math.max(1, qrBreadcrumbIndex + 1)}/{qrBreadcrumbs.length}
              </span>
              <button
                type="button"
                disabled={qrBreadcrumbIndex <= 0}
                onClick={() => {
                  if (qrBreadcrumbIndex > 0) {
                    onSelectQrBreadcrumb?.(qrBreadcrumbIndex - 1);
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-[#cbd5e1] bg-white px-2 py-0.5 text-[11px] font-bold text-[#1a2340] hover:border-[#2563eb] hover:text-[#2563eb] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                title="Retrace one step back"
              >
                <Undo2 className="w-3 h-3" />
                Back
              </button>
              {onClearQrBreadcrumbs && (
                <button
                  type="button"
                  onClick={onClearQrBreadcrumbs}
                  aria-label="Clear QR navigation trail"
                  title="Clear QR trail"
                  className="inline-flex items-center justify-center rounded border border-[#cbd5e1] bg-white p-0.5 text-[#64748b] hover:border-red-300 hover:text-red-600 cursor-pointer transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </nav>
      )}

      {/* Compact Crowd / Accessibility Strip */}
      {showCrowdOverlay && (
        <div className="relative z-10 mb-2 rounded-md border border-[#d4dae8] bg-white/95 px-2.5 py-1.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#1a2340]">
              <Users className="w-3.5 h-3.5 text-[#dc2626]" />
              <span>{crowdSnapshot.schedulePhase}</span>
              <span className="font-mono text-[#8a96b0] tabular-nums">
                · {crowdSnapshot.timeLabel} · ~{crowdSnapshot.totalEstimatedPeople} active
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {CROWD_PREVIEW_SLOTS.map((slot) => {
                const active = previewSlotId === slot.id;
                return (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => setPreviewSlotId(slot.id)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                      active
                        ? 'bg-[#1a2340] text-white border-[#1a2340]'
                        : 'bg-[#f5f7fc] text-[#4a5878] border-[#d4dae8] hover:border-[#2563eb]'
                    }`}
                  >
                    {slot.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowCrowdDetails((p) => !p)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold text-[#2563eb] hover:bg-blue-50 cursor-pointer"
              >
                {showCrowdDetails ? (
                  <>
                    Hide <ChevronUp className="w-3 h-3" />
                  </>
                ) : (
                  <>
                    Insights <ChevronDown className="w-3 h-3" />
                  </>
                )}
              </button>
            </div>
          </div>

          {isAccessibilityView && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#0d9488]/10 px-2 py-1 text-[11px] text-[#0f766e] font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <Accessibility className="w-3.5 h-3.5" />
                Showing only elevator-equipped buildings &amp; wheelchair-accessible paved routes.
              </span>
              <span className="font-mono text-[10px]">Non-lift blocks dimmed</span>
            </div>
          )}
        </div>
      )}

      {!showCrowdOverlay && isAccessibilityView && (
        <div className="relative z-10 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#0d9488]/30 bg-[#0d9488]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#0f766e]">
          <span className="inline-flex items-center gap-1.5">
            <Accessibility className="w-3.5 h-3.5" />
            Accessibility View: Elevator-equipped blocks &amp; wheelchair-accessible paths only.
          </span>
        </div>
      )}

      {mapMode === '2d' && (
        <img className="map-watermark" src="/assets/alvas-emblem.png" alt="" />
      )}

      <div className="relative z-10">
        {mapMode === '3d' ? (
          <Suspense
            fallback={
              <div className="h-[520px] flex flex-col items-center justify-center rounded-md border border-slate-300/80 bg-[#f8f7f2] text-sm text-[#4a5878] gap-2">
                <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-[#1F3D2B] border-t-transparent" />
                <span>Loading interactive 3D campus model…</span>
              </div>
            }
          >
            <Campus3DView
              selectedId={selectedBuilding.id}
              originId={originId}
              liveWalkProgress={liveWalkProgress}
              accessibilityView={isAccessibilityView}
              onToggleAccessibilityView={setAccessibilityMode}
              customDistances={customDistances}
              classroomDetails={classroomDetails}
              onSelectBuilding={onSelectBuilding}
              matchedIds={matchedIds}
            />
          </Suspense>
        ) : mapMode === 'satellite' ? (
          <Suspense
            fallback={
              <div className="h-[520px] flex flex-col items-center justify-center rounded-md border border-slate-300/80 bg-[#f8f7f2] text-sm text-[#4a5878] gap-2">
                <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-[#1F3D2B] border-t-transparent" />
                <span>Loading satellite campus map…</span>
              </div>
            }
          >
            <SatelliteCampusView
              selectedId={selectedBuilding.id}
              originId={originId}
              accessibilityView={isAccessibilityView}
              customDistances={customDistances}
              onSelectBuilding={onSelectBuilding}
              matchedIds={matchedIds}
            />
          </Suspense>
        ) : (
        <svg
          id="campusSvg"
          viewBox="0 0 900 1000"
          className="w-full h-auto max-h-[600px] rounded-md border border-slate-300/80 bg-[#f8f7f2]"
          role="img"
          aria-label="Alva's Campus Blueprint Map"
        >
          <defs>
            <marker
              id="wayfinderArrow"
              markerWidth="10"
              markerHeight="10"
              refX="7"
              refY="3"
              orient="auto"
              markerUnits="strokeWidth"
            >
              <path d="M0,0 L0,6 L7,3 z" fill="#2563eb" />
            </marker>
            <marker
              id="wayfinderArrowTeal"
              markerWidth="10"
              markerHeight="10"
              refX="7"
              refY="3"
              orient="auto"
              markerUnits="strokeWidth"
            >
              <path d="M0,0 L0,6 L7,3 z" fill="#0d9488" />
            </marker>
            <radialGradient id="gateMarkerGrad" cx="35%" cy="25%" r="75%">
              <stop offset="0%" stopColor="#f4fff9" />
              <stop offset="35%" stopColor="#86efac" />
              <stop offset="75%" stopColor="#16a34a" />
              <stop offset="100%" stopColor="#14532d" />
            </radialGradient>
            <radialGradient id="crowdHeatLow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#0d9488" stopOpacity="0.45" />
              <stop offset="65%" stopColor="#0d9488" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#0d9488" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="crowdHeatModerate" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#d97706" stopOpacity="0.52" />
              <stop offset="65%" stopColor="#d97706" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#d97706" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="crowdHeatBusy" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ea580c" stopOpacity="0.62" />
              <stop offset="65%" stopColor="#ea580c" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#ea580c" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="crowdHeatPeak" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#dc2626" stopOpacity="0.72" />
              <stop offset="60%" stopColor="#dc2626" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#dc2626" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Campus Landscape & Lawns */}
          <rect x="20" y="20" width="860" height="960" rx="22" fill="#efeede" stroke="#cbd5e1" strokeWidth="2" />
          <rect x="520" y="570" width="320" height="310" rx="18" fill="#dce8d4" stroke="#879b57" strokeWidth="1.5" />
          <text x="680" y="725" textAnchor="middle" fill="#40552d" fontSize="15" fontWeight="700">
            Central Campus Lawn &amp; Grounds
          </text>

          {/* Campus Road Network */}
          <g strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d="M 450 990 L 450 680" stroke="#58655d" strokeWidth="68" />
            <path d="M 450 990 L 450 680" stroke="#ead89f" strokeWidth="3" strokeDasharray="14,14" />

            <path d="M 450 680 Q 450 520 300 520 L 95 520" stroke="#58655d" strokeWidth="62" />
            <path d="M 450 680 Q 450 520 300 520 L 95 520" stroke="#ead89f" strokeWidth="3" strokeDasharray="12,12" />

            <path
              d="M 300 520 Q 250 520 250 420 L 250 140"
              stroke="#58655d"
              strokeWidth="48"
              opacity={isAccessibilityView ? 0.35 : 1}
            />
            <path
              d="M 300 520 Q 250 520 250 420 L 250 140"
              stroke="#ead89f"
              strokeWidth="2"
              strokeDasharray="10,10"
              opacity={isAccessibilityView ? 0.35 : 1}
            />

            <path d="M 450 600 Q 520 520 650 520 L 840 520" stroke="#58655d" strokeWidth="56" />
            <path d="M 450 600 Q 520 520 650 520 L 840 520" stroke="#ead89f" strokeWidth="3" strokeDasharray="12,12" />
          </g>

          {/* Buildings */}
          {BUILDINGS.map((b) => {
            const isSelected = b.id === selectedBuilding.id;
            const isOrigin = b.id === originId && originId !== selectedBuilding.id;
            const isMatched = matchedIds.has(b.id);
            const hasLift = Boolean(b.hasElevator);
            const dimmed = isAccessibilityView && !hasLift;
            const [top, right, front] = b.color;
            const labelX = b.x + b.w / 2;
            const labelY = b.y + b.h / 2 + 5;

            return (
              <g
                key={b.id}
                onClick={() => {
                  if (!dimmed) onSelectBuilding(b.id);
                }}
                opacity={dimmed ? 0.25 : 1}
                className={dimmed ? 'cursor-not-allowed' : 'cursor-pointer transition-opacity hover:opacity-95'}
              >
                {(isSelected || isOrigin || isMatched) && !dimmed && (
                  <rect
                    x={b.x - 6}
                    y={b.y - 6}
                    width={b.w + 12}
                    height={b.h + 12}
                    rx="12"
                    fill="none"
                    stroke={
                      isAccessibilityView && hasLift
                        ? '#0d9488'
                        : isSelected
                          ? '#2563eb'
                          : isOrigin
                            ? '#0d9488'
                            : '#d97706'
                    }
                    strokeWidth={isSelected || isOrigin ? '4' : '3'}
                    strokeDasharray={isSelected || isOrigin ? undefined : '8 6'}
                  />
                )}
                <rect x={b.x} y={b.y} width={b.w} height={b.h} fill={front} rx="8" stroke="#475569" strokeWidth="1.5" />
                <rect x={b.x + 18} y={b.y + 6} width={b.w - 30} height={b.h - 16} fill={top} rx="6" opacity="0.86" />
                <rect x={b.x + b.w - 15} y={b.y + 8} width="12" height={b.h - 18} fill={right} rx="4" opacity="0.92" />
                <text
                  x={labelX}
                  y={labelY}
                  textAnchor="middle"
                  fill="#1a2340"
                  fontSize="16"
                  fontWeight="700"
                >
                  {b.name}
                </text>

                {isAccessibilityView && hasLift && (
                  <g transform={`translate(${labelX}, ${b.y + b.h - 16})`}>
                    <rect x="-46" y="-10" width="92" height="18" rx="9" fill="#0d9488" />
                    <text x="0" y="3" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="800">
                      ♿ Lift + Ramp
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Simulated Real-Time Crowd Intensity Heatmap Overlay */}
          {showCrowdOverlay && (
            <g pointerEvents="none">
              {crowdSnapshot.zones.map((zone) => {
                if (isAccessibilityView && zone.kind === 'building' && !isBuildingElevatorEquipped(zone.id)) {
                  return null;
                }
                const tierColors = getCrowdTierColors(zone.tier);
                const heatGradientId =
                  zone.tier === 'peak'
                    ? 'url(#crowdHeatPeak)'
                    : zone.tier === 'busy'
                      ? 'url(#crowdHeatBusy)'
                      : zone.tier === 'moderate'
                        ? 'url(#crowdHeatModerate)'
                        : 'url(#crowdHeatLow)';
                const baseRadius = zone.kind === 'common' ? 88 + zone.intensity * 0.65 : 74 + zone.intensity * 0.58;
                const badgeY = zone.kind === 'building' ? zone.y + 24 : zone.y + 26;

                return (
                  <g key={`crowd-${zone.id}`}>
                    <motion.circle
                      cx={zone.x}
                      cy={zone.y}
                      fill={heatGradientId}
                      initial={false}
                      animate={{
                        r:
                          zone.tier === 'peak' || zone.tier === 'busy'
                            ? [baseRadius * 0.94, baseRadius * 1.08, baseRadius * 0.94]
                            : baseRadius,
                      }}
                      transition={
                        zone.tier === 'peak' || zone.tier === 'busy'
                          ? { duration: 2.8, repeat: Infinity, ease: 'easeInOut' }
                          : { duration: 0.5 }
                      }
                    />

                    <g transform={`translate(${zone.x}, ${badgeY})`}>
                      <rect
                        x="-48"
                        y="-12"
                        width="96"
                        height="22"
                        rx="11"
                        fill={tierColors.badgeBg}
                        stroke={tierColors.fill}
                        strokeWidth="1.4"
                      />
                      <text
                        x="0"
                        y="3"
                        textAnchor="middle"
                        fill={tierColors.badgeText}
                        fontSize="11"
                        fontWeight="800"
                      >
                        {zone.intensity}% · {tierColors.label}
                      </text>
                    </g>
                  </g>
                );
              })}
            </g>
          )}

          {/* Framer Motion Animated Route Line-Drawing */}
          {svgPath && originId !== selectedBuilding.id && (
            <g key={routeKey}>
              <motion.path
                d={svgPath}
                fill="none"
                stroke={routeGlow}
                strokeWidth="14"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{
                  pathLength: { duration: 0.85, ease: [0.22, 1, 0.36, 1] },
                  opacity: { duration: 0.2 },
                }}
              />

              <motion.path
                d={svgPath}
                fill="none"
                stroke={routeColor}
                strokeWidth="6"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={isAccessibilityView ? '10 6' : undefined}
                markerEnd={isAccessibilityView ? 'url(#wayfinderArrowTeal)' : 'url(#wayfinderArrow)'}
                initial={{ pathLength: 0, opacity: 0.35 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{
                  pathLength: { duration: 0.85, ease: [0.22, 1, 0.36, 1] },
                  opacity: { duration: 0.25 },
                }}
              />

              {startPoint && (
                <motion.circle
                  cx={startPoint.x}
                  cy={startPoint.y}
                  r="8"
                  fill="#0d9488"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.25 }}
                />
              )}

              {endPoint && (
                <motion.circle
                  cx={endPoint.x}
                  cy={endPoint.y}
                  r="14"
                  fill="none"
                  stroke={routeColor}
                  strokeWidth="3"
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: [0.7, 1.5, 1.1], opacity: [0, 0.85, 0] }}
                  transition={{ delay: 0.72, duration: 0.9, ease: 'easeOut' }}
                />
              )}
            </g>
          )}

          {/* Live Walk Marker */}
          {walkerPos && (
            <g>
              <motion.circle
                animate={{ cx: walkerPos.x, cy: walkerPos.y }}
                transition={{ duration: 0.45, ease: 'linear' }}
                r="20"
                fill="rgba(13, 148, 136, 0.22)"
              />
              <motion.circle
                animate={{ cx: walkerPos.x, cy: walkerPos.y }}
                transition={{ duration: 0.45, ease: 'linear' }}
                r="10"
                fill="#0d9488"
                stroke="#ffffff"
                strokeWidth="3"
              />
            </g>
          )}

          {/* Main Gate Marker */}
          <g onClick={() => !isAccessibilityView && onSelectBuilding('gatehouse')} className="cursor-pointer">
            <circle cx={GATE.x} cy={GATE.y} r="18" fill="url(#gateMarkerGrad)" stroke="#FFFFFF" strokeWidth="3" />
            <text x={GATE.x} y={GATE.y + 34} textAnchor="middle" fill="#14532D" fontSize="14" fontWeight="700">
              Main Gate Entrance
            </text>
          </g>
        </svg>
        )}
      </div>

      {/* Building Quick Chips & Route Footer */}
      <div className="relative z-10 mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleChips.map((b) => {
            const active = b.id === selectedBuilding.id;
            const matched = matchedIds.has(b.id);
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => onSelectBuilding(b.id)}
                className={`px-2 py-1 rounded text-[11px] font-bold transition cursor-pointer ${
                  active
                    ? isAccessibilityView
                      ? 'bg-[#0d9488] text-white'
                      : 'bg-[#2563eb] text-white'
                    : matched
                      ? 'bg-amber-100 text-amber-900 border border-amber-400'
                      : 'bg-white text-[#4a5878] border border-[#d4dae8] hover:border-[#d97706]'
                }`}
              >
                {isAccessibilityView ? `♿ ${b.name}` : b.name}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 text-xs text-[#4a5878] font-medium">
          <Navigation className="w-3.5 h-3.5 text-[#2563eb]" />
          <span>
            {originLabel} → <strong className="text-[#1a2340]">{selectedBuilding.name}</strong>
          </span>
          {distanceMeters > 0 && (
            <span className="font-mono text-[11px] font-bold text-[#0d9488] tabular-nums">
              · {distanceMeters} m ({formatEtaMinutesShort(etaSeconds)})
              {isAccessibilityView && !isAccessible ? ' · Stair Warning' : ''}
            </span>
          )}
          {q && (
            <span className="ml-1 text-[#b45309] font-semibold">
              ({matchedIds.size} match{matchedIds.size === 1 ? '' : 'es'})
            </span>
          )}
        </div>
      </div>

      {/* Expandable Crowd Intensity Insights Strip */}
      {showCrowdOverlay && showCrowdDetails && (
        <div className="relative z-10 mt-2.5 grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="rounded-md border border-[#d4dae8] bg-white/95 p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
              Most Populated Now
            </div>
            <div className="mt-1 space-y-1">
              {topPopulatedZones.map((z, idx) => {
                const colors = getCrowdTierColors(z.tier);
                const clickable = z.kind === 'building';
                return (
                  <div key={z.id} className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      disabled={!clickable}
                      onClick={() => clickable && onSelectBuilding(z.id)}
                      className={`text-left font-semibold truncate ${
                        clickable ? 'text-[#1a2340] hover:text-[#2563eb] cursor-pointer' : 'text-[#1a2340]'
                      }`}
                    >
                      {idx + 1}. {z.name}
                    </button>
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 tabular-nums"
                      style={{ backgroundColor: colors.badgeBg, color: colors.badgeText }}
                    >
                      {z.intensity}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-md border border-[#d4dae8] bg-white/95 p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#0d9488]">
              Quietest Study Spots
            </div>
            <div className="mt-1 space-y-1">
              {quietestZones.map((z, idx) => {
                const colors = getCrowdTierColors(z.tier);
                return (
                  <div key={`quiet-${z.id}`} className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onSelectBuilding(z.id)}
                      className="text-left font-semibold truncate text-[#1a2340] hover:text-[#0d9488] cursor-pointer"
                    >
                      {idx + 1}. {z.name}
                    </button>
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 tabular-nums"
                      style={{ backgroundColor: colors.badgeBg, color: colors.badgeText }}
                    >
                      {z.intensity}% · {colors.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {selectedZoneCrowd && (
            <div className="rounded-md border border-[#d4dae8] bg-white/95 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8a96b0]">
                  Selected Crowd
                </span>
                <span
                  className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold tabular-nums"
                  style={{
                    backgroundColor: getCrowdTierColors(selectedZoneCrowd.tier).badgeBg,
                    color: getCrowdTierColors(selectedZoneCrowd.tier).badgeText,
                  }}
                >
                  {selectedZoneCrowd.intensity}%
                </span>
              </div>
              <div className="mt-1 text-xs font-bold text-[#1a2340]">
                {selectedZoneCrowd.name} (~{selectedZoneCrowd.headcount} / {selectedZoneCrowd.capacity})
              </div>
              <p className="mt-0.5 text-[11px] text-[#4a5878] leading-snug">
                {selectedZoneCrowd.reason}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
