import { BUILDINGS, getIstNow, PERIOD_TIMES } from '../data/campusData';
import type { TimetableEntry } from '../types/campus';

export type CrowdTier = 'low' | 'moderate' | 'busy' | 'peak';

export interface CrowdZoneMetrics {
  id: string;
  name: string;
  kind: 'building' | 'common';
  x: number;
  y: number;
  intensity: number; // 0-100
  headcount: number;
  capacity: number;
  tier: CrowdTier;
  reason: string;
}

export interface CrowdSnapshot {
  minutes: number;
  timeLabel: string;
  schedulePhase: string;
  isBreak: boolean;
  totalEstimatedPeople: number;
  zones: CrowdZoneMetrics[];
  busiestZone: CrowdZoneMetrics;
}

export const CROWD_PREVIEW_SLOTS: Array<{
  id: string;
  label: string;
  minutes: number | null;
}> = [
  { id: 'live', label: 'Live Now', minutes: null },
  { id: 'p1', label: '09:20 Class', minutes: 9 * 60 + 20 },
  { id: 'tea', label: '10:50 Tea Break', minutes: 10 * 60 + 50 },
  { id: 'lunch', label: '13:05 Lunch', minutes: 13 * 60 + 5 },
  { id: 'lab', label: '14:45 Labs', minutes: 14 * 60 + 45 },
];

function toMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00')
    .split(':')
    .map(Number);
  return (h || 0) * 60 + (m || 0);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function getCrowdTier(intensity: number): CrowdTier {
  if (intensity >= 83) return 'peak';
  if (intensity >= 65) return 'busy';
  if (intensity >= 35) return 'moderate';
  return 'low';
}

export function getCrowdTierColors(tier: CrowdTier): {
  fill: string;
  glow: string;
  badgeBg: string;
  badgeText: string;
  label: string;
} {
  switch (tier) {
    case 'peak':
      return {
        fill: '#dc2626',
        glow: 'rgba(220, 38, 38, 0.36)',
        badgeBg: '#fef2f2',
        badgeText: '#b91c1c',
        label: 'Peak',
      };
    case 'busy':
      return {
        fill: '#ea580c',
        glow: 'rgba(234, 88, 12, 0.30)',
        badgeBg: '#fff7ed',
        badgeText: '#c2410c',
        label: 'Busy',
      };
    case 'moderate':
      return {
        fill: '#d97706',
        glow: 'rgba(217, 119, 6, 0.24)',
        badgeBg: '#fffbeb',
        badgeText: '#b45309',
        label: 'Moderate',
      };
    case 'low':
    default:
      return {
        fill: '#0d9488',
        glow: 'rgba(13, 148, 136, 0.20)',
        badgeBg: '#f0fdfa',
        badgeText: '#0f766e',
        label: 'Low',
      };
  }
}

