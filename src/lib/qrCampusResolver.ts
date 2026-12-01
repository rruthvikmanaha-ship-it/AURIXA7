import { BUILDINGS, getIstNow } from '../data/campusData';
import { inferBuildingIdFromRoom } from './wayfinding';
import type { BuildingInfo, ClassroomDetail, TimetableEntry } from '../types/campus';

export interface ResolvedQrDestination {
  rawPayload: string;
  building: BuildingInfo;
  roomKey: string | null;
  roomLabel: string | null;
  floorIndex: number;
  floorName: string | null;
  preferredAction: 'map' | 'timetable';
  hasStaticTimetable: boolean;
  matchingTimetableEntries: TimetableEntry[];
  classroomMeta: ClassroomDetail | null;
  confidence: 'exact' | 'matched';
}

export interface QrBreadcrumbStep {
  id: string;
  buildingId: string;
  buildingName: string;
  buildingCode: string;
  roomKey: string | null;
  roomLabel: string | null;
  floorIndex: number | null;
  targetView: 'map' | 'timetable';
  scannedAt: string;
  isOriginAnchor?: boolean;
}

export interface QrPlacardPreset {
  id: string;
  label: string;
  subtitle: string;
  buildingId: string;
  roomKey?: string;
  payload: string;
}

export const SAMPLE_QR_PLACARDS: QrPlacardPreset[] = [
  {
    id: 'qr-nb-103',
    label: 'New Building · Room 103',
    subtitle: 'AIML-B Classroom (Floor 1)',
    buildingId: 'new',
    roomKey: '103',
    payload: 'AIET:NB:103?action=timetable',
  },
  {
    id: 'qr-nb-104',
    label: 'New Building · Room 104',
    subtitle: 'IoT-B Classroom (Floor 1)',
    buildingId: 'new',
    roomKey: '104',
    payload: 'AIET:NB:104?action=timetable',
  },
  {
    id: 'qr-mb-203',
    label: 'Main Building · Room 203 Lab',
    subtitle: 'Computing Lab (Floor 2)',
    buildingId: 'main',
    roomKey: 'Room 203 Lab',
    payload: 'AIET:MB:203?action=timetable',
  },
  {
    id: 'qr-mba-seminar',
    label: 'MBA Block · Seminar Hall',
    subtitle: 'Management Wing',
    buildingId: 'admin',
    roomKey: 'Seminar Hall',
    payload: 'AIET:MBA:Seminar Hall?action=map',
  },
  {
    id: 'qr-lib',
    label: 'Central Library',
    subtitle: 'Reading Hall & Digital Corner',
    buildingId: 'library',
    payload: 'AIET:LIB?action=map',
  },
  {
    id: 'qr-cafe',
    label: 'Cafeteria Block',
    subtitle: 'Dining Hall & Food Court',
    buildingId: 'canteen',
    payload: 'AIET:CAFE?action=map',
  },
];

function findBuildingByToken(token: string): BuildingInfo | null {
  const clean = token.trim().toLowerCase();
  if (!clean) return null;
  return (
    BUILDINGS.find(
      (b) =>
        b.id.toLowerCase() === clean ||
        b.code.toLowerCase() === clean ||
        b.name.toLowerCase() === clean ||
        b.name.toLowerCase().includes(clean)
    ) || null
  );
}

function normalizeRoomToken(raw: string): string {
  return raw
    .trim()
    .replace(/^room[\s\-_:]*/i, '')
    .trim();
}

