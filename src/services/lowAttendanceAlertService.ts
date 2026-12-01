import { DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG, getCurrentDateISO } from '../data/campusData';
import type {
  AttendanceAlertLog,
  AttendanceEntry,
  LowAttendanceAlertConfig,
  StudentRecord,
} from '../types/campus';
import { createAttendanceAlertLogDoc } from './firestoreService';
import {
  dispatchBackgroundCampusMessages,
  parseEmailRecipientList,
} from './messagingService';

export interface StudentAttendanceSummary {
  student: StudentRecord;
  usn: string;
  name: string;
  branch: string;
  section: string;
  email: string;
  phone: string;
  parentPhone: string;
  attendedClasses: number;
  totalClasses: number;
  attendancePct: number;
  isBelowThreshold: boolean;
}

export function resolveLowAttendanceConfig(
  raw?: Partial<LowAttendanceAlertConfig> | null
): LowAttendanceAlertConfig {
  const thresholdRaw = Number(raw?.thresholdPct ?? DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.thresholdPct);
  const cooldownRaw = Number(raw?.cooldownHours ?? DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.cooldownHours);
  const channel =
    raw?.channel === 'email' || raw?.channel === 'whatsapp' || raw?.channel === 'both'
      ? raw.channel
      : DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.channel;

  return {
    enabled:
      typeof raw?.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.enabled,
    thresholdPct: Math.max(50, Math.min(95, Math.round(thresholdRaw || 75))),
    channel,
    includeParentWhatsApp:
      typeof raw?.includeParentWhatsApp === 'boolean'
        ? raw.includeParentWhatsApp
        : DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.includeParentWhatsApp,
    cooldownHours: Math.max(1, Math.min(168, Math.round(cooldownRaw || 24))),
    messageTemplate:
      typeof raw?.messageTemplate === 'string' && raw.messageTemplate.trim()
        ? raw.messageTemplate.trim()
        : DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.messageTemplate,
  };
}

export function evaluateStudentAttendanceSummaries(
  students: StudentRecord[],
  attendanceEntries: AttendanceEntry[],
  thresholdPct = 75
): StudentAttendanceSummary[] {
  const safeThreshold = Math.max(1, Math.min(100, Number(thresholdPct) || 75));

  // Aggregate unique lecture records per USN (date + period + subjectCode)
  const lectureMapByUsn = new Map<string, Map<string, 'P' | 'A'>>();
  for (const entry of attendanceEntries) {
    const usnKey = String(entry.usn || '').trim().toUpperCase();
    if (!usnKey) continue;
    let perUsn = lectureMapByUsn.get(usnKey);
    if (!perUsn) {
      perUsn = new Map<string, 'P' | 'A'>();
      lectureMapByUsn.set(usnKey, perUsn);
    }
    const lectureKey = `${entry.date}_P${entry.period}_${entry.subjectCode}`;
    perUsn.set(lectureKey, entry.status);
  }

  const summaries: StudentAttendanceSummary[] = students
    .filter((s) => String(s.usn || '').trim().length > 0)
    .map((stu) => {
      const usn = stu.usn.trim().toUpperCase();
      const lectureMap = lectureMapByUsn.get(usn);
      const lectureTotal = lectureMap ? lectureMap.size : 0;
      let lecturePresent = 0;
      if (lectureMap) {
        for (const st of lectureMap.values()) {
          if (st === 'P') lecturePresent += 1;
        }
      }

      const storedTotal = Math.max(0, Number(stu.totalClasses) || 0);
      const storedAttended = Math.max(0, Math.min(storedTotal, Number(stu.attendedClasses) || 0));

      let attendedClasses = storedAttended;
      let totalClasses = storedTotal;

      if (storedTotal === 0 && lectureTotal > 0) {
        attendedClasses = lecturePresent;
        totalClasses = lectureTotal;
      } else if (lectureTotal > storedTotal) {
        attendedClasses = lecturePresent;
        totalClasses = lectureTotal;
      }

      const attendancePct =
        totalClasses > 0
          ? Math.round((attendedClasses / totalClasses) * 100)
          : Math.max(0, Math.min(100, Math.round(Number(stu.attendancePct) || 0)));

      return {
        student: stu,
        usn,
        name: stu.name || usn,
        branch: stu.branch || 'AI/ML',
        section: stu.section || 'AIML-B',
        email: (stu.email || '').trim(),
        phone: (stu.phone || '').trim(),
        parentPhone: (stu.parentPhone || '').trim(),
        attendedClasses,
        totalClasses,
        attendancePct,
        isBelowThreshold: attendancePct < safeThreshold,
      };
    });

  return summaries.sort((a, b) => {
    if (a.attendancePct !== b.attendancePct) return a.attendancePct - b.attendancePct;
    return a.usn.localeCompare(b.usn);
  });
}

