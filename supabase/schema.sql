-- Alva's Smart Campus Wayfinder — Supabase PostgreSQL Relational Schema
-- Maps Cloud Firestore collections into normalized relational tables for long-term storage.

create extension if not exists "pgcrypto";

-- Shared trigger to keep updated_at synchronized on relational writes
create or replace function public.set_row_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Campus Users (maps Firestore: users/{uid})
create table if not exists public.campus_users (
  uid text primary key,
  display_name text not null,
  role text not null check (role in ('student', 'hod', 'warden', 'principal')),
  usn text,
  branch text,
  section text,
  semester text,
  emp_id text,
  department text,
  designation text,
  office text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_campus_users_role on public.campus_users (role);
create index if not exists idx_campus_users_section on public.campus_users (section);
create index if not exists idx_campus_users_usn on public.campus_users (usn);

-- 2. User Private Profiles (maps Firestore: users/{uid}/private/profile)
create table if not exists public.user_private_profiles (
  owner_uid text primary key references public.campus_users(uid) on delete cascade,
  email text,
  phone text,
  dob text,
  blood text,
  guardian text,
  guardian_phone text,
  address text,
  self_attendance jsonb not null default '{}'::jsonb,
  completed_assignment_ids text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

-- 3. Timetable Entries (maps Firestore: timetableEntries/{id})
create table if not exists public.timetable_entries (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  entry_date text not null,
  day_name text not null,
  start_time text not null,
  end_time text not null,
  subject text not null,
  teacher text not null,
  room text not null,
  section text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_timetable_section_day on public.timetable_entries (section, day_name);
create index if not exists idx_timetable_room on public.timetable_entries (room);

-- 4. Announcements (maps Firestore: announcements/{id})
create table if not exists public.announcements (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  body text not null,
  author text not null,
  branch text,
  section text,
  recipient text,
  published_date text not null,
  webhook_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_announcements_section on public.announcements (section);
create index if not exists idx_announcements_date on public.announcements (published_date desc);

-- 5. Assignments (maps Firestore: assignments/{id})
create table if not exists public.assignments (
  id text primary key,
  owner_uid text not null,
  owner_type text not null check (owner_type in ('hod', 'student')),
  visibility text not null check (visibility in ('campus', 'private')),
  title text not null,
  subject text,
  section text not null,
  due_date text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_assignments_section_due on public.assignments (section, due_date);
create index if not exists idx_assignments_owner on public.assignments (owner_uid);

-- 6. Exams (maps Firestore: exams/{id})
create table if not exists public.exams (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  subject text not null,
  exam_type text not null check (exam_type in ('Internal', 'Semester', 'Lab', 'Viva')),
  exam_date text not null,
  start_time text not null,
  end_time text not null,
  room text not null,
  section text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_exams_section_date on public.exams (section, exam_date);

-- 7. Campus Academic Events (maps Firestore: campusEvents/{id})
create table if not exists public.campus_events (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  title text not null,
  event_date text not null,
  event_type text not null check (event_type in ('Event', 'Holiday', 'Deadline')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_campus_events_date on public.campus_events (event_date);

-- 8. Leave Requests (maps Firestore: leaveRequests/{id})
create table if not exists public.leave_requests (
  id text primary key,
  owner_uid text not null,
  usn text not null,
  student_name text not null,
  section text not null,
  leave_type text not null,
  from_date text not null,
  to_date text not null,
  reason text not null,
  status text not null check (status in ('Pending', 'Approved', 'Rejected')),
  remark text,
  applied_date text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_leave_requests_owner_status on public.leave_requests (owner_uid, status);

-- 9. Help Tickets (maps Firestore: helpTickets/{id})
create table if not exists public.help_tickets (
  id text primary key,
  owner_uid text not null,
  usn text not null,
  student_name text not null,
  section text not null,
  category text not null,
  subject text not null,
  message text not null,
  status text not null check (status in ('Open', 'In progress', 'Resolved')),
  reply text,
  ticket_date text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_help_tickets_owner_status on public.help_tickets (owner_uid, status);

-- 10. Attendance Records (maps Firestore: attendanceRecords/{id})
create table if not exists public.attendance_records (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  record_date text not null,
  subject text not null,
  section text not null,
  present_usns text[] not null default '{}',
  absent_usns text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_attendance_section_date on public.attendance_records (section, record_date);

-- 11. Campus Management Modules (maps Firestore: campusModules/{id})
create table if not exists public.campus_modules (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  module_name text not null,
  row_values text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

create index if not exists idx_campus_modules_name on public.campus_modules (module_name);

-- 12. Campus Global Settings (maps Firestore: campusSettings/{id})
create table if not exists public.campus_settings (
  id text primary key,
  owner_uid text not null,
  visibility text not null default 'campus' check (visibility = 'campus'),
  academic_year text,
  semester text,
  working_days text,
  gps_lat double precision,
  gps_lng double precision,
  gps_radius integer,
  gps_calibrated boolean default false,
  subjects text[] not null default '{}',
  faculty text[] not null default '{}',
  facilities text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  synced_from_firestore_at timestamptz not null default now()
);

-- Relational overview for reporting & analytics
create or replace view public.v_campus_section_summary as
select
  section,
  count(distinct id) filter (where item_type = 'timetable') as scheduled_classes,
  count(distinct id) filter (where item_type = 'assignment') as assignments_count,
  count(distinct id) filter (where item_type = 'announcement') as announcements_count,
  count(distinct id) filter (where item_type = 'exam') as exams_count
from (
  select section, id, 'timetable'::text as item_type from public.timetable_entries
  union all
  select section, id, 'assignment'::text as item_type from public.assignments
  union all
  select coalesce(section, 'All Sections') as section, id, 'announcement'::text as item_type from public.announcements
  union all
  select section, id, 'exam'::text as item_type from public.exams
) combined
group by section;
