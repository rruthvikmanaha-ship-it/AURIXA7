import { getFirebaseIdToken, getGmailAccessToken } from '../lib/firebase';
import { AppLogger } from '../lib/logger';

export interface BackgroundDispatchRequest {
  id?: string;
  sourceModule: 'Announcement' | 'Assignment' | 'Exam' | 'Manual Alert';
  portalRole: string;
  authorName: string;
  branch: string;
  section: string;
  subject: string;
  message: string;
  sendGmail: boolean;
  sendWhatsApp: boolean;
  gmailRecipients: string[];
  whatsappRecipient: string;
  whatsappGroupName?: string;
}

export interface BackgroundDispatchJob {
  id: string;
  createdAt: string;
  sourceModule: BackgroundDispatchRequest['sourceModule'];
  subject: string;
  branch: string;
  section: string;
  status: 'sending' | 'delivered' | 'partial' | 'failed';
  gmailStatus: string;
  whatsappStatus: string;
}

export function parseEmailRecipientList(raw: string): string[] {
  const parts = String(raw || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
  return Array.from(new Set(parts)).slice(0, 20);
}

export function normalizeWhatsAppDigits(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^https?:\/\//i.test(trimmed)) return '';
  const digits = trimmed.replace(/[^\d]/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function isWhatsAppGroupLink(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  return /^https:\/\/(chat\.whatsapp\.com|wa\.me)\//i.test(trimmed);
}

export function buildWhatsAppShareUrl(message: string, recipientOrLink?: string): string {
  const trimmed = String(recipientOrLink || '').trim();
  if (isWhatsAppGroupLink(trimmed)) {
    return trimmed;
  }
  const digits = normalizeWhatsAppDigits(trimmed);
  const encoded = encodeURIComponent(message);
  return digits.length >= 10
    ? `https://wa.me/${digits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

async function fetchApiJsonSafe<T>(
  url: string,
  init: RequestInit,
  timeoutMs = 12_000
): Promise<{ ok: boolean; status: number; data: T | null; rawText: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    const rawText = await resp.text().catch(() => '');
    let data: T | null = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText) as T;
      } catch {
        data = null;
      }
    }
    return { ok: resp.ok, status: resp.status, data, rawText };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function dispatchBackgroundCampusMessages(
  req: BackgroundDispatchRequest
): Promise<{
  gmailOk: boolean;
  gmailStatus: string;
  whatsappOk: boolean;
  whatsappStatus: string;
}> {
  let gmailOk = !req.sendGmail;
  let gmailStatus = req.sendGmail ? 'Pending' : 'Skipped';
  let whatsappOk = !req.sendWhatsApp;
  let whatsappStatus = req.sendWhatsApp ? 'Pending' : 'Skipped';

  const firebaseIdToken = await getFirebaseIdToken();
  const tasks: Promise<void>[] = [];

  if (req.sendWhatsApp) {
    tasks.push(
      (async () => {
        try {
          const groupPrefix = req.whatsappGroupName ? `${req.whatsappGroupName} · ` : '';
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (firebaseIdToken) headers['X-Firebase-Token'] = firebaseIdToken;
          const result = await fetchApiJsonSafe<{
            ok?: boolean;
            status?: string;
            error?: string;
          }>('/api/webhook', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              message: `[${groupPrefix}${req.branch} · ${req.section}] ${req.subject}: ${req.message}`,
              branch: req.branch,
              section: req.section,
              recipient: req.whatsappRecipient,
              groupName: req.whatsappGroupName || '',
              author: `${req.authorName} (${req.portalRole.toUpperCase()})`,
            }),
          });
          if (result.ok && result.data?.ok) {
            whatsappOk = true;
            whatsappStatus = result.data.status || 'WhatsApp relay queued';
          } else {
            whatsappOk = false;
            whatsappStatus =
              result.data?.error ||
              (result.status === 503
                ? 'Messaging backend temporarily unavailable (HTTP 503)'
                : `WhatsApp relay HTTP ${result.status}`);
            AppLogger.warn('messaging.whatsapp', whatsappStatus);
          }
        } catch (err) {
          whatsappOk = false;
          whatsappStatus = `WhatsApp relay error: ${err instanceof Error ? err.message : String(err)}`;
          AppLogger.warn('messaging.whatsapp', whatsappStatus);
        }
      })()
    );
  }

  if (req.sendGmail) {
    tasks.push(
      (async () => {
        const token = getGmailAccessToken();
        if (!token) {
          gmailOk = false;
          gmailStatus = 'Gmail permission not active in this tab — click Connect Gmail to enable';
          return;
        }
        if (req.gmailRecipients.length === 0) {
          gmailOk = false;
          gmailStatus = 'No valid Gmail recipient address provided';
          return;
        }
        try {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          };
          if (firebaseIdToken) headers['X-Firebase-Token'] = firebaseIdToken;
          const result = await fetchApiJsonSafe<{
            ok?: boolean;
            sentCount?: number;
            error?: string;
            message?: string;
          }>('/api/gmail/send', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              to: req.gmailRecipients,
              subject: `[AIET ${req.branch} · ${req.section}] ${req.subject}`,
              bodyText: [
                `${req.subject}`,
                `Branch / Section: ${req.branch} · ${req.section}`,
                `From: ${req.authorName} (${req.portalRole.toUpperCase()} Portal)`,
                '',
                req.message,
                '',
                "— Sent via Alva's Smart Campus Wayfinder",
              ].join('\n'),
            }),
          });
          if (result.ok && result.data?.ok) {
            gmailOk = true;
            gmailStatus =
              result.data.message ||
              `Sent via Gmail to ${result.data.sentCount ?? req.gmailRecipients.length} recipient(s)`;
          } else {
            gmailOk = false;
            gmailStatus =
              result.data?.error ||
              (result.status === 503
                ? 'Gmail relay temporarily unavailable (HTTP 503)'
                : `Gmail send failed (HTTP ${result.status})`);
            AppLogger.warn('messaging.gmail', gmailStatus);
          }
        } catch (err) {
          gmailOk = false;
          gmailStatus = `Gmail network error: ${err instanceof Error ? err.message : String(err)}`;
          AppLogger.warn('messaging.gmail', gmailStatus);
        }
      })()
    );
  }

  await Promise.all(tasks);

  return {
    gmailOk,
    gmailStatus,
    whatsappOk,
    whatsappStatus,
  };
}
