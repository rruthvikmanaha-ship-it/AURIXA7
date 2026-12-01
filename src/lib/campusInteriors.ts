import { BUILDINGS } from '../data/campusData';
import type { BuildingInfo, ClassroomDetail } from '../types/campus';

export type InteriorSpaceCategory =
  | 'classroom'
  | 'lab'
  | 'staff'
  | 'department'
  | 'office'
  | 'corridor'
  | 'staircase'
  | 'lift'
  | 'facility';

export interface InteriorSpace {
  id: string;
  label: string;
  shortCode: string;
  category: InteriorSpaceCategory;
  /** Normalized center X within building footprint (-0.5 to 0.5) */
  nx: number;
  /** Normalized center Z within building footprint (-0.5 to 0.5) */
  nz: number;
  /** Normalized width fraction (0 to 1) */
  nw: number;
  /** Normalized depth fraction (0 to 1) */
  nd: number;
  roomKey?: string;
  description: string;
}

export interface BuildingInteriorFloor {
  floorIndex: number;
  name: string;
  shortName: string;
  hodOrLead: string;
  spaces: InteriorSpace[];
}

export interface BuildingInteriorPlan {
  buildingId: string;
  buildingName: string;
  isSchematic: boolean;
  floors: BuildingInteriorFloor[];
}

export const SPACE_CATEGORY_COLORS: Record<
  InteriorSpaceCategory,
  { hex: string; threeHex: number; label: string }
> = {
  classroom: { hex: '#2563eb', threeHex: 0x3b82f6, label: 'Classroom' },
  lab: { hex: '#7c3aed', threeHex: 0x8b5cf6, label: 'Laboratory' },
  staff: { hex: '#d97706', threeHex: 0xf59e0b, label: 'Staff Room' },
  department: { hex: '#0d9488', threeHex: 0x14b8a6, label: 'Department' },
  office: { hex: '#0284c7', threeHex: 0x0ea5e9, label: 'Office' },
  corridor: { hex: '#94a3b8', threeHex: 0xcbd5e1, label: 'Corridor' },
  staircase: { hex: '#ea580c', threeHex: 0xf97316, label: 'Staircase' },
  lift: { hex: '#16a34a', threeHex: 0x22c55e, label: 'Lift / Elevator' },
  facility: { hex: '#475569', threeHex: 0x64748b, label: 'Facility' },
};

