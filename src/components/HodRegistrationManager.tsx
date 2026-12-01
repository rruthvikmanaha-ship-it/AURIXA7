import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Plus,
  Save,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  getCurrentDateISO,
  PORTAL_SECTIONS,
  PX_BRANCHES,
} from '../data/campusData';
import { exportExcelSpreadsheet } from '../lib/excelExport';
import {
  deleteRegistrationConfigDoc,
  saveRegistrationConfigDoc,
  submitStudentRegistrationDoc,
  updateStudentRegistrationDecisionDoc,
} from '../services/firestoreService';
import type {
  RegistrationConfig,
  StudentRegistrationRecord,
  UserProfile,
  UsnRangeGroupRule,
} from '../types/campus';

/**
 * Resolve trailing numeric/alphanumeric suffix from a USN (e.g. 4AL23AI024 -> 24, 4AL23AI001 -> 1)
 */
function parseUsnTailNumber(usn: string): number | null {
  const m = usn.trim().toUpperCase().match(/(\d+)$/);
  if (!m) return null;
  return Number(m[1]);
}

function getUsnPrefix(usn: string): string {
  return usn.trim().toUpperCase().replace(/\d+$/, '');
}

export function resolveGroupForUsn(
  usn: string,
  config: RegistrationConfig
): { inRange: boolean; groupName: string; reason?: string } {
  const cleanUsn = usn.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanUsn) {
    return { inRange: false, groupName: config.groupName || 'Group A', reason: 'Enter USN.' };
  }

  const startPrefix = getUsnPrefix(config.startUsn);
  const endPrefix = getUsnPrefix(config.endUsn);
  const usnPrefix = getUsnPrefix(cleanUsn);
  const usnNum = parseUsnTailNumber(cleanUsn);
  const startNum = parseUsnTailNumber(config.startUsn);
  const endNum = parseUsnTailNumber(config.endUsn);

  let inRange = false;
  if (
    startPrefix &&
    startPrefix === endPrefix &&
    usnNum !== null &&
    startNum !== null &&
    endNum !== null
  ) {
    inRange = usnPrefix === startPrefix && usnNum >= startNum && usnNum <= endNum;
  } else {
    inRange =
      cleanUsn >= config.startUsn.trim().toUpperCase() &&
      cleanUsn <= config.endUsn.trim().toUpperCase();
  }

  if (!inRange) {
    return {
      inRange: false,
      groupName: config.groupName || 'Group A',
      reason: `USN ${cleanUsn} is outside configured window (${config.startUsn} – ${config.endUsn}).`,
    };
  }

  // Match suffix rule first
  const rules = config.usnGroupRules || [];
  for (const rule of rules) {
    const rStartNum = parseUsnTailNumber(rule.startSuffix);
    const rEndNum = parseUsnTailNumber(rule.endSuffix);
    if (usnNum !== null && rStartNum !== null && rEndNum !== null) {
      if (usnNum >= rStartNum && usnNum <= rEndNum) {
        return { inRange: true, groupName: rule.groupName };
      }
    } else {
      const tailStr = cleanUsn.slice(-Math.max(rule.startSuffix.length, rule.endSuffix.length));
      if (tailStr >= rule.startSuffix.toUpperCase() && tailStr <= rule.endSuffix.toUpperCase()) {
        return { inRange: true, groupName: rule.groupName };
      }
    }
  }

  return { inRange: true, groupName: config.groupName || 'Group A' };
}

interface HodRegistrationManagerProps {
  configs: RegistrationConfig[];
  registrations: StudentRegistrationRecord[];
  uid: string;
  canWrite: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConfirmDelete?: (title: string, action: () => Promise<void>) => void;
}

