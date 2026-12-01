import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  mapFirestoreCollectionsToSupabase,
  type FirestoreCollectionsDataset,
} from './src/services/supabaseMapper.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const BOOTSTRAPPED_ADMIN_EMAIL = '9980893412@aiet.org.in';

function loadFirebaseConfig(): { projectId: string; databaseId: string } {
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  const envDatabaseId = process.env.FIREBASE_DATABASE_ID?.trim() || '';
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      return {
        projectId: envProjectId || String(parsed.projectId || '').trim(),
        databaseId: envDatabaseId || String(parsed.firestoreDatabaseId || '(default)').trim() || '(default)',
      };
    }
  } catch {
    // ignore config read failure
  }
  return { projectId: envProjectId, databaseId: envDatabaseId || '(default)' };
}

const { projectId: FIREBASE_PROJECT_ID, databaseId: FIRESTORE_DATABASE_ID } = loadFirebaseConfig();
const CENTRAL_DATA_DIR = path.resolve(__dirname, 'data');
const SESSION_SECRET_FILE = path.join(CENTRAL_DATA_DIR, '.session-secret');

function resolvePersistentSessionSecret(): string {
  const fromEnv = process.env.PIN_SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(CENTRAL_DATA_DIR, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const PIN_SESSION_SECRET = resolvePersistentSessionSecret();

function scrubSecrets(input: string): string {
  return String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|rk|pk)_(live|test|proj)?[A-Za-z0-9_-]{12,}/g, '[REDACTED_API_KEY]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s'"]+/gi, '$1://[REDACTED_CREDENTIALS]');
}

interface ServerLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  details?: string;
}

const serverLogBuffer: ServerLogEntry[] = [];

function recordServerLog(
  level: ServerLogEntry['level'],
  source: string,
  message: string,
  details?: string
) {
  const safeMessage = scrubSecrets(String(message)).slice(0, 1200);
  const safeDetails = details ? scrubSecrets(String(details)).slice(0, 2000) : undefined;
  const entry: ServerLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    source: String(source).slice(0, 80),
    message: safeMessage,
    details: safeDetails,
  };
  serverLogBuffer.unshift(entry);
  if (serverLogBuffer.length > 200) {
    serverLogBuffer.length = 200;
  }
  const logLine = `[${entry.timestamp}] [${level.toUpperCase()}] [${entry.source}] ${entry.message}`;
  if (level === 'error') {
    console.error(logLine);
  } else if (level === 'warn') {
    console.warn(logLine);
  } else {
    console.log(logLine);
  }
  return entry;
}

function isAllowedExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ── Sliding-Window Rate Limiter ─────────────────────────────────────────────
const rateBuckets = new Map<string, number[]>();

const rateCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, timestamps] of rateBuckets.entries()) {
    const fresh = timestamps.filter((ts) => ts > cutoff);
    if (fresh.length === 0) {
      rateBuckets.delete(key);
    } else {
      rateBuckets.set(key, fresh);
    }
  }
}, 60_000);
rateCleanupTimer.unref?.();

function getClientIp(req: Request): string {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim();
  return xff || req.socket.remoteAddress || 'unknown';
}

function rateLimit(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${bucketName}:${getClientIp(req)}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (timestamps.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        ok: false,
        error: 'Too many requests. Please wait briefly and try again.',
      });
      return;
    }
    timestamps.push(now);
    rateBuckets.set(key, timestamps);
    next();
  };
}