const NEW_BUILDING_FLOORS: BuildingInteriorFloor[] = [
  {
    floorIndex: 0,
    name: 'Ground / Floor 1',
    shortName: 'Floor 1 (G)',
    hodOrLead: 'AI/ML Department · HOD',
    spaces: [
      { id: 'nb-1-corridor', label: 'Main Central Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.2, nd: 0.9, description: 'Step-free central academic spine connecting rooms 101–109.' },
      { id: 'nb-1-lift', label: 'Dual Passenger Lifts', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.38, nw: 0.16, nd: 0.12, description: 'Wheelchair-accessible dual elevators serving Floors 1–5.' },
      { id: 'nb-1-stairs-n', label: 'North Staircase', shortCode: 'STAIR-N', category: 'staircase', nx: -0.26, nz: -0.4, nw: 0.22, nd: 0.11, description: 'North stairwell connecting all 5 floors.' },
      { id: 'nb-1-stairs-s', label: 'South Entrance Staircase', shortCode: 'STAIR-S', category: 'staircase', nx: 0.26, nz: 0.4, nw: 0.22, nd: 0.11, description: 'Main lobby staircase near wheelchair ramp entrance.' },
      { id: 'nb-101', label: '101 — AI/ML Department & HOD Cabin', shortCode: '101 HOD', category: 'department', nx: -0.3, nz: -0.22, nw: 0.32, nd: 0.16, roomKey: '101', description: 'AI/ML HOD Office, department coordination & records.' },
      { id: 'nb-102', label: '102 — AIML-A Section', shortCode: '102', category: 'classroom', nx: -0.3, nz: -0.02, nw: 0.32, nd: 0.16, roomKey: '102', description: 'Lecture room for AIML-A Section.' },
      { id: 'nb-103', label: '103 — AIML-B Section', shortCode: '103', category: 'classroom', nx: -0.3, nz: 0.18, nw: 0.32, nd: 0.16, roomKey: '103', description: 'Primary classroom for AIML-B Section (53 students, Smart Board).' },
      { id: 'nb-104', label: '104 — IoT-B Section', shortCode: '104', category: 'classroom', nx: -0.3, nz: 0.36, nw: 0.32, nd: 0.14, roomKey: '104', description: 'Primary classroom for IoT-B Section (51 students).' },
      { id: 'nb-105', label: '105 — AIML-C Section', shortCode: '105', category: 'classroom', nx: 0.3, nz: -0.34, nw: 0.32, nd: 0.14, roomKey: '105', description: 'Lecture classroom for AIML-C Section.' },
      { id: 'nb-106', label: '106 — CSE-A Section', shortCode: '106', category: 'classroom', nx: 0.3, nz: -0.17, nw: 0.32, nd: 0.14, roomKey: '106', description: 'Lecture classroom for CSE-A Section.' },
      { id: 'nb-107', label: '107 — CSE-B Section', shortCode: '107', category: 'classroom', nx: 0.3, nz: 0.0, nw: 0.32, nd: 0.14, roomKey: '107', description: 'Lecture classroom for CSE-B Section.' },
      { id: 'nb-108', label: '108 — CSE-C Section', shortCode: '108', category: 'classroom', nx: 0.3, nz: 0.17, nw: 0.32, nd: 0.14, roomKey: '108', description: 'Lecture classroom for CSE-C Section.' },
      { id: 'nb-109', label: '109 — Civil Law-A Section', shortCode: '109', category: 'classroom', nx: 0.3, nz: 0.3, nw: 0.32, nd: 0.09, roomKey: '109', description: 'Lecture room 109.' },
    ],
  },
  {
    floorIndex: 1,
    name: 'First / Floor 2',
    shortName: 'Floor 2',
    hodOrLead: 'CSE / AI&ML Labs',
    spaces: [
      { id: 'nb-2-corridor', label: 'Floor 2 Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.2, nd: 0.9, description: 'Upper corridor connecting computing labs & faculty rooms.' },
      { id: 'nb-2-lift', label: 'Dual Passenger Lifts', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.38, nw: 0.16, nd: 0.12, description: 'Accessible elevator landing on Floor 2.' },
      { id: 'nb-2-stairs-n', label: 'North Staircase', shortCode: 'STAIR-N', category: 'staircase', nx: -0.26, nz: -0.4, nw: 0.22, nd: 0.11, description: 'North stairwell.' },
      { id: 'nb-2-stairs-s', label: 'South Staircase', shortCode: 'STAIR-S', category: 'staircase', nx: 0.26, nz: 0.4, nw: 0.22, nd: 0.11, description: 'South stairwell.' },
      { id: 'nb-201', label: '201 — Computer Lab', shortCode: '201 LAB', category: 'lab', nx: -0.3, nz: -0.1, nw: 0.32, nd: 0.42, roomKey: '201', description: 'Programming, DSA & Java practical laboratory.' },
      { id: 'nb-202', label: '202 — Seminar Studio', shortCode: '202 SEM', category: 'classroom', nx: -0.3, nz: 0.28, nw: 0.32, nd: 0.26, roomKey: '202', description: 'Interactive presentation & aptitude seminar hall.' },
      { id: 'nb-204', label: '204 — Database Systems Room', shortCode: '204 LAB', category: 'lab', nx: 0.3, nz: -0.12, nw: 0.32, nd: 0.4, roomKey: '204', description: 'DBMS & SQL practical workspace.' },
      { id: 'nb-2-staff', label: 'CSE / AI&ML Faculty Staff Room', shortCode: 'STAFF', category: 'staff', nx: 0.3, nz: 0.2, nw: 0.32, nd: 0.2, description: 'Faculty cabins and evaluation desks.' },
    ],
  },
  {
    floorIndex: 2,
    name: 'Second / Floor 3',
    shortName: 'Floor 3',
    hodOrLead: 'IoT Wing',
    spaces: [
      { id: 'nb-3-corridor', label: 'Floor 3 Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.2, nd: 0.9, description: 'IoT & Innovation wing corridor.' },
      { id: 'nb-3-lift', label: 'Dual Passenger Lifts', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.38, nw: 0.16, nd: 0.12, description: 'Accessible elevator landing on Floor 3.' },
      { id: 'nb-3-stairs', label: 'Staircases', shortCode: 'STAIR', category: 'staircase', nx: 0.26, nz: 0.4, nw: 0.22, nd: 0.11, description: 'Stairwell.' },
      { id: 'nb-301', label: '301 — Innovation & IoT Lab', shortCode: '301 IoT', category: 'lab', nx: -0.3, nz: -0.05, nw: 0.32, nd: 0.56, roomKey: '301', description: 'Embedded sensors, microcontrollers, and IoT testbeds.' },
      { id: 'nb-302', label: '302 — Project Hub', shortCode: '302 HUB', category: 'lab', nx: 0.3, nz: -0.1, nw: 0.32, nd: 0.45, roomKey: '302', description: 'Final-year capstone project & prototyping studio.' },
      { id: 'nb-3-office', label: 'IoT Department Office', shortCode: 'DEPT', category: 'department', nx: 0.3, nz: 0.24, nw: 0.32, nd: 0.18, description: 'IoT coordinator & mentor room.' },
    ],
  },
  {
    floorIndex: 3,
    name: 'Third / Floor 4',
    shortName: 'Floor 4',
    hodOrLead: 'Academic Research Wing',
    spaces: [
      { id: 'nb-4-corridor', label: 'Floor 4 Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.2, nd: 0.9, description: 'Research & PG corridor.' },
      { id: 'nb-4-lift', label: 'Dual Passenger Lifts', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.38, nw: 0.16, nd: 0.12, description: 'Elevator access.' },
      { id: 'nb-4-stairs', label: 'Staircase', shortCode: 'STAIR', category: 'staircase', nx: 0.26, nz: 0.4, nw: 0.22, nd: 0.11, description: 'Stairwell.' },
      { id: 'nb-401', label: '401 — Research & PG Wing', shortCode: '401 R&D', category: 'department', nx: -0.3, nz: 0, nw: 0.32, nd: 0.65, roomKey: '401', description: 'Graduate seminar rooms and AI research cluster.' },
      { id: 'nb-4-staff', label: 'Senior Faculty Staff Room', shortCode: 'STAFF', category: 'staff', nx: 0.3, nz: 0, nw: 0.32, nd: 0.55, description: 'Professor & research supervisor cabins.' },
    ],
  },
  {
    floorIndex: 4,
    name: 'Fourth / Floor 5',
    shortName: 'Floor 5',
    hodOrLead: 'Central Hall',
    spaces: [
      { id: 'nb-5-corridor', label: 'Lobby Gallery', shortCode: 'LOBBY', category: 'corridor', nx: 0, nz: 0.3, nw: 0.72, nd: 0.18, description: 'Pre-function foyer.' },
      { id: 'nb-5-lift', label: 'Dual Passenger Lifts', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.38, nw: 0.16, nd: 0.12, description: 'Elevator access to Auditorium Annex.' },
      { id: 'nb-501', label: '501 — Auditorium Annex', shortCode: '501 AUD', category: 'facility', nx: 0, nz: -0.05, nw: 0.76, nd: 0.48, roomKey: '501', description: 'Large academic auditorium annex & technical talks hall.' },
    ],
  },
];

const BUILDING_INTERIORS: Record<string, BuildingInteriorPlan> = {
  new: {
    buildingId: 'new',
    buildingName: 'New Building',
    isSchematic: true,
    floors: NEW_BUILDING_FLOORS,
  },
  main: {
    buildingId: 'main',
    buildingName: 'Main Building',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor',
        shortName: 'Ground',
        hodOrLead: 'Administration & Principal Office',
        spaces: [
          { id: 'mb-0-corr', label: 'Grand Central Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.84, nd: 0.18, description: 'Step-free administrative foyer & corridor.' },
          { id: 'mb-0-lift', label: 'Central Passenger Lift', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.3, nw: 0.14, nd: 0.16, description: 'Elevator connecting Ground to Floors 1–2.' },
          { id: 'mb-0-stair', label: 'Main Atrium Staircase', shortCode: 'STAIR', category: 'staircase', nx: -0.34, nz: -0.3, nw: 0.16, nd: 0.16, description: 'Central staircase.' },
          { id: 'mb-0-rec', label: 'Reception & Enquiry Desk', shortCode: 'RECEP', category: 'office', nx: -0.25, nz: 0.28, nw: 0.36, nd: 0.26, description: 'Main visitor reception and campus front desk.' },
          { id: 'mb-0-main', label: 'Main Office & Accounts', shortCode: 'OFFICE', category: 'office', nx: 0.25, nz: 0.28, nw: 0.36, nd: 0.26, description: 'Student fees, certificates, and general accounts.' },
          { id: 'mb-0-prin', label: 'Principal Office & Boardroom', shortCode: 'PRIN', category: 'office', nx: 0.28, nz: -0.28, nw: 0.34, nd: 0.28, description: 'Principal chamber and executive conference suite.' },
        ],
      },
      {
        floorIndex: 1,
        name: 'First Floor',
        shortName: '1st Floor',
        hodOrLead: 'Central Computing & Staff Wing',
        spaces: [
          { id: 'mb-1-corr', label: 'First Floor Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.84, nd: 0.18, description: 'Upper corridor.' },
          { id: 'mb-1-lift', label: 'Central Passenger Lift', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.3, nw: 0.14, nd: 0.16, description: 'Accessible elevator landing.' },
          { id: 'mb-1-stair', label: 'Atrium Staircase', shortCode: 'STAIR', category: 'staircase', nx: -0.34, nz: -0.3, nw: 0.16, nd: 0.16, description: 'Upper stairwell.' },
          { id: 'mb-1-203', label: 'Room 203 Lab (DD & Practical Lab)', shortCode: '203 LAB', category: 'lab', nx: -0.22, nz: 0.28, nw: 0.44, nd: 0.3, roomKey: '203 Lab', description: '70-workstation AC computer & digital design lab.' },
          { id: 'mb-1-staff', label: 'Central Staff Room', shortCode: 'STAFF', category: 'staff', nx: 0.26, nz: 0.28, nw: 0.36, nd: 0.3, description: 'Faculty lounge and academic office.' },
          { id: 'mb-1-dept', label: 'Exam & Academic Cell', shortCode: 'EXAM', category: 'department', nx: 0.26, nz: -0.28, nw: 0.36, nd: 0.28, description: 'University exam cell and records.' },
        ],
      },
      {
        floorIndex: 2,
        name: 'Second Floor',
        shortName: '2nd Floor',
        hodOrLead: 'Placement & Seminar Wing',
        spaces: [
          { id: 'mb-2-corr', label: 'Second Floor Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.84, nd: 0.18, description: 'Top-floor academic corridor.' },
          { id: 'mb-2-lift', label: 'Central Passenger Lift', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.3, nw: 0.14, nd: 0.16, description: 'Elevator landing.' },
          { id: 'mb-2-place', label: 'Training & Placement Hall', shortCode: 'T&P', category: 'department', nx: -0.22, nz: 0.28, nw: 0.44, nd: 0.3, description: 'Campus recruitment drives & aptitude hall.' },
          { id: 'mb-2-conf', label: 'Senate Conference Room', shortCode: 'CONF', category: 'office', nx: 0.26, nz: -0.28, nw: 0.36, nd: 0.28, description: 'Faculty & HOD review meetings.' },
          { id: 'mb-2-cls', label: 'Lecture Hall 301', shortCode: 'LH-301', category: 'classroom', nx: 0.26, nz: 0.28, nw: 0.36, nd: 0.3, description: 'Upper lecture hall.' },
        ],
      },
    ],
  },
  admin: {
    buildingId: 'admin',
    buildingName: 'MBA Block',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor',
        shortName: 'Ground',
        hodOrLead: 'Admissions & Management Office',
        spaces: [
          { id: 'mba-0-corr', label: 'Ground Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.22, nd: 0.86, description: 'Step-free ramp lobby corridor.' },
          { id: 'mba-0-lift', label: 'MBA Elevator', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.34, nw: 0.16, nd: 0.14, description: 'Accessible lift serving all MBA floors.' },
          { id: 'mba-0-stair', label: 'Staircase', shortCode: 'STAIR', category: 'staircase', nx: 0, nz: 0.36, nw: 0.18, nd: 0.12, description: 'Main stairwell.' },
          { id: 'mba-0-adm', label: 'Admission Desk', shortCode: 'ADMIT', category: 'office', nx: -0.3, nz: 0.12, nw: 0.32, nd: 0.42, description: 'New student admissions & counselling counter.' },
          { id: 'mba-0-mgmt', label: 'Management Office', shortCode: 'MGMT', category: 'office', nx: 0.3, nz: -0.1, nw: 0.32, nd: 0.45, description: 'Administrative office.' },
          { id: 'mba-0-off1', label: 'Office 1', shortCode: 'OFF-1', category: 'office', nx: -0.3, nz: -0.26, nw: 0.32, nd: 0.26, description: 'Coordinator office.' },
        ],
      },
      {
        floorIndex: 1,
        name: 'First Floor',
        shortName: '1st Floor',
        hodOrLead: 'MBA Seminar & Staff Wing',
        spaces: [
          { id: 'mba-1-corr', label: 'First Floor Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0.26, nw: 0.8, nd: 0.16, description: 'Corridor.' },
          { id: 'mba-1-lift', label: 'MBA Elevator', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.34, nw: 0.16, nd: 0.14, description: 'Lift landing.' },
          { id: 'mba-1-sem', label: 'MBA Seminar Hall (120 Seats)', shortCode: 'SEMINAR', category: 'facility', nx: -0.18, nz: -0.05, nw: 0.48, nd: 0.44, roomKey: 'Seminar Hall', description: '120-capacity AV seminar hall with ramp & lift access.' },
          { id: 'mba-1-meet', label: 'Meeting Room', shortCode: 'MEET', category: 'office', nx: 0.3, nz: -0.15, nw: 0.3, nd: 0.32, description: 'Executive meeting room.' },
          { id: 'mba-1-staff', label: 'MBA Staff Room', shortCode: 'STAFF', category: 'staff', nx: 0.3, nz: 0.2, nw: 0.3, nd: 0.26, description: 'Faculty offices.' },
        ],
      },
      {
        floorIndex: 2,
        name: 'Second Floor',
        shortName: '2nd Floor',
        hodOrLead: 'MBA Classrooms',
        spaces: [
          { id: 'mba-2-corr', label: 'Second Floor Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.22, nd: 0.84, description: 'Corridor.' },
          { id: 'mba-2-lift', label: 'MBA Elevator', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.34, nw: 0.16, nd: 0.14, description: 'Lift landing.' },
          { id: 'mba-2-c1', label: 'MBA Classroom A', shortCode: 'MBA-A', category: 'classroom', nx: -0.3, nz: 0, nw: 0.32, nd: 0.6, description: 'MBA lecture theatre.' },
          { id: 'mba-2-c2', label: 'MBA Classroom B', shortCode: 'MBA-B', category: 'classroom', nx: 0.3, nz: 0, nw: 0.32, nd: 0.6, description: 'MBA lecture theatre.' },
        ],
      },
    ],
  },
  old: {
    buildingId: 'old',
    buildingName: 'Mech Block',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor (Workshops)',
        shortName: 'Ground',
        hodOrLead: 'Mechanical Engineering Workshops',
        spaces: [
          { id: 'mech-0-corr', label: 'Workshop Bay Passage', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.84, nd: 0.18, description: 'Central passage (stepped entry; no elevator).' },
          { id: 'mech-0-stair', label: 'Main Staircase', shortCode: 'STAIR', category: 'staircase', nx: 0.34, nz: 0.28, nw: 0.18, nd: 0.22, description: 'Stairs to First Floor classrooms.' },
          { id: 'mech-0-ws', label: 'Machine & Fabrication Lab', shortCode: 'WORKSHOP', category: 'lab', nx: -0.22, nz: -0.26, nw: 0.44, nd: 0.3, description: 'Lathe, CNC, and mechanical fabrication bay.' },
          { id: 'mech-0-fluid', label: 'Thermal & Fluid Mechanics Lab', shortCode: 'FLUID LAB', category: 'lab', nx: 0.24, nz: -0.26, nw: 0.4, nd: 0.3, description: 'Hydraulics and IC engines lab.' },
          { id: 'mech-0-store', label: 'Tool & Equipment Store Room', shortCode: 'STORE', category: 'facility', nx: -0.22, nz: 0.28, nw: 0.4, nd: 0.26, description: 'Engineering workshop stores.' },
        ],
      },
      {
        floorIndex: 1,
        name: 'First Floor (Classrooms)',
        shortName: '1st Floor',
        hodOrLead: 'Mechanical Lecture Wing',
        spaces: [
          { id: 'mech-1-corr', label: 'Upper Corridor', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.84, nd: 0.18, description: 'Upper classroom corridor.' },
          { id: 'mech-1-stair', label: 'Main Staircase', shortCode: 'STAIR', category: 'staircase', nx: 0.34, nz: 0.28, nw: 0.18, nd: 0.22, description: 'Stairwell.' },
          { id: 'mech-1-lh', label: 'Mechanical Lecture Hall', shortCode: 'LECTURE', category: 'classroom', nx: -0.22, nz: -0.26, nw: 0.44, nd: 0.3, description: 'Main tiered lecture hall.' },
          { id: 'mech-1-c1', label: 'Classroom 1 (MECH-A)', shortCode: 'CLASS 1', category: 'classroom', nx: -0.22, nz: 0.28, nw: 0.44, nd: 0.28, roomKey: 'Classroom 1', description: 'Drafting tables & core mechanical classroom.' },
          { id: 'mech-1-staff', label: 'Mech Staff Office', shortCode: 'STAFF', category: 'staff', nx: 0.24, nz: -0.26, nw: 0.4, nd: 0.3, description: 'Mechanical faculty office & department library.' },
        ],
      },
    ],
  },
  library: {
    buildingId: 'library',
    buildingName: 'Library',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor',
        shortName: 'Ground',
        hodOrLead: 'Issue & Digital Library',
        spaces: [
          { id: 'lib-0-corr', label: 'Entry Lobby & Aisle', shortCode: 'CORR', category: 'corridor', nx: 0, nz: 0, nw: 0.2, nd: 0.84, description: 'Step-free library entry.' },
          { id: 'lib-0-lift', label: 'Library Lift', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.34, nw: 0.16, nd: 0.14, description: 'Accessible elevator to Reading Hall.' },
          { id: 'lib-0-stair', label: 'Staircase', shortCode: 'STAIR', category: 'staircase', nx: 0, nz: 0.34, nw: 0.18, nd: 0.12, description: 'Stairs to 1st floor.' },
          { id: 'lib-0-issue', label: 'Issue & Return Section', shortCode: 'ISSUE', category: 'office', nx: -0.3, nz: 0.15, nw: 0.32, nd: 0.4, description: 'Barcode book lending & returns counter.' },
          { id: 'lib-0-ref', label: 'Reference Desk', shortCode: 'REF', category: 'department', nx: -0.3, nz: -0.24, nw: 0.32, nd: 0.28, description: 'Reference textbooks & IEEE journals.' },
          { id: 'lib-0-dig', label: 'Digital Corner', shortCode: 'DIGITAL', category: 'lab', nx: 0.3, nz: 0, nw: 0.32, nd: 0.68, description: 'E-library terminals & NDL access.' },
        ],
      },
      {
        floorIndex: 1,
        name: 'First Floor',
        shortName: '1st Floor',
        hodOrLead: 'Quiet Reading Hall',
        spaces: [
          { id: 'lib-1-lift', label: 'Library Lift', shortCode: 'LIFT', category: 'lift', nx: 0, nz: -0.34, nw: 0.16, nd: 0.14, description: 'Elevator landing.' },
          { id: 'lib-1-stair', label: 'Staircase', shortCode: 'STAIR', category: 'staircase', nx: 0, nz: 0.34, nw: 0.18, nd: 0.12, description: 'Stair landing.' },
          { id: 'lib-1-read', label: 'Quiet Study & Reading Hall', shortCode: 'READING', category: 'facility', nx: -0.22, nz: 0, nw: 0.48, nd: 0.72, description: 'Silent study tables & exam prep hall.' },
          { id: 'lib-1-off', label: 'Chief Librarian Office', shortCode: 'OFFICE', category: 'office', nx: 0.3, nz: 0, nw: 0.3, nd: 0.48, description: 'Library management & archiving.' },
        ],
      },
    ],
  },
  canteen: {
    buildingId: 'canteen',
    buildingName: 'Cafeteria Block',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor',
        shortName: 'Ground',
        hodOrLead: 'Dining & Refreshments',
        spaces: [
          { id: 'caf-0-pass', label: 'Serving Passage', shortCode: 'PASS', category: 'corridor', nx: 0, nz: 0.1, nw: 0.84, nd: 0.16, description: 'Open accessible walkway.' },
          { id: 'caf-0-dine', label: 'Student Dining Hall', shortCode: 'DINING', category: 'facility', nx: -0.15, nz: -0.22, nw: 0.54, nd: 0.38, description: 'Main indoor seating courtyard.' },
          { id: 'caf-0-cnt', label: 'Refreshment Counter', shortCode: 'COUNTER', category: 'office', nx: 0.3, nz: -0.22, nw: 0.28, nd: 0.38, description: 'Breakfast, lunch & snacks counter.' },
          { id: 'caf-0-kit', label: 'Central Kitchen', shortCode: 'KITCHEN', category: 'facility', nx: -0.18, nz: 0.32, nw: 0.48, nd: 0.24, description: 'Food preparation kitchen.' },
          { id: 'caf-0-str', label: 'Pantry & Store', shortCode: 'STORE', category: 'facility', nx: 0.28, nz: 0.32, nw: 0.3, nd: 0.24, description: 'Dry rations & cold storage.' },
        ],
      },
    ],
  },
  gatehouse: {
    buildingId: 'gatehouse',
    buildingName: 'Main Gate House',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor',
        shortName: 'Ground',
        hodOrLead: 'Campus Security & Entry',
        spaces: [
          { id: 'gh-0-sec', label: 'Security Desk', shortCode: 'SECURITY', category: 'office', nx: -0.28, nz: 0, nw: 0.32, nd: 0.65, description: '24/7 campus entry & vehicle log.' },
          { id: 'gh-0-vis', label: 'Visitor Check-in', shortCode: 'VISITOR', category: 'office', nx: 0, nz: 0, nw: 0.22, nd: 0.65, description: 'Guest badge issuance & check-in.' },
          { id: 'gh-0-inf', label: 'Information Counter', shortCode: 'INFO', category: 'department', nx: 0.28, nz: 0, nw: 0.32, nd: 0.65, description: 'Campus wayfinding & directory help.' },
        ],
      },
    ],
  },
};

