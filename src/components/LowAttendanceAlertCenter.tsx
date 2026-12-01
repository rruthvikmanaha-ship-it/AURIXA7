import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquare,
  Save,
  Search,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG,
  getCurrentDateISO,
  PORTAL_SECTIONS,
} from '../data/campusData';
import {
  saveCampusConfigDoc,
  saveStudentRecordDoc,
} from '../services/firestoreService';
import {
  evaluateStudentAttendanceSummaries,
  formatLowAttendanceMessage,
  getLatestAlertForUsn,
  isStudentInAlertCooldown,
  resolveLowAttendanceConfig,
  triggerLowAttendanceAlertForStudent,
  type StudentAttendanceSummary,
} from '../services/lowAttendanceAlertService';
import { buildWhatsAppShareUrl } from '../services/messagingService';
import type {
  AttendanceAlertLog,
  AttendanceEntry,
  CampusConfig,
  LowAttendanceAlertConfig,
  StudentRecord,
} from '../types/campus';

interface LowAttendanceAlertCenterProps {
  students: StudentRecord[];
  attendanceEntries: AttendanceEntry[];
  attendanceAlertLogs: AttendanceAlertLog[];
  campusConfig: CampusConfig | null;
  uid: string;
  hodName: string;
  canWrite: boolean;
  gmailConnected: boolean;
  onConnectGmail?: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function LowAttendanceAlertCenter({
  students,
  attendanceEntries,
  attendanceAlertLogs,
  campusConfig,
  uid,
  hodName,
  canWrite,
  gmailConnected,
  onConnectGmail,
  onToast,
}: LowAttendanceAlertCenterProps) {
  const effectiveConfig = useMemo(
    () => resolveLowAttendanceConfig(campusConfig?.lowAttendanceAlertConfig),
    [campusConfig?.lowAttendanceAlertConfig]
  );

  const [policyDraft, setPolicyDraft] = useState<LowAttendanceAlertConfig>(effectiveConfig);
  const [savingPolicy, setSavingPolicy] = useState(false);

  useEffect(() => {
    setPolicyDraft(effectiveConfig);
  }, [effectiveConfig]);

  const [sectionFilter, setSectionFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [emailDrafts, setEmailDrafts] = useState<Record<string, string>>({});
  const [savingEmailUsn, setSavingEmailUsn] = useState<string | null>(null);
  const [sendingUsn, setSendingUsn] = useState<string | null>(null);
  const [sendingBulk, setSendingBulk] = useState(false);

  const activeThreshold = policyDraft.thresholdPct || 75;
  const activeCooldown = policyDraft.cooldownHours || 24;

  const allSummaries = useMemo(
    () => evaluateStudentAttendanceSummaries(students, attendanceEntries, activeThreshold),
    [students, attendanceEntries, activeThreshold]
  );

  const defaulters = useMemo(
    () => allSummaries.filter((s) => s.isBelowThreshold),
    [allSummaries]
  );

  const filteredDefaulters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return defaulters.filter((s) => {
      if (sectionFilter !== 'ALL' && s.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        s.usn.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.branch.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q)
      );
    });
  }, [defaulters, sectionFilter, search]);

  const pendingDefaulters = useMemo(
    () =>
      defaulters.filter(
        (s) => !isStudentInAlertCooldown(s.usn, attendanceAlertLogs, activeCooldown)
      ),
    [defaulters, attendanceAlertLogs, activeCooldown]
  );

  const todayIso = getCurrentDateISO();
  const alertsSentToday = useMemo(
    () => attendanceAlertLogs.filter((l) => l.sentDate === todayIso).length,
    [attendanceAlertLogs, todayIso]
  );

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onToast('Verified HOD or Admin login required to update automation policy.', 'info');
      return;
    }
    setSavingPolicy(true);
    try {
      const normalized = resolveLowAttendanceConfig(policyDraft);
      await saveCampusConfigDoc(uid, {
        lowAttendanceAlertConfig: normalized,
      });
      setPolicyDraft(normalized);
      onToast(
        normalized.enabled
          ? `Low-attendance automation saved (Threshold < ${normalized.thresholdPct}%, Cooldown ${normalized.cooldownHours}h).`
          : 'Low-attendance auto-trigger paused (manual alerts remain active).',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save alert policy.', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveStudentEmail = async (summary: StudentAttendanceSummary) => {
    if (!canWrite) {
      onToast('Verified HOD or Staff login required to update student contact email.', 'info');
      return;
    }
    const nextEmail = (emailDrafts[summary.usn] ?? summary.email).trim();
    if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      onToast(`Enter a valid email address for ${summary.usn}.`, 'error');
      return;
    }
    setSavingEmailUsn(summary.usn);
    try {
      await saveStudentRecordDoc(uid, {
        ...summary.student,
        email: nextEmail,
      });
      onToast(`Updated email for ${summary.name} (${summary.usn}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save student email.', 'error');
    } finally {
      setSavingEmailUsn(null);
    }
  };

  const handleSendSingleAlert = async (summary: StudentAttendanceSummary) => {
    if (!canWrite) {
      onToast('Verified HOD or Admin login required to send attendance alerts.', 'info');
      return;
    }
    const effectiveSummary: StudentAttendanceSummary = {
      ...summary,
      email: (emailDrafts[summary.usn] ?? summary.email).trim(),
    };
    setSendingUsn(summary.usn);
    try {
      const log = await triggerLowAttendanceAlertForStudent({
        uid,
        staffName: hodName,
        summary: effectiveSummary,
        config: resolveLowAttendanceConfig(policyDraft),
        gmailConnected,
        triggerMode: 'manual',
      });
      onToast(
        `Alert (${log.status}) for ${summary.usn} · Email: ${log.emailStatus} · WhatsApp: ${log.whatsappStatus}`,
        log.status === 'failed' ? 'error' : log.status === 'partial' ? 'info' : 'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to dispatch alert.', 'error');
    } finally {
      setSendingUsn(null);
    }
  };

  const handleTriggerAllPending = async () => {
    if (!canWrite) {
      onToast('Verified HOD or Admin login required to trigger bulk alerts.', 'info');
      return;
    }
    if (pendingDefaulters.length === 0) {
      onToast('All below-threshold students are currently inside the alert cooldown window.', 'info');
      return;
    }
    setSendingBulk(true);
    let sentCount = 0;
    let partialCount = 0;
    let failedCount = 0;
    try {
      const configToUse = resolveLowAttendanceConfig(policyDraft);
      for (const summary of pendingDefaulters) {
        const effectiveSummary: StudentAttendanceSummary = {
          ...summary,
          email: (emailDrafts[summary.usn] ?? summary.email).trim(),
        };
        const log = await triggerLowAttendanceAlertForStudent({
          uid,
          staffName: hodName,
          summary: effectiveSummary,
          config: configToUse,
          gmailConnected,
          triggerMode: 'manual',
        });
        if (log.status === 'sent') sentCount += 1;
        else if (log.status === 'partial') partialCount += 1;
        else failedCount += 1;
      }
      onToast(
        `Processed ${pendingDefaulters.length} student alert(s): ${sentCount} sent, ${partialCount} partial, ${failedCount} failed.`,
        failedCount > 0 && sentCount === 0 && partialCount === 0 ? 'error' : 'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk alert dispatch failed.', 'error');
    } finally {
      setSendingBulk(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip & Gmail Auth Status */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white border border-red-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">
            Below {activeThreshold}% Attendance
          </div>
          <div className="mt-0.5 text-xl font-bold text-red-700 tabular-nums">
            {defaulters.length}
          </div>
          <div className="text-[11px] text-slate-500">
            Out of {allSummaries.length} student(s)
          </div>
        </div>

        <div className="bg-white border border-amber-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">Pending Notification</div>
          <div className="mt-0.5 text-xl font-bold text-amber-700 tabular-nums">
            {pendingDefaulters.length}
          </div>
          <div className="text-[11px] text-slate-500">Outside {activeCooldown}h cooldown</div>
        </div>

        <div className="bg-white border border-emerald-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">Alerts Logged Today</div>
          <div className="mt-0.5 text-xl font-bold text-emerald-700 tabular-nums">
            {alertsSentToday}
          </div>
          <div className="text-[11px] text-slate-500">Total history: {attendanceAlertLogs.length}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-500">Gmail Dispatch</span>
            {gmailConnected ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Connected
              </span>
            ) : (
              <span className="text-[11px] font-bold text-amber-700">Not Active</span>
            )}
          </div>
          {!gmailConnected && onConnectGmail ? (
            <button
              type="button"
              onClick={() => void onConnectGmail()}
              className="mt-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              Connect Gmail for Auto-Email
            </button>
          ) : (
            <div className="text-[11px] text-slate-500 mt-1">
              {gmailConnected
                ? 'Ready to send automated Gmail warnings.'
                : 'WhatsApp dispatch active.'}
            </div>
          )}
        </div>
      </div>

      {/* Automation Policy Form */}
      <form
        onSubmit={handleSavePolicy}
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <BellRing className="w-4 h-4 text-[#d97706]" />
              Automated Low-Attendance Notification Policy
            </h2>
            <p className="text-xs text-slate-500">
              Automatically triggers background Email and/or WhatsApp alerts when any student drops below the threshold.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={policyDraft.enabled}
              onChange={(e) =>
                setPolicyDraft((prev) => ({ ...prev, enabled: e.target.checked }))
              }
              className="rounded border-slate-300 text-[#1F3D2B] cursor-pointer"
            />
            Auto-Trigger Enabled
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Minimum Attendance %
            </label>
            <input
              type="number"
              min={50}
              max={95}
              value={policyDraft.thresholdPct}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  thresholdPct: Number(e.target.value) || 75,
                }))
              }
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Alert Channel
            </label>
            <select
              value={policyDraft.channel}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  channel: e.target.value as LowAttendanceAlertConfig['channel'],
                }))
              }
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="both">Email + WhatsApp (Recommended)</option>
              <option value="email">Gmail Email Only</option>
              <option value="whatsapp">WhatsApp Relay Only</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Duplicate Cooldown
            </label>
            <select
              value={policyDraft.cooldownHours}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  cooldownHours: Number(e.target.value) || 24,
                }))
              }
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
            >
              <option value={6}>Every 6 Hours</option>
              <option value={12}>Every 12 Hours</option>
              <option value={24}>Every 24 Hours (Daily)</option>
              <option value={48}>Every 48 Hours</option>
              <option value={72}>Every 72 Hours</option>
            </select>
          </div>

          <div className="flex items-end">
            <label className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.includeParentWhatsApp}
                onChange={(e) =>
                  setPolicyDraft((prev) => ({
                    ...prev,
                    includeParentWhatsApp: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-[#1F3D2B] cursor-pointer"
              />
              Also notify Parent Phone
            </label>
          </div>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Alert Message Template
            </label>
            <button
              type="button"
              onClick={() =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  messageTemplate: DEFAULT_LOW_ATTENDANCE_ALERT_CONFIG.messageTemplate,
                }))
              }
              className="text-[11px] font-semibold text-[#2563eb] hover:underline cursor-pointer"
            >
              Reset Default Template
            </button>
          </div>
          <textarea
            rows={2}
            value={policyDraft.messageTemplate}
            onChange={(e) =>
              setPolicyDraft((prev) => ({ ...prev, messageTemplate: e.target.value }))
            }
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
          />
          <div className="text-[11px] text-slate-500 mt-1 font-mono">
            Variables: {'{usn}'} {'{name}'} {'{pct}'} {'{attended}'} {'{total}'} {'{branch}'}{' '}
            {'{section}'} {'{threshold}'}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            Policy synced campus-wide. All attendance warnings are dispatched automatically via secure campus mail &amp; messaging.
          </span>
          <button
            type="submit"
            disabled={savingPolicy || !canWrite}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {savingPolicy ? 'Saving...' : 'Save Automation Policy'}
          </button>
        </div>
      </form>

      {/* Defaulter Watchlist Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Students Below {activeThreshold}% Attendance ({filteredDefaulters.length})
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search USN or name..."
                className="rounded-lg border border-slate-300 pl-8 pr-2.5 py-1.5 text-xs bg-white"
              />
            </div>

            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
            >
              <option value="ALL">All Sections</option>
              {PORTAL_SECTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={sendingBulk || !canWrite || pendingDefaulters.length === 0}
              onClick={() => void handleTriggerAllPending()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingBulk
                ? 'Triggering...'
                : `Trigger All Pending (${pendingDefaulters.length})`}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                <th className="px-3 py-2">USN &amp; Student</th>
                <th className="px-3 py-2 text-center">Attendance</th>
                <th className="px-3 py-2 min-w-[210px]">Student Email</th>
                <th className="px-3 py-2">WhatsApp / Parent</th>
                <th className="px-3 py-2">Alert Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredDefaulters.map((summary) => {
                const draftEmail = emailDrafts[summary.usn] ?? summary.email;
                const emailDirty = draftEmail.trim() !== summary.email.trim();
                const latestLog = getLatestAlertForUsn(summary.usn, attendanceAlertLogs);
                const inCooldown = isStudentInAlertCooldown(
                  summary.usn,
                  attendanceAlertLogs,
                  activeCooldown
                );
                const previewMessage = formatLowAttendanceMessage(
                  policyDraft.messageTemplate,
                  summary,
                  activeThreshold
                );
                const waUrl = buildWhatsAppShareUrl(
                  previewMessage,
                  summary.phone || summary.parentPhone
                );

                return (
                  <tr key={summary.usn} className="hover:bg-red-50/30">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{summary.name}</div>
                      <div className="text-[11px] font-mono text-slate-600">
                        {summary.usn} · {summary.branch} ({summary.section})
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-center tabular-nums">
                      <span className="inline-block px-2 py-0.5 rounded bg-red-100 text-red-800 font-mono font-bold">
                        {summary.attendancePct}%
                      </span>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {summary.attendedClasses}/{summary.totalClasses} classes
                      </div>
                    </td>

                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1">
                        <input
                          type="email"
                          value={draftEmail}
                          onChange={(e) =>
                            setEmailDrafts((prev) => ({
                              ...prev,
                              [summary.usn]: e.target.value,
                            }))
                          }
                          placeholder="student@aiet.org.in"
                          className="w-full rounded border border-slate-300 px-2 py-1 text-[11px] font-mono bg-white"
                        />
                        {emailDirty && (
                          <button
                            type="button"
                            disabled={savingEmailUsn === summary.usn || !canWrite}
                            onClick={() => void handleSaveStudentEmail(summary)}
                            className="px-2 py-1 rounded bg-[#2563eb] text-white text-[10px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {savingEmailUsn === summary.usn ? '...' : 'Save'}
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700">
                      <div>{summary.phone || '—'}</div>
                      {summary.parentPhone && (
                        <div className="text-[10px] text-slate-500">
                          Parent: {summary.parentPhone}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5">
                      {inCooldown && latestLog ? (
                        <div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            <Clock className="w-3 h-3" />
                            Notified ({latestLog.triggerMode})
                          </span>
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                            {new Date(latestLog.sentAtIso).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                          Pending Alert
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={sendingUsn === summary.usn || !canWrite}
                          onClick={() => void handleSendSingleAlert(summary)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1F3D2B] text-white text-[11px] font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          {sendingUsn === summary.usn ? 'Sending...' : 'Send Alert Now'}
                        </button>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100"
                        >
                          <MessageSquare className="w-3 h-3" />
                          WhatsApp
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredDefaulters.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    All students in this view currently meet the {activeThreshold}% attendance threshold.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Audit History Log */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Attendance Alert Audit History ({attendanceAlertLogs.length})
          </h3>
          <span className="text-[11px] font-mono text-slate-500">
            Campus Alert History
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Mode</th>
                <th className="px-3 py-2">Student</th>
                <th className="px-3 py-2 text-center">%</th>
                <th className="px-3 py-2">Email Result</th>
                <th className="px-3 py-2">WhatsApp Result</th>
                <th className="px-3 py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attendanceAlertLogs.slice(0, 30).map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                    {new Date(log.sentAtIso).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                        log.triggerMode === 'auto'
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {log.triggerMode}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900">{log.studentName}</div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {log.usn} · {log.section}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-center font-mono font-bold text-red-700 tabular-nums">
                    {log.attendancePct}%
                  </td>
                  <td className="px-3 py-2 text-[11px] text-slate-700 max-w-[220px] truncate">
                    {log.emailStatus}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-slate-700 max-w-[220px] truncate">
                    {log.whatsappStatus}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        log.status === 'sent'
                          ? 'bg-emerald-100 text-emerald-800'
                          : log.status === 'partial'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {log.status}
                    </span>
                  </td>
                </tr>
              ))}
              {attendanceAlertLogs.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-5 text-center text-slate-500">
                    No attendance warning alerts logged yet. Alerts triggered manually or automatically will appear here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