export function HodRegistrationManager({
  configs,
  registrations,
  uid,
  canWrite,
  onToast,
  onConfirmDelete,
}: HodRegistrationManagerProps) {
  const todayIso = getCurrentDateISO();
  const [editingId, setEditingId] = useState<string>('');
  const [title, setTitle] = useState('AIML 5th Sem Section B Batch Registration');
  const [academicYear, setAcademicYear] = useState('2026-27');
  const [branch, setBranch] = useState('AI/ML');
  const [semester, setSemester] = useState('5');
  const [section, setSection] = useState('AIML-B');
  const [groupName, setGroupName] = useState('Group A');
  const [startUsn, setStartUsn] = useState('4AL23AI001');
  const [endUsn, setEndUsn] = useState('4AL23AI060');
  const [maxStudents, setMaxStudents] = useState(60);
  const [openDate, setOpenDate] = useState(todayIso);
  const [closeDate, setCloseDate] = useState('2026-12-31');
  const [active, setActive] = useState(true);
  const [usnGroupRules, setUsnGroupRules] = useState<UsnRangeGroupRule[]>([
    { startSuffix: '001', endSuffix: '030', groupName: 'Group A (Batch 1)' },
    { startSuffix: '031', endSuffix: '060', groupName: 'Group B (Batch 2)' },
  ]);
  const [savingCfg, setSavingCfg] = useState(false);

  const [selectedConfigFilter, setSelectedConfigFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Pending' | 'Approved' | 'Rejected'>('ALL');
  const [updatingRegId, setUpdatingRegId] = useState<string | null>(null);

  const loadConfigIntoForm = (cfg: RegistrationConfig) => {
    setEditingId(cfg.id);
    setTitle(cfg.title);
    setAcademicYear(cfg.academicYear);
    setBranch(cfg.branch);
    setSemester(cfg.semester);
    setSection(cfg.section);
    setGroupName(cfg.groupName);
    setStartUsn(cfg.startUsn);
    setEndUsn(cfg.endUsn);
    setMaxStudents(cfg.maxStudents);
    setOpenDate(cfg.openDate);
    setCloseDate(cfg.closeDate);
    setActive(cfg.active);
    setUsnGroupRules(
      cfg.usnGroupRules && cfg.usnGroupRules.length > 0
        ? cfg.usnGroupRules
        : [{ startSuffix: '001', endSuffix: '030', groupName: 'Group A' }]
    );
  };

  const resetForm = () => {
    setEditingId('');
    setTitle('New Student Batch Registration');
    setStartUsn('4AL23AI001');
    setEndUsn('4AL23AI060');
    setUsnGroupRules([
      { startSuffix: '001', endSuffix: '030', groupName: 'Group A (Batch 1)' },
      { startSuffix: '031', endSuffix: '060', groupName: 'Group B (Batch 2)' },
    ]);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onToast('HOD or Admin access required to save registration configuration.', 'info');
      return;
    }
    setSavingCfg(true);
    try {
      const savedId = await saveRegistrationConfigDoc(uid, {
        id: editingId,
        title,
        academicYear,
        branch,
        semester,
        section,
        groupName,
        startUsn,
        endUsn,
        maxStudents,
        openDate,
        closeDate,
        active,
        usnGroupRules,
      });
      setEditingId(savedId);
      onToast('Registration configuration & USN group rules saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save configuration.', 'error');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleCopyInviteLink = async (cfgId: string) => {
    const link = `${window.location.origin}/?register=${cfgId}`;
    try {
      await navigator.clipboard.writeText(link);
      onToast(`Copied registration link: ${link}`, 'success');
    } catch {
      onToast(`Share registration link: ${link}`, 'info');
    }
  };

  const handleDecision = async (
    reg: StudentRegistrationRecord,
    status: 'Approved' | 'Rejected',
    groupOverride?: string
  ) => {
    if (!canWrite) {
      onToast('HOD or Admin approval privileges required.', 'info');
      return;
    }
    setUpdatingRegId(reg.id);
    try {
      await updateStudentRegistrationDecisionDoc(
        uid,
        reg,
        {
          status,
          groupName: groupOverride ?? reg.groupName,
          remark: status === 'Approved' ? 'Verified & added to class roster' : 'Rejected by HOD',
        },
        status === 'Approved'
      );
      onToast(
        status === 'Approved'
          ? `Approved ${reg.studentName} (${reg.usn}) and synced to ${reg.section} (${groupOverride ?? reg.groupName}).`
          : `Marked ${reg.studentName} (${reg.usn}) as Rejected.`,
        status === 'Approved' ? 'success' : 'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update registration.', 'error');
    } finally {
      setUpdatingRegId(null);
    }
  };

  const visibleRegistrations = useMemo(() => {
    return registrations.filter((r) => {
      if (selectedConfigFilter !== 'ALL' && r.configId !== selectedConfigFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      return true;
    });
  }, [registrations, selectedConfigFilter, statusFilter]);

  const handleExportRegistrations = () => {
    exportExcelSpreadsheet('Student_Batch_Registrations', [
      {
        name: 'Registrations',
        headers: ['USN', 'Student Name', 'Branch', 'Semester', 'Section', 'Assigned Group', 'Email', 'Phone', 'Parent Phone', 'Status', 'Submitted At'],
        rows: visibleRegistrations.map((r) => [
          r.usn,
          r.studentName,
          r.branch,
          r.semester,
          r.section,
          r.groupName,
          r.email,
          r.phone,
          r.parentPhone || '',
          r.status,
          r.submittedAtIso,
        ]),
      },
    ]);
    onToast('Student registrations exported to Excel (.xls).', 'success');
  };

  return (
    <div className="space-y-4">
      {/* 1. Registration Config & USN Group Rules Builder */}
      <form
        onSubmit={handleSaveConfig}
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1F3D2B]" />
            <h3 className="text-sm font-bold text-slate-900">
              HOD Student Registration &amp; USN Range Group Configuration
            </h3>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              + New Config
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Academic Year</label>
            <input
              type="text"
              required
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Default Group</label>
            <input
              type="text"
              required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Branch</label>
            <select
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              {PX_BRANCHES.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Semester</label>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              {['1', '2', '3', '4', '5', '6', '7', '8'].map((s) => (
                <option key={s} value={s}>Sem {s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Section</label>
            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              {PORTAL_SECTIONS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Max Students</label>
            <input
              type="number"
              min={1}
              max={2000}
              value={maxStudents}
              onChange={(e) => setMaxStudents(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Start USN</label>
            <input
              type="text"
              required
              value={startUsn}
              onChange={(e) => setStartUsn(e.target.value.toUpperCase())}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">End USN</label>
            <input
              type="text"
              required
              value={endUsn}
              onChange={(e) => setEndUsn(e.target.value.toUpperCase())}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Open Date</label>
            <input
              type="date"
              value={openDate}
              onChange={(e) => setOpenDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Close Date</label>
            <input
              type="date"
              value={closeDate}
              onChange={(e) => setCloseDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
            />
          </div>
        </div>

        {/* USN Suffix -> Group Auto-Assignment Rules */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800">
              USN Suffix Range to Group Auto-Assignment Rules
            </span>
            <button
              type="button"
              onClick={() =>
                setUsnGroupRules((prev) => [
                  ...prev,
                  { startSuffix: '061', endSuffix: '090', groupName: `Group ${String.fromCharCode(65 + prev.length)}` },
                ])
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Add Rule
            </button>
          </div>
          <div className="space-y-1.5">
            {usnGroupRules.map((rule, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-7 gap-2 items-center text-xs">
                <input
                  type="text"
                  value={rule.startSuffix}
                  placeholder="Start Suffix (001)"
                  onChange={(e) =>
                    setUsnGroupRules((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, startSuffix: e.target.value } : r))
                    )
                  }
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1 bg-white font-mono"
                />
                <input
                  type="text"
                  value={rule.endSuffix}
                  placeholder="End Suffix (030)"
                  onChange={(e) =>
                    setUsnGroupRules((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, endSuffix: e.target.value } : r))
                    )
                  }
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1 bg-white font-mono"
                />
                <input
                  type="text"
                  value={rule.groupName}
                  placeholder="Group Name (Group A)"
                  onChange={(e) =>
                    setUsnGroupRules((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, groupName: e.target.value } : r))
                    )
                  }
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1 bg-white font-semibold"
                />
                <button
                  type="button"
                  onClick={() =>
                    setUsnGroupRules((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 justify-self-start cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="rounded border-slate-300"
            />
            Registration Window Open / Active
          </label>
          <button
            type="submit"
            disabled={savingCfg || !canWrite}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {savingCfg ? 'Saving...' : editingId ? 'Update Registration Config' : 'Publish Registration Window'}
          </button>
        </div>
      </form>

      {/* 2. Active Registration Windows & Shareable Invite Links */}
      {configs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Published Registration Windows ({configs.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {configs.map((cfg) => (
              <div
                key={cfg.id}
                className="rounded-xl border border-slate-200 p-3 flex flex-col justify-between gap-2 bg-slate-50/50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900">{cfg.title}</div>
                    <div className="text-[11px] text-slate-600">
                      {cfg.branch} · Sem {cfg.semester} · {cfg.section} ·{' '}
                      <span className="font-mono font-semibold">
                        {cfg.startUsn} – {cfg.endUsn}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      cfg.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {cfg.active ? 'Active' : 'Closed'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyInviteLink(cfg.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copy Link
                  </button>
                  <button
                    type="button"
                    onClick={() => loadConfigIntoForm(cfg)}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-[#2563eb] hover:bg-blue-50 cursor-pointer"
                  >
                    Edit
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => {
                        const run = async () => {
                          await deleteRegistrationConfigDoc(cfg.id);
                          onToast('Registration config deleted.', 'success');
                        };
                        if (onConfirmDelete) {
                          onConfirmDelete(`Delete registration config "${cfg.title}"?`, run);
                        } else {
                          void run();
                        }
                      }}
                      className="px-2 py-1 rounded-md text-[11px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Incoming Student Submissions Roster + Approval Workflow */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#1F3D2B]" />
            <span className="text-xs font-bold text-slate-900">
              Student Batch Registrations ({visibleRegistrations.length})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedConfigFilter}
              onChange={(e) => setSelectedConfigFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white"
            >
              <option value="ALL">All Windows</option>
              {configs.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'ALL' | 'Pending' | 'Approved' | 'Rejected')
              }
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select>
            <button
              type="button"
              onClick={handleExportRegistrations}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Roster
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                <th className="px-3 py-2 border-r border-slate-200">USN</th>
                <th className="px-3 py-2 border-r border-slate-200">Student Name</th>
                <th className="px-3 py-2 border-r border-slate-200">Class</th>
                <th className="px-3 py-2 border-r border-slate-200">Assigned Group</th>
                <th className="px-3 py-2 border-r border-slate-200">Contact</th>
                <th className="px-3 py-2 border-r border-slate-200">Status</th>
                <th className="px-3 py-2 text-right">HOD Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleRegistrations.map((reg) => (
                <tr key={reg.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 border-r border-slate-200 font-mono font-bold text-slate-900">
                    {reg.usn}
                  </td>
                  <td className="px-3 py-2 border-r border-slate-200 font-semibold text-slate-800">
                    {reg.studentName}
                  </td>
                  <td className="px-3 py-2 border-r border-slate-200 text-slate-600">
                    {reg.branch} · S{reg.semester} · {reg.section}
                  </td>
                  <td className="px-3 py-2 border-r border-slate-200 font-semibold text-[#1F3D2B]">
                    {reg.groupName}
                  </td>
                  <td className="px-3 py-2 border-r border-slate-200 text-[11px] text-slate-600">
                    <div>{reg.email}</div>
                    <div className="font-mono">{reg.phone}</div>
                  </td>
                  <td className="px-3 py-2 border-r border-slate-200">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        reg.status === 'Approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : reg.status === 'Rejected'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {reg.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={updatingRegId === reg.id || !canWrite}
                        onClick={() => void handleDecision(reg, 'Approved')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={updatingRegId === reg.id || !canWrite}
                        onClick={() => void handleDecision(reg, 'Rejected')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 text-red-700 text-[11px] font-bold hover:bg-red-50 cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3 h-3" /> Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {visibleRegistrations.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No student registration submissions yet.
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

interface StudentRegistrationPortalProps {
  configs: RegistrationConfig[];
  registrations: StudentRegistrationRecord[];
  profile: UserProfile;
  email: string;
  uid: string;
  initialConfigId?: string;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function StudentRegistrationPortal({
  configs,
  registrations,
  profile,
  email,
  uid,
  initialConfigId,
  onToast,
}: StudentRegistrationPortalProps) {
  const activeConfigs = useMemo(() => configs.filter((c) => c.active), [configs]);
  const [selectedConfigId, setSelectedConfigId] = useState(
    initialConfigId || activeConfigs[0]?.id || ''
  );

  useEffect(() => {
    if (initialConfigId && configs.some((c) => c.id === initialConfigId)) {
      setSelectedConfigId(initialConfigId);
    } else if (!selectedConfigId && activeConfigs.length > 0) {
      setSelectedConfigId(activeConfigs[0].id);
    }
  }, [initialConfigId, configs, activeConfigs, selectedConfigId]);

  const activeConfig = useMemo(
    () => configs.find((c) => c.id === selectedConfigId) || activeConfigs[0] || null,
    [configs, activeConfigs, selectedConfigId]
  );

  const [usn, setUsn] = useState(profile.usn || '');
  const [studentName, setStudentName] = useState(profile.displayName || '');
  const [phone, setPhone] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [contactEmail, setContactEmail] = useState(email || '');
  const [submitting, setSubmitting] = useState(false);

  const resolution = useMemo(() => {
    if (!activeConfig) return { inRange: false, groupName: 'Group A', reason: 'No open window.' };
    return resolveGroupForUsn(usn, activeConfig);
  }, [usn, activeConfig]);

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConfig) return;
    if (!resolution.inRange) {
      onToast(resolution.reason || 'USN is outside the configured range.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await submitStudentRegistrationDoc(uid, {
        configId: activeConfig.id,
        usn,
        studentName,
        email: contactEmail,
        phone,
        parentPhone,
        branch: activeConfig.branch,
        semester: activeConfig.semester,
        section: activeConfig.section,
        groupName: resolution.groupName,
        academicYear: activeConfig.academicYear,
      });
      onToast(
        `Registration submitted for ${usn.toUpperCase()} (${resolution.groupName}).`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to submit registration.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-slate-900">
          <Users className="w-4 h-4 text-[#1F3D2B]" />
          <h2 className="text-sm font-bold">Student Batch &amp; Group Registration</h2>
        </div>

        {activeConfigs.length === 0 ? (
          <p className="text-xs text-slate-500">
            No active batch registration windows are open right now. Contact your HOD to open registration.
          </p>
        ) : (
          <form onSubmit={handleSubmitRegistration} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                  Registration Window
                </label>
                <select
                  value={activeConfig?.id || ''}
                  onChange={(e) => setSelectedConfigId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-semibold bg-white"
                >
                  {activeConfigs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.branch} · {c.section})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                  Official USN ({activeConfig?.startUsn} – {activeConfig?.endUsn})
                </label>
                <input
                  type="text"
                  required
                  value={usn}
                  onChange={(e) => setUsn(e.target.value.toUpperCase())}
                  placeholder={activeConfig?.startUsn || '4AL23AI001'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono font-bold uppercase"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                  Full Student Name
                </label>
                <input
                  type="text"
                  required
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                  Student Mobile Number
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                  Parent WhatsApp / Phone
                </label>
                <input
                  type="tel"
                  value={parentPhone}
                  onChange={(e) => setParentPhone(e.target.value)}
                  placeholder="+91 98765 00000"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>
            </div>

            {usn.trim() && (
              <div
                className={`rounded-xl border p-2.5 text-xs font-semibold ${
                  resolution.inRange
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {resolution.inRange
                  ? `Eligible for ${activeConfig?.branch} (${activeConfig?.section}) · Auto-Assigned Group: ${resolution.groupName}`
                  : resolution.reason}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !resolution.inRange}
              className="px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Batch Registration'}
            </button>
          </form>
        )}
      </div>

      {/* Student's Own Submission Status List */}
      {registrations.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold text-slate-900">Your Batch Registrations</div>
          <div className="divide-y divide-slate-200">
            {registrations.map((r) => (
              <div key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-mono font-bold text-slate-900">{r.usn}</span>{' '}
                  <span className="text-slate-700 font-semibold">· {r.section}</span>{' '}
                  <span className="text-[#1F3D2B] font-bold">· {r.groupName}</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                    r.status === 'Approved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : r.status === 'Rejected'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
