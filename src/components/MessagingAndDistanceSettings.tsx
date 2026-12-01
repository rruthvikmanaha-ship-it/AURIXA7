import { useEffect, useState } from 'react';
import { Footprints, Link2, Phone, RotateCcw, Save, Users } from 'lucide-react';
import { BUILDINGS, PORTAL_SECTIONS } from '../data/campusData';
import {
  DEFAULT_REAL_ROUTE_SPECS,
  getCanonicalRoutePairKey,
} from '../lib/wayfinding';
import { saveCampusConfigDoc } from '../services/firestoreService';
import type { CampusConfig, MessagingGroupConfig } from '../types/campus';

interface MessagingAndDistanceSettingsProps {
  campusConfig: CampusConfig | null;
  uid: string;
  canWrite: boolean;
  showDistanceManager: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function MessagingAndDistanceSettings({
  campusConfig,
  uid,
  canWrite,
  showDistanceManager,
  onToast,
}: MessagingAndDistanceSettingsProps) {
  const [groupName, setGroupName] = useState(
    campusConfig?.groupName || 'AIML-B Official Group'
  );
  const [groupTarget, setGroupTarget] = useState(
    campusConfig?.groupTarget || '+91 98450 11200'
  );
  const [gmailGroupRecipients, setGmailGroupRecipients] = useState(
    campusConfig?.gmailGroupRecipients || 'aiml-b@aiet.org.in'
  );
  const [sectionGroups, setSectionGroups] = useState<Record<string, MessagingGroupConfig>>(
    campusConfig?.messagingGroups || {}
  );
  const [activeSectionKey, setActiveSectionKey] = useState<string>('AIML-B');
  const [savingGroups, setSavingGroups] = useState(false);

  // Real calibrated walk distances state
  const [routeDistances, setRouteDistances] = useState<Record<string, number>>(() => {
    const base: Record<string, number> = {};
    for (const spec of DEFAULT_REAL_ROUTE_SPECS) {
      base[spec.key] = campusConfig?.routeDistances?.[spec.key] ?? spec.meters;
    }
    return { ...base, ...(campusConfig?.routeDistances || {}) };
  });
  const [customFrom, setCustomFrom] = useState('gate');
  const [customTo, setCustomTo] = useState('new');
  const [customMeters, setCustomMeters] = useState(155);
  const [savingDistances, setSavingDistances] = useState(false);

  useEffect(() => {
    if (!campusConfig) return;
    if (campusConfig.groupName !== undefined) setGroupName(campusConfig.groupName);
    if (campusConfig.groupTarget !== undefined) setGroupTarget(campusConfig.groupTarget);
    if (campusConfig.gmailGroupRecipients !== undefined) {
      setGmailGroupRecipients(campusConfig.gmailGroupRecipients);
    }
    if (campusConfig.messagingGroups) {
      setSectionGroups(campusConfig.messagingGroups);
    }
    if (campusConfig.routeDistances) {
      setRouteDistances((prev) => ({ ...prev, ...campusConfig.routeDistances }));
    }
  }, [campusConfig]);

  const activeSecConfig: MessagingGroupConfig = sectionGroups[activeSectionKey] || {
    groupName: `${activeSectionKey} Official Group`,
    target: groupTarget,
    emails: gmailGroupRecipients,
  };

  const handleSaveGroups = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onToast(
        'Verified Staff/Admin login required to save group settings.',
        'info'
      );
      return;
    }
    setSavingGroups(true);
    try {
      await saveCampusConfigDoc(uid, {
        groupName: groupName.trim() || 'AIML-B Official Group',
        groupTarget: groupTarget.trim(),
        gmailGroupRecipients: gmailGroupRecipients.trim(),
        messagingGroups: sectionGroups,
      });
      onToast('Messaging Group Name & Link/Phone settings saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save group settings.', 'error');
    } finally {
      setSavingGroups(false);
    }
  };

  const handleSaveDistances = async () => {
    if (!canWrite) {
      onToast(
        'Verified HOD/Admin login required to save real route distances.',
        'info'
      );
      return;
    }
    setSavingDistances(true);
    try {
      await saveCampusConfigDoc(uid, { routeDistances });
      onToast('Real walking distances saved and synced to Campus Map & ETA.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save distances.', 'error');
    } finally {
      setSavingDistances(false);
    }
  };

  const handleResetDefaultDistances = () => {
    const reset: Record<string, number> = {};
    for (const spec of DEFAULT_REAL_ROUTE_SPECS) {
      reset[spec.key] = spec.meters;
    }
    setRouteDistances(reset);
    onToast('Loaded calibrated AIET campus baseline distances (click Save to persist).', 'info');
  };

  const handleApplyCustomPair = () => {
    if (customFrom === customTo) {
      onToast('Select two distinct campus locations.', 'error');
      return;
    }
    const key = getCanonicalRoutePairKey(customFrom, customTo);
    setRouteDistances((prev) => ({
      ...prev,
      [key]: Math.max(5, Math.min(2500, Math.round(Number(customMeters) || 50))),
    }));
    onToast('Updated route distance in editor — click Save Distances to publish.', 'info');
  };

  const isTargetLink = /^https?:\/\//i.test(groupTarget.trim());

  return (
    <div className="space-y-4">
      {/* Group Name with WhatsApp Link or Phone Number Settings */}
      <form
        onSubmit={handleSaveGroups}
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#2563eb]" />
              Messaging Group Settings (Group Name + WhatsApp Link or Phone)
            </h2>
            <p className="text-xs text-slate-500">
              Used automatically by HOD &amp; Lecturer background WhatsApp &amp; Gmail dispatch.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-[11px] font-semibold text-slate-700">
            {isTargetLink ? (
              <>
                <Link2 className="w-3 h-3 text-[#2563eb]" /> Group Invite Link
              </>
            ) : (
              <>
                <Phone className="w-3 h-3 text-[#0d9488]" /> Phone / Relay Target
              </>
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Default Group Name
            </label>
            <input
              type="text"
              required
              placeholder="e.g. AIML-B Official Group"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              WhatsApp Group Link or Phone Number
            </label>
            <input
              type="text"
              required
              placeholder="https://chat.whatsapp.com/... or +919845011200"
              value={groupTarget}
              onChange={(e) => setGroupTarget(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Default Gmail Group Recipients
            </label>
            <input
              type="text"
              placeholder="aiml-b@aiet.org.in, hod@aiet.org.in"
              value={gmailGroupRecipients}
              onChange={(e) => setGmailGroupRecipients(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
            />
          </div>
        </div>

        {/* Per-Section Group Mapping */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Section-Specific Group Mapping (Optional)
            </span>
            <select
              value={activeSectionKey}
              onChange={(e) => setActiveSectionKey(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-bold"
            >
              {PORTAL_SECTIONS.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              placeholder={`${activeSectionKey} Group Name`}
              value={activeSecConfig.groupName}
              onChange={(e) =>
                setSectionGroups((prev) => ({
                  ...prev,
                  [activeSectionKey]: {
                    ...activeSecConfig,
                    groupName: e.target.value,
                  },
                }))
              }
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              placeholder="Group Invite URL or Phone"
              value={activeSecConfig.target}
              onChange={(e) =>
                setSectionGroups((prev) => ({
                  ...prev,
                  [activeSectionKey]: {
                    ...activeSecConfig,
                    target: e.target.value,
                  },
                }))
              }
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="text"
              placeholder="Section Gmail recipients"
              value={activeSecConfig.emails || ''}
              onChange={(e) =>
                setSectionGroups((prev) => ({
                  ...prev,
                  [activeSectionKey]: {
                    ...activeSecConfig,
                    emails: e.target.value,
                  },
                }))
              }
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingGroups}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {savingGroups ? 'Saving...' : 'Save Group Messaging Settings'}
          </button>
        </div>
      </form>

      {/* Real Distance Management for Map Walk Estimation (HOD & Admin) */}
      {showDistanceManager && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Footprints className="w-4 h-4 text-[#0d9488]" />
                Real Campus Walk Distance Management (Meters)
              </h2>
              <p className="text-xs text-slate-500">
                Calibrate real physical walking distances between buildings. Campus Map &amp; Live Walk ETA update immediately.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetDefaultDistances}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Defaults
              </button>
              <button
                type="button"
                disabled={savingDistances}
                onClick={() => void handleSaveDistances()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563eb] text-white text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {savingDistances ? 'Saving...' : 'Save Real Distances'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {DEFAULT_REAL_ROUTE_SPECS.map((spec) => (
              <div
                key={spec.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-xs"
              >
                <span className="font-semibold text-slate-800 truncate">{spec.label}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    type="number"
                    min={5}
                    max={2500}
                    value={routeDistances[spec.key] ?? spec.meters}
                    onChange={(e) =>
                      setRouteDistances((prev) => ({
                        ...prev,
                        [spec.key]: Math.max(5, Math.min(2500, Number(e.target.value) || 5)),
                      }))
                    }
                    className="w-16 rounded border border-slate-300 bg-white px-1.5 py-1 text-right font-mono font-bold tabular-nums"
                  />
                  <span className="text-[11px] font-mono text-slate-500">m</span>
                </div>
              </div>
            ))}
          </div>

          {/* Add / Update Any Custom Pair */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-slate-700">Set Custom Pair:</span>
            <select
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="gate">Main Gate</option>
              {BUILDINGS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <span>↔</span>
            <select
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="gate">Main Gate</option>
              {BUILDINGS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={5}
              max={2500}
              value={customMeters}
              onChange={(e) => setCustomMeters(Number(e.target.value) || 50)}
              className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
            />
            <span className="text-slate-500 font-mono">meters</span>
            <button
              type="button"
              onClick={handleApplyCustomPair}
              className="px-2.5 py-1 rounded bg-slate-800 text-white text-xs font-bold hover:bg-slate-900 cursor-pointer ml-auto"
            >
              Apply Pair
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
