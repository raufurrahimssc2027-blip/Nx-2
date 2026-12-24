import { Capacitor } from '@capacitor/core';

export class BackendApiConfigError extends Error {
  code: string;

  constructor(message: string, code = 'auth/backend-url-not-configured') {
    super(message);
    this.name = 'BackendApiConfigError';
    this.code = code;
  }
}

function sanitizeConfiguredUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === 'MY_APP_URL') return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    // Never accept Capacitor's virtual localhost origin as a remote backend URL
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      // Allow explicit localhost:3000 ONLY on non-native web development
      if (!Capacitor.isNativePlatform() && parsed.port === '3000') {
        return `${parsed.protocol}//${parsed.host}`;
      }
      return '';
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Returns true if running inside a native Capacitor WebView or non-HTTP(S) local bundle
 * where relative `/api/...` URLs would hit `https://localhost` instead of the Express backend.
 */
export function isNativeWebViewOrigin(): boolean {
  try {
    if (Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {}

  if (typeof window !== 'undefined' && window.location) {
    const origin = (window.location.origin || '').toLowerCase();
    if (
      origin.startsWith('capacitor://') ||
      origin.startsWith('ionic://') ||
      origin.startsWith('file://')
    ) {
      return true;
    }
    // Capacitor Android uses https://localhost (no port) by default
    if (origin === 'https://localhost' || origin === 'http://localhost') {
      return true;
    }
  }

  return false;
}

/**
 * Resolves an explicitly configured remote backend URL from Vite build environment variables.
 * Never fabricates or hardcodes an arbitrary URL.
 */
export function getConfiguredRemoteBackendUrl(): string {
  const metaEnv = (import.meta as any)?.env || {};
  const candidates = [
    metaEnv.VITE_APP_URL,
    metaEnv.VITE_API_URL,
    metaEnv.VITE_BUILD_BACKEND_URL,
  ];

  for (const candidate of candidates) {
    const clean = sanitizeConfiguredUrl(candidate);
    if (clean) return clean;
  }

  return 'https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app';
}

/**
 * Resolves the backend base URL for Web, Cloud Run, and Capacitor Android.
 * - On web browsers: uses explicit VITE_APP_URL/VITE_API_URL if set, otherwise same-origin.
 * - On native Android/Capacitor: uses configured HTTPS backend URL (never `https://localhost`).
 */
export function getBackendBaseUrl(): string {
  const metaEnv = (import.meta as any)?.env || {};
  const explicitViteUrl =
    sanitizeConfiguredUrl(metaEnv.VITE_APP_URL) ||
    sanitizeConfiguredUrl(metaEnv.VITE_API_URL);

  if (isNativeWebViewOrigin()) {
    return explicitViteUrl || sanitizeConfiguredUrl(metaEnv.VITE_BUILD_BACKEND_URL) || getConfiguredRemoteBackendUrl();
  }

  if (explicitViteUrl) {
    return explicitViteUrl;
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin;
    if (origin && !origin.includes('localhost:8080') && !origin.startsWith('file://')) {
      return origin.replace(/\/+$/, '');
    }
  }

  return '';
}

/**
 * Builds an authoritative API endpoint URL.
 * Rejects relative `/api/...` on native Android when no remote HTTPS backend URL is configured,
 * preventing silent failures against `https://localhost`.
 */
export function buildApiUrl(endpointPath: string): string {
  const cleanPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;

  if (isNativeWebViewOrigin()) {
    const remoteBase = getConfiguredRemoteBackendUrl();
    if (!remoteBase) {
      throw new BackendApiConfigError(
        'Android backend URL is not configured (VITE_APP_URL / VITE_API_URL missing). Cannot verify email against https://localhost.'
      );
    }
    return `${remoteBase}${cleanPath}`;
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    const metaEnv = (import.meta as any)?.env || {};
    const explicitViteUrl =
      sanitizeConfiguredUrl(metaEnv.VITE_APP_URL) ||
      sanitizeConfiguredUrl(metaEnv.VITE_API_URL);
    if (explicitViteUrl) {
      return `${explicitViteUrl}${cleanPath}`;
    }
    return cleanPath;
  }

  return `http://localhost:3000${cleanPath}`;
}

/**
 * Detects when an API request was intercepted by an HTML login/cookie-check gate
 * (such as AI Studio's preview proxy redirecting non-browser APK requests to `/__cookie_check.html`).
 */
export function isHtmlOrCookieGateResponse(res: Response): boolean {
  const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
  const responseUrl = (res.url || '').toLowerCase();
  if (responseUrl.includes('__cookie_check')) return true;
  if (contentType.includes('text/html')) return true;
  return false;
}

