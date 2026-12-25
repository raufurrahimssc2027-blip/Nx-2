import type { NextFunction, Request, Response } from 'express';

const EXPLICIT_TRUSTED_ORIGINS = new Set<string>([
  // Production / Shared / Dev Cloud Run & Custom Web Origins
  'https://ais-dev-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app',
  'https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app',
  'https://nexora.education',
  'https://www.nexora.education',
  'https://nexoraeducation.com',
  'https://www.nexoraeducation.com',
  // Firebase Hosting defaults for nexora-2023
  'https://nexora-2023.web.app',
  'https://nexora-2023.firebaseapp.com',
  // Capacitor Native WebView Origins
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  // Local Development Origins
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const PROJECT_CLOUD_RUN_ORIGIN_RE =
  /^https:\/\/ais-(?:dev|pre)-[a-z0-9-]+-549050827655\.us-west1\.run\.app$/;

const NEXORA_SUBDOMAIN_ORIGIN_RE =
  /^https:\/\/(?:[a-z0-9-]+\.)?nexora(?:\.education|education\.com)$/;

function normalizeOrigin(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === 'capacitor://localhost' || trimmed === 'ionic://localhost') {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' &&
      parsed.protocol !== 'http:' &&
      parsed.protocol !== 'capacitor:' &&
      parsed.protocol !== 'ionic:'
    ) {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function getEnvConfiguredOrigins(): Set<string> {
  const result = new Set<string>();
  const rawValues = [
    process.env.APP_URL,
    process.env.VITE_APP_URL,
    process.env.VITE_API_URL,
    ...(process.env.ALLOWED_CORS_ORIGINS || '').split(','),
  ];

  for (const raw of rawValues) {
    const normalized = normalizeOrigin(raw);
    if (normalized) {
      result.add(normalized);
    }
  }
  return result;
}

export function resolveAllowedCorsOrigin(originHeader: unknown): string | null {
  const normalized = normalizeOrigin(originHeader);
  if (!normalized) return null;

  if (EXPLICIT_TRUSTED_ORIGINS.has(normalized)) {
    return normalized;
  }

  if (PROJECT_CLOUD_RUN_ORIGIN_RE.test(normalized) || NEXORA_SUBDOMAIN_ORIGIN_RE.test(normalized)) {
    return normalized;
  }

  const envOrigins = getEnvConfiguredOrigins();
  if (envOrigins.has(normalized)) {
    return normalized;
  }

  return null;
}

const ALLOWED_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_CORS_HEADERS =
  'Content-Type, Authorization, X-Firebase-AppCheck, X-Admin-Panel-Token, X-Google-Drive-Token, X-Chunk-Start, X-File-Size, X-File-Name, X-File-Mime, X-Nexora-Platform, X-Nexora-Version-Code, X-Nexora-Version-Name';

export function createCorsMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const rawOrigin = req.header('origin');
    res.setHeader('Vary', 'Origin');

    if (rawOrigin) {
      const allowedOrigin = resolveAllowedCorsOrigin(rawOrigin);
      if (!allowedOrigin) {
        if (req.method === 'OPTIONS') {
          return res.status(403).json({ ok: false, error: 'Origin not allowed by CORS policy.' });
        }
        return next();
      }

      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', ALLOWED_CORS_METHODS);
      res.setHeader('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS);
    }

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  };
}
