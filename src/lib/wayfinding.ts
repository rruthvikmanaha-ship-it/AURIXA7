import { BUILDINGS, GATE, GPS_DEFAULT } from '../data/campusData';
import type { BuildingInfo } from '../types/campus';

export interface Point2D {
  x: number;
  y: number;
}

export type WalkingPace = 'relaxed' | 'normal' | 'brisk';

export const WALKING_PACE_OPTIONS: Array<{
  id: WalkingPace;
  label: string;
  speedMps: number;
}> = [
  { id: 'relaxed', label: 'Relaxed (1.0 m/s)', speedMps: 1.0 },
  { id: 'normal', label: 'Normal (1.35 m/s)', speedMps: 1.35 },
  { id: 'brisk', label: 'Brisk (1.65 m/s)', speedMps: 1.65 },
];

// Calibrated against Campus Wayfinder directions (Main Gate -> MBA Block ~ 105m)
export const METERS_PER_SVG_UNIT = 0.3;

export interface RealDistanceSpec {
  key: string;
  fromId: string;
  toId: string;
  label: string;
  meters: number;
}

export function getCanonicalRoutePairKey(fromId: string, toId: string): string {
  return [fromId, toId].sort().join('__');
}

export const DEFAULT_REAL_ROUTE_SPECS: RealDistanceSpec[] = [
  { key: getCanonicalRoutePairKey('gate', 'gatehouse'), fromId: 'gate', toId: 'gatehouse', label: 'Main Gate ↔ Main Gate House', meters: 15 },
  { key: getCanonicalRoutePairKey('gate', 'library'), fromId: 'gate', toId: 'library', label: 'Main Gate ↔ Library', meters: 90 },
  { key: getCanonicalRoutePairKey('gate', 'admin'), fromId: 'gate', toId: 'admin', label: 'Main Gate ↔ MBA Block', meters: 105 },
  { key: getCanonicalRoutePairKey('gate', 'new'), fromId: 'gate', toId: 'new', label: 'Main Gate ↔ New Building', meters: 155 },
  { key: getCanonicalRoutePairKey('gate', 'main'), fromId: 'gate', toId: 'main', label: 'Main Gate ↔ Main Building', meters: 245 },
  { key: getCanonicalRoutePairKey('gate', 'canteen'), fromId: 'gate', toId: 'canteen', label: 'Main Gate ↔ Cafeteria Block', meters: 230 },
  { key: getCanonicalRoutePairKey('gate', 'old'), fromId: 'gate', toId: 'old', label: 'Main Gate ↔ Mech Block', meters: 290 },
  { key: getCanonicalRoutePairKey('new', 'admin'), fromId: 'new', toId: 'admin', label: 'New Building ↔ MBA Block', meters: 75 },
  { key: getCanonicalRoutePairKey('new', 'library'), fromId: 'new', toId: 'library', label: 'New Building ↔ Library', meters: 95 },
  { key: getCanonicalRoutePairKey('new', 'main'), fromId: 'new', toId: 'main', label: 'New Building ↔ Main Building', meters: 210 },
  { key: getCanonicalRoutePairKey('new', 'canteen'), fromId: 'new', toId: 'canteen', label: 'New Building ↔ Cafeteria Block', meters: 145 },
  { key: getCanonicalRoutePairKey('main', 'library'), fromId: 'main', toId: 'library', label: 'Main Building ↔ Library', meters: 230 },
  { key: getCanonicalRoutePairKey('main', 'admin'), fromId: 'main', toId: 'admin', label: 'Main Building ↔ MBA Block', meters: 190 },
  { key: getCanonicalRoutePairKey('library', 'admin'), fromId: 'library', toId: 'admin', label: 'Library ↔ MBA Block', meters: 65 },
];

const DEFAULT_REAL_DISTANCE_MAP = new Map<string, number>(
  DEFAULT_REAL_ROUTE_SPECS.map((s) => [s.key, s.meters])
);

export function isBuildingElevatorEquipped(buildingId: string): boolean {
  if (buildingId === 'gate') return true;
  const b = BUILDINGS.find((item) => item.id === buildingId);
  return Boolean(b?.hasElevator);
}

