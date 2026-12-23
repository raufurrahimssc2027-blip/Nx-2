import {
  initializeApp as initializeAdminApp,
  getApps as getAdminApps,
  getApp as getAdminAppInstance,
  cert,
  applicationDefault,
  type App as AdminApp,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, type Firestore as AdminFirestore } from 'firebase-admin/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export type AdminCredentialSource =
  | 'service_account_env'
  | 'application_default'
  | 'invalid_env'
  | 'uninitialized';

export interface ParsedServiceAccountResult {
  status: 'unset' | 'valid' | 'invalid_format' | 'wrong_project';
  serviceAccount: ServiceAccount | null;
  errorMessage: string | null;
  detectedProjectId: string | null;
}

let _adminApp: AdminApp | null = null;
let _adminInitError: string | null = null;
let _credentialSource: AdminCredentialSource = 'uninitialized';

function getExpectedProjectId(): string {
  return (firebaseConfig?.projectId || '').trim();
}

function hasPlaceholderFirebaseConfig(): boolean {
  const projectId = getExpectedProjectId();
  const dbId = (firebaseConfig?.firestoreDatabaseId || '').trim();
  return (
    !projectId ||
    projectId === 'remixed-project-id' ||
    dbId === 'remixed-firestore-database-id'
  );
}

function stripOuterQuotes(raw: string): string {
  if (raw.length >= 2) {
    const first = raw[0];
    const last = raw[raw.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return raw.slice(1, -1).trim();
    }
  }
  return raw;
}

function normalizePrivateKeyPem(key: string): string {
  return key.includes('\\n') ? key.replace(/\\n/g, '\n') : key;
}

function validateParsedCredentialObject(
  candidate: unknown,
  expectedProjectId: string
): ParsedServiceAccountResult {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return {
      status: 'invalid_format',
      serviceAccount: null,
      errorMessage: 'FIREBASE_SERVICE_ACCOUNT_KEY must decode to a JSON object.',
      detectedProjectId: null,
    };
  }

  const record = candidate as Record<string, unknown>;
  const rawType = typeof record.type === 'string' ? record.type.trim() : '';
  if (rawType && rawType !== 'service_account') {
    return {
      status: 'invalid_format',
      serviceAccount: null,
      errorMessage: 'FIREBASE_SERVICE_ACCOUNT_KEY must have type "service_account".',
      detectedProjectId: null,
    };
  }

  const projectId = typeof record.project_id === 'string' ? record.project_id.trim() : '';
  const clientEmail = typeof record.client_email === 'string' ? record.client_email.trim() : '';
  const rawPrivateKey = typeof record.private_key === 'string' ? record.private_key.trim() : '';

  if (!projectId || !clientEmail || !clientEmail.includes('@') || !rawPrivateKey) {
    return {
      status: 'invalid_format',
      serviceAccount: null,
      errorMessage:
        'FIREBASE_SERVICE_ACCOUNT_KEY is missing required fields (project_id, client_email, private_key).',
      detectedProjectId: projectId || null,
    };
  }

  const normalizedKey = normalizePrivateKeyPem(rawPrivateKey);
  if (!normalizedKey.includes('BEGIN ') || !normalizedKey.includes('PRIVATE KEY')) {
    return {
      status: 'invalid_format',
      serviceAccount: null,
      errorMessage: 'FIREBASE_SERVICE_ACCOUNT_KEY private_key is not a valid PEM private key.',
      detectedProjectId: projectId,
    };
  }

  if (expectedProjectId && projectId !== expectedProjectId) {
    return {
      status: 'wrong_project',
      serviceAccount: null,
      errorMessage: `FIREBASE_SERVICE_ACCOUNT_KEY project_id ("${projectId}") does not match expected project "${expectedProjectId}".`,
      detectedProjectId: projectId,
    };
  }

  return {
    status: 'valid',
    serviceAccount: {
      projectId,
      clientEmail,
      privateKey: normalizedKey,
    },
    errorMessage: null,
    detectedProjectId: projectId,
  };
}

/**
 * Pure parser and validator for raw JSON or Base64-encoded Firebase service account JSON.
 * Validates project_id against expectedProjectId and never logs secrets.
 */
