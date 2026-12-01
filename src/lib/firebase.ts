import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  onIdTokenChanged,
  setPersistence,
  signInWithPopup,
} from 'firebase/auth';
import {
  CACHE_SIZE_UNLIMITED,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { AppLogger } from './logger';

export const ADMIN_EMAIL = '9980893412@aiet.org.in';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
];

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);

// Default to Chrome-style browser-local persistence so sessions survive tab close & browser restarts
export const authPersistenceReady: Promise<void> =
  typeof window !== 'undefined'
    ? setPersistence(auth, browserLocalPersistence).catch((err) => {
        AppLogger.warn(
          'firebase.persistence',
          `Auth browserLocalPersistence init fallback: ${err instanceof Error ? err.message : String(err)}`
        );
      })
    : Promise.resolve();

export async function configureAuthPersistence(rememberAccount: boolean): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await setPersistence(
      auth,
      rememberAccount ? browserLocalPersistence : browserSessionPersistence
    );
  } catch (err) {
    AppLogger.warn(
      'firebase.persistence',
      `Could not set auth persistence: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// Optional Firebase App Check when reCAPTCHA v3 site key is configured in config or env
const configuredRecaptchaSiteKey =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_RECAPTCHA_SITE_KEY?.trim() ||
  String((firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey || '').trim();

if (typeof window !== 'undefined' && configuredRecaptchaSiteKey) {
  try {
    initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaV3Provider(configuredRecaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    AppLogger.info('firebase.appCheck', 'Firebase App Check initialized.');
  } catch (err) {
    AppLogger.warn(
      'firebase.appCheck',
      err instanceof Error ? err.message : 'App Check initialization skipped'
    );
  }
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const gmailGoogleProvider = new GoogleAuthProvider();
gmailGoogleProvider.setCustomParameters({ prompt: 'select_account' });
WORKSPACE_SCOPES.forEach((scope) => gmailGoogleProvider.addScope(scope));

// Strictly in-memory OAuth access token cache (never persisted to localStorage/sessionStorage)
let cachedGmailAccessToken: string | null = null;

export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function setGmailAccessToken(token: string | null): void {
  cachedGmailAccessToken = token || null;
}

function isRevokedAuthError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code || '';
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    code === 'auth/user-token-expired' ||
    code === 'auth/user-disabled' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/user-not-found' ||
    msg.includes('user-token-expired') ||
    msg.includes('user-disabled')
  );
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  try {
    if (!auth.currentUser) return null;
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function refreshIdTokenIfNeeded(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const result = await user.getIdTokenResult();
    const expMs = new Date(result.expirationTime).getTime();
    const msRemaining = expMs - Date.now();
    // Proactively refresh if fewer than 5 minutes remain or already expired
    if (!Number.isFinite(msRemaining) || msRemaining < 5 * 60 * 1000) {
      return await user.getIdToken(true);
    }
    return result.token;
  } catch (err) {
    if (isRevokedAuthError(err)) {
      throw err;
    }
    return await getFirebaseIdToken(true);
  }
}

/**
 * Monitors Firebase ID tokens continuously and refreshes ahead of expiry,
 * plus refreshes upon browser tab visibility resume or network recovery.
 */
export function subscribeIdTokenLifecycle(onExpired?: (reason?: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let refreshTimer: number | null = null;
  let disposed = false;

  const verifyOrRefreshNow = async () => {
    if (disposed || !auth.currentUser) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const token = await refreshIdTokenIfNeeded();
      if (!token && auth.currentUser && navigator.onLine) {
        onExpired?.('Your Google session expired or was revoked. Please sign in again.');
      }
    } catch (err) {
      if (isRevokedAuthError(err)) {
        onExpired?.('Your Google session was revoked or disabled. Please reauthenticate with Google.');
      }
    }
  };

  const scheduleRefresh = async () => {
    if (refreshTimer !== null) {
      window.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    const user = auth.currentUser;
    if (!user || disposed) return;
    try {
      const tokenRes = await user.getIdTokenResult();
      const expMs = new Date(tokenRes.expirationTime).getTime();
      const msUntilExpiry = expMs - Date.now();
      if (Number.isFinite(msUntilExpiry) && msUntilExpiry < 5 * 60 * 1000) {
        await verifyOrRefreshNow();
        return;
      }
      const targetWaitMs = Math.max(15_000, msUntilExpiry - 5 * 60 * 1000);
      refreshTimer = window.setTimeout(() => {
        void verifyOrRefreshNow();
      }, targetWaitMs);
    } catch (err) {
      if (isRevokedAuthError(err)) {
        onExpired?.('Your Google session could not be refreshed. Please sign in again.');
      }
    }
  };

  const unsubToken = onIdTokenChanged(auth, (user) => {
    if (user) {
      void scheduleRefresh();
    } else if (refreshTimer !== null) {
      window.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  });

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && auth.currentUser) {
      void verifyOrRefreshNow();
    }
  };
  const onOnline = () => {
    if (auth.currentUser) {
      void verifyOrRefreshNow();
    }
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);

  if (auth.currentUser) {
    void scheduleRefresh();
  }

  return () => {
    disposed = true;
    unsubToken();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('online', onOnline);
    if (refreshTimer !== null) window.clearTimeout(refreshTimer);
  };
}

/**
 * Authenticated fetch wrapper for AURIXA APIs: attaches fresh Firebase ID token
 * (`X-Firebase-Token`), plus retries once with a force-refreshed token on HTTP 401.
 */
export async function authenticatedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  const token = await refreshIdTokenIfNeeded();
  const buildHeaders = (tk: string | null) => {
    const headers = new Headers(init.headers || {});
    Object.entries(extraHeaders).forEach(([k, v]) => {
      if (v) headers.set(k, v);
    });
    if (tk) {
      headers.set('X-Firebase-Token', tk);
    }
    return headers;
  };

  let resp = await fetch(input, {
    credentials: 'include',
    ...init,
    headers: buildHeaders(token),
  });

  if (resp.status === 401 && auth.currentUser) {
    const freshToken = await getFirebaseIdToken(true);
    if (freshToken) {
      resp = await fetch(input, {
        credentials: 'include',
        ...init,
        headers: buildHeaders(freshToken),
      });
    }
  }
  return resp;
}

export async function authorizeGmailAccess(): Promise<string> {
  const result = await signInWithPopup(auth, gmailGoogleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Google sign-in did not return a Gmail send access token.');
  }
  cachedGmailAccessToken = credential.accessToken;
  return cachedGmailAccessToken;
}

export let offlinePersistenceEnabled = false;

const firestoreDatabaseId = (
  firebaseConfig as { firestoreDatabaseId?: string }
).firestoreDatabaseId;

function initFirestoreWithPersistence(): Firestore {
  // experimentalAutoDetectLongPolling prevents HTTP/2 WebChannel stalls behind Cloud Run / AI Studio proxies
  const settings = {
    experimentalAutoDetectLongPolling: true,
    localCache: persistentLocalCache({
      cacheSizeBytes: CACHE_SIZE_UNLIMITED,
      tabManager: persistentMultipleTabManager(),
    }),
  };

  if (typeof window !== 'undefined') {
    try {
      const instance = firestoreDatabaseId
        ? initializeFirestore(firebaseApp, settings, firestoreDatabaseId)
        : initializeFirestore(firebaseApp, settings);
      offlinePersistenceEnabled = true;
      AppLogger.info(
        'firebase.persistence',
        'AURIXA Firestore IndexedDB persistence & auto long-polling initialized.'
      );
      return instance;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      AppLogger.warn(
        'firebase.persistence',
        `IndexedDB offline persistence unavailable; using memory cache fallback: ${message}`,
        { stack: error instanceof Error ? error.stack : undefined }
      );
    }
  }
  return firestoreDatabaseId
    ? getFirestore(firebaseApp, firestoreDatabaseId)
    : getFirestore(firebaseApp);
}

export const db = initFirestoreWithPersistence();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorSerialized(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  return JSON.stringify(errInfo);
}

export function logFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const serialized = buildFirestoreErrorSerialized(error, operationType, path);
  AppLogger.warn('firestore.listener', serialized, {
    operationType,
    path,
    stack: error instanceof Error ? error.stack : undefined,
  });
  return serialized;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const serialized = buildFirestoreErrorSerialized(error, operationType, path);
  AppLogger.error('firestore', serialized, error instanceof Error ? error.stack : undefined, {
    operationType,
    path,
    skipRemote: path === 'errorLogs',
  });
  throw new Error(serialized);
}

export async function testConnection(): Promise<{ ok: boolean; offline: boolean; message: string }> {
  const maxAttempts = 2;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      AppLogger.info('firebase.testConnection', 'AURIXA cloud database connection verified.');
      return {
        ok: true,
        offline: false,
        message: 'Live Campus Portal',
      };
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const isTransientOffline =
        message.includes('the client is offline') ||
        message.includes('unavailable') ||
        message.includes('network-request-failed');
      if (!isTransientOffline) {
        // Permission-denied on non-existent test/connection doc proves Firestore server WAS reached!
        AppLogger.info('firebase.testConnection', `AURIXA Firestore reachable (${message})`);
        return {
          ok: true,
          offline: false,
          message: 'Live Campus Portal',
        };
      }
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 650 * attempt));
      }
    }
  }

  const hasValidConfig = Boolean(firebaseConfig?.projectId && firebaseConfig?.apiKey);
  if (!hasValidConfig) {
    AppLogger.error('firebase.config', 'Missing Firebase projectId or apiKey in configuration.');
  }
  AppLogger.warn(
    'firebase.testConnection',
    'Cloud database unreachable after retry; offline cache / local session mode active.',
    {
      operationType: OperationType.GET,
      path: 'test/connection',
      stack: lastError instanceof Error ? lastError.stack : undefined,
    }
  );
  return {
    ok: false,
    offline: true,
    message: 'Local Session Mode',
  };
}