export function isRouteWheelchairAccessible(fromId: string, toId: string): boolean {
  const fromOk =
    fromId === 'gate' ||
    Boolean(BUILDINGS.find((item) => item.id === fromId)?.wheelchairAccessible);
  const toOk =
    toId === 'gate' ||
    Boolean(BUILDINGS.find((item) => item.id === toId)?.wheelchairAccessible);
  return fromOk && toOk;
}

function getBuildingCenter(b: BuildingInfo): Point2D {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

function getExitToSpine(id: string): Point2D[] {
  if (id === 'gate') {
    return [{ x: GATE.x, y: GATE.y }];
  }
  const b = BUILDINGS.find((item) => item.id === id);
  if (!b) return [{ x: GATE.x, y: GATE.y }];
  const c = getBuildingCenter(b);

  switch (id) {
    case 'gatehouse':
      return [c];
    case 'library':
      return [c, { x: 450, y: c.y }];
    case 'admin':
      return [c, { x: 450, y: c.y }];
    case 'new':
      return [c, { x: 215, y: 560 }, { x: 450, y: 560 }];
    case 'main':
      return [c, { x: 540, y: 460 }, { x: 450, y: 540 }];
    case 'canteen':
    case 'old':
      return [c, { x: 250, y: c.y }, { x: 250, y: 520 }, { x: 450, y: 520 }];
    default:
      return [c, { x: 450, y: c.y }];
  }
}

export function getRouteWaypoints(fromId: string, toId: string): Point2D[] {
  if (fromId === toId) {
    const exitPts = getExitToSpine(toId);
    return [exitPts[0]];
  }

  // Direct west-corridor shortcut when walking directly between Canteen and Mech Block
  if (
    (fromId === 'canteen' && toId === 'old') ||
    (fromId === 'old' && toId === 'canteen')
  ) {
    const fromB = BUILDINGS.find((b) => b.id === fromId)!;
    const toB = BUILDINGS.find((b) => b.id === toId)!;
    const c1 = getBuildingCenter(fromB);
    const c2 = getBuildingCenter(toB);
    return [c1, { x: 250, y: c1.y }, { x: 250, y: c2.y }, c2];
  }

  // Direct southwest shortcut between New Building and Canteen/Mech via x=250/215
  if (
    (fromId === 'new' && (toId === 'canteen' || toId === 'old')) ||
    ((fromId === 'canteen' || fromId === 'old') && toId === 'new')
  ) {
    const fromB = BUILDINGS.find((b) => b.id === fromId)!;
    const toB = BUILDINGS.find((b) => b.id === toId)!;
    const c1 = getBuildingCenter(fromB);
    const c2 = getBuildingCenter(toB);
    return fromId === 'new'
      ? [c1, { x: 215, y: 520 }, { x: 250, y: 520 }, { x: 250, y: c2.y }, c2]
      : [c1, { x: 250, y: c1.y }, { x: 250, y: 520 }, { x: 215, y: 520 }, c2];
  }

  const startPath = getExitToSpine(fromId);
  const endPath = getExitToSpine(toId).slice().reverse();

  const merged: Point2D[] = [];
  for (const pt of [...startPath, ...endPath]) {
    const prev = merged[merged.length - 1];
    if (!prev || Math.hypot(prev.x - pt.x, prev.y - pt.y) > 0.5) {
      merged.push(pt);
    }
  }
  return merged;
}

export function waypointsToSvgPath(points: Point2D[]): string {
  if (points.length === 0) return '';
  return points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
}

export function computePolylineLengthSvg(points: Point2D[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

export function interpolateAlongPolyline(points: Point2D[], progress: number): Point2D {
  if (points.length === 0) return { x: GATE.x, y: GATE.y };
  if (points.length === 1 || progress <= 0) return points[0];
  if (progress >= 1) return points[points.length - 1];

  const totalLen = computePolylineLengthSvg(points);
  if (totalLen <= 0) return points[0];

  const targetDist = totalLen * Math.min(1, Math.max(0, progress));
  let walked = 0;

  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (walked + segLen >= targetDist && segLen > 0) {
      const t = (targetDist - walked) / segLen;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      };
    }
    walked += segLen;
  }

  return points[points.length - 1];
}

function getZoneExitStep(fromBuilding: BuildingInfo): string {
  switch (fromBuilding.id) {
    case 'gatehouse':
      return 'Step out of the Main Gate House onto the central campus thoroughfare.';
    case 'library':
      return 'Exit the Library east toward the central pathway past the southwest walkway.';
    case 'admin':
      return 'Step out of the MBA Block east onto the main campus road.';
    case 'new':
      return 'Leave the New Building entrance and walk northeast past the placement showcase toward the central junction.';
    case 'main':
      return 'Exit the Main Building south through the upper plaza toward the Central Plaza junction.';
    case 'canteen':
      return 'Exit the Cafeteria Block east onto the northwest campus corridor.';
    case 'old':
      return 'Step out of the Mech Block east onto the northwest campus lane.';
    default:
      return `Exit ${fromBuilding.name} onto the campus walkway.`;
  }
}

function getZoneApproachStep(toBuilding: BuildingInfo, distanceMeters: number): string {
  switch (toBuilding.id) {
    case 'gatehouse':
      return `Walk south along the central thoroughfare (~${distanceMeters} m total) to reach the Main Gate House.`;
    case 'library':
      return `Turn west along the southwest walkway past the MBA Block to enter the Library (~${distanceMeters} m total).`;
    case 'admin':
      return `Turn west at the placement showcase directly into the MBA Block entrance (~${distanceMeters} m total).`;
    case 'new':
      return `Turn west along the placement corridor past the MBA Block into the New Building entrance (~${distanceMeters} m total).`;
    case 'main':
      return `Continue north up the central road toward the upper plaza; the Main Building stands straight ahead (~${distanceMeters} m total).`;
    case 'canteen':
      return `Turn onto the mid-west lane to reach the Cafeteria Block courtyard (~${distanceMeters} m total).`;
    case 'old':
      return `Continue north past the Cafeteria Block courtyard along the northwest lane into the Mech Block (~${distanceMeters} m total).`;
    default:
      return `Follow the campus path to ${toBuilding.name} (~${distanceMeters} m total).`;
  }
}

export function inferBuildingIdFromRoom(roomOrText: string): string {
  const q = String(roomOrText || '').toLowerCase();
  if (!q) return 'new';
  if (q.includes('gatehouse') || q.includes('main gate')) return 'gatehouse';
  if (q.includes('lib') || q.includes('reading')) return 'library';
  if (q.includes('cafe') || q.includes('canteen') || q.includes('food')) return 'canteen';
  if (q.includes('mech') || q.includes('workshop') || q.includes('old')) return 'old';
  if (q.includes('mba') || q.includes('admission') || q.includes('seminar')) return 'admin';
  if (
    q.includes('main') ||
    q.includes('principal') ||
    q.includes('exam') ||
    q.includes('203') ||
    q.includes('ece') ||
    q.includes('cse')
  ) {
    return 'main';
  }
  return 'new';
}

export function getDynamicWalkingDirections(
  fromId: string,
  toBuilding: BuildingInfo,
  distanceMeters: number,
  stepFree = false
): string[] {
  if (fromId === toBuilding.id) {
    return [`You are currently at ${toBuilding.name}. Check the floor and room directory below.`];
  }

  const appendStepFree = (steps: string[]) =>
    stepFree
      ? [
          ...steps,
          `Step-free access: Stay on the paved main driveway and use the ground-level ramp/lift lobby at ${toBuilding.name}.`,
        ]
      : steps;

  if (fromId === 'gate') {
    return appendStepFree(toBuilding.directions);
  }

  const fromBuilding = BUILDINGS.find((b) => b.id === fromId);
  if (!fromBuilding) {
    return appendStepFree(toBuilding.directions);
  }

  // Direct west-corridor pair: Canteen <-> Mech Block
  if (
    (fromId === 'canteen' && toBuilding.id === 'old') ||
    (fromId === 'old' && toBuilding.id === 'canteen')
  ) {
    const dirWord = fromId === 'canteen' ? 'north' : 'south';
    return appendStepFree([
      getZoneExitStep(fromBuilding),
      `Walk straight ${dirWord} along the northwest campus lane for ~${distanceMeters} m to reach ${toBuilding.name}.`,
    ]);
  }

  // Southwest shortcut: New Building <-> Canteen/Mech
  if (
    (fromId === 'new' && (toBuilding.id === 'canteen' || toBuilding.id === 'old')) ||
    ((fromId === 'canteen' || fromId === 'old') && toBuilding.id === 'new')
  ) {
    return appendStepFree([
      getZoneExitStep(fromBuilding),
      `Cross the west academic junction toward the ${toBuilding.id === 'new' ? 'southwest placement lane' : 'northwest courtyard lane'}.`,
      getZoneApproachStep(toBuilding, distanceMeters),
    ]);
  }

  const fromCenter = getBuildingCenter(fromBuilding);
  const toCenter = getBuildingCenter(toBuilding);
  const spineDirection = toCenter.y < fromCenter.y ? 'north' : 'south';

  return appendStepFree([
    getZoneExitStep(fromBuilding),
    `Follow the central campus road ${spineDirection} toward the ${toBuilding.name} turn-off.`,
    getZoneApproachStep(toBuilding, distanceMeters),
  ]);
}

export function getRouteMetrics(
  fromId: string,
  toId: string,
  speedMps = 1.35,
  extraTransitionSeconds = 0,
  stepFree = false,
  customDistances?: Record<string, number>
): {
  waypoints: Point2D[];
  svgPath: string;
  distanceMeters: number;
  etaSeconds: number;
  isAccessible: boolean;
  isCalibratedOverride: boolean;
} {
  const waypoints = getRouteWaypoints(fromId, toId);
  const svgLen = computePolylineLengthSvg(waypoints);
  const pairKey = getCanonicalRoutePairKey(fromId, toId);
  const overrideMeters =
    fromId !== toId && customDistances && typeof customDistances[pairKey] === 'number'
      ? Math.max(5, Math.round(customDistances[pairKey]))
      : null;
  const defaultRealMeters =
    fromId !== toId ? DEFAULT_REAL_DISTANCE_MAP.get(pairKey) ?? null : 0;

  const distanceMeters =
    fromId === toId
      ? 0
      : overrideMeters ?? defaultRealMeters ?? Math.round(svgLen * METERS_PER_SVG_UNIT);

  const safeSpeed = Math.max(0.5, speedMps);
  const walkSec = distanceMeters > 0 ? Math.max(8, Math.round(distanceMeters / safeSpeed)) : 0;
  const stepFreeBuffer = stepFree && distanceMeters > 0 ? 15 : 0;
  const etaSeconds =
    distanceMeters > 0 ? walkSec + Math.max(0, extraTransitionSeconds) + stepFreeBuffer : 0;

  return {
    waypoints,
    svgPath: waypointsToSvgPath(waypoints),
    distanceMeters,
    etaSeconds,
    isAccessible: isRouteWheelchairAccessible(fromId, toId),
    isCalibratedOverride: overrideMeters !== null,
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s === 0) return '0 sec (At location)';
  if (s < 60) return `${s} sec`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (rem === 0) return `${mins} min`;
  return `${mins} min ${rem} sec`;
}

export function formatEtaMinutesShort(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s === 0) return 'Arrived';
  if (s < 60) return '< 1 min';
  const mins = Math.ceil(s / 60);
  return `${mins} min`;
}

