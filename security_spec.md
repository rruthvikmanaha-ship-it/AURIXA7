# Security Specification — AURIXA (AIET Smart Campus)

## 1. Data Invariants
1. A `UserProfile` at `/users/{userId}` can only be created or updated by `request.auth.uid == userId` (verified Google user) or an Admin, and non-admins can never self-assign `role` outside `['student']`. Allowed roles: `student`, `lecturer`, `warden`, `security`, `hod`, `principal`, `admin`.
2. Private PII (`email`, `phone`, `dob`, `blood`, `guardian`, `guardianPhone`, `address`, `pinHash`, `pinSalt`, `faceConsentAtIso`, `campusId`, `portal`) lives exclusively in `/users/{userId}/private/{docId}` with parent `exists(/users/{userId})` verification and owner/admin-only read access.
3. All `LeaveRequest`, `HelpTicket`, and `ErrorLog` documents require `ownerUid == request.auth.uid` on create, prevent `ownerUid` mutation on update, and enforce strict role partitioning (`academicStaff` + `warden` on `leaveRequests`, `security` restricted strictly to `Approved` passes modifying only `gateStatus`/`gateUpdatedAtIso`/`gateOfficerName`/`updatedAt`).
4. Leave requests and help tickets enforce terminal state locking (`Approved` / `Rejected` for leaves; `Resolved` for tickets) unless overridden by Academic Staff / Warden / Admin.
5. All `createdAt` and `updatedAt` timestamps must match `request.time`, and `createdAt` and `ownerUid` are immutable after creation.
6. Every document ID path variable is guarded by `isValidId()`, every string has explicit `.size()` bounds, and every array has a `.size()` limit and element type check where non-empty.
7. User 4-digit PIN hashes and salts (`pinHash`, `pinSalt`, `pinFailedAttempts`, `pinLockedUntilMs`) are stored using per-user `scrypt` salting on the backend and `/users/{userId}/private/pin` with owner/admin-only Firestore access. Returning multi-portal login validates salted `scrypt` hashes and face templates strictly server-side with HMAC `HttpOnly; Secure; SameSite=None; Partitioned` cookies + in-memory Bearer tokens.
8. Non-PII `/approvedUsnIndex/{usn}` allows verified students to perform exact `get` verification of their HOD-approved USN without granting blanket list access over `studentRecords` or `studentRegistrations`.
9. Biometric `faceProfiles/{usn}` descriptors record explicit `consentAccepted` / `consentAtIso`, restrict reads/writes to academic staff or the bound USN owner, and student self-face attendance on `attendanceEntries` only permits `create` for the bound USN with `markingMethod == 'face-student'` and `status == 'P'`.
10. `attendanceAuditLogs` are immutable historical correction audit records readable and creatable only by verified academic staff (`lecturer`, `hod`, `principal`, `admin`).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Any unauthenticated client attempting to read `/users/u1` or create `/timetableEntries/t1`.
2. **Unverified Email Token Spoof**: Authenticated token with `email: '9980893412@aiet.org.in'` and `email_verified: false` attempting admin write.
3. **Self-Assigned Privilege Escalation**: Student or Security user updating `/users/{uid}` from `role: 'student'` to `'principal'` or `'admin'`.
4. **Shadow / Ghost Field Injection**: Creating or updating a `LeaveRequest` with an extra unallowed key `isApprovedByAdmin: true`.
5. **PII Cross-User Read**: Student A attempting `get` or `list` on `/users/studentB/private/contact` or `/users/studentB/private/pin`.
6. **Orphaned Private Subcollection Write**: Attempting to write `/users/ghostUser/private/contact` when `/users/ghostUser` does not exist.
7. **Identity Spoofing on Ticket/Leave/Face**: Student A creating a `HelpTicket` with `ownerUid: 'studentB'` or enrolling `/faceProfiles/4AL22CS999` for another student's USN.
8. **Cross-Role Overreach (Security/Warden Academic Mutation)**: Security Officer attempting to approve a Pending `LeaveRequest` or update `/subjectMarks/{id}`, or Warden attempting to modify `/attendanceEntries/{id}`.
9. **Immutable Field Mutation**: Updating `createdAt` or `ownerUid` on an existing `TimetableEntry` or `HelpTicket`, or mutating an `attendanceAuditLogs` entry.
10. **Client Timestamp Forgery**: Creating an `Announcement` or `AttendanceEntry` with a backdated `createdAt` instead of `serverTimestamp()`.
11. **ID Poisoning / Resource Exhaustion**: Writing to `/announcements/{1500-char-id}` or injecting a 10KB string into `subject`.
12. **Blanket List Scraping**: Student A issuing an unfiltered `list` on `/leaveRequests`, `/helpTickets`, `/faceProfiles`, `/approvedUsnIndex`, or `/studentRegistrations`.
