import type {
  AcademicEvent,
  Announcement,
  AssignmentItem,
  BuildingInfo,
  ClassroomDetail,
  ExamSchedule,
  PortalRole,
  SubjectCatalogItem,
  TimetableEntry,
  UiPortal,
} from '../types/campus';

export const UI_PORTALS: UiPortal[] = [
  'student',
  'lecturer',
  'warden',
  'security',
  'hod',
  'principal',
  'admin',
];

export const PORTAL_LABELS: Record<UiPortal, string> = {
  student: 'Student Portal',
  lecturer: 'Lecturer Portal',
  warden: 'Warden Portal',
  security: 'Security Portal',
  hod: 'HOD Portal',
  principal: 'Principal Portal',
  admin: 'Admin Portal',
};

export const NAV_BY_PORTAL: Record<UiPortal, string[]> = {
  student: [
    'Dashboard',
    'Timetable',
    'Attendance',
    'Marks',
    'Assignments',
    'Exams',
    'Announcements',
    'Events',
    'Campus Map',
    'Leave',
    'Helpdesk',
  ],
  lecturer: [
    'Dashboard',
    'Timetable',
    'Mark Attendance',
    'Enter Marks',
    'Assignments',
    'Announcements',
    'Campus Map',
  ],
  hod: [
    'Dashboard',
    'Students',
    'Timetable',
    'Attendance',
    'Marks',
    'Assignments',
    'Exams',
    'Announcements',
    'Leave',
    'Campus Map',
  ],
  warden: [
    'Dashboard',
    'Leave',
    'Announcements',
    'Events',
    'Campus Map',
  ],
  security: [
    'Dashboard',
    'Gate Pass',
    'Leave',
    'Campus Map',
  ],
  principal: [
    'Dashboard',
    'Students',
    'Attendance',
    'Marks',
    'Announcements',
    'Events',
    'Campus Map',
  ],
  admin: [
    'Dashboard',
    'Students',
    'Registrations',
    'Timetable',
    'Attendance',
    'Marks',
    'Announcements',
    'Events',
    'Classrooms',
    'Campus Map',
    'Settings',
  ],
};

export function mapDbRoleToUiPortal(role?: PortalRole | string): UiPortal {
  switch (role) {
    case 'lecturer':
      return 'lecturer';
    case 'hod':
      return 'hod';
    case 'warden':
      return 'warden';
    case 'security':
      return 'security';
    case 'principal':
      return 'principal';
    case 'admin':
      return 'admin';
    default:
      return 'student';
  }
}

export const BUILDINGS: BuildingInfo[] = [
  {
    id: 'main-block',
    name: 'Main Academic Block',
    code: 'MAB',
    x: 120,
    y: 120,
    w: 220,
    h: 140,
    color: ['#2563eb', '#1d4ed8', '#1e40af'],
    directions: [
      'Enter through the main gate and walk straight 100 meters.',
      'Located directly behind the central flag post.',
    ],
    rooms: ['MAB-101', 'MAB-102', 'MAB-201', 'MAB-202', 'Seminar Hall A'],
    floors: [
      { name: 'Ground Floor', rooms: ['MAB-101', 'MAB-102', 'Admin Office'], hod: 'Dr. R. Sharma' },
      { name: 'First Floor', rooms: ['MAB-201', 'MAB-202', 'Seminar Hall A'], hod: 'Prof. A. Nair' },
    ],
    summary: 'Primary academic block housing CSE, ISE, and administrative offices.',
    hasElevator: true,
    wheelchairAccessible: true,
    accessibilityNote: 'Ramp available at the front entrance with elevator access to all floors.',
  },
  {
    id: 'lab-complex',
    name: 'Engineering Lab Complex',
    code: 'ELC',
    x: 420,
    y: 140,
    w: 200,
    h: 130,
    color: ['#0d9488', '#0f766e', '#115e59'],
    directions: [
      'Turn right from the Main Academic Block.',
      'Follow the covered walkway to the east wing.',
    ],
    rooms: ['CS-Lab-1', 'CS-Lab-2', 'AI-Lab', 'IoT-Lab'],
    floors: [
      { name: 'Ground Floor', rooms: ['CS-Lab-1', 'CS-Lab-2'], hod: 'Dr. K. Rao' },
      { name: 'First Floor', rooms: ['AI-Lab', 'IoT-Lab'], hod: 'Dr. S. Shetty' },
    ],
    summary: 'Dedicated computer science, AI, and electronics laboratories.',
    hasElevator: true,
    wheelchairAccessible: true,
  },
  {
    id: 'library-block',
    name: 'Central Library & Digital Hub',
    code: 'LIB',
    x: 260,
    y: 330,
    w: 210,
    h: 120,
    color: ['#7c3aed', '#6d28d9', '#5b21b6'],
    directions: [
      'Walk south past the campus courtyard.',
      'Located opposite the cafeteria.',
    ],
    rooms: ['Reading Hall', 'Digital E-Library', 'Reference Section'],
    summary: 'Central library with 40,000+ volumes, digital journals, and quiet study zones.',
    hasElevator: true,
    wheelchairAccessible: true,
  },
];