export function getLatestAlertForUsn(
  usn: string,
  logs: AttendanceAlertLog[]
): AttendanceAlertLog | null {
  const cleanUsn = usn.trim().toUpperCase();
  let latest: AttendanceAlertLog | null = null;
  let latestMs = -1;
  for (const log of logs) {
    if (String(log.usn || '').trim().toUpperCase() !== cleanUsn) continue;
    const t = Date.parse(log.sentAtIso || '');
    const score = Number.isFinite(t) ? t : 0;
    if (!latest || score > latestMs) {
      latest = log;
      latestMs = score;
    }
  }
  return latest;
}

export function isStudentInAlertCooldown(
  usn: string,
  logs: AttendanceAlertLog[],
  cooldownHours: number,
  nowMs = Date.now()
): boolean {
  const cleanUsn = usn.trim().toUpperCase();
  const windowMs = Math.max(1, cooldownHours) * 60 * 60 * 1000;
  for (const log of logs) {
    if (String(log.usn || '').trim().toUpperCase() !== cleanUsn) continue;
    if (log.status === 'failed') continue;
    const sentMs = Date.parse(log.sentAtIso || '');
    if (Number.isFinite(sentMs) && nowMs - sentMs < windowMs) {
      return true;
    }
  }
  return false;
}

export function formatLowAttendanceMessage(
  template: string,
  summary: StudentAttendanceSummary,
  thresholdPct: number
): string {
  const base =
    template && template.trim()
      ? template.trim()
      : DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.messageTemplate;
  return base
    .replace(/\{usn\}/gi, summary.usn)
    .replace(/\{name\}/gi, summary.name)
    .replace(/\{pct\}/gi, String(summary.attendancePct))
    .replace(/\{attended\}/gi, String(summary.attendedClasses))
    .replace(/\{total\}/gi, String(summary.totalClasses))
    .replace(/\{branch\}/gi, summary.branch)
    .replace(/\{section\}/gi, summary.section)
    .replace(/\{threshold\}/gi, String(thresholdPct));
}