export function getArrivalClockIst(etaSeconds: number, nowMs = Date.now()): string {
  const arrival = new Date(nowMs + Math.max(0, etaSeconds) * 1000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(arrival);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hh = String(Number(get('hour')) % 24).padStart(2, '0');
  const mm = String(Number(get('minute'))).padStart(2, '0');
  const ss = String(Number(get('second'))).padStart(2, '0');
  return `${hh}:${mm}:${ss} IST`;
}

export function getCurrentClockIst(nowMs = Date.now()): string {
  return getArrivalClockIst(0, nowMs);
}

// Approximate GPS coordinates for each building anchored around GPS_DEFAULT (Main Gate)
export function getBuildingGpsCoords(buildingId: string): { lat: number; lng: number } {
  const b = BUILDINGS.find((item) => item.id === buildingId);
  const pt = b ? getBuildingCenter(b) : { x: GATE.x, y: GATE.y };
  const dxMeters = (pt.x - GATE.x) * METERS_PER_SVG_UNIT;
  const dyMeters = (GATE.y - pt.y) * METERS_PER_SVG_UNIT;
  const latOffset = dyMeters / 111320;
  const lngOffset = dxMeters / (111320 * Math.cos((GPS_DEFAULT.lat * Math.PI) / 180));
  return {
    lat: GPS_DEFAULT.lat + latOffset,
    lng: GPS_DEFAULT.lng + lngOffset,
  };
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}