function findFloorAndRoomInBuilding(
  building: BuildingInfo,
  roomQuery: string
): { floorIndex: number; floorName: string | null; roomKey: string | null; roomLabel: string | null } {
  const q = roomQuery.trim().toLowerCase();
  const qNorm = normalizeRoomToken(roomQuery).toLowerCase();
  if (!q) {
    const firstStaticKey = building.timetables ? Object.keys(building.timetables)[0] || null : null;
    return {
      floorIndex: 0,
      floorName: building.floors?.[0]?.name || null,
      roomKey: firstStaticKey,
      roomLabel: null,
    };
  }

  // 1. Check static building.timetables keys
  if (building.timetables) {
    for (const key of Object.keys(building.timetables)) {
      if (key.toLowerCase() === q || key.toLowerCase() === qNorm) {
        // Also find matching floor index
        const flIdx = (building.floors || []).findIndex((fl) =>
          fl.rooms.some((r) => r.toLowerCase().startsWith(key.toLowerCase()) || r.toLowerCase().includes(key.toLowerCase()))
        );
        return {
          floorIndex: flIdx >= 0 ? flIdx : 0,
          floorName: flIdx >= 0 ? building.floors?.[flIdx]?.name || null : building.floors?.[0]?.name || null,
          roomKey: key,
          roomLabel: building.timetables[key]?.title || `Room ${key}`,
        };
      }
    }
  }

  // 2. Check building.floors rooms
  if (building.floors) {
    for (let i = 0; i < building.floors.length; i += 1) {
      const fl = building.floors[i];
      const match = fl.rooms.find((r) => {
        const rl = r.toLowerCase();
        return rl.includes(q) || (qNorm.length >= 2 && rl.includes(qNorm));
      });
      if (match) {
        const roomCode = match.split(' ')[0];
        return {
          floorIndex: i,
          floorName: fl.name,
          roomKey: building.timetables?.[roomCode] ? roomCode : roomCode,
          roomLabel: match,
        };
      }
    }
  }

  // 3. Check building.rooms list
  const roomMatch = building.rooms.find((r) => {
    const rl = r.toLowerCase();
    return rl.includes(q) || (qNorm.length >= 2 && rl.includes(qNorm));
  });
  if (roomMatch) {
    return {
      floorIndex: 0,
      floorName: building.floors?.[0]?.name || null,
      roomKey: roomMatch,
      roomLabel: roomMatch,
    };
  }

  return {
    floorIndex: 0,
    floorName: building.floors?.[0]?.name || null,
    roomKey: qNorm || roomQuery.trim(),
    roomLabel: roomQuery.trim(),
  };
}