export async function triggerLowAttendanceAlertForStudent(params: {
  uid: string;
  staffName: string;
  summary: StudentAttendanceSummary;
  config: LowAttendanceAlertConfig;
  gmailConnected: boolean;
  triggerMode: 'auto' | 'manual';
}): Promise<AttendanceAlertLog> {
  const { uid, staffName, summary, config, gmailConnected, triggerMode } = params;

  const message = formatLowAttendanceMessage(
    config.messageTemplate,
    summary,
    config.thresholdPct
  );
  const subject = `Low Attendance Warning (${summary.attendancePct}% < ${config.thresholdPct}%) · ${summary.usn}`;

  const wantsEmail = config.channel === 'both' || config.channel === 'email';
  const wantsWhatsApp = config.channel === 'both' || config.channel === 'whatsapp';

  const validEmails = parseEmailRecipientList(summary.email);
  const studentEmail = validEmails[0] || '';
  const canSendEmailNow = wantsEmail && Boolean(studentEmail) && gmailConnected;

  const primaryPhone = summary.phone || (config.includeParentWhatsApp ? summary.parentPhone : '');
  const hasSecondaryParentPhone =
    wantsWhatsApp &&
    config.includeParentWhatsApp &&
    Boolean(summary.parentPhone) &&
    summary.parentPhone !== primaryPhone;

  let emailOk = false;
  let emailStatus = !wantsEmail
    ? 'Disabled by channel policy'
    : !studentEmail
      ? 'Skipped (no valid student email)'
      : !gmailConnected
        ? 'Skipped (Gmail not connected — click Connect Gmail)'
        : 'Pending';

  let whatsappOk = false;
  let whatsappStatus = !wantsWhatsApp
    ? 'Disabled by channel policy'
    : !primaryPhone
      ? 'Queued to section relay (no direct student phone)'
      : 'Pending';

  if (canSendEmailNow || wantsWhatsApp) {
    const primaryRes = await dispatchBackgroundCampusMessages({
      sourceModule: 'Manual Alert',
      portalRole: 'HOD',
      authorName: staffName,
      branch: summary.branch,
      section: summary.section,
      subject,
      message,
      sendGmail: canSendEmailNow,
      sendWhatsApp: wantsWhatsApp,
      gmailRecipients: validEmails,
      whatsappRecipient: primaryPhone || summary.section,
      whatsappGroupName: 'HOD Attendance Alert',
    });

    if (canSendEmailNow) {
      emailOk = primaryRes.gmailOk;
      emailStatus = primaryRes.gmailStatus;
    }

    if (wantsWhatsApp) {
      whatsappOk = primaryRes.whatsappOk;
      whatsappStatus = primaryRes.whatsappStatus;

      if (hasSecondaryParentPhone) {
        const parentRes = await dispatchBackgroundCampusMessages({
          sourceModule: 'Manual Alert',
          portalRole: 'HOD',
          authorName: staffName,
          branch: summary.branch,
          section: summary.section,
          subject: `${subject} (Parent Copy)`,
          message: `[Parent Notification] ${message}`,
          sendGmail: false,
          sendWhatsApp: true,
          gmailRecipients: [],
          whatsappRecipient: summary.parentPhone,
          whatsappGroupName: 'Parent Attendance Alert',
        });
        whatsappOk = whatsappOk || parentRes.whatsappOk;
        whatsappStatus = parentRes.whatsappOk
          ? `${primaryRes.whatsappStatus} · Parent copy queued`
          : `${primaryRes.whatsappStatus} · Parent relay failed`;
      }
    }
  }

  const emailSucceededOrSkipped = !wantsEmail || emailOk;
  const whatsappSucceededOrSkipped = !wantsWhatsApp || whatsappOk;
  const anySucceeded = (wantsEmail && emailOk) || (wantsWhatsApp && whatsappOk);

  const overallStatus: AttendanceAlertLog['status'] =
    anySucceeded && emailSucceededOrSkipped && whatsappSucceededOrSkipped
      ? 'sent'
      : anySucceeded
        ? 'partial'
        : 'failed';

  const sentDate = getCurrentDateISO();
  const sentAtIso = new Date().toISOString();
  const recipientPhoneDisplay = [
    summary.phone,
    config.includeParentWhatsApp && summary.parentPhone && summary.parentPhone !== summary.phone
      ? `Parent: ${summary.parentPhone}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 40);

  const payload: Omit<AttendanceAlertLog, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'> = {
    usn: summary.usn,
    studentName: summary.name,
    branch: summary.branch,
    section: summary.section,
    attendancePct: summary.attendancePct,
    thresholdPct: config.thresholdPct,
    attendedClasses: summary.attendedClasses,
    totalClasses: summary.totalClasses,
    channel: config.channel,
    recipientEmail: studentEmail,
    recipientPhone: recipientPhoneDisplay,
    emailStatus,
    whatsappStatus,
    status: overallStatus,
    triggerMode,
    triggeredByName: staffName || 'HOD',
    messagePreview: message.slice(0, 1000),
    sentDate,
    sentAtIso,
  };

  const logId = await createAttendanceAlertLogDoc(uid, payload);

  return {
    id: logId,
    ownerUid: uid,
    ...payload,
  };
}
