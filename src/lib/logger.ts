import type { DiagnosticEntry } from '../types/campus';

const LOCAL_LOG_KEY = 'alvas_wayfinder_diagnostic_logs_v1';
const MAX_LOCAL_LOGS = 200;

function scrubSensitiveStrings(value: string): string {
  return String(value || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|rk|pk)_(live|test|proj)?[A-Za-z0-9_-]{12,}/g, '[REDACTED_API_KEY]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s'"]+/gi, '$1://[REDACTED]');
}

type Listener = (entries: DiagnosticEntry[]) => void;
type RemotePersistFn = (entry: DiagnosticEntry) => Promise<void>;

class AppLoggerService {
  private entries: DiagnosticEntry[] = [];
  private listeners = new Set<Listener>();
  private globalHandlersBound = false;
  private remotePersistFn: RemotePersistFn | null = null;
  private persistingIds = new Set<string>();

  constructor() {
    this.hydrateFromStorage();
  }

  private hydrateFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(LOCAL_LOG_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.entries = parsed
          .filter(
            (e) =>
              typeof e?.message === 'string' &&
              !e.message.includes('WebSocket closed without opened')
          )
          .slice(0, MAX_LOCAL_LOGS);
      } else {
        window.localStorage.removeItem(LOCAL_LOG_KEY);
      }
    } catch {
      // Recover gracefully from corrupted JSON instead of crashing startup
      try {
        window.localStorage.removeItem(LOCAL_LOG_KEY);
      } catch {
        // ignore storage quota/security errors
      }
      this.entries = [];
    }
  }

  private saveToStorage() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        LOCAL_LOG_KEY,
        JSON.stringify(this.entries.slice(0, MAX_LOCAL_LOGS))
      );
    } catch {
      // ignore storage quota errors
    }
  }

  private emit() {
    const snapshot = [...this.entries];
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // avoid listener exception cascading
      }
    });
  }

  setRemotePersister(fn: RemotePersistFn | null) {
    this.remotePersistFn = fn;
  }

  private isBenignRuntimeNoise(message: string, stack?: string): boolean {
    const combined = `${message}\n${stack || ''}`;
    return (
      combined.includes('ResizeObserver loop') ||
      combined.includes('WebSocket closed without opened') ||
      (combined.includes('@vite/client') && combined.toLowerCase().includes('websocket'))
    );
  }

  bindGlobalErrorHandlers() {
    if (typeof window === 'undefined' || this.globalHandlersBound) return;
    this.globalHandlersBound = true;

    window.addEventListener('error', (event) => {
      const msg = event.message || 'Unhandled window runtime error';
      const stack =
        event.error instanceof Error
          ? event.error.stack
          : `${event.filename}:${event.lineno}:${event.colno}`;
      if (this.isBenignRuntimeNoise(msg, stack)) {
        event.preventDefault();
        return;
      }
      this.error('window.onerror', msg, stack);
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection';
      const stack = reason instanceof Error ? reason.stack : undefined;
      if (this.isBenignRuntimeNoise(msg, stack)) {
        event.preventDefault();
        return;
      }
      this.error('window.unhandledrejection', msg, stack);
    });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.entries]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getEntries(): DiagnosticEntry[] {
    return [...this.entries];
  }

  clear() {
    this.entries = [];
    this.saveToStorage();
    this.emit();
  }

  log(
    level: DiagnosticEntry['level'],
    source: string,
    message: string,
    extra?: { operationType?: string; path?: string | null; stack?: string; skipRemote?: boolean }
  ): DiagnosticEntry {
    const entry: DiagnosticEntry = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      level,
      source: String(source || 'app').slice(0, 80),
      message: scrubSensitiveStrings(String(message || 'Event recorded')).slice(0, 1200),
      operationType: extra?.operationType,
      path: extra?.path ?? null,
      stack: extra?.stack ? scrubSensitiveStrings(String(extra.stack)).slice(0, 2000) : undefined,
      persistedRemote: false,
    };

    this.entries.unshift(entry);
    if (this.entries.length > MAX_LOCAL_LOGS) {
      this.entries.length = MAX_LOCAL_LOGS;
    }
    this.saveToStorage();
    this.emit();

    if (level === 'error') {
      console.error(`[${entry.source}] ${entry.message}`, entry.stack || '');
    } else if (level === 'warn') {
      console.warn(`[${entry.source}] ${entry.message}`);
    }

    if (level !== 'info' && !extra?.skipRemote) {
      this.forwardToBackend(entry);
      this.forwardToRemoteStore(entry);
    }

    return entry;
  }

  info(source: string, message: string, extra?: { path?: string | null }) {
    return this.log('info', source, message, { ...extra, skipRemote: true });
  }

  warn(source: string, message: string, extra?: { operationType?: string; path?: string | null; stack?: string }) {
    return this.log('warn', source, message, extra);
  }

  error(
    source: string,
    message: string,
    stack?: string,
    extra?: { operationType?: string; path?: string | null; skipRemote?: boolean }
  ) {
    return this.log('error', source, message, { ...extra, stack });
  }

  private forwardToBackend(entry: DiagnosticEntry) {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (entry.source === 'api/logs') return;
    fetch('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: entry.level,
        source: entry.source,
        message: entry.message,
        stack: entry.stack,
      }),
    }).catch(() => {
      // Never cascade logging failures
    });
  }

  private forwardToRemoteStore(entry: DiagnosticEntry) {
    if (!this.remotePersistFn) return;
    if (entry.source === 'firestore:errorLogs' || entry.path === 'errorLogs') return;
    if (this.persistingIds.has(entry.id)) return;
    this.persistingIds.add(entry.id);
    this.remotePersistFn(entry)
      .then(() => {
        const target = this.entries.find((e) => e.id === entry.id);
        if (target) {
          target.persistedRemote = true;
          this.saveToStorage();
          this.emit();
        }
      })
      .catch(() => {
        // Silently avoid recursion if remote log persistence fails
      })
      .finally(() => {
        this.persistingIds.delete(entry.id);
      });
  }

  exportJson(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: "AURIXA — AIET Smart Campus Portal & Wayfinder",
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        count: this.entries.length,
        entries: this.entries,
      },
      null,
      2
    );
  }
}

export const AppLogger = new AppLoggerService();