export function buildDefaultTimetableEntries(ownerUid: string): TimetableEntry[] {
  const today = new Date().toISOString().split('T')[0];
  return [
    {
      id: 'tt-1',
      ownerUid,
      visibility: 'campus',
      date: today,
      day: 'Monday',
      startTime: '09:00',
      endTime: '10:00',
      subject: 'Data Structures & Algorithms',
      teacher: 'Prof. A. Nair',
      room: 'MAB-101',
      section: 'A',
    },
    {
      id: 'tt-2',
      ownerUid,
      visibility: 'campus',
      date: today,
      day: 'Monday',
      startTime: '10:00',
      endTime: '11:00',
      subject: 'Operating Systems',
      teacher: 'Dr. K. Rao',
      room: 'MAB-102',
      section: 'A',
    },
    {
      id: 'tt-3',
      ownerUid,
      visibility: 'campus',
      date: today,
      day: 'Monday',
      startTime: '11:15',
      endTime: '12:15',
      subject: 'Database Management Systems',
      teacher: 'Prof. S. Shetty',
      room: 'MAB-201',
      section: 'A',
    },
  ];
}

export function buildDefaultAnnouncements(ownerUid: string): Announcement[] {
  const today = new Date().toISOString().split('T')[0];
  return [
    {
      id: 'ann-1',
      ownerUid,
      visibility: 'campus',
      text: 'Internal Assessment 1 schedule has been published. Check the Exams section for room allotments.',
      author: 'Academic Office',
      branch: 'CSE',
      section: 'ALL',
      date: today,
    },
  ];
}

export function buildDefaultAssignments(ownerUid: string): AssignmentItem[] {
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
  return [
    {
      id: 'asg-1',
      ownerUid,
      ownerType: 'hod',
      visibility: 'campus',
      title: 'Binary Trees & Graph Traversal Implementation',
      subject: 'Data Structures & Algorithms',
      section: 'A',
      due: nextWeek,
      description: 'Submit complete source code and complexity analysis.',
    },
  ];
}

export function buildDefaultExams(ownerUid: string): ExamSchedule[] {
  const nextWeek = new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0];
  return [
    {
      id: 'exm-1',
      ownerUid,
      visibility: 'campus',
      subject: 'Data Structures & Algorithms',
      examType: 'Internal',
      date: nextWeek,
      start: '09:30',
      end: '11:00',
      room: 'MAB-101',
      section: 'A',
    },
  ];
}

export function buildDefaultEvents(ownerUid: string): AcademicEvent[] {
  const nextMonth = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];
  return [
    {
      id: 'evt-1',
      ownerUid,
      visibility: 'campus',
      title: 'Annual Tech Symposium & Hackathon',
      date: nextMonth,
      eventType: 'Event',
      note: 'Open to all engineering branches.',
    },
  ];
}

export function buildDefaultSubjectCatalog(ownerUid: string): SubjectCatalogItem[] {
  return [
    {
      id: 'sub-1',
      ownerUid,
      visibility: 'campus',
      subjectCode: 'BCS301',
      subjectName: 'Data Structures & Algorithms',
      branch: 'CSE',
      semester: '3',
      credits: 4,
    },
    {
      id: 'sub-2',
      ownerUid,
      visibility: 'campus',
      subjectCode: 'BCS302',
      subjectName: 'Operating Systems',
      branch: 'CSE',
      semester: '3',
      credits: 4,
    },
    {
      id: 'sub-3',
      ownerUid,
      visibility: 'campus',
      subjectCode: 'BCS303',
      subjectName: 'Database Management Systems',
      branch: 'CSE',
      semester: '3',
      credits: 4,
    },
  ];
}

export function buildDefaultClassroomDetails(ownerUid: string): ClassroomDetail[] {
  return [
    {
      id: 'cls-1',
      ownerUid,
      visibility: 'campus',
      roomNumber: 'MAB-101',
      buildingId: 'main-block',
      buildingName: 'Main Academic Block',
      floor: 'Ground Floor',
      capacity: 60,
      roomType: 'Classroom',
      allottedSection: 'A',
      facilities: 'Smart Board, Projector, Wi-Fi',
      wheelchairAccessible: true,
      hasElevator: true,
      status: 'Available',
    },
    {
      id: 'cls-2',
      ownerUid,
      visibility: 'campus',
      roomNumber: 'CS-Lab-1',
      buildingId: 'lab-complex',
      buildingName: 'Engineering Lab Complex',
      floor: 'Ground Floor',
      capacity: 40,
      roomType: 'Computer Lab',
      allottedSection: 'A',
      facilities: '40 Workstations, High-Speed LAN',
      wheelchairAccessible: true,
      hasElevator: true,
      status: 'Available',
    },
  ];
}