export function parseAndValidateServiceAccount(
  rawInput: string | undefined,
  expectedProjectId = getExpectedProjectId()
): ParsedServiceAccountResult {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return {
      status: 'unset',
      serviceAccount: null,
      errorMessage: null,
      detectedProjectId: null,
    };
  }

  const tryParseJson = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore and attempt alternate decoding.
    }
    return null;
  };

  const unquoted = stripOuterQuotes(trimmed);
  const directObj = tryParseJson(unquoted);
  if (directObj) {
    return validateParsedCredentialObject(directObj, expectedProjectId);
  }

  // Try base64 decoding (supporting whitespace-wrapped base64)
  const compactBase64 = unquoted.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=_-]+$/.test(compactBase64)) {
    try {
      const standardBase64 = compactBase64.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(standardBase64, 'base64').toString('utf8').trim();
      const decodedObj = tryParseJson(decoded);
      if (decodedObj) {
        return validateParsedCredentialObject(decodedObj, expectedProjectId);
      }
    } catch {
      // Fall through to invalid_format error.
    }
  }

  return {
    status: 'invalid_format',
    serviceAccount: null,
    errorMessage: 'FIREBASE_SERVICE_ACCOUNT_KEY is neither valid JSON nor valid Base64 service account JSON.',
    detectedProjectId: null,
  };
}

export function parseServiceAccountFromEnv(): ServiceAccount | null {
  const result = parseAndValidateServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
  return result.status === 'valid' ? result.serviceAccount : null;
}

export function getAdminApp(): AdminApp | null {
  if (_adminApp) return _adminApp;

  if (hasPlaceholderFirebaseConfig()) {
    _adminInitError = 'Firebase config is missing a valid projectId.';
    _credentialSource = 'uninitialized';
    return null;
  }

  const expectedProjectId = getExpectedProjectId();
  const envCheck = parseAndValidateServiceAccount(
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY,
    expectedProjectId
  );

  // If FIREBASE_SERVICE_ACCOUNT_KEY is explicitly provided but invalid or for another project,
  // fail safely and never fall back silently to ADC or wrong-project credentials.
  if (envCheck.status === 'invalid_format' || envCheck.status === 'wrong_project') {
    _adminInitError = envCheck.errorMessage;
    _credentialSource = 'invalid_env';
    console.warn('[Server Admin] Credential validation failed:', _adminInitError);
    return null;
  }

  try {
    if (getAdminApps().length > 0) {
      _adminApp = getAdminAppInstance();
      _adminInitError = null;
      if (_credentialSource === 'uninitialized') {
        _credentialSource =
          envCheck.status === 'valid' ? 'service_account_env' : 'application_default';
      }
      return _adminApp;
    }

    if (envCheck.status === 'valid' && envCheck.serviceAccount) {
      _adminApp = initializeAdminApp({
        credential: cert(envCheck.serviceAccount),
        projectId: expectedProjectId,
      });
      _adminInitError = null;
      _credentialSource = 'service_account_env';
      return _adminApp;
    }

    _adminApp = initializeAdminApp({
      credential: applicationDefault(),
      projectId: expectedProjectId,
    });
    _adminInitError = null;
    _credentialSource = 'application_default';
    return _adminApp;
  } catch (err: any) {
    _adminInitError = err?.message || 'Firebase Admin SDK initialization failed.';
    _credentialSource = 'uninitialized';
    console.warn('[Server Admin] Initialization notice:', _adminInitError);
    return null;
  }
}

export function getAdminFirestorePrepared(): AdminFirestore | null {
  const adminApp = getAdminApp();
  if (!adminApp) return null;

  const customDbId =
    firebaseConfig.firestoreDatabaseId &&
    firebaseConfig.firestoreDatabaseId !== '(default)' &&
    firebaseConfig.firestoreDatabaseId.trim().length > 0
      ? firebaseConfig.firestoreDatabaseId.trim()
      : undefined;

  return customDbId ? getAdminFirestore(adminApp, customDbId) : getAdminFirestore(adminApp);
}

export interface FirebaseAdminReadiness {
  projectId: string;
  expectedProjectId: string;
  databaseId: string;
  initialized: boolean;
  hasServiceAccountEnv: boolean;
  credentialSource: AdminCredentialSource;
  errorMessage: string | null;
}

export function getFirebaseAdminReadiness(): FirebaseAdminReadiness {
  const app = getAdminApp();
  const envCheck = parseAndValidateServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
  const databaseId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId.trim().length > 0
      ? firebaseConfig.firestoreDatabaseId.trim()
      : '(default)';

  return {
    projectId: getExpectedProjectId() || 'unknown',
    expectedProjectId: getExpectedProjectId() || 'unknown',
    databaseId,
    initialized: app !== null,
    hasServiceAccountEnv: envCheck.status === 'valid',
    credentialSource: _credentialSource,
    errorMessage: app ? null : _adminInitError,
  };
}
