import { useEffect, useState } from 'react';
import { Bug, CheckCircle2, Download, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { getFirebaseIdToken } from '../lib/firebase';
import { AppLogger } from '../lib/logger';
import type { DiagnosticEntry } from '../types/campus';

interface DiagnosticsDrawerProps {
  open: boolean;
  onClose: () => void;
  firestoreStatus: string;
  webhookConfigured: boolean;
}

const DIAGNOSED_FIXES = [
  {
    issue: 'Corrupted window.LOGO_SRC base64 PNG header (Line 25)',
    detail: 'Injected "Arun" inside iVBORw0KGgoArunAAANSUhEUg broke every logo image. Replaced with valid vector crest & clean assets.',
  },
  {
    issue: 'Missing external scripts & images (Lines 9, 3547, 3614–3641, 6936)',
    detail: 'smart-campus-modules.js, hostel-management.js, smart-campus-assistant.js & .jpg assets returned 404, leaving Warden view blank. All modules are now bundled natively.',
  },
  {
    issue: 'Hardcoded http://localhost:3000/webhook & blocking alerts (Lines 1744, 6958)',
    detail: 'Mixed-content localhost fetch and iframe-blocked alert/confirm/prompt dialogs replaced with Express /api/webhook proxy and accessible in-app modals.',
  },
  {
    issue: 'Duplicate #loginButton listeners, 5s splash race & unguarded JSON.parse (Lines 1987, 3567, 6474, 6755)',
    detail: 'Replaced conflicting localStorage login scripts with Google Sign-In (Firebase Auth) and defensive storage hydration.',
  },
  {
    issue: 'Multi-layer monkey-patching & unescaped innerHTML (Lines 2085, 5780, 6769)',
    detail: 'Replaced unsafe DOM string concatenation and fragile setTimeout patches with React state, ErrorBoundary, and structured Firestore error logging.',
  },
];

export function DiagnosticsDrawer({
  open,
  onClose,
  firestoreStatus,
  webhookConfigured,
}: DiagnosticsDrawerProps) {
  const [logs, setLogs] = useState<DiagnosticEntry[]>([]);
  const [serverLogs, setServerLogs] = useState<
    Array<{ id: string; timestamp: string; level: string; source: string; message: string }>
  >([]);
  const [levelFilter, setLevelFilter] = useState<'all' | 'error' | 'warn' | 'info'>('all');
  const [tab, setTab] = useState<'client' | 'server' | 'fixes'>('client');

  useEffect(() => {
    const unsub = AppLogger.subscribe(setLogs);
    return unsub;
  }, []);

  const fetchServerLogs = async () => {
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        setServerLogs([]);
        return;
      }
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      const res = await fetch('/api/logs', {
        headers: { 'X-Firebase-Token': idToken },
        signal: controller.signal,
      }).finally(() => window.clearTimeout(timer));
      if (res.ok) {
        const raw = await res.text().catch(() => '');
        const data = (raw ? JSON.parse(raw) : {}) as {
          logs?: Array<{ id: string; timestamp: string; level: string; source: string; message: string }>;
        };
        if (Array.isArray(data.logs)) {
          setServerLogs(data.logs);
        }
      }
    } catch (err) {
      AppLogger.warn('DiagnosticsDrawer', `Could not fetch server logs: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  useEffect(() => {
    if (open && tab === 'server') {
      fetchServerLogs();
    }
  }, [open, tab]);

  if (!open) return null;

  const filteredLogs = logs.filter((item) => levelFilter === 'all' || item.level === levelFilter);
  const errorCount = logs.filter((l) => l.level === 'error').length;
  const warnCount = logs.filter((l) => l.level === 'warn').length;

  const handleDownload = () => {
    const json = AppLogger.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `campus-wayfinder-logs-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex justify-end">
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Bug className="w-4 h-4 text-[#1F3D2B]" />
              Error Tracking &amp; Diagnostics
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Firestore: {firestoreStatus} · Webhook relay: {webhookConfigured ? 'External HTTPS configured' : 'In-app /api/webhook queue'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
            aria-label="Close diagnostics"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('client')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'client' ? 'bg-[#1F3D2B] text-white' : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Client &amp; Firestore ({logs.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('server')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'server' ? 'bg-[#1F3D2B] text-white' : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Server API Logs
            </button>
            <button
              type="button"
              onClick={() => setTab('fixes')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'fixes' ? 'bg-[#1F3D2B] text-white' : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Diagnosed HTML Fixes ({DIAGNOSED_FIXES.length})
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold tabular-nums">
            <span className="text-red-600">{errorCount} errors</span>
            <span className="text-amber-600">{warnCount} warns</span>
          </div>
        </div>

        {tab === 'client' && (
          <>
            <div className="px-5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(['all', 'error', 'warn', 'info'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLevelFilter(lvl)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold capitalize cursor-pointer ${
                      levelFilter === lvl
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    AppLogger.warn('diagnostics.test', 'Manual diagnostic warning captured cleanly.')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Record Test Event
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export JSON
                </button>
                <button
                  type="button"
                  onClick={() => AppLogger.clear()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
              {filteredLogs.length === 0 ? (
                <div className="text-center py-12 text-sm text-slate-500">
                  No matching diagnostic entries recorded.
                </div>
              ) : (
                filteredLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`border rounded-lg p-3 text-xs space-y-1.5 ${
                      entry.level === 'error'
                        ? 'border-red-200 bg-red-50/60'
                        : entry.level === 'warn'
                          ? 'border-amber-200 bg-amber-50/60'
                          : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono font-semibold">
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-red-700 uppercase'
                              : entry.level === 'warn'
                                ? 'text-amber-700 uppercase'
                                : 'text-emerald-700 uppercase'
                          }
                        >
                          {entry.level}
                        </span>
                        <span className="text-slate-700">{entry.source}</span>
                        {entry.operationType && (
                          <span className="text-slate-500">
                            ({entry.operationType} · {entry.path || 'unknown'})
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {entry.timestamp.replace('T', ' ').slice(0, 19)}
                        {entry.persistedRemote ? ' · synced' : ''}
                      </span>
                    </div>
                    <div className="text-slate-900 break-words font-medium">{entry.message}</div>
                    {entry.stack && (
                      <pre className="text-[11px] font-mono text-slate-600 bg-white/80 border border-slate-200 rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-36">
                        {entry.stack}
                      </pre>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'server' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-600">
                Express backend log stream (`/api/logs`), including webhook relay activity.
              </p>
              <button
                type="button"
                onClick={fetchServerLogs}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>
            {serverLogs.length === 0 ? (
              <div className="text-center py-10 text-sm text-slate-500">No server logs loaded.</div>
            ) : (
              serverLogs.map((log) => (
                <div key={log.id} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1 bg-slate-50">
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold text-slate-800">
                      [{log.level.toUpperCase()}] {log.source}
                    </span>
                    <span className="text-slate-500 tabular-nums">{log.timestamp.slice(0, 19)}</span>
                  </div>
                  <div className="text-slate-800">{log.message}</div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'fixes' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            {DIAGNOSED_FIXES.map((fix) => (
              <div key={fix.issue} className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  {fix.issue}
                </div>
                <p className="text-xs text-slate-600 pl-6 leading-relaxed">{fix.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