export function getBuildingInteriorPlan(
  buildingId: string,
  classroomDetails: ClassroomDetail[] = []
): BuildingInteriorPlan {
  const base = BUILDING_INTERIORS[buildingId];
  const building: BuildingInfo | undefined = BUILDINGS.find((b) => b.id === buildingId);

  if (base) {
    // Enrich matching classroom spaces with live Firestore classroomDetails if present
    const matchingRooms = classroomDetails.filter((c) => c.buildingId === buildingId);
    if (matchingRooms.length === 0) return base;

    return {
      ...base,
      floors: base.floors.map((fl) => ({
        ...fl,
        spaces: fl.spaces.map((sp) => {
          if (!sp.roomKey) return sp;
          const live = matchingRooms.find(
            (r) => r.roomNumber.trim().toLowerCase() === sp.roomKey!.trim().toLowerCase()
          );
          if (!live) return sp;
          return {
            ...sp,
            description: `${sp.description} · Capacity: ${live.capacity} · Section: ${live.allottedSection} · ${live.facilities} (${live.status})`,
          };
        }),
      })),
    };
  }

  return {
    buildingId,
    buildingName: building?.name || 'Campus Building',
    isSchematic: true,
    floors: [
      {
        floorIndex: 0,
        name: 'Ground Floor',
        shortName: 'Ground',
        hodOrLead: building?.summary || 'General Wing',
        spaces: (building?.rooms || ['Lobby']).map((room, i) => ({
          id: `${buildingId}-r-${i}`,
          label: room,
          shortCode: room.slice(0, 8).toUpperCase(),
          category: 'classroom' as const,
          nx: -0.25 + (i % 2) * 0.5,
          nz: -0.25 + Math.floor(i / 2) * 0.4,
          nw: 0.36,
          nd: 0.28,
          description: room,
        })),
      },
    ],
  };
}
