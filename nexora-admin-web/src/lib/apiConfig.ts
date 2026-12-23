function sanitizeConfiguredUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === 'MY_APP_URL') return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';

  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function buildApiUrl(endpointPath: string): string {
  const cleanPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const metaEnv = (import.meta as any)?.env || {};
  const explicitViteUrl =
    sanitizeConfiguredUrl(metaEnv.VITE_APP_URL) ||
    sanitizeConfiguredUrl(metaEnv.VITE_API_URL) ||
    sanitizeConfiguredUrl(metaEnv.VITE_BUILD_BACKEND_URL) ||
    'https://ais-dev-72nuskbx66ezde5puma4md-549050827655.us-west1.run.app';

  if (explicitViteUrl) {
    return `${explicitViteUrl}${cleanPath}`;
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return cleanPath;
  }

  return `https://ais-dev-72nuskbx66ezde5puma4md-549050827655.us-west1.run.app${cleanPath}`;
}