// ── Firebase ID Token Verification (Google Public x509 Certs) ───────────────
interface VerifiedFirebaseClaims {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface RequestWithAuth extends Request {
  verifiedUser?: VerifiedFirebaseClaims;
}

let cachedFirebaseCerts: Record<string, string> = {};
let cachedFirebaseCertsExpiry = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < cachedFirebaseCertsExpiry && Object.keys(cachedFirebaseCerts).length > 0) {
    return cachedFirebaseCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch public auth certificates (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedFirebaseCerts = certs;
  cachedFirebaseCertsExpiry = now + Math.max(300, ttlSec) * 1000;
  return certs;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseClaims> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Authentication project configuration unavailable.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid authentication token format.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported authentication token algorithm.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown authentication certificate key.');
  }

  const normalizedSig = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const paddedSig = normalizedSig.padEnd(
    normalizedSig.length + ((4 - (normalizedSig.length % 4)) % 4),
    '='
  );
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(certPem, Buffer.from(paddedSig, 'base64'));
  if (!validSig) {
    throw new Error('Invalid authentication token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = Number(payload.exp || 0);
  const iat = Number(payload.iat || 0);
  const sub = String(payload.sub || '').trim();
  const aud = String(payload.aud || '').trim();
  const iss = String(payload.iss || '').trim();
  const email = String(payload.email || '').trim();
  const emailVerified = Boolean(payload.email_verified);

  if (exp <= nowSec) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  if (iat > nowSec + 300) {
    throw new Error('Invalid token issue time.');
  }
  if (!sub || sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Authentication token audience mismatch.');
  }
  if (iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Authentication token issuer mismatch.');
  }
  if (!emailVerified || !email) {
    throw new Error('Verified email session is required.');
  }

  return { uid: sub, email, emailVerified };
}

async function requireVerifiedFirebaseUser(
  req: RequestWithAuth,
  res: Response,
  next: NextFunction
): Promise<void> {
  const tokenHeader = String(req.headers['x-firebase-token'] || '').trim();
  const bearerHeader = String(req.headers.authorization || '').trim();
  const candidateToken =
    tokenHeader ||
    (bearerHeader.startsWith('Bearer ') && !req.path.includes('/gmail/send')
      ? bearerHeader.slice(7).trim()
      : '');

  if (!candidateToken || candidateToken.length < 40) {
    res.status(401).json({
      ok: false,
      error: 'Authentication required. Please sign in with a verified Google account.',
    });
    return;
  }

  try {
    req.verifiedUser = await verifyFirebaseIdToken(candidateToken);
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid session';
    res.status(401).json({
      ok: false,
      error: msg,
    });
  }
}

function requireAdminFirebaseUser(
  req: RequestWithAuth,
  res: Response,
  next: NextFunction
): void {
  const user = req.verifiedUser;
  if (!user || user.email.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    res.status(403).json({
      ok: false,
      error: 'Administrator authorization is required for this operation.',
    });
    return;
  }
  next();
}

// ── Strict CORS Origin Validation ───────────────────────────────────────────
function isAllowedCorsOrigin(origin: string, req: Request): boolean {
  try {
    const parsedOrigin = new URL(origin);
    if (!['http:', 'https:'].includes(parsedOrigin.protocol)) return false;

    const rawFwdHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const reqHost = rawFwdHost.split(',')[0]?.trim().toLowerCase() || '';
    if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
      return true;
    }

    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && appUrl !== 'MY_APP_URL') {
      try {
        if (new URL(appUrl).origin === parsedOrigin.origin) return true;
      } catch {
        // ignore invalid APP_URL
      }
    }

    const extraOrigins = (process.env.ALLOWED_CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (extraOrigins.includes(parsedOrigin.origin)) {
      return true;
    }

    if (!isProduction && (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  const distDir = path.resolve(__dirname, 'dist');
  const indexFile = path.join(distDir, 'index.html');

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Global Security Headers & CORS Validation
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    if (isProduction && proto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    if (req.path.startsWith('/api/')) {
      const origin = String(req.headers.origin || '').trim();
      if (origin) {
        if (!isAllowedCorsOrigin(origin, req)) {
          res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
          return;
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Firebase-Token, X-Pin-Session, X-Central-Session'
        );
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  // Unthrottled Cloud Run / load balancer liveness & readiness probes
  app.get(['/healthz', '/_ah/health'], (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, status: 'alive', timestamp: new Date().toISOString() });
  });

  app.get('/readyz', (_req: Request, res: Response) => {
    const distReady = !isProduction || fs.existsSync(indexFile);
    if (!distReady) {
      res.status(503).json({
        ok: false,
        status: 'not-ready',
        reason: 'Production build output (dist/index.html) is missing.',
      });
      return;
    }
    res.status(200).json({
      ok: true,
      status: 'ready',
      firebaseConfigured: Boolean(FIREBASE_PROJECT_ID),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health', rateLimit('health', 240, 60_000), (_req: Request, res: Response) => {
    const configuredWebhook = process.env.CAMPUS_WHATSAPP_WEBHOOK_URL?.trim() || '';
    const whatsappCloudToken = process.env.WHATSAPP_CLOUD_TOKEN?.trim() || '';
    const whatsappPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
    const supabaseUrl = process.env.SUPABASE_URL?.trim() || '';
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
    const openaiKey = process.env.OPENAI_API_KEY?.trim() || '';
    const distReady = !isProduction || fs.existsSync(indexFile);

    res.status(distReady ? 200 : 503).json({
      ok: distReady,
      status: distReady ? 'healthy' : 'degraded',
      service: 'aurixa-smart-campus',
      environment: isProduction ? 'production' : 'development',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      distReady,
      firebaseConfigured: Boolean(FIREBASE_PROJECT_ID),
      webhookConfigured:
        isAllowedExternalHttpsUrl(configuredWebhook) ||
        Boolean(whatsappCloudToken && whatsappPhoneId),
      supabaseConfigured: isAllowedExternalHttpsUrl(supabaseUrl) && Boolean(supabaseKey),
      openaiConfigured: Boolean(openaiKey),
    });
  });

  app.get(
    '/api/logs',
    rateLimit('logs_read', 40, 60_000),
    requireVerifiedFirebaseUser,
    (_req: Request, res: Response) => {
      res.json({ ok: true, logs: serverLogBuffer.slice(0, 100) });
    }
  );

  app.post('/api/logs', rateLimit('logs_write', 60, 60_000), (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawLevel = String(body.level || 'info');
    const level: ServerLogEntry['level'] =
      rawLevel === 'error' || rawLevel === 'warn' ? rawLevel : 'info';
    const source = String(body.source || 'client').slice(0, 80);
    const message = String(body.message || 'Client diagnostic event').slice(0, 1200);
    const details = body.stack ? String(body.stack).slice(0, 2000) : undefined;
    const entry = recordServerLog(level, source, message, details);
    res.status(201).json({ ok: true, id: entry.id });
  });

  // ── CSRF Origin / Host Check for Cookie-Authenticated Mutations ──────────
  function requireSameOriginMutation(req: Request, res: Response, next: NextFunction): void {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }
    const origin = String(req.headers.origin || '').trim();
    const referer = String(req.headers.referer || '').trim();
    if (origin && !isAllowedCorsOrigin(origin, req)) {
      res.status(403).json({ ok: false, error: 'Cross-site request blocked.' });
      return;
    }
    if (!origin && referer) {
      try {
        const refOrigin = new URL(referer).origin;
        if (!isAllowedCorsOrigin(refOrigin, req)) {
          res.status(403).json({ ok: false, error: 'Cross-site referer blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ ok: false, error: 'Invalid referer header.' });
        return;
      }
    }
    next();
  }

  // ── Student 4-Digit Portal PIN & AURIXA Central Multi-Portal Auth ─────────
  type PortalRole =
    | 'student'
    | 'lecturer'
    | 'warden'
    | 'security'
    | 'hod'
    | 'principal'
    | 'admin';

  const VALID_PORTAL_ROLES: PortalRole[] = [
    'student',
    'lecturer',
    'warden',
    'security',
    'hod',
    'principal',
    'admin',
  ];

  function isValidPortalRole(role: unknown): role is PortalRole {
    return typeof role === 'string' && VALID_PORTAL_ROLES.includes(role as PortalRole);
  }

  interface StoredPinRecord {
    pinHash: string;
    pinSalt: string;
    pinUpdatedAtIso: string;
    pinFailedAttempts: number;
    pinLockedUntilMs: number;
    existsInFirestore: boolean;
  }

  interface ActiveSessionEntry {
    sid: string;
    exp: number;
    method: string;
    createdAtIso: string;
  }

  interface PendingStaffRegistration {
    uid: string;
    portal: PortalRole;
    campusId: string;
    displayName: string;
    email: string;
    department?: string;
    designation?: string;
    office?: string;
    phone?: string;
    status: 'Pending' | 'Approved' | 'Rejected';
    submittedAtIso: string;
    updatedAtIso: string;
  }

  interface CentralAccountRecord {
    uid: string;
    portal: PortalRole;
    role: PortalRole;
    campusId: string;
    displayName: string;
    email: string;
    branch: string;
    section: string;
    semester: string;
    department?: string;
    designation?: string;
    office?: string;
    phone?: string;
    pinHash: string;
    pinSalt: string;
    pinUpdatedAtIso: string;
    pinFailedAttempts: number;
    pinLockedUntilMs: number;
    faceDescriptor?: number[] | null;
    faceSampleCount?: number;
    facePreviewDataUrl?: string;
    faceConsentAccepted?: boolean;
    faceConsentAtIso?: string;
    sessionVersion?: number;
    activeSessions?: ActiveSessionEntry[];
    createdAtIso: string;
    updatedAtIso: string;
  }

  interface ApprovedStudentUsnEntry {
    usn: string;
    studentName?: string;
    branch?: string;
    semester?: string;
    section?: string;
    approved: boolean;
    updatedAtIso: string;
  }

  interface CentralAuthStoreData {
    accounts: Record<string, CentralAccountRecord>;
    campusIdIndex: Record<string, string>; // `${portal}::${campusId}` -> uid
    usnOwnerIndex: Record<string, string>; // normalized `USN` -> uid (strict 1-to-1 student USN claim)
    approvedStudentUsns: Record<string, ApprovedStudentUsnEntry>;
    pendingStaffRegistrations: Record<string, PendingStaffRegistration>;
    portalSnapshot: Record<string, unknown[]>;
    campusConfigSnapshot: Record<string, unknown> | null;
  }

  const CENTRAL_STORE_FILE = path.join(CENTRAL_DATA_DIR, 'central-auth.json');

  function loadCentralStoreFromDisk(): CentralAuthStoreData {
    const empty: CentralAuthStoreData = {
      accounts: {},
      campusIdIndex: {},
      usnOwnerIndex: {},
      approvedStudentUsns: {},
      pendingStaffRegistrations: {},
      portalSnapshot: {},
      campusConfigSnapshot: null,
    };
    try {
      if (!fs.existsSync(CENTRAL_STORE_FILE)) return empty;
      const raw = fs.readFileSync(CENTRAL_STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<CentralAuthStoreData>;
      return {
        accounts: parsed.accounts || {},
        campusIdIndex: parsed.campusIdIndex || {},
        usnOwnerIndex: parsed.usnOwnerIndex || {},
        approvedStudentUsns: parsed.approvedStudentUsns || {},
        pendingStaffRegistrations: parsed.pendingStaffRegistrations || {},
        portalSnapshot: parsed.portalSnapshot || {},
        campusConfigSnapshot: parsed.campusConfigSnapshot || null,
      };
    } catch (err) {
      recordServerLog(
        'warn',
        'auth/central/store',
        'Failed to read persisted central-auth.json; starting with clean in-memory store',
        err instanceof Error ? err.message : String(err)
      );
      return empty;
    }
  }

  const centralStore: CentralAuthStoreData = loadCentralStoreFromDisk();
  let persistChain: Promise<void> = Promise.resolve();

  function scheduleCentralStorePersist(): Promise<void> {
    persistChain = persistChain
      .then(async () => {
        await fs.promises.mkdir(CENTRAL_DATA_DIR, { recursive: true });
        const tmpFile = `${CENTRAL_STORE_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
        const payload = JSON.stringify(centralStore, null, 2);
        await fs.promises.writeFile(tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
        await fs.promises.rename(tmpFile, CENTRAL_STORE_FILE);
      })
      .catch((err) => {
        recordServerLog(
          'error',
          'auth/central/persist',
          'Failed writing central-auth.json',
          err instanceof Error ? err.message : String(err)
        );
      });
    return persistChain;
  }

  const pinMemoryCache = new Map<string, StoredPinRecord>();
  const PIN_LOCK_MAX_ATTEMPTS = 5;
  const PIN_LOCK_COOLDOWN_MS = 5 * 60 * 1000;
  const PIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days persistent session across tab closes & restarts
  const MAX_ACTIVE_SESSIONS_PER_USER = 5;
  const PIN_COOKIE_NAME = 'alvas_pin_session';
  const CENTRAL_COOKIE_NAME = 'aurixa_central_session';

  function getFirebaseTokenFromRequest(req: Request): string {
    const tokenHeader = String(req.headers['x-firebase-token'] || '').trim();
    if (tokenHeader) return tokenHeader;
    const bearer = String(req.headers.authorization || '').trim();
    return bearer.startsWith('Bearer ') ? bearer.slice(7).trim() : '';
  }

  function parseCookiesHeader(rawCookie: string | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!rawCookie) return out;
    for (const part of rawCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
    return out;
  }

  function createSignedPinSessionToken(uid: string): string {
    const exp = Date.now() + PIN_SESSION_TTL_MS;
    const nonce = crypto.randomBytes(12).toString('hex');
    const payload = `${uid}.${exp}.${nonce}`;
    const sig = crypto
      .createHmac('sha256', PIN_SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifySignedPinSessionToken(token: string, expectedUid: string): boolean {
    if (!token || typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 4) return false;
    const [uid, expStr, nonce, sig] = parts;
    if (uid !== expectedUid || !nonce || !sig) return false;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp <= Date.now()) return false;
    const payload = `${uid}.${expStr}.${nonce}`;
    const expectedSig = crypto
      .createHmac('sha256', PIN_SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  interface CentralSessionClaims {
    uid: string;
    portal: PortalRole;
    campusId: string;
    exp: number;
    sid?: string;
    sv?: number;
  }

  function createSignedCentralSessionToken(claims: Omit<CentralSessionClaims, 'exp'>): string {
    const exp = Date.now() + PIN_SESSION_TTL_MS;
    const nonce = crypto.randomBytes(12).toString('hex');
    const payload = Buffer.from(
      JSON.stringify({ ...claims, exp, nonce }),
      'utf8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', PIN_SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  function issueBoundedCentralSession(acct: CentralAccountRecord, method: string): string {
    const now = Date.now();
    const exp = now + PIN_SESSION_TTL_MS;
    const sid = crypto.randomBytes(12).toString('hex');
    const sv = acct.sessionVersion || 1;
    acct.sessionVersion = sv;
    const active = (acct.activeSessions || []).filter((s) => s.exp > now);
    active.push({
      sid,
      exp,
      method,
      createdAtIso: new Date(now).toISOString(),
    });
    // Cap concurrent active sessions per user so unlimited sessions are never created
    acct.activeSessions = active.slice(-MAX_ACTIVE_SESSIONS_PER_USER);
    return createSignedCentralSessionToken({
      uid: acct.uid,
      portal: acct.portal,
      campusId: acct.campusId,
      sid,
      sv,
    });
  }

  function removeCentralSessionId(uid: string, sid?: string): boolean {
    const acct = centralStore.accounts[uid];
    if (!acct || !sid || !Array.isArray(acct.activeSessions)) return false;
    const before = acct.activeSessions.length;
    acct.activeSessions = acct.activeSessions.filter((s) => s.sid !== sid);
    return acct.activeSessions.length !== before;
  }

  function revokeAllAccountSessions(uid: string): boolean {
    const acct = centralStore.accounts[uid];
    if (!acct) return false;
    acct.sessionVersion = (acct.sessionVersion || 1) + 1;
    acct.activeSessions = [];
    acct.updatedAtIso = new Date().toISOString();
    return true;
  }

  function verifySignedCentralSessionToken(token: string): CentralSessionClaims | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    if (!payload || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', PIN_SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as CentralSessionClaims;
      if (
        !parsed ||
        typeof parsed.uid !== 'string' ||
        !isValidPortalRole(parsed.portal) ||
        typeof parsed.campusId !== 'string' ||
        !Number.isFinite(parsed.exp) ||
        parsed.exp <= Date.now()
      ) {
        return null;
      }
      const acct = centralStore.accounts[parsed.uid];
      if (acct) {
        const expectedVersion = acct.sessionVersion || 1;
        if (typeof parsed.sv === 'number' && parsed.sv !== expectedVersion) {
          return null;
        }
        if (parsed.sid && Array.isArray(acct.activeSessions)) {
          const validEntry = acct.activeSessions.find(
            (s) => s.sid === parsed.sid && s.exp > Date.now()
          );
          if (!validEntry) return null;
        }
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function getCentralSessionFromRequest(req: Request): CentralSessionClaims | null {
    const headerToken = String(req.headers['x-central-session'] || '').trim();
    if (headerToken) {
      const claims = verifySignedCentralSessionToken(headerToken);
      if (claims) return claims;
    }
    const cookies = parseCookiesHeader(req.headers.cookie);
    const cookieToken = cookies[CENTRAL_COOKIE_NAME] || '';
    return cookieToken ? verifySignedCentralSessionToken(cookieToken) : null;
  }

  async function fetchFirestoreAssignedRole(uid: string, token: string): Promise<string> {
    if (!FIREBASE_PROJECT_ID || !token) return '';
    const dbId = encodeURIComponent(FIRESTORE_DATABASE_ID || '(default)');
    const userDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${dbId}/documents/users/${encodeURIComponent(uid)}`;
    try {
      const uResp = await fetch(userDocUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!uResp.ok) return '';
      const uJson = (await uResp.json()) as {
        fields?: Record<string, { stringValue?: string }>;
      };
      return String(uJson.fields?.role?.stringValue || '');
    } catch {
      return '';
    }
  }

  function linkPreProvisionedAccountByEmail(uid: string, email: string): CentralAccountRecord | undefined {
    if (centralStore.accounts[uid]) return centralStore.accounts[uid];
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return undefined;
    const match = Object.values(centralStore.accounts).find(
      (acct) => acct.email && acct.email.trim().toLowerCase() === normalizedEmail
    );
    if (!match) return undefined;
    const oldUid = match.uid;
    const migrated: CentralAccountRecord = {
      ...match,
      uid,
      updatedAtIso: new Date().toISOString(),
    };
    centralStore.accounts[uid] = migrated;
    if (oldUid !== uid) {
      delete centralStore.accounts[oldUid];
    }
    centralStore.campusIdIndex[`${migrated.portal}::${migrated.campusId}`] = uid;
    if (migrated.portal === 'student') {
      centralStore.usnOwnerIndex[migrated.campusId] = uid;
    }
    void scheduleCentralStorePersist();
    return migrated;
  }

  function appendSessionCookie(req: Request, res: Response, name: string, value: string, maxAgeSec: number): void {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    const isHttps = isProduction || proto === 'https';
    const cookieStr = [
      `${name}=${encodeURIComponent(value)}`,
      'Path=/',
      `Max-Age=${maxAgeSec}`,
      'HttpOnly',
      ...(isHttps ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
    ].join('; ');
    const prev = res.getHeader('Set-Cookie');
    if (!prev) {
      res.setHeader('Set-Cookie', [cookieStr]);
    } else if (Array.isArray(prev)) {
      res.setHeader('Set-Cookie', [...prev.map(String), cookieStr]);
    } else {
      res.setHeader('Set-Cookie', [String(prev), cookieStr]);
    }
  }

  function setPinSessionCookie(req: Request, res: Response, token: string): void {
    appendSessionCookie(req, res, PIN_COOKIE_NAME, token, Math.floor(PIN_SESSION_TTL_MS / 1000));
  }

  function setCentralSessionCookie(req: Request, res: Response, token: string): void {
    appendSessionCookie(req, res, CENTRAL_COOKIE_NAME, token, Math.floor(PIN_SESSION_TTL_MS / 1000));
  }

  function clearAllAuthCookies(req: Request, res: Response): void {
    appendSessionCookie(req, res, PIN_COOKIE_NAME, '', 0);
    appendSessionCookie(req, res, CENTRAL_COOKIE_NAME, '', 0);
  }

  async function hashFourDigitPin(pin: string, saltHex: string): Promise<string> {
    return new Promise((resolve, reject) => {
      crypto.scrypt(
        pin,
        saltHex,
        64,
        { N: 16384, r: 8, p: 1 },
        (err, derivedKey) => {
          if (err) return reject(err);
          resolve(derivedKey.toString('hex'));
        }
      );
    });
  }

  function isValidFourDigitPin(pin: unknown): pin is string {
    return typeof pin === 'string' && /^\d{4}$/.test(pin);
  }

  function normalizeCampusId(raw: unknown): string {
    return String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
  }

  function isValidDescriptor(desc: unknown): desc is number[] {
    return (
      Array.isArray(desc) &&
      desc.length >= 16 &&
      desc.length <= 256 &&
      desc.every((n) => typeof n === 'number' && Number.isFinite(n))
    );
  }

  function cosineSimilarityServer(a: number[], b: number[]): number {
    const len = Math.min(a.length, b.length);
    if (len === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < len; i += 1) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    if (!denom) return 0;
    return Math.max(0, Math.min(1, dot / denom));
  }

  function sanitizeCentralAccountForClient(acct: CentralAccountRecord) {
    return {
      uid: acct.uid,
      portal: acct.portal,
      role: acct.role,
      campusId: acct.campusId,
      usn: acct.portal === 'student' ? acct.campusId : undefined,
      empId: acct.portal !== 'student' ? acct.campusId : undefined,
      displayName: acct.displayName,
      email: acct.email,
      branch: acct.branch,
      section: acct.section,
      semester: acct.semester,
      department: acct.department,
      designation: acct.designation,
      office: acct.office,
      hasPin: Boolean(acct.pinHash),
      hasFace: Boolean(acct.faceDescriptor && acct.faceDescriptor.length >= 16),
      faceSampleCount: acct.faceSampleCount || 0,
      facePreviewDataUrl: acct.facePreviewDataUrl || '',
      faceConsentAccepted: Boolean(acct.faceConsentAccepted),
      faceConsentAtIso: acct.faceConsentAtIso || '',
    };
  }

  function buildRoleScopedPortalData(portal: PortalRole, campusId: string): Record<string, unknown> {
    const snap = centralStore.portalSnapshot || {};
    const upperId = normalizeCampusId(campusId);
    const asArray = (key: string): Record<string, unknown>[] =>
      Array.isArray(snap[key]) ? (snap[key] as Record<string, unknown>[]) : [];

    // Safe public institutional collections
    const basePublic = {
      announcements: asArray('announcements'),
      timetableEntries: asArray('timetableEntries'),
      weeklyTimetables: asArray('weeklyTimetables'),
      assignments: asArray('assignments').filter((a) => a.visibility === 'campus'),
      exams: asArray('exams'),
      campusEvents: asArray('campusEvents'),
      classroomDetails: asArray('classroomDetails'),
      subjectsCatalog: asArray('subjectsCatalog'),
      registrationConfigs: asArray('registrationConfigs'),
      campusConfig: centralStore.campusConfigSnapshot || null,
    };

    if (portal === 'student') {
      const ownFilter = (item: Record<string, unknown>) =>
        normalizeCampusId(item.usn || item.campusId) === upperId;
      return {
        ...basePublic,
        campusModules: asArray('campusModules'),
        students: asArray('students').filter(ownFilter),
        attendanceEntries: asArray('attendanceEntries').filter(ownFilter),
        subjectMarks: asArray('subjectMarks').filter(ownFilter),
        leaveRequests: asArray('leaveRequests').filter(ownFilter),
        helpTickets: asArray('helpTickets').filter(ownFilter),
        attendanceAlertLogs: asArray('attendanceAlertLogs').filter(ownFilter),
        studentRegistrations: asArray('studentRegistrations').filter(ownFilter),
        faceProfiles: asArray('faceProfiles')
          .filter(ownFilter)
          .map((fp) => ({
            usn: fp.usn,
            studentName: fp.studentName,
            branch: fp.branch,
            semester: fp.semester,
            section: fp.section,
            previewDataUrl: fp.previewDataUrl,
            sampleCount: fp.sampleCount,
            consentAccepted: fp.consentAccepted,
            consentAtIso: fp.consentAtIso,
          })),
      };
    }

    if (portal === 'security') {
      return {
        announcements: basePublic.announcements,
        campusEvents: basePublic.campusEvents,
        campusConfig: basePublic.campusConfig,
        campusModules: asArray('campusModules'),
        leaveRequests: asArray('leaveRequests').filter((l) => l.status === 'Approved'),
      };
    }

    if (portal === 'warden') {
      return {
        announcements: basePublic.announcements,
        campusEvents: basePublic.campusEvents,
        campusConfig: basePublic.campusConfig,
        campusModules: asArray('campusModules'),
        leaveRequests: asArray('leaveRequests'),
        helpTickets: asArray('helpTickets'),
        students: asArray('students').map((s) => ({
          id: s.id,
          usn: s.usn,
          name: s.name,
          year: s.year,
          department: s.department,
          branch: s.branch,
          section: s.section,
          semester: s.semester,
          phone: s.phone,
          parentPhone: s.parentPhone,
          status: s.status,
        })),
      };
    }

    // Academic Staff & Executive Portals (lecturer, hod, principal, admin)
    return {
      ...basePublic,
      campusModules: asArray('campusModules'),
      students: asArray('students'),
      attendanceEntries: asArray('attendanceEntries'),
      subjectMarks: asArray('subjectMarks'),
      leaveRequests: asArray('leaveRequests'),
      helpTickets: asArray('helpTickets'),
      attendanceAlertLogs: asArray('attendanceAlertLogs'),
      studentRegistrations: asArray('studentRegistrations'),
      faceProfiles: asArray('faceProfiles').map((fp) => ({
        usn: fp.usn,
        studentName: fp.studentName,
        branch: fp.branch,
        semester: fp.semester,
        section: fp.section,
        previewDataUrl: fp.previewDataUrl,
        sampleCount: fp.sampleCount,
        consentAccepted: fp.consentAccepted,
        consentAtIso: fp.consentAtIso,
      })),
    };
  }

  async function verifyStudentUsnApprovedInFirestore(
    usn: string,
    firebaseToken: string
  ): Promise<{ found: boolean; approved: boolean; branch?: string; semester?: string; section?: string }> {
    const cleanUsn = normalizeCampusId(usn);
    const localApproved = centralStore.approvedStudentUsns[cleanUsn];
    if (localApproved?.approved) {
      return {
        found: true,
        approved: true,
        branch: localApproved.branch,
        semester: localApproved.semester,
        section: localApproved.section,
      };
    }

    // Check snapshot fallback (seeded or HOD-synced student records)
    const snapStudents = Array.isArray(centralStore.portalSnapshot.students)
      ? (centralStore.portalSnapshot.students as Array<Record<string, unknown>>)
      : [];
    const snapMatch = snapStudents.find((s) => normalizeCampusId(s.usn) === cleanUsn);
    if (snapMatch) {
      return {
        found: true,
        approved: true,
        branch: String(snapMatch.branch || ''),
        semester: String(snapMatch.semester || ''),
        section: String(snapMatch.section || ''),
      };
    }

    if (!FIREBASE_PROJECT_ID || !firebaseToken) {
      return { found: false, approved: false };
    }

    const dbId = encodeURIComponent(FIRESTORE_DATABASE_ID || '(default)');
    const idxUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${dbId}/documents/approvedUsnIndex/${encodeURIComponent(cleanUsn)}`;
    try {
      const resp = await fetch(idxUrl, {
        headers: { Authorization: `Bearer ${firebaseToken}` },
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
        };
        const f = json.fields || {};
        const approved = Boolean(f.approved?.booleanValue);
        if (approved) {
          centralStore.approvedStudentUsns[cleanUsn] = {
            usn: cleanUsn,
            branch: f.branch?.stringValue,
            semester: f.semester?.stringValue,
            section: f.section?.stringValue,
            approved: true,
            updatedAtIso: new Date().toISOString(),
          };
          void scheduleCentralStorePersist();
        }
        return {
          found: true,
          approved,
          branch: f.branch?.stringValue,
          semester: f.semester?.stringValue,
          section: f.section?.stringValue,
        };
      }
    } catch (err) {
      recordServerLog(
        'warn',
        'auth/usn/verify',
        `Firestore REST approvedUsnIndex lookup failed for ${cleanUsn}`,
        err instanceof Error ? err.message : String(err)
      );
    }

    return { found: false, approved: false };
  }

  async function loadUserPinRecord(uid: string, firebaseToken: string): Promise<StoredPinRecord | null> {
    if (FIREBASE_PROJECT_ID && firebaseToken) {
      const dbId = encodeURIComponent(FIRESTORE_DATABASE_ID || '(default)');
      const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_PROJECT_ID
      )}/databases/${dbId}/documents/users/${encodeURIComponent(uid)}/private/pin`;
      try {
        const resp = await fetch(docUrl, {
          headers: { Authorization: `Bearer ${firebaseToken}` },
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            fields?: Record<
              string,
              { stringValue?: string; integerValue?: string; doubleValue?: number }
            >;
          };
          const f = json.fields || {};
          const pinHash = String(f.pinHash?.stringValue || '');
          const pinSalt = String(f.pinSalt?.stringValue || '');
          if (pinHash && pinSalt) {
            const record: StoredPinRecord = {
              pinHash,
              pinSalt,
              pinUpdatedAtIso: String(f.pinUpdatedAtIso?.stringValue || new Date().toISOString()),
              pinFailedAttempts: Number(
                f.pinFailedAttempts?.integerValue ?? f.pinFailedAttempts?.doubleValue ?? 0
              ),
              pinLockedUntilMs: Number(
                f.pinLockedUntilMs?.integerValue ?? f.pinLockedUntilMs?.doubleValue ?? 0
              ),
              existsInFirestore: true,
            };
            pinMemoryCache.set(uid, record);
            return record;
          }
        }
      } catch (err) {
        recordServerLog(
          'warn',
          'auth/pin/load',
          `Firestore REST lookup fallback for ${uid}`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }
    const centralAcct = centralStore.accounts[uid];
    if (centralAcct?.pinHash && centralAcct?.pinSalt) {
      return {
        pinHash: centralAcct.pinHash,
        pinSalt: centralAcct.pinSalt,
        pinUpdatedAtIso: centralAcct.pinUpdatedAtIso,
        pinFailedAttempts: centralAcct.pinFailedAttempts,
        pinLockedUntilMs: centralAcct.pinLockedUntilMs,
        existsInFirestore: false,
      };
    }
    return pinMemoryCache.get(uid) || null;
  }

  async function saveUserPinRecord(
    uid: string,
    firebaseToken: string,
    record: StoredPinRecord
  ): Promise<{ persistedRemote: boolean; statusCode?: number; errorText?: string }> {
    pinMemoryCache.set(uid, record);
    if (!FIREBASE_PROJECT_ID || !firebaseToken) {
      return { persistedRemote: false };
    }
    const dbId = encodeURIComponent(FIRESTORE_DATABASE_ID || '(default)');
    const docName = `projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID || '(default)'}/documents/users/${uid}/private/pin`;
    const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${dbId}/documents:commit`;

    const buildBody = (isUpdate: boolean) => {
      const fields: Record<string, unknown> = {
        ...(isUpdate ? {} : { ownerUid: { stringValue: uid } }),
        pinHash: { stringValue: record.pinHash },
        pinSalt: { stringValue: record.pinSalt },
        pinUpdatedAtIso: { stringValue: record.pinUpdatedAtIso },
        pinFailedAttempts: { integerValue: String(record.pinFailedAttempts) },
        pinLockedUntilMs: { integerValue: String(record.pinLockedUntilMs) },
      };

      const transforms = isUpdate
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ];

      const writeEntry: Record<string, unknown> = {
        update: {
          name: docName,
          fields,
        },
        updateTransforms: transforms,
      };

      if (isUpdate) {
        writeEntry.updateMask = {
          fieldPaths: [
            'pinHash',
            'pinSalt',
            'pinUpdatedAtIso',
            'pinFailedAttempts',
            'pinLockedUntilMs',
          ],
        };
      }
      return JSON.stringify({ writes: [writeEntry] });
    };

    try {
      let resp = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${firebaseToken}`,
          'Content-Type': 'application/json',
        },
        body: buildBody(record.existsInFirestore),
      });

      // Retry once after brief pause if user root doc propagation is in flight
      if (!resp.ok && resp.status === 403) {
        await new Promise((r) => setTimeout(r, 350));
        resp = await fetch(commitUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${firebaseToken}`,
            'Content-Type': 'application/json',
          },
          body: buildBody(record.existsInFirestore),
        });
      }

      if (resp.ok) {
        pinMemoryCache.set(uid, { ...record, existsInFirestore: true });
        return { persistedRemote: true };
      }
      const errText = await resp.text().catch(() => '');
      recordServerLog(
        'warn',
        'auth/pin/save',
        `Firestore REST commit returned HTTP ${resp.status} for ${uid}`,
        errText
      );
      return { persistedRemote: false, statusCode: resp.status, errorText: errText };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordServerLog(
        'warn',
        'auth/pin/save',
        `Firestore REST commit failed for ${uid}`,
        msg
      );
      return { persistedRemote: false, errorText: msg };
    }
  }

  function hasValidPinSession(req: Request, uid: string): boolean {
    const headerSession = String(req.headers['x-pin-session'] || '').trim();
    if (headerSession && verifySignedPinSessionToken(headerSession, uid)) {
      return true;
    }
    const cookies = parseCookiesHeader(req.headers.cookie);
    const cookieToken = cookies[PIN_COOKIE_NAME] || '';
    return Boolean(cookieToken && verifySignedPinSessionToken(cookieToken, uid));
  }

  app.get(
    '/api/auth/pin/status',
    rateLimit('pin_status', 60, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const token = getFirebaseTokenFromRequest(req);
        const existing = await loadUserPinRecord(user.uid, token);
        const now = Date.now();
        const lockedUntilMs =
          existing && existing.pinLockedUntilMs > now ? existing.pinLockedUntilMs : 0;
        const locked = lockedUntilMs > now;
        const remainingSeconds = locked ? Math.ceil((lockedUntilMs - now) / 1000) : 0;
        const pinVerified = Boolean(existing && hasValidPinSession(req, user.uid));
        const centralAcct = centralStore.accounts[user.uid];
        res.json({
          ok: true,
          hasPin: Boolean(existing?.pinHash),
          hasFace: Boolean(centralAcct?.faceDescriptor && centralAcct.faceDescriptor.length >= 16),
          pinVerified,
          sessionVerified: pinVerified,
          locked,
          lockedUntilMs,
          remainingSeconds,
          remainingAttempts: existing
            ? Math.max(0, PIN_LOCK_MAX_ATTEMPTS - (existing.pinFailedAttempts || 0))
            : PIN_LOCK_MAX_ATTEMPTS,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/pin/register',
    requireSameOriginMutation,
    rateLimit('pin_register', 20, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const token = getFirebaseTokenFromRequest(req);
        const body = (req.body || {}) as { pin?: unknown };
        if (!isValidFourDigitPin(body.pin)) {
          const msg = 'Please enter a valid 4-digit numeric PIN.';
          res.status(400).json({ ok: false, error: msg, message: msg });
          return;
        }
        const existing = await loadUserPinRecord(user.uid, token);
        const salt = crypto.randomBytes(16).toString('hex');
        const pinHash = await hashFourDigitPin(body.pin, salt);
        const record: StoredPinRecord = {
          pinHash,
          pinSalt: salt,
          pinUpdatedAtIso: new Date().toISOString(),
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
          existsInFirestore: Boolean(existing?.existsInFirestore),
        };
        const saveResult = await saveUserPinRecord(user.uid, token, record);
        if (FIREBASE_PROJECT_ID && token && !saveResult.persistedRemote) {
          const msg = 'Unable to save PIN securely to campus database. Please try again.';
          res.status(502).json({
            ok: false,
            error: msg,
            message: msg,
          });
          return;
        }
        if (centralStore.accounts[user.uid]) {
          centralStore.accounts[user.uid].pinHash = pinHash;
          centralStore.accounts[user.uid].pinSalt = salt;
          centralStore.accounts[user.uid].pinUpdatedAtIso = record.pinUpdatedAtIso;
          centralStore.accounts[user.uid].pinFailedAttempts = 0;
          centralStore.accounts[user.uid].pinLockedUntilMs = 0;
          await scheduleCentralStorePersist();
        }
        const sessionToken = createSignedPinSessionToken(user.uid);
        setPinSessionCookie(req, res, sessionToken);
        recordServerLog('info', 'auth/pin/register', `Registered 4-digit PIN for ${user.email}`);
        res.json({
          ok: true,
          hasPin: true,
          pinVerified: true,
          sessionVerified: true,
          pinSessionToken: sessionToken,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/pin/verify',
    requireSameOriginMutation,
    rateLimit('pin_verify', 30, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const token = getFirebaseTokenFromRequest(req);
        const body = (req.body || {}) as { pin?: unknown };
        if (!isValidFourDigitPin(body.pin)) {
          const msg = 'Please enter your 4-digit numeric PIN.';
          res.status(400).json({ ok: false, error: msg, message: msg });
          return;
        }
        const existing = await loadUserPinRecord(user.uid, token);
        if (!existing?.pinHash || !existing?.pinSalt) {
          const msg = 'Portal PIN is not configured yet. Please create a 4-digit PIN first.';
          res.status(404).json({ ok: false, hasPin: false, error: msg, message: msg });
          return;
        }

        const now = Date.now();
        if (existing.pinLockedUntilMs > now) {
          const waitSec = Math.ceil((existing.pinLockedUntilMs - now) / 1000);
          const msg = `Too many incorrect attempts. Please try again in ${waitSec} seconds.`;
          res.status(429).json({
            ok: false,
            locked: true,
            lockedUntilMs: existing.pinLockedUntilMs,
            remainingSeconds: waitSec,
            error: msg,
            message: msg,
          });
          return;
        }

        const candidateHash = await hashFourDigitPin(body.pin, existing.pinSalt);
        const expectedBuf = Buffer.from(existing.pinHash, 'hex');
        const actualBuf = Buffer.from(candidateHash, 'hex');
        const matches =
          expectedBuf.length === actualBuf.length &&
          crypto.timingSafeEqual(expectedBuf, actualBuf);

        if (!matches) {
          const nextAttempts = (existing.pinFailedAttempts || 0) + 1;
          const lockedUntil =
            nextAttempts >= PIN_LOCK_MAX_ATTEMPTS ? now + PIN_LOCK_COOLDOWN_MS : 0;
          await saveUserPinRecord(user.uid, token, {
            ...existing,
            pinFailedAttempts: nextAttempts >= PIN_LOCK_MAX_ATTEMPTS ? 0 : nextAttempts,
            pinLockedUntilMs: lockedUntil,
          });
          const remaining = lockedUntil
            ? 0
            : Math.max(0, PIN_LOCK_MAX_ATTEMPTS - nextAttempts);
          const msg = lockedUntil
            ? 'Too many incorrect PIN attempts. Locked for 5 minutes.'
            : `Incorrect PIN. ${remaining} attempt(s) remaining.`;
          res.status(lockedUntil ? 429 : 401).json({
            ok: false,
            locked: Boolean(lockedUntil),
            lockedUntilMs: lockedUntil,
            remainingSeconds: lockedUntil ? Math.ceil(PIN_LOCK_COOLDOWN_MS / 1000) : 0,
            remainingAttempts: remaining,
            error: msg,
            message: msg,
          });
          return;
        }

        await saveUserPinRecord(user.uid, token, {
          ...existing,
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
        });
        const sessionToken = createSignedPinSessionToken(user.uid);
        setPinSessionCookie(req, res, sessionToken);
        res.json({
          ok: true,
          hasPin: true,
          pinVerified: true,
          sessionVerified: true,
          pinSessionToken: sessionToken,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/pin/reset',
    requireSameOriginMutation,
    rateLimit('pin_reset', 15, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const token = getFirebaseTokenFromRequest(req);
        const body = (req.body || {}) as { newPin?: unknown };
        if (!isValidFourDigitPin(body.newPin)) {
          const msg = 'Please enter a valid 4-digit numeric PIN.';
          res.status(400).json({ ok: false, error: msg, message: msg });
          return;
        }
        const existing = await loadUserPinRecord(user.uid, token);
        const salt = crypto.randomBytes(16).toString('hex');
        const pinHash = await hashFourDigitPin(body.newPin, salt);
        const saveResult = await saveUserPinRecord(user.uid, token, {
          pinHash,
          pinSalt: salt,
          pinUpdatedAtIso: new Date().toISOString(),
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
          existsInFirestore: Boolean(existing?.existsInFirestore),
        });
        if (FIREBASE_PROJECT_ID && token && !saveResult.persistedRemote) {
          const msg = 'Unable to save new PIN to campus database. Please try again.';
          res.status(502).json({ ok: false, error: msg, message: msg });
          return;
        }
        if (centralStore.accounts[user.uid]) {
          centralStore.accounts[user.uid].pinHash = pinHash;
          centralStore.accounts[user.uid].pinSalt = salt;
          centralStore.accounts[user.uid].pinUpdatedAtIso = new Date().toISOString();
          centralStore.accounts[user.uid].pinFailedAttempts = 0;
          centralStore.accounts[user.uid].pinLockedUntilMs = 0;
          await scheduleCentralStorePersist();
        }
        const sessionToken = createSignedPinSessionToken(user.uid);
        setPinSessionCookie(req, res, sessionToken);
        recordServerLog('info', 'auth/pin/reset', `Reset 4-digit PIN for ${user.email}`);
        res.json({
          ok: true,
          hasPin: true,
          pinVerified: true,
          sessionVerified: true,
          pinSessionToken: sessionToken,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post('/api/auth/pin/logout', requireSameOriginMutation, (req: Request, res: Response) => {
    const claims = getCentralSessionFromRequest(req);
    if (claims && removeCentralSessionId(claims.uid, claims.sid)) {
      void scheduleCentralStorePersist();
    }
    clearAllAuthCookies(req, res);
    res.json({ ok: true, pinVerified: false, sessionVerified: false });
  });

  // ── Central Multi-Portal Auth Endpoints (All 7 Roles: PIN, Face & Google) ──
  app.get(
    '/api/auth/central/status',
    rateLimit('central_status', 90, 60_000),
    async (req: Request, res: Response) => {
      const centralClaims = getCentralSessionFromRequest(req);
      let centralAcct = centralClaims ? centralStore.accounts[centralClaims.uid] : undefined;
      if (!centralAcct && centralClaims) {
        const mappedUid = centralStore.campusIdIndex[`${centralClaims.portal}::${centralClaims.campusId}`];
        if (mappedUid) centralAcct = centralStore.accounts[mappedUid];
      }

      const firebaseToken = getFirebaseTokenFromRequest(req);
      let firebaseUid: string | null = null;
      let firebaseEmail = '';
      if (firebaseToken && firebaseToken.length >= 40) {
        try {
          const verified = await verifyFirebaseIdToken(firebaseToken);
          firebaseUid = verified.uid;
          firebaseEmail = verified.email;
        } catch {
          // ignore expired/invalid Firebase token here; status endpoint checks gracefully
        }
      }

      const fbAcct = firebaseUid
        ? centralStore.accounts[firebaseUid] || linkPreProvisionedAccountByEmail(firebaseUid, firebaseEmail)
        : undefined;
      const pendingReg = firebaseUid ? centralStore.pendingStaffRegistrations[firebaseUid] || null : null;

      res.json({
        ok: true,
        authenticated: Boolean(centralAcct),
        sessionUser: centralAcct ? sanitizeCentralAccountForClient(centralAcct) : null,
        firebaseEnrollment: fbAcct ? sanitizeCentralAccountForClient(fbAcct) : null,
        pendingRegistration: pendingReg,
      });
    }
  );

  app.post(
    '/api/auth/central/link-session',
    requireSameOriginMutation,
    rateLimit('central_link_session', 40, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const acct =
          centralStore.accounts[user.uid] || linkPreProvisionedAccountByEmail(user.uid, user.email);
        if (!acct) {
          res.json({
            ok: true,
            linked: false,
            user: null,
            pendingRegistration: centralStore.pendingStaffRegistrations[user.uid] || null,
          });
          return;
        }

        // Reuse existing valid sid from cookie if it belongs to this same user so we don't multiply sessions
        const existingClaims = getCentralSessionFromRequest(req);
        let centralToken = '';
        if (
          existingClaims &&
          existingClaims.uid === acct.uid &&
          existingClaims.sid &&
          acct.activeSessions?.some((s) => s.sid === existingClaims.sid && s.exp > Date.now())
        ) {
          centralToken = createSignedCentralSessionToken({
            uid: acct.uid,
            portal: acct.portal,
            campusId: acct.campusId,
            sid: existingClaims.sid,
            sv: acct.sessionVersion || 1,
          });
        } else {
          centralToken = issueBoundedCentralSession(acct, 'google');
          await scheduleCentralStorePersist();
        }
        const pinToken = createSignedPinSessionToken(user.uid);
        setCentralSessionCookie(req, res, centralToken);
        setPinSessionCookie(req, res, pinToken);

        res.json({
          ok: true,
          linked: true,
          centralSessionToken: centralToken,
          pinSessionToken: pinToken,
          user: sanitizeCentralAccountForClient(acct),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/register-profile',
    requireSameOriginMutation,
    rateLimit('central_register_profile', 25, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const token = getFirebaseTokenFromRequest(req);
        const body = (req.body || {}) as Record<string, unknown>;
        const portal = body.portal;
        if (!isValidPortalRole(portal)) {
          res.status(400).json({ ok: false, error: 'Invalid portal role selected.' });
          return;
        }
        const campusId = normalizeCampusId(body.campusId || body.usn || body.empId);
        if (!campusId || campusId.length < 3 || campusId.length > 24) {
          res.status(400).json({
            ok: false,
            error: 'Please enter a valid institutional USN or Staff ID (3-24 characters).',
          });
          return;
        }

        const isBootAdmin = user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
        const displayName = String(body.displayName || user.email.split('@')[0]).trim().slice(0, 120);
        const nowIso = new Date().toISOString();

        if (portal === 'student') {
          const existingUsnOwner = centralStore.usnOwnerIndex[campusId];
          if (existingUsnOwner && existingUsnOwner !== user.uid) {
            res.status(409).json({
              ok: false,
              error: `USN ${campusId} is already bound to another student account.`,
            });
            return;
          }
          const approvalCheck = await verifyStudentUsnApprovedInFirestore(campusId, token);
          if (!approvalCheck.approved) {
            res.status(403).json({
              ok: false,
              error: `USN ${campusId} is not yet approved in the HOD student database.`,
            });
            return;
          }
        } else if (!isBootAdmin) {
          const preProvisioned = linkPreProvisionedAccountByEmail(user.uid, user.email);
          const assignedRole = await fetchFirestoreAssignedRole(user.uid, token);
          const authorizedForStaffPortal =
            assignedRole === portal ||
            assignedRole === 'admin' ||
            preProvisioned?.portal === portal ||
            preProvisioned?.role === portal;

          if (!authorizedForStaffPortal) {
            // Save pending staff registration request securely without granting privileged portal access yet
            centralStore.pendingStaffRegistrations[user.uid] = {
              uid: user.uid,
              portal,
              campusId,
              displayName,
              email: user.email,
              department: body.department ? String(body.department).slice(0, 120) : undefined,
              designation: body.designation ? String(body.designation).slice(0, 80) : undefined,
              office: body.office ? String(body.office).slice(0, 80) : undefined,
              phone: body.phone ? String(body.phone).slice(0, 24) : undefined,
              status: 'Pending',
              submittedAtIso:
                centralStore.pendingStaffRegistrations[user.uid]?.submittedAtIso || nowIso,
              updatedAtIso: nowIso,
            };
            await scheduleCentralStorePersist();
            res.json({
              ok: true,
              authorized: false,
              pendingApproval: true,
              pendingRegistration: centralStore.pendingStaffRegistrations[user.uid],
              message: `Staff registration for ${campusId} saved. Portal elevation to ${portal} awaits Campus Admin approval.`,
            });
            return;
          }
        }

        const existingIndexOwner = centralStore.campusIdIndex[`${portal}::${campusId}`];
        if (existingIndexOwner && existingIndexOwner !== user.uid && !isBootAdmin) {
          res.status(409).json({
            ok: false,
            error: `Campus ID ${campusId} is already linked to another user.`,
          });
          return;
        }

        const prevAcct = centralStore.accounts[user.uid];
        const record: CentralAccountRecord = {
          uid: user.uid,
          portal,
          role: portal,
          campusId,
          displayName,
          email: user.email,
          branch: String(body.branch || prevAcct?.branch || 'AI/ML').slice(0, 60),
          section: String(body.section || prevAcct?.section || 'AIML-B').slice(0, 40),
          semester: String(body.semester || prevAcct?.semester || '5').slice(0, 10),
          department: body.department ? String(body.department).slice(0, 120) : prevAcct?.department,
          designation: body.designation ? String(body.designation).slice(0, 80) : prevAcct?.designation,
          office: body.office ? String(body.office).slice(0, 80) : prevAcct?.office,
          phone: body.phone ? String(body.phone).slice(0, 24) : prevAcct?.phone,
          pinHash: prevAcct?.pinHash || '',
          pinSalt: prevAcct?.pinSalt || '',
          pinUpdatedAtIso: prevAcct?.pinUpdatedAtIso || '',
          pinFailedAttempts: prevAcct?.pinFailedAttempts || 0,
          pinLockedUntilMs: prevAcct?.pinLockedUntilMs || 0,
          faceDescriptor: prevAcct?.faceDescriptor || null,
          faceSampleCount: prevAcct?.faceSampleCount || 0,
          facePreviewDataUrl: prevAcct?.facePreviewDataUrl || '',
          faceConsentAccepted: prevAcct?.faceConsentAccepted || false,
          faceConsentAtIso: prevAcct?.faceConsentAtIso || '',
          sessionVersion: prevAcct?.sessionVersion || 1,
          activeSessions: prevAcct?.activeSessions || [],
          createdAtIso: prevAcct?.createdAtIso || nowIso,
          updatedAtIso: nowIso,
        };

        centralStore.accounts[user.uid] = record;
        centralStore.campusIdIndex[`${portal}::${campusId}`] = user.uid;
        if (portal === 'student') {
          centralStore.usnOwnerIndex[campusId] = user.uid;
        }
        delete centralStore.pendingStaffRegistrations[user.uid];

        const centralToken = issueBoundedCentralSession(record, 'google');
        const pinToken = createSignedPinSessionToken(user.uid);
        await scheduleCentralStorePersist();

        setCentralSessionCookie(req, res, centralToken);
        setPinSessionCookie(req, res, pinToken);

        res.json({
          ok: true,
          authorized: true,
          pendingApproval: false,
          centralSessionToken: centralToken,
          pinSessionToken: pinToken,
          user: sanitizeCentralAccountForClient(record),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/enroll',
    requireSameOriginMutation,
    rateLimit('central_enroll', 20, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const token = getFirebaseTokenFromRequest(req);
        const body = (req.body || {}) as Record<string, unknown>;
        const portal = body.portal;
        if (!isValidPortalRole(portal)) {
          res.status(400).json({ ok: false, error: 'Invalid portal role selected.' });
          return;
        }

        const isBootAdmin = user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
        // Prevent non-admin users from self-enrolling directly as admin
        if (portal === 'admin' && !isBootAdmin) {
          res.status(403).json({
            ok: false,
            error: 'Only the primary campus administrator may enroll an Admin portal ID.',
          });
          return;
        }

        const campusId = normalizeCampusId(body.campusId || body.usn || body.empId);
        if (!campusId || campusId.length < 3 || campusId.length > 24) {
          res.status(400).json({
            ok: false,
            error: 'Please enter a valid institutional USN or Staff ID (3-24 characters).',
          });
          return;
        }

        const pin = body.pin;
        if (!isValidFourDigitPin(pin)) {
          res.status(400).json({
            ok: false,
            error: 'Please create a valid 4-digit numeric PIN.',
          });
          return;
        }

        if (portal === 'student') {
          const existingUsnOwner = centralStore.usnOwnerIndex[campusId];
          if (existingUsnOwner && existingUsnOwner !== user.uid) {
            res.status(409).json({
              ok: false,
              error: `USN ${campusId} is already bound to another student account. Contact your HOD to transfer ownership.`,
            });
            return;
          }

          // Match USN against HOD-approved student database
          const approvalCheck = await verifyStudentUsnApprovedInFirestore(campusId, token);
          if (!approvalCheck.approved) {
            res.status(403).json({
              ok: false,
              error: `USN ${campusId} was not found in the HOD-approved student database. Please register or contact your HOD first.`,
            });
            return;
          }
        } else if (!isBootAdmin && FIREBASE_PROJECT_ID && token) {
          const preProvisioned = linkPreProvisionedAccountByEmail(user.uid, user.email);
          const assignedRole = await fetchFirestoreAssignedRole(user.uid, token);
          if (
            assignedRole !== portal &&
            assignedRole !== 'admin' &&
            preProvisioned?.portal !== portal &&
            preProvisioned?.role !== portal
          ) {
            res.status(403).json({
              ok: false,
              error: `Your account is not authorized for the ${portal} portal yet. Please ask the Campus Admin to assign your staff role.`,
            });
            return;
          }
        }

        const existingIndexOwner = centralStore.campusIdIndex[`${portal}::${campusId}`];
        if (existingIndexOwner && existingIndexOwner !== user.uid && !isBootAdmin) {
          res.status(409).json({
            ok: false,
            error: `Campus ID ${campusId} is already linked to another user.`,
          });
          return;
        }

        const existingPin = await loadUserPinRecord(user.uid, token);
        const salt = crypto.randomBytes(16).toString('hex');
        const pinHash = await hashFourDigitPin(pin, salt);
        const nowIso = new Date().toISOString();

        const saveResult = await saveUserPinRecord(user.uid, token, {
          pinHash,
          pinSalt: salt,
          pinUpdatedAtIso: nowIso,
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
          existsInFirestore: Boolean(existingPin?.existsInFirestore),
        });

        if (FIREBASE_PROJECT_ID && token && !saveResult.persistedRemote) {
          res.status(502).json({
            ok: false,
            error: 'Failed to persist PIN record to Firebase. Please retry.',
          });
          return;
        }

        const prevAcct = centralStore.accounts[user.uid];
        const accountRecord: CentralAccountRecord = {
          uid: user.uid,
          portal,
          role: portal,
          campusId,
          displayName: String(body.displayName || prevAcct?.displayName || user.email.split('@')[0]).slice(0, 120),
          email: user.email,
          branch: String(body.branch || prevAcct?.branch || 'CSE').slice(0, 60),
          section: String(body.section || prevAcct?.section || 'A').slice(0, 40),
          semester: String(body.semester || prevAcct?.semester || '5').slice(0, 10),
          department: body.department ? String(body.department).slice(0, 120) : prevAcct?.department,
          designation: body.designation ? String(body.designation).slice(0, 80) : prevAcct?.designation,
          office: body.office ? String(body.office).slice(0, 80) : prevAcct?.office,
          phone: body.phone ? String(body.phone).slice(0, 24) : prevAcct?.phone,
          pinHash,
          pinSalt: salt,
          pinUpdatedAtIso: nowIso,
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
          faceDescriptor: prevAcct?.faceDescriptor || null,
          faceSampleCount: prevAcct?.faceSampleCount || 0,
          facePreviewDataUrl: prevAcct?.facePreviewDataUrl || '',
          faceConsentAccepted: prevAcct?.faceConsentAccepted || false,
          faceConsentAtIso: prevAcct?.faceConsentAtIso || '',
          sessionVersion: prevAcct?.sessionVersion || 1,
          activeSessions: prevAcct?.activeSessions || [],
          createdAtIso: prevAcct?.createdAtIso || nowIso,
          updatedAtIso: nowIso,
        };

        centralStore.accounts[user.uid] = accountRecord;
        centralStore.campusIdIndex[`${portal}::${campusId}`] = user.uid;
        if (portal === 'student') {
          centralStore.usnOwnerIndex[campusId] = user.uid;
        }

        const pinToken = createSignedPinSessionToken(user.uid);
        const centralToken = issueBoundedCentralSession(accountRecord, 'pin_enroll');
        await scheduleCentralStorePersist();
        setPinSessionCookie(req, res, pinToken);
        setCentralSessionCookie(req, res, centralToken);

        recordServerLog(
          'info',
          'auth/central/enroll',
          `Enrolled central ${portal} account (${campusId}) for ${user.email}`
        );

        res.json({
          ok: true,
          hasPin: true,
          pinVerified: true,
          sessionVerified: true,
          hasFace: Boolean(accountRecord.faceDescriptor && accountRecord.faceDescriptor.length >= 16),
          pinSessionToken: pinToken,
          centralSessionToken: centralToken,
          user: sanitizeCentralAccountForClient(accountRecord),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/admin/provision',
    requireSameOriginMutation,
    rateLimit('central_admin_provision', 20, 60_000),
    requireVerifiedFirebaseUser,
    requireAdminFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const portal = body.portal;
        if (!isValidPortalRole(portal)) {
          res.status(400).json({ ok: false, error: 'Invalid portal role.' });
          return;
        }
        const campusId = normalizeCampusId(body.campusId);
        const pin = body.pin;
        const displayName = String(body.displayName || '').trim().slice(0, 120);
        const email = String(body.email || '').trim().slice(0, 180);
        if (!campusId || campusId.length < 3 || !displayName || !isValidFourDigitPin(pin)) {
          res.status(400).json({
            ok: false,
            error: 'Campus ID, full name, and a 4-digit PIN are required.',
          });
          return;
        }

        const existingUid = centralStore.campusIdIndex[`${portal}::${campusId}`];
        const targetUid = existingUid || `staff_${portal}_${campusId}`;
        const salt = crypto.randomBytes(16).toString('hex');
        const pinHash = await hashFourDigitPin(pin, salt);
        const nowIso = new Date().toISOString();
        const prev = centralStore.accounts[targetUid];

        const record: CentralAccountRecord = {
          uid: targetUid,
          portal,
          role: portal,
          campusId,
          displayName,
          email: email || prev?.email || `${campusId.toLowerCase()}@aiet.org.in`,
          branch: String(body.branch || prev?.branch || 'CSE').slice(0, 60),
          section: String(body.section || prev?.section || 'ALL').slice(0, 40),
          semester: String(body.semester || prev?.semester || 'ALL').slice(0, 10),
          department: body.department ? String(body.department).slice(0, 120) : prev?.department,
          designation: body.designation ? String(body.designation).slice(0, 80) : prev?.designation,
          office: body.office ? String(body.office).slice(0, 80) : prev?.office,
          pinHash,
          pinSalt: salt,
          pinUpdatedAtIso: nowIso,
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
          faceDescriptor: prev?.faceDescriptor || null,
          faceSampleCount: prev?.faceSampleCount || 0,
          facePreviewDataUrl: prev?.facePreviewDataUrl || '',
          faceConsentAccepted: prev?.faceConsentAccepted || false,
          faceConsentAtIso: prev?.faceConsentAtIso || '',
          createdAtIso: prev?.createdAtIso || nowIso,
          updatedAtIso: nowIso,
        };

        centralStore.accounts[targetUid] = record;
        centralStore.campusIdIndex[`${portal}::${campusId}`] = targetUid;
        if (portal === 'student') {
          centralStore.usnOwnerIndex[campusId] = targetUid;
          centralStore.approvedStudentUsns[campusId] = {
            usn: campusId,
            studentName: displayName,
            branch: record.branch,
            semester: record.semester,
            section: record.section,
            approved: true,
            updatedAtIso: nowIso,
          };
        }
        await scheduleCentralStorePersist();
        recordServerLog(
          'info',
          'auth/central/admin/provision',
          `Admin provisioned ${portal}:${campusId} (${displayName})`
        );

        res.json({
          ok: true,
          user: sanitizeCentralAccountForClient(record),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/auth/central/pending-staff',
    rateLimit('central_pending_staff', 30, 60_000),
    requireVerifiedFirebaseUser,
    requireAdminFirebaseUser,
    (_req: RequestWithAuth, res: Response) => {
      res.json({
        ok: true,
        pending: Object.values(centralStore.pendingStaffRegistrations || {}),
      });
    }
  );

  app.post(
    '/api/auth/central/admin/approve-staff',
    requireSameOriginMutation,
    rateLimit('central_approve_staff', 20, 60_000),
    requireVerifiedFirebaseUser,
    requireAdminFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const targetUid = String(body.uid || '').trim();
        const portal = body.portal;
        if (!targetUid || !isValidPortalRole(portal)) {
          res.status(400).json({ ok: false, error: 'Target UID and valid portal role are required.' });
          return;
        }
        const pending = centralStore.pendingStaffRegistrations[targetUid];
        const campusId = normalizeCampusId(body.campusId || pending?.campusId || targetUid.slice(0, 12));
        const nowIso = new Date().toISOString();
        const prev = centralStore.accounts[targetUid];
        const record: CentralAccountRecord = {
          uid: targetUid,
          portal,
          role: portal,
          campusId,
          displayName: String(body.displayName || pending?.displayName || prev?.displayName || campusId).slice(0, 120),
          email: String(body.email || pending?.email || prev?.email || '').slice(0, 180),
          branch: String(body.branch || prev?.branch || 'CSE').slice(0, 60),
          section: String(body.section || prev?.section || 'ALL').slice(0, 40),
          semester: String(body.semester || prev?.semester || 'ALL').slice(0, 10),
          department: body.department
            ? String(body.department).slice(0, 120)
            : pending?.department || prev?.department,
          designation: body.designation
            ? String(body.designation).slice(0, 80)
            : pending?.designation || prev?.designation,
          office: body.office ? String(body.office).slice(0, 80) : pending?.office || prev?.office,
          phone: pending?.phone || prev?.phone,
          pinHash: prev?.pinHash || '',
          pinSalt: prev?.pinSalt || '',
          pinUpdatedAtIso: prev?.pinUpdatedAtIso || '',
          pinFailedAttempts: 0,
          pinLockedUntilMs: 0,
          faceDescriptor: prev?.faceDescriptor || null,
          faceSampleCount: prev?.faceSampleCount || 0,
          facePreviewDataUrl: prev?.facePreviewDataUrl || '',
          faceConsentAccepted: prev?.faceConsentAccepted || false,
          faceConsentAtIso: prev?.faceConsentAtIso || '',
          sessionVersion: prev?.sessionVersion || 1,
          activeSessions: prev?.activeSessions || [],
          createdAtIso: prev?.createdAtIso || nowIso,
          updatedAtIso: nowIso,
        };
        centralStore.accounts[targetUid] = record;
        centralStore.campusIdIndex[`${portal}::${campusId}`] = targetUid;
        delete centralStore.pendingStaffRegistrations[targetUid];
        await scheduleCentralStorePersist();
        res.json({ ok: true, user: sanitizeCentralAccountForClient(record) });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/face/enroll',
    requireSameOriginMutation,
    rateLimit('central_face_enroll', 20, 60_000),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const centralClaims = getCentralSessionFromRequest(req);
        const firebaseToken = getFirebaseTokenFromRequest(req);
        let authUid = centralClaims?.uid || '';
        let firebaseEmail = '';

        if (firebaseToken && firebaseToken.length >= 40) {
          try {
            const verified = await verifyFirebaseIdToken(firebaseToken);
            if (!authUid) authUid = verified.uid;
            firebaseEmail = verified.email;
          } catch {
            // fallback to centralClaims only
          }
        }

        if (!authUid) {
          res.status(401).json({
            ok: false,
            error: 'Please verify your Portal PIN or Google sign-in before registering your face.',
          });
          return;
        }

        const body = (req.body || {}) as Record<string, unknown>;
        if (body.consentAccepted !== true) {
          res.status(400).json({
            ok: false,
            error: 'Biometric consent is required to register your face profile.',
          });
          return;
        }

        if (!isValidDescriptor(body.descriptor)) {
          res.status(400).json({
            ok: false,
            error: 'Invalid facial biometric descriptor captured. Please retake sample.',
          });
          return;
        }

        const sampleCount = Number(body.sampleCount || 1);
        if (!Number.isFinite(sampleCount) || sampleCount < 1 || sampleCount > 20) {
          res.status(400).json({ ok: false, error: 'Invalid face sample count.' });
          return;
        }

        const preview =
          typeof body.previewDataUrl === 'string' &&
          body.previewDataUrl.startsWith('data:image/') &&
          body.previewDataUrl.length <= 250_000
            ? body.previewDataUrl
            : '';

        const nowIso = new Date().toISOString();
        let acct = centralStore.accounts[authUid];

        // Allow Face-only enrollment (without prior PIN enrollment) for verified registered users
        if (!acct) {
          const requestedPortal = isValidPortalRole(body.portal) ? body.portal : 'student';
          const isBootAdmin =
            Boolean(firebaseEmail) &&
            firebaseEmail.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
          const requestedCampusId = normalizeCampusId(body.campusId || body.usn || body.empId);
          if (!requestedCampusId || requestedCampusId.length < 3) {
            res.status(401).json({
              ok: false,
              error: 'Please complete your portal ID registration before registering your face.',
            });
            return;
          }

          let effectivePortal: PortalRole = requestedPortal;
          if (requestedPortal === 'student') {
            const existingOwner = centralStore.usnOwnerIndex[requestedCampusId];
            if (existingOwner && existingOwner !== authUid) {
              res.status(409).json({
                ok: false,
                error: `USN ${requestedCampusId} is already bound to another account.`,
              });
              return;
            }
            const approval = await verifyStudentUsnApprovedInFirestore(requestedCampusId, firebaseToken);
            if (!approval.approved) {
              res.status(403).json({
                ok: false,
                error: `USN ${requestedCampusId} must be HOD-approved before biometric enrollment.`,
              });
              return;
            }
          } else if (!isBootAdmin) {
            const assignedRole = await fetchFirestoreAssignedRole(authUid, firebaseToken);
            if (assignedRole !== requestedPortal && assignedRole !== 'admin') {
              effectivePortal = 'student';
            }
          }

          acct = {
            uid: authUid,
            portal: effectivePortal,
            role: effectivePortal,
            campusId: requestedCampusId,
            displayName: String(body.displayName || firebaseEmail.split('@')[0] || requestedCampusId).slice(0, 120),
            email: firebaseEmail || '',
            branch: String(body.branch || 'AI/ML').slice(0, 60),
            section: String(body.section || 'AIML-B').slice(0, 40),
            semester: String(body.semester || '5').slice(0, 10),
            department: body.department ? String(body.department).slice(0, 120) : undefined,
            designation: body.designation ? String(body.designation).slice(0, 80) : undefined,
            office: body.office ? String(body.office).slice(0, 80) : undefined,
            pinHash: '',
            pinSalt: '',
            pinUpdatedAtIso: '',
            pinFailedAttempts: 0,
            pinLockedUntilMs: 0,
            sessionVersion: 1,
            activeSessions: [],
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          };
          centralStore.accounts[authUid] = acct;
          centralStore.campusIdIndex[`${effectivePortal}::${requestedCampusId}`] = authUid;
          if (effectivePortal === 'student') {
            centralStore.usnOwnerIndex[requestedCampusId] = authUid;
          }
        }

        acct.faceDescriptor = body.descriptor.map((v) => Number(v.toFixed(6)));
        acct.faceSampleCount = sampleCount;
        if (preview) {
          acct.facePreviewDataUrl = preview;
        }
        acct.faceConsentAccepted = true;
        acct.faceConsentAtIso = nowIso;
        acct.updatedAtIso = nowIso;

        const centralToken = issueBoundedCentralSession(acct, 'face_enroll');
        await scheduleCentralStorePersist();
        setCentralSessionCookie(req, res, centralToken);
        recordServerLog(
          'info',
          'auth/central/face/enroll',
          `Registered facial template for ${acct.portal}:${acct.campusId} (${sampleCount} samples)`
        );

        res.json({
          ok: true,
          hasFace: true,
          centralSessionToken: centralToken,
          user: sanitizeCentralAccountForClient(acct),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/login-pin',
    requireSameOriginMutation,
    rateLimit('central_login_pin', 30, 60_000),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = (req.body || {}) as {
          portal?: unknown;
          campusId?: unknown;
          pin?: unknown;
        };
        if (!isValidPortalRole(body.portal)) {
          res.status(400).json({ ok: false, error: 'Please select a valid campus portal.' });
          return;
        }
        const campusId = normalizeCampusId(body.campusId);
        if (!campusId || !isValidFourDigitPin(body.pin)) {
          res.status(400).json({
            ok: false,
            error: 'Please enter a valid Campus ID / USN and your 4-digit numeric PIN.',
          });
          return;
        }

        const uid = centralStore.campusIdIndex[`${body.portal}::${campusId}`];
        const acct = uid ? centralStore.accounts[uid] : undefined;
        if (!acct || !acct.pinHash || !acct.pinSalt) {
          res.status(401).json({
            ok: false,
            error:
              'Account or 4-digit PIN not found for this portal. If signing in on this portal for the first time, use Google Sign-In to enroll.',
          });
          return;
        }

        const now = Date.now();
        if (acct.pinLockedUntilMs > now) {
          const waitSec = Math.ceil((acct.pinLockedUntilMs - now) / 1000);
          res.status(429).json({
            ok: false,
            locked: true,
            lockedUntilMs: acct.pinLockedUntilMs,
            remainingSeconds: waitSec,
            error: `Too many incorrect PIN attempts. Try again in ${waitSec}s or reset via Google Sign-In.`,
          });
          return;
        }

        const candidateHash = await hashFourDigitPin(body.pin, acct.pinSalt);
        const expectedBuf = Buffer.from(acct.pinHash, 'hex');
        const actualBuf = Buffer.from(candidateHash, 'hex');
        const matches =
          expectedBuf.length === actualBuf.length &&
          crypto.timingSafeEqual(expectedBuf, actualBuf);

        if (!matches) {
          const nextAttempts = (acct.pinFailedAttempts || 0) + 1;
          const lockedUntil =
            nextAttempts >= PIN_LOCK_MAX_ATTEMPTS ? now + PIN_LOCK_COOLDOWN_MS : 0;
          acct.pinFailedAttempts = lockedUntil ? 0 : nextAttempts;
          acct.pinLockedUntilMs = lockedUntil;
          await scheduleCentralStorePersist();
          const remaining = lockedUntil
            ? 0
            : Math.max(0, PIN_LOCK_MAX_ATTEMPTS - nextAttempts);
          res.status(lockedUntil ? 429 : 401).json({
            ok: false,
            locked: Boolean(lockedUntil),
            lockedUntilMs: lockedUntil,
            remainingSeconds: lockedUntil ? Math.ceil(PIN_LOCK_COOLDOWN_MS / 1000) : 0,
            remainingAttempts: remaining,
            error: lockedUntil
              ? 'Too many incorrect PIN attempts. Account locked for 5 minutes.'
              : `Incorrect PIN. ${remaining} attempt(s) remaining.`,
          });
          return;
        }

        acct.pinFailedAttempts = 0;
        acct.pinLockedUntilMs = 0;
        acct.updatedAtIso = new Date().toISOString();
        const centralToken = issueBoundedCentralSession(acct, 'pin');
        await scheduleCentralStorePersist();
        setCentralSessionCookie(req, res, centralToken);
        recordServerLog(
          'info',
          'auth/central/login-pin',
          `Verified PIN login for ${acct.portal}:${acct.campusId}`
        );

        res.json({
          ok: true,
          centralSessionToken: centralToken,
          user: sanitizeCentralAccountForClient(acct),
          portalData: buildRoleScopedPortalData(acct.portal, acct.campusId),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/login-face',
    requireSameOriginMutation,
    rateLimit('central_login_face', 20, 60_000),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = (req.body || {}) as {
          portal?: unknown;
          campusId?: unknown;
          descriptor?: unknown;
          liveness?: { passed?: unknown; motionScore?: unknown; blinkSignal?: unknown; sampleCount?: unknown };
        };
        if (!isValidPortalRole(body.portal)) {
          res.status(400).json({ ok: false, error: 'Please select a valid campus portal.' });
          return;
        }
        if (
          !body.liveness ||
          body.liveness.passed !== true ||
          Number(body.liveness.sampleCount || 0) < 4
        ) {
          res.status(400).json({
            ok: false,
            error: 'Live facial liveness check did not pass. Please blink naturally in good lighting.',
          });
          return;
        }
        if (!isValidDescriptor(body.descriptor)) {
          res.status(400).json({
            ok: false,
            error: 'Valid live facial capture is required.',
          });
          return;
        }

        const targetCampusId = normalizeCampusId(body.campusId);
        const candidates = Object.values(centralStore.accounts).filter(
          (acct) =>
            acct.portal === body.portal &&
            acct.faceConsentAccepted === true &&
            Array.isArray(acct.faceDescriptor) &&
            acct.faceDescriptor.length >= 16 &&
            (!targetCampusId || acct.campusId === targetCampusId)
        );

        if (candidates.length === 0) {
          res.status(404).json({
            ok: false,
            error: `No registered face profiles found for ${body.portal}. Sign in via Google or PIN and register your face first.`,
          });
          return;
        }

        let bestAcct: CentralAccountRecord | null = null;
        let bestSim = 0;
        let secondBestSim = 0;

        for (const candidate of candidates) {
          const sim = cosineSimilarityServer(body.descriptor, candidate.faceDescriptor || []);
          if (sim > bestSim) {
            secondBestSim = bestSim;
            bestSim = sim;
            bestAcct = candidate;
          } else if (sim > secondBestSim) {
            secondBestSim = sim;
          }
        }

        const MATCH_THRESHOLD = 0.86;
        if (!bestAcct || bestSim < MATCH_THRESHOLD) {
          res.status(401).json({
            ok: false,
            similarity: Number((bestSim * 100).toFixed(1)),
            error: 'Face did not match any enrolled profile with sufficient confidence. Try again or use PIN Login.',
          });
          return;
        }

        // Guard against ambiguous near-ties when matching across multiple faces without explicit ID
        if (!targetCampusId && candidates.length > 1 && bestSim - secondBestSim < 0.015) {
          res.status(401).json({
            ok: false,
            error: 'Ambiguous match detected. Please enter your USN / Staff ID or move into clearer lighting.',
          });
          return;
        }

        const centralToken = issueBoundedCentralSession(bestAcct, 'face');
        await scheduleCentralStorePersist();
        setCentralSessionCookie(req, res, centralToken);
        recordServerLog(
          'info',
          'auth/central/login-face',
          `Verified face login for ${bestAcct.portal}:${bestAcct.campusId} (${(bestSim * 100).toFixed(1)}%)`
        );

        res.json({
          ok: true,
          similarity: Number((bestSim * 100).toFixed(1)),
          centralSessionToken: centralToken,
          user: sanitizeCentralAccountForClient(bestAcct),
          portalData: buildRoleScopedPortalData(bestAcct.portal, bestAcct.campusId),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/verify-face-attendance',
    requireSameOriginMutation,
    rateLimit('central_verify_face_attendance', 30, 60_000),
    async (req: Request, res: Response) => {
      const centralClaims = getCentralSessionFromRequest(req);
      const firebaseToken = getFirebaseTokenFromRequest(req);
      let authUid = centralClaims?.uid || '';
      if (!authUid && firebaseToken && firebaseToken.length >= 40) {
        try {
          const verified = await verifyFirebaseIdToken(firebaseToken);
          authUid = verified.uid;
        } catch {
          authUid = '';
        }
      }

      if (!authUid) {
        res.status(401).json({ ok: false, error: 'Authentication required for biometric verification.' });
        return;
      }

      const body = (req.body || {}) as { usn?: unknown; descriptor?: unknown };
      const usn = normalizeCampusId(body.usn);
      if (!usn || !isValidDescriptor(body.descriptor)) {
        res.status(400).json({ ok: false, error: 'USN and valid facial capture descriptor are required.' });
        return;
      }

      const acct =
        centralStore.accounts[authUid] ||
        (centralStore.usnOwnerIndex[usn] ? centralStore.accounts[centralStore.usnOwnerIndex[usn]] : undefined);

      if (!acct || acct.campusId !== usn || !acct.faceDescriptor || acct.faceDescriptor.length < 16) {
        res.status(404).json({
          ok: false,
          error: 'Server face template unavailable for this student.',
        });
        return;
      }

      const sim = cosineSimilarityServer(body.descriptor, acct.faceDescriptor);
      if (sim < 0.86) {
        res.status(401).json({
          ok: false,
          matched: false,
          similarity: Number((sim * 100).toFixed(1)),
          error: `Face verification failed (${(sim * 100).toFixed(1)}% < 86% threshold).`,
        });
        return;
      }

      res.json({
        ok: true,
        matched: true,
        similarity: Number((sim * 100).toFixed(1)),
      });
    }
  );

  app.post(
    '/api/auth/central/sync-snapshot',
    requireSameOriginMutation,
    rateLimit('central_sync', 30, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const user = req.verifiedUser!;
        const acct = centralStore.accounts[user.uid];
        const isBootAdmin = user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
        const role = acct?.role || (isBootAdmin ? 'admin' : 'student');
        const body = (req.body || {}) as Record<string, unknown>;

        // Record approved student USNs if supplied by staff/admin
        if (isBootAdmin || ['lecturer', 'hod', 'principal', 'admin'].includes(role)) {
          const collectionKeys = [
            'students',
            'attendanceEntries',
            'subjectMarks',
            'leaveRequests',
            'announcements',
            'timetableEntries',
            'weeklyTimetables',
            'assignments',
            'exams',
            'campusEvents',
            'campusModules',
            'classroomDetails',
            'helpTickets',
            'attendanceAlertLogs',
            'subjectsCatalog',
            'studentRegistrations',
            'registrationConfigs',
            'faceProfiles',
          ];

          for (const key of collectionKeys) {
            if (Array.isArray(body[key])) {
              if (key === 'faceProfiles') {
                // Never persist raw descriptors in generic portalSnapshot
                centralStore.portalSnapshot[key] = (body[key] as Array<Record<string, unknown>>).map(
                  ({ descriptor: _d, ...rest }) => rest
                );
              } else {
                centralStore.portalSnapshot[key] = (body[key] as unknown[]).slice(0, 1500);
              }
            }
          }
          if (body.campusConfig && typeof body.campusConfig === 'object') {
            centralStore.campusConfigSnapshot = body.campusConfig as Record<string, unknown>;
          }

          if (Array.isArray(body.students)) {
            for (const s of body.students as Array<Record<string, unknown>>) {
              const usn = normalizeCampusId(s.usn);
              if (usn) {
                centralStore.approvedStudentUsns[usn] = {
                  usn,
                  studentName: typeof s.name === 'string' ? s.name : undefined,
                  branch: typeof s.branch === 'string' ? s.branch : undefined,
                  semester: typeof s.semester === 'string' ? s.semester : undefined,
                  section: typeof s.section === 'string' ? s.section : undefined,
                  approved: true,
                  updatedAtIso: new Date().toISOString(),
                };
              }
            }
          }

          await scheduleCentralStorePersist();
        } else if (Array.isArray(body.approvedUsns)) {
          // ignore unprivileged approvedUsns injection
        }

        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/auth/central/portal-data',
    rateLimit('central_portal_data', 60, 60_000),
    (req: Request, res: Response) => {
      const claims = getCentralSessionFromRequest(req);
      if (!claims) {
        res.status(401).json({ ok: false, error: 'Active AURIXA portal session required.' });
        return;
      }
      res.json({
        ok: true,
        portal: claims.portal,
        campusId: claims.campusId,
        portalData: buildRoleScopedPortalData(claims.portal, claims.campusId),
      });
    }
  );

  app.post(
    '/api/auth/central/leave-update',
    requireSameOriginMutation,
    rateLimit('central_leave_update', 30, 60_000),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const claims = getCentralSessionFromRequest(req);
        if (!claims) {
          res.status(401).json({ ok: false, error: 'Active AURIXA portal session required.' });
          return;
        }
        const acct = centralStore.accounts[claims.uid];
        const actorName = acct?.displayName || claims.campusId;
        const body = (req.body || {}) as {
          id?: unknown;
          status?: unknown;
          remark?: unknown;
          gateStatus?: unknown;
        };
        const leaveId = String(body.id || '').trim();
        if (!leaveId) {
          res.status(400).json({ ok: false, error: 'Leave request ID is required.' });
          return;
        }
        const leaves = Array.isArray(centralStore.portalSnapshot.leaveRequests)
          ? (centralStore.portalSnapshot.leaveRequests as Array<Record<string, unknown>>)
          : [];
        const target = leaves.find((l) => String(l.id || '') === leaveId);
        if (!target) {
          res.status(404).json({ ok: false, error: 'Leave pass not found in active snapshot.' });
          return;
        }

        if (claims.portal === 'security') {
          if (target.status !== 'Approved') {
            res.status(403).json({ ok: false, error: 'Security may only log gate passes that are Approved.' });
            return;
          }
          if (!['Pending Exit', 'Checked Out', 'Returned'].includes(String(body.gateStatus || ''))) {
            res.status(400).json({ ok: false, error: 'Invalid gate status value.' });
            return;
          }
          target.gateStatus = body.gateStatus;
          target.gateUpdatedAtIso = new Date().toISOString();
          target.gateOfficerName = actorName;
        } else if (['warden', 'lecturer', 'hod', 'principal', 'admin'].includes(claims.portal)) {
          if (body.status && ['Pending', 'Approved', 'Rejected'].includes(String(body.status))) {
            target.status = body.status;
          }
          if (typeof body.remark === 'string') {
            target.remark = body.remark.slice(0, 400);
          }
          if (body.gateStatus && ['Pending Exit', 'Checked Out', 'Returned'].includes(String(body.gateStatus))) {
            target.gateStatus = body.gateStatus;
            target.gateUpdatedAtIso = new Date().toISOString();
            target.gateOfficerName = actorName;
          }
        } else {
          res.status(403).json({ ok: false, error: 'Not permitted to update leave status.' });
          return;
        }

        await scheduleCentralStorePersist();
        res.json({ ok: true, leave: target });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/central/logout',
    requireSameOriginMutation,
    (req: Request, res: Response) => {
      const claims = getCentralSessionFromRequest(req);
      if (claims && removeCentralSessionId(claims.uid, claims.sid)) {
        void scheduleCentralStorePersist();
      }
      clearAllAuthCookies(req, res);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/auth/central/revoke-sessions',
    requireSameOriginMutation,
    rateLimit('central_revoke_sessions', 15, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response) => {
      const user = req.verifiedUser!;
      if (revokeAllAccountSessions(user.uid)) {
        await scheduleCentralStorePersist();
      }
      clearAllAuthCookies(req, res);
      res.json({ ok: true, revoked: true });
    }
  );

  app.post(
    '/api/gmail/send',
    rateLimit('gmail_send', 20, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const authHeader = String(req.headers.authorization || '').trim();
        if (!authHeader.startsWith('Bearer ') || authHeader.length < 20) {
          res.status(401).json({
            ok: false,
            error: 'Gmail authorization token is required.',
          });
          return;
        }

        const body = (req.body || {}) as Record<string, unknown>;
        const rawTo = Array.isArray(body.to) ? body.to : [body.to];
        const recipients = rawTo
          .map((item) => String(item || '').trim())
          .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          .slice(0, 20);
        const subject = String(body.subject || 'Campus Notification')
          .replace(/[\r\n]+/g, ' ')
          .trim()
          .slice(0, 180);
        const bodyText = String(body.bodyText || '').trim().slice(0, 8000);

        if (recipients.length === 0 || !bodyText) {
          res.status(400).json({
            ok: false,
            error: 'At least one valid recipient email and message body are required.',
          });
          return;
        }

        const failedRecipients: string[] = [];
        let sentCount = 0;

        for (const toEmail of recipients) {
          const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
          const mimeLines = [
            `To: ${toEmail}`,
            `Subject: ${encodedSubject}`,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset="UTF-8"',
            'Content-Transfer-Encoding: 8bit',
            '',
            bodyText,
          ];
          const rawMime = mimeLines.join('\r\n');
          const rawEncoded = Buffer.from(rawMime, 'utf8')
            .toString('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 9000);
          try {
            const gmailResp = await fetch(
              'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
              {
                method: 'POST',
                headers: {
                  Authorization: authHeader,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ raw: rawEncoded }),
                signal: controller.signal,
              }
            );
            clearTimeout(timeout);
            if (!gmailResp.ok) {
              const errTxt = await gmailResp.text().catch(() => '');
              failedRecipients.push(`${toEmail} (HTTP ${gmailResp.status})`);
              recordServerLog(
                'warn',
                'api/gmail/send',
                `Gmail API rejected send to ${toEmail} (HTTP ${gmailResp.status})`,
                errTxt
              );
            } else {
              sentCount += 1;
            }
          } catch (err) {
            clearTimeout(timeout);
            const msg = err instanceof Error ? err.message : String(err);
            failedRecipients.push(`${toEmail} (delivery error)`);
            recordServerLog('error', 'api/gmail/send', `Network failure sending to ${toEmail}`, msg);
          }
        }

        if (sentCount === 0) {
          res.status(502).json({
            ok: false,
            sentCount: 0,
            failedRecipients,
            error: `Gmail delivery failed for ${failedRecipients.join(', ')}`,
          });
          return;
        }

        recordServerLog(
          'info',
          'api/gmail/send',
          `Sent Gmail alert "${subject}" to ${sentCount} recipient(s) by ${req.verifiedUser?.email}`
        );
        res.json({
          ok: true,
          sentCount,
          failedRecipients,
          message:
            failedRecipients.length > 0
              ? `Sent to ${sentCount} recipient(s); ${failedRecipients.length} failed`
              : `Delivered via Gmail to ${sentCount} recipient(s)`,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/webhook',
    rateLimit('webhook', 20, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const message = String(body.message || '').trim().slice(0, 2000);
        const branch = String(body.branch || 'All Branches').trim().slice(0, 60);
        const section = String(body.section || 'All Sections').trim().slice(0, 40);
        const recipient = String(body.recipient || '').trim().slice(0, 160);
        const author = String(body.author || 'Campus Staff').trim().slice(0, 80);

        if (!message) {
          res.status(400).json({
            ok: false,
            error: 'Announcement message is required.',
          });
          return;
        }

        // Option 1: Direct Meta WhatsApp Cloud API if configured & phone digits supplied
        const waToken = process.env.WHATSAPP_CLOUD_TOKEN?.trim() || '';
        const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
        const recipientDigits = recipient.replace(/[^\d]/g, '');
        const normalizedWaPhone =
          recipientDigits.length === 10 ? `91${recipientDigits}` : recipientDigits;

        if (waToken && waPhoneId && normalizedWaPhone.length >= 10) {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 8000);
          try {
            const waResp = await fetch(
              `https://graph.facebook.com/v20.0/${encodeURIComponent(waPhoneId)}/messages`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${waToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  messaging_product: 'whatsapp',
                  to: normalizedWaPhone,
                  type: 'text',
                  text: {
                    body: `*${author}* (${branch} · ${section})\n${message}`,
                  },
                }),
                signal: controller.signal,
              }
            );
            clearTimeout(timeout);
            if (!waResp.ok) {
              const waText = await waResp.text().catch(() => '');
              recordServerLog(
                'warn',
                'api/webhook',
                `WhatsApp Cloud API returned HTTP ${waResp.status}`,
                waText
              );
              res.status(502).json({
                ok: false,
                mode: 'whatsapp-cloud-error',
                error: `WhatsApp Cloud API returned HTTP ${waResp.status}.`,
              });
              return;
            }
            recordServerLog(
              'info',
              'api/webhook',
              `Delivered WhatsApp Cloud message for ${branch} (${section}) by ${req.verifiedUser?.email}`
            );
            res.json({
              ok: true,
              mode: 'whatsapp-cloud-delivered',
              status: `Delivered via WhatsApp Cloud API to +${normalizedWaPhone}`,
            });
            return;
          } catch (err) {
            clearTimeout(timeout);
            const errMsg = err instanceof Error ? err.message : String(err);
            recordServerLog('error', 'api/webhook', 'WhatsApp Cloud request failed', errMsg);
            res.status(502).json({
              ok: false,
              mode: 'whatsapp-cloud-failed',
              error: 'WhatsApp Cloud delivery failed due to a network error.',
            });
            return;
          }
        }

        // Option 2: External HTTPS WhatsApp/Automation Webhook URL
        const webhookUrl = process.env.CAMPUS_WHATSAPP_WEBHOOK_URL?.trim() || '';
        if (webhookUrl && isAllowedExternalHttpsUrl(webhookUrl)) {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 8000);
          try {
            const upstream = await fetch(webhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message,
                branch,
                section,
                recipient,
                author,
                timestamp: new Date().toISOString(),
              }),
              signal: controller.signal,
            });
            clearTimeout(timeout);
            if (!upstream.ok) {
              const upstreamText = await upstream.text().catch(() => '');
              recordServerLog(
                'warn',
                'api/webhook',
                `Upstream webhook returned HTTP ${upstream.status}`,
                upstreamText
              );
              res.status(502).json({
                ok: false,
                mode: 'upstream-error',
                error: `External messaging relay returned HTTP ${upstream.status}.`,
              });
              return;
            }
            recordServerLog(
              'info',
              'api/webhook',
              `Relayed announcement for ${branch} (${section}) via upstream webhook`
            );
            res.json({
              ok: true,
              mode: 'upstream-delivered',
              status: 'Delivered via configured WhatsApp webhook relay',
            });
            return;
          } catch (err) {
            clearTimeout(timeout);
            const errMsg = err instanceof Error ? err.message : String(err);
            recordServerLog('error', 'api/webhook', 'Upstream webhook request failed', errMsg);
            res.status(502).json({
              ok: false,
              mode: 'upstream-failed',
              error: 'External messaging relay failed due to a network error.',
            });
            return;
          }
        }

        recordServerLog(
          'info',
          'api/webhook',
          `Recorded notice for ${branch} / ${section} (${author}) in background WhatsApp queue`
        );
        res.json({
          ok: true,
          mode: 'recorded-in-app',
          status:
            'Queued in campus WhatsApp relay (server messaging integration optional in Settings/Secrets)',
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/openai/chat',
    rateLimit('openai_chat', 20, 60_000),
    requireVerifiedFirebaseUser,
    async (req: RequestWithAuth, res: Response, next: NextFunction) => {
      try {
        const openaiKey = process.env.OPENAI_API_KEY?.trim() || '';
        if (!openaiKey) {
          res.status(503).json({
            ok: false,
            error:
              'Server OpenAI integration is not configured yet. Add the OpenAI API key to server-side secret storage.',
          });
          return;
        }

        const body = (req.body || {}) as Record<string, unknown>;
        const rawMessages = Array.isArray(body.messages) ? body.messages : [];
        const sanitizedMessages = rawMessages
          .filter(
            (m): m is { role: string; content: string } =>
              Boolean(m) &&
              typeof (m as { role?: unknown }).role === 'string' &&
              typeof (m as { content?: unknown }).content === 'string'
          )
          .slice(0, 12)
          .map((m) => ({
            role:
              m.role === 'system' || m.role === 'assistant' ? m.role : ('user' as const),
            content: m.content.trim().slice(0, 4000),
          }))
          .filter((m) => m.content.length > 0);

        if (sanitizedMessages.length === 0) {
          res.status(400).json({
            ok: false,
            error: 'At least one non-empty message is required.',
          });
          return;
        }

        const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${openaiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              messages: sanitizedMessages,
              max_tokens: 600,
              temperature: 0.3,
            }),
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (!upstream.ok) {
            const errTxt = await upstream.text().catch(() => '');
            recordServerLog(
              'warn',
              'api/openai/chat',
              `OpenAI upstream returned HTTP ${upstream.status}`,
              errTxt
            );
            res.status(502).json({
              ok: false,
              error: `AI completion request failed (HTTP ${upstream.status}).`,
            });
            return;
          }

          const json = (await upstream.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const reply = json.choices?.[0]?.message?.content || '';
          recordServerLog(
            'info',
            'api/openai/chat',
            `Served OpenAI proxy response for ${req.verifiedUser?.email}`
          );
          res.json({ ok: true, model, reply });
        } catch (err) {
          clearTimeout(timer);
          const msg = err instanceof Error ? err.message : String(err);
          recordServerLog('error', 'api/openai/chat', 'OpenAI proxy request failed', msg);
          res.status(502).json({
            ok: false,
            error: 'AI completion service could not be reached.',
          });
        }
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/migrate/supabase',
    rateLimit('supabase_migrate', 10, 60_000),
    requireVerifiedFirebaseUser,
    requireAdminFirebaseUser,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = (req.body || {}) as { dataset?: FirestoreCollectionsDataset };
        const dataset = body.dataset || (req.body as FirestoreCollectionsDataset);
        if (!dataset || typeof dataset !== 'object') {
          res.status(400).json({ ok: false, error: 'Campus archive dataset payload is required.' });
          return;
        }

        const mapped = mapFirestoreCollectionsToSupabase(dataset);
        const supabaseUrl = process.env.SUPABASE_URL?.trim() || '';
        const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

        if (!isAllowedExternalHttpsUrl(supabaseUrl) || !serviceRoleKey) {
          recordServerLog(
            'info',
            'api/migrate/supabase',
            `Verified ${mapped.totalRecords} institutional archive records (external backup sync credentials not configured).`
          );
          res.json({
            ok: true,
            mode: 'mapped-dry-run',
            totalRecords: mapped.totalRecords,
            counts: mapped.counts,
            message:
              `Verified ${mapped.totalRecords} campus records for backup. You can also download the .SQL Archive directly.`,
          });
          return;
        }

        const baseUrl = supabaseUrl.replace(/\/$/, '');
        const pushedCounts: Record<string, number> = {};

        for (const batch of mapped.batches) {
          if (batch.rows.length === 0) continue;
          const endpoint = `${baseUrl}/rest/v1/${batch.table}?on_conflict=${batch.conflictKey}`;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          try {
            const upstream = await fetch(endpoint, {
              method: 'POST',
              headers: {
                apikey: serviceRoleKey,
                Authorization: `Bearer ${serviceRoleKey}`,
                'Content-Type': 'application/json',
                Prefer: 'resolution=merge-duplicates,return=minimal',
              },
              body: JSON.stringify(batch.rows),
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (!upstream.ok) {
              const errText = await upstream.text().catch(() => '');
              recordServerLog(
                'error',
                'api/migrate/supabase',
                `Archive sync failed on '${batch.table}' (HTTP ${upstream.status})`,
                errText
              );
              res.status(502).json({
                ok: false,
                mode: 'supabase-error',
                failedTable: batch.table,
                error: `Backup archive sync returned HTTP ${upstream.status} while updating '${batch.table}'.`,
              });
              return;
            }
            pushedCounts[batch.table] = batch.rows.length;
          } catch (err) {
            clearTimeout(timer);
            const errMsg = err instanceof Error ? err.message : String(err);
            recordServerLog(
              'error',
              'api/migrate/supabase',
              `Network error syncing '${batch.table}'`,
              errMsg
            );
            res.status(502).json({
              ok: false,
              mode: 'supabase-network-error',
              failedTable: batch.table,
              error: `Backup archive sync failed on '${batch.table}'.`,
            });
            return;
          }
        }

        recordServerLog(
          'info',
          'api/migrate/supabase',
          `Archive sync pushed ${mapped.totalRecords} institutional records.`
        );
        res.json({
          ok: true,
          mode: 'pushed',
          totalRecords: mapped.totalRecords,
          counts: pushedCounts,
          message: `Successfully backed up ${mapped.totalRecords} campus records to cloud archive.`,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Return structured JSON 404 for unknown /api/* endpoints before SPA fallback
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (!fs.existsSync(indexFile)) {
      recordServerLog(
        'error',
        'server.dist',
        'Production build output dist/index.html is missing. Run npm run build before starting.'
      );
    }

    // Long-term cache for Vite hashed assets
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
        fallthrough: true,
      })
    );

    // Serve remaining public/dist static files with safe cache control for HTML
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );

    // Never return HTML index.html for missing JS/CSS/font/image asset requests
    app.get('*', (req: Request, res: Response) => {
      if (
        req.path.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json)$/i.test(req.path)
      ) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }

      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(503).json({
          ok: false,
          error: 'Application build output unavailable. Please retry shortly.',
        });
      }
    });
  }

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const errorId = crypto.randomUUID().slice(0, 8);
    const msg = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack : undefined;
    recordServerLog('error', `express:${req.method}:${req.path}`, msg, stack);
    if (res.headersSent) return;
    res.status(500).json({
      ok: false,
      errorId,
      error: 'Internal server error',
    });
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    recordServerLog(
      'info',
      'server',
      `Server listening on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`
    );
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    recordServerLog('error', 'server.listen', `HTTP server error: ${err.message}`, err.stack);
    if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
      process.exit(1);
    }
  });

  const shutdown = (signal: string) => {
    recordServerLog('info', 'server.shutdown', `Received ${signal}; closing HTTP server cleanly.`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(0);
    }, 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  const stack = reason instanceof Error ? reason.stack : undefined;
  recordServerLog('error', 'process.unhandledRejection', msg, stack);
});

process.on('uncaughtException', (err) => {
  recordServerLog('error', 'process.uncaughtException', err.message, err.stack);
});

startServer().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error('Fatal server startup failure:', msg);
  process.exit(1);
});