export function resolveQrCampusPayload(
  rawInput: string,
  classroomDetails: ClassroomDetail[] = [],
  timetableEntries: TimetableEntry[] = []
): ResolvedQrDestination | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  let buildingToken = '';
  let roomToken = '';
  let preferredAction: 'map' | 'timetable' = 'map';
  let confidence: 'exact' | 'matched' = 'matched';

  // Case 1: URL deep link (e.g. https://host/?to=new&room=103&action=timetable)
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('?')) {
    try {
      const url = trimmed.startsWith('?')
        ? new URL(`https://campus.local/${trimmed}`)
        : new URL(trimmed);
      const sp = url.searchParams;
      buildingToken = sp.get('to') || sp.get('building') || sp.get('b') || '';
      roomToken = sp.get('room') || sp.get('r') || '';
      const act = (sp.get('action') || sp.get('view') || '').toLowerCase();
      if (act === 'timetable' || act === 'schedule' || roomToken) {
        preferredAction = 'timetable';
      }
      if (buildingToken || roomToken) confidence = 'exact';
    } catch {
      // fall through to other parsers
    }
  }

  // Case 2: JSON payload (e.g. {"buildingId":"new","room":"103","action":"timetable"})
  if (!buildingToken && !roomToken && trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      buildingToken = String(
        parsed.buildingId ?? parsed.building ?? parsed.code ?? parsed.to ?? ''
      ).trim();
      roomToken = String(parsed.room ?? parsed.roomNumber ?? parsed.roomKey ?? '').trim();
      const act = String(parsed.action ?? '').toLowerCase();
      if (act === 'timetable' || act === 'schedule' || roomToken) {
        preferredAction = 'timetable';
      }
      if (buildingToken || roomToken) confidence = 'exact';
    } catch {
      // fall through
    }
  }

  // Case 3: Colon / Prefixed AIET Placard Code (e.g. "AIET:NB:103?action=timetable" or "AIET:LIB")
  if (!buildingToken && !roomToken) {
    const [corePart, queryPart] = trimmed.split('?');
    if (queryPart) {
      const qp = new URLSearchParams(queryPart);
      const act = (qp.get('action') || qp.get('view') || '').toLowerCase();
      if (act === 'timetable' || act === 'schedule') preferredAction = 'timetable';
    }
    const colonParts = corePart.split(':').map((p) => p.trim()).filter(Boolean);
    if (colonParts.length >= 2 && /^(aiet|campus|alvas|bldg|room)$/i.test(colonParts[0])) {
      buildingToken = colonParts[1] || '';
      roomToken = colonParts.slice(2).join(' ') || '';
      confidence = 'exact';
      if (roomToken) preferredAction = 'timetable';
    } else if (/^AIET[-_]/i.test(corePart)) {
      const dashParts = corePart.split(/[-_]+/).filter(Boolean);
      buildingToken = dashParts[1] || '';
      roomToken = dashParts.slice(2).join(' ') || '';
      confidence = 'exact';
      if (roomToken) preferredAction = 'timetable';
    }
  }

  // Case 4: Plain text sign / room placard (e.g. "Room 103", "103", "Main Building", "203 Lab")
  if (!buildingToken && !roomToken) {
    const directBuilding = findBuildingByToken(trimmed);
    if (directBuilding) {
      buildingToken = directBuilding.id;
    } else {
      roomToken = trimmed;
      const numOrWord = normalizeRoomToken(trimmed);
      // Try matching live classroomDetails first
      const clsHit = classroomDetails.find(
        (c) =>
          c.roomNumber.toLowerCase() === trimmed.toLowerCase() ||
          c.roomNumber.toLowerCase() === numOrWord.toLowerCase() ||
          trimmed.toLowerCase().includes(c.roomNumber.toLowerCase())
      );
      if (clsHit) {
        buildingToken = clsHit.buildingId;
        roomToken = clsHit.roomNumber;
        confidence = 'exact';
      } else {
        // Check static building rooms/floors/timetables
        for (const b of BUILDINGS) {
          const inTimetable = b.timetables && Object.keys(b.timetables).some((k) => k.toLowerCase() === numOrWord.toLowerCase());
          const inRooms = b.rooms.some((r) => r.toLowerCase().includes(trimmed.toLowerCase()) || (numOrWord.length >= 2 && r.toLowerCase().includes(numOrWord.toLowerCase())));
          const inFloors = b.floors?.some((fl) => fl.rooms.some((r) => r.toLowerCase().includes(trimmed.toLowerCase()) || (numOrWord.length >= 2 && r.toLowerCase().includes(numOrWord.toLowerCase()))));
          if (inTimetable || inRooms || inFloors) {
            buildingToken = b.id;
            confidence = 'exact';
            break;
          }
        }
        if (!buildingToken) {
          buildingToken = inferBuildingIdFromRoom(trimmed);
        }
      }
      if (roomToken) preferredAction = 'timetable';
    }
  }

  // Resolve BuildingInfo
  let resolvedBuilding =
    findBuildingByToken(buildingToken) ||
    BUILDINGS.find((b) => b.id === inferBuildingIdFromRoom(`${buildingToken} ${roomToken}`)) ||
    null;

  if (!resolvedBuilding) {
    return null;
  }

  const floorAndRoom = findFloorAndRoomInBuilding(resolvedBuilding, roomToken);
  const effectiveRoom = floorAndRoom.roomKey || (roomToken ? normalizeRoomToken(roomToken) : null);

  // Match classroom metadata
  const classroomMeta =
    classroomDetails.find((c) => {
      if (c.buildingId !== resolvedBuilding!.id) return false;
      if (!effectiveRoom) return false;
      const cr = c.roomNumber.toLowerCase();
      const er = effectiveRoom.toLowerCase();
      return cr === er || cr.includes(er) || er.includes(cr);
    }) || null;

  // Match live Firestore timetable entries for this room or building
  const matchingTimetableEntries = timetableEntries.filter((tt) => {
    const ttRoom = tt.room.toLowerCase();
    if (effectiveRoom) {
      const er = effectiveRoom.toLowerCase();
      if (ttRoom === er || ttRoom.includes(er) || er.includes(ttRoom)) return true;
    }
    if (
      classroomMeta?.allottedSection &&
      tt.section.toLowerCase() === classroomMeta.allottedSection.toLowerCase()
    ) {
      return true;
    }
    return !effectiveRoom && ttRoom.includes(resolvedBuilding!.name.toLowerCase());
  });

  const hasStaticTimetable = Boolean(
    effectiveRoom && resolvedBuilding.timetables?.[effectiveRoom]
  );

  // If timetable exists and user scanned a room placard, default to timetable if room was specified
  if ((hasStaticTimetable || matchingTimetableEntries.length > 0) && roomToken) {
    preferredAction = 'timetable';
  }

  return {
    rawPayload: trimmed,
    building: resolvedBuilding,
    roomKey: effectiveRoom,
    roomLabel: floorAndRoom.roomLabel || (effectiveRoom ? `Room ${effectiveRoom}` : null),
    floorIndex: floorAndRoom.floorIndex,
    floorName: floorAndRoom.floorName,
    preferredAction,
    hasStaticTimetable,
    matchingTimetableEntries,
    classroomMeta,
    confidence,
  };
}

export function getActiveClassSummaryForRoom(
  building: BuildingInfo,
  roomKey: string | null,
  liveEntries: TimetableEntry[]
): string | null {
  if (liveEntries.length > 0) {
    const first = liveEntries[0];
    return `${first.subject} (${first.section}) · ${first.startTime}–${first.endTime} · ${first.teacher}`;
  }
  if (roomKey && building.timetables?.[roomKey]) {
    const spec = building.timetables[roomKey];
    const ist = getIstNow();
    const dayCode = ist.weekday.slice(0, 3);
    const todayRow = spec.rows.find((r) => r[0] === dayCode) || spec.rows[0];
    if (todayRow) {
      const subjects = todayRow.slice(1).filter((c) => c && !c.includes('BREAK'));
      return `${spec.section}: ${subjects.slice(0, 3).join(' · ')}`;
    }
  }
  return null;
}