function formatClockFromMinutes(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm} IST`;
}

function inferBuildingForEntry(entry: TimetableEntry): string {
  const roomLower = `${entry.room} ${entry.subject}`.toLowerCase();
  if (roomLower.includes('203') || roomLower.includes('main')) return 'main';
  if (roomLower.includes('mech') || roomLower.includes('workshop')) return 'old';
  if (roomLower.includes('mba') || roomLower.includes('seminar')) return 'admin';
  if (roomLower.includes('lib')) return 'library';
  return 'new';
}

export function computeCampusCrowdSnapshot(
  timetable: TimetableEntry[],
  overrideMinutes: number | null = null,
  pulseTick = 0
): CrowdSnapshot {
  const ist = getIstNow();
  const minutes = overrideMinutes ?? ist.minutes;
  const timeLabel = formatClockFromMinutes(minutes);

  const activePeriodIdx = PERIOD_TIMES.findIndex(
    (p) => minutes >= p.start && minutes < p.end
  );
  const activePeriod = activePeriodIdx >= 0 ? PERIOD_TIMES[activePeriodIdx] : null;
  const isBreak = Boolean(activePeriod?.isBreak);
  const isArrival = minutes >= 490 && minutes < 540; // 08:10 - 09:00
  const isDispersal = minutes >= 980 && minutes <= 1050; // 16:20 - 17:30
  const isAfterHours = minutes < 460 || minutes > 1080; // before 07:40 or after 18:00
  const nearBellTransition =
    PERIOD_TIMES.some((p) => Math.abs(minutes - p.start) <= 5 || Math.abs(minutes - p.end) <= 5) &&
    !isAfterHours;

  let schedulePhase = 'Off-Hours / Quiet Campus';
  if (isBreak && activePeriod) {
    schedulePhase =
      activePeriod.start >= 750
        ? `Lunch Break (${activePeriod.label})`
        : `Tea Break (${activePeriod.label})`;
  } else if (activePeriod) {
    schedulePhase = `Period ${activePeriodIdx + 1} in Session (${activePeriod.label})`;
  } else if (isArrival) {
    schedulePhase = 'Morning Arrival Window';
  } else if (isDispersal) {
    schedulePhase = 'Evening Dispersal Window';
  }

  // Count scheduled classes per building at the active minute
  const activeClassesByBuilding = new Map<string, TimetableEntry[]>();
  for (const entry of timetable) {
    const start = toMinutes(entry.startTime);
    const end = toMinutes(entry.endTime);
    if (minutes >= start && minutes < end) {
      const bId = inferBuildingForEntry(entry);
      const list = activeClassesByBuilding.get(bId) || [];
      list.push(entry);
      activeClassesByBuilding.set(bId, list);
    }
  }

  // Also check static room timetables in New Building (e.g., Room 103 & 104, and MON-0 relocation to Main Building Room 203)
  const dayCode = ist.weekday.slice(0, 3);
  const newBldg = BUILDINGS.find((b) => b.id === 'new');
  let staticNewClasses = 0;
  let relocatedToMain = false;
  if (newBldg?.timetables && activePeriodIdx >= 0 && !isBreak) {
    Object.values(newBldg.timetables).forEach((spec) => {
      const row = spec.rows.find((r) => r[0] === dayCode) || spec.rows[0];
      const cell = row?.[activePeriodIdx + 1] || '';
      const detail =
        spec.periodDetails?.[`${dayCode}-${activePeriodIdx}`] ||
        spec.periodDetails?.[`MON-${activePeriodIdx}`];
      if (detail?.location.toLowerCase().includes('main building')) {
        relocatedToMain = true;
      } else if (cell && !cell.toLowerCase().includes('break')) {
        staticNewClasses += 1;
      }
    });
  }

  const capacities: Record<string, number> = {
    new: 420,
    main: 310,
    admin: 180,
    old: 210,
    library: 160,
    canteen: 260,
    gatehouse: 90,
    lawn: 220,
    junction: 140,
  };

  const baseForZone = (id: string): { intensity: number; reason: string } => {
    const dynamicCount = (activeClassesByBuilding.get(id) || []).length;

    if (isAfterHours) {
      const nightMap: Record<string, number> = {
        new: 8,
        main: 10,
        admin: 6,
        old: 6,
        library: 14,
        canteen: 10,
        gatehouse: 22,
        lawn: 12,
        junction: 9,
      };
      return {
        intensity: nightMap[id] ?? 10,
        reason: id === 'gatehouse' ? 'Night security checkpoint active' : 'After scheduled class hours',
      };
    }

    if (isBreak) {
      const isLunch = (activePeriod?.start ?? 0) >= 750;
      switch (id) {
        case 'canteen':
          return {
            intensity: isLunch ? 94 : 84,
            reason: isLunch ? 'Peak lunch rush at Dining Hall & counters' : 'Tea break snack surge',
          };
        case 'lawn':
          return {
            intensity: isLunch ? 74 : 62,
            reason: 'Students gathering outdoors between periods',
          };
        case 'junction':
          return {
            intensity: isLunch ? 78 : 68,
            reason: 'Heavy foot traffic toward Cafeteria & Main Block',
          };
        case 'library':
          return {
            intensity: isLunch ? 44 : 38,
            reason: 'Quiet study & project prep during break',
          };
        case 'new':
          return {
            intensity: isLunch ? 24 : 36,
            reason: 'Most Floor 1–2 sections out on break',
          };
        case 'main':
          return {
            intensity: isLunch ? 28 : 34,
            reason: 'Administrative offices open; labs paused',
          };
        case 'admin':
          return { intensity: 26, reason: 'Admissions & management wing quiet' };
        case 'old':
          return { intensity: 22, reason: 'Workshops & lecture halls on break' };
        case 'gatehouse':
          return { intensity: 30, reason: 'Steady visitor & bus bay check-ins' };
        default:
          return { intensity: 30, reason: 'Break interval' };
      }
    }

    if (isArrival) {
      switch (id) {
        case 'gatehouse':
          return { intensity: 86, reason: 'Morning bus arrivals & student entry rush' };
        case 'junction':
          return { intensity: 76, reason: 'Morning walk-in flow from Main Gate' };
        case 'canteen':
          return { intensity: 58, reason: 'Breakfast counter busy before 9:00 AM bell' };
        case 'new':
          return { intensity: 52, reason: 'Students settling into Floor 1–2 classrooms' };
        default:
          return { intensity: 34, reason: 'Pre-class arrival activity' };
      }
    }

    if (isDispersal) {
      switch (id) {
        case 'gatehouse':
          return { intensity: 84, reason: 'Evening bus boarding & campus exit' };
        case 'junction':
          return { intensity: 72, reason: 'Students heading toward Main Gate bus bay' };
        case 'canteen':
          return { intensity: 64, reason: 'After-class refreshments' };
        case 'library':
          return { intensity: 54, reason: 'Evening reference & exam prep' };
        default:
          return { intensity: 24, reason: 'Classes concluded for the day' };
      }
    }

    // Active Class Period
    switch (id) {
      case 'new': {
        const boost = Math.min(20, (dynamicCount + staticNewClasses) * 6);
        return {
          intensity: 68 + boost,
          reason:
            dynamicCount + staticNewClasses > 0
              ? `${dynamicCount + staticNewClasses} active timetable sections in Floor 1–2 rooms`
              : 'AI/ML, CSE & IoT classes in session',
        };
      }
      case 'main': {
        const boost = dynamicCount * 8 + (relocatedToMain ? 14 : 0);
        return {
          intensity: 54 + boost,
          reason: relocatedToMain
            ? 'Room 203 Lab hosting relocated practical + admin offices'
            : dynamicCount > 0
              ? `${dynamicCount} scheduled lab/class session + Principal & Admin desks`
              : 'Admin offices & Room 203 Lab active',
        };
      }
      case 'old':
        return {
          intensity: 52 + dynamicCount * 9,
          reason: 'Mechanical labs & upper lecture halls active',
        };
      case 'admin':
        return {
          intensity: 46 + dynamicCount * 8,
          reason: 'MBA classes & admissions counter active',
        };
      case 'library':
        return {
          intensity: activePeriodIdx >= 5 ? 58 : 42,
          reason: 'Free-period students in Reading Hall & Digital Corner',
        };
      case 'canteen':
        return {
          intensity: 22,
          reason: 'Light traffic while classes are in session',
        };
      case 'lawn':
        return {
          intensity: nearBellTransition ? 46 : 20,
          reason: nearBellTransition ? 'Class transition foot traffic' : 'Quiet during class hours',
        };
      case 'junction':
        return {
          intensity: nearBellTransition ? 68 : 26,
          reason: nearBellTransition ? 'Period changeover movement' : 'Light corridor movement',
        };
      case 'gatehouse':
        return { intensity: 28, reason: 'Normal visitor & security activity' };
      default:
        return { intensity: 30, reason: 'Active campus hours' };
    }
  };

  const zones: CrowdZoneMetrics[] = [];

  BUILDINGS.forEach((b, idx) => {
    const base = baseForZone(b.id);
    // Deterministic gentle micro-oscillation so live telemetry feels responsive
    const wave = Math.round(Math.sin((pulseTick + idx * 1.7) * 0.9) * 3);
    const intensity = clamp(base.intensity + wave, 5, 98);
    const capacity = capacities[b.id] ?? 180;
    const headcount = Math.round((intensity / 100) * capacity);
    zones.push({
      id: b.id,
      name: b.name,
      kind: 'building',
      x: b.x + b.w / 2,
      y: b.y + b.h / 2,
      intensity,
      headcount,
      capacity,
      tier: getCrowdTier(intensity),
      reason: base.reason,
    });
  });

  // Add Common Areas explicitly highlighted in the campus plan
  const commonSpecs: Array<{ id: string; name: string; x: number; y: number }> = [
    { id: 'lawn', name: 'Central Campus Lawn', x: 680, y: 725 },
    { id: 'junction', name: 'Central Plaza & Road Junction', x: 450, y: 545 },
  ];

  commonSpecs.forEach((area, idx) => {
    const base = baseForZone(area.id);
    const wave = Math.round(Math.cos((pulseTick + idx * 2.1) * 0.85) * 3);
    const intensity = clamp(base.intensity + wave, 5, 96);
    const capacity = capacities[area.id] ?? 160;
    const headcount = Math.round((intensity / 100) * capacity);
    zones.push({
      id: area.id,
      name: area.name,
      kind: 'common',
      x: area.x,
      y: area.y,
      intensity,
      headcount,
      capacity,
      tier: getCrowdTier(intensity),
      reason: base.reason,
    });
  });

  const busiestZone = zones.reduce((best, cur) =>
    cur.intensity > best.intensity ? cur : best
  );
  const totalEstimatedPeople = zones.reduce((sum, z) => sum + z.headcount, 0);

  return {
    minutes,
    timeLabel,
    schedulePhase,
    isBreak,
    totalEstimatedPeople,
    zones,
    busiestZone,
  };
}
