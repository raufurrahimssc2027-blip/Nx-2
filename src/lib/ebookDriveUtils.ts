/**
 * Shared pure utilities for parsing, validating, and normalizing Google Drive
 * links used by the Nexora E-Book System (client + server safe, zero secrets).
 */

import type { EbookDriveValidationResult } from '../types/ebook';

export const EBOOK_DRIVE_FILE_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;

export const ALLOWED_EBOOK_DRIVE_HOSTS = new Set([
  'drive.google.com',
  'docs.google.com',
  'drive.usercontent.google.com',
  'lh3.googleusercontent.com',
]);

export interface ParsedEbookDriveLink {
  valid: boolean;
  fileId: string | null;
  normalizedShareUrl: string;
  thumbnailPreviewUrl: string;
  pdfPreviewUrl?: string;
  pdfDownloadUrl?: string;
  error?: string;
  errorCode?: 'INVALID_URL' | 'UNSUPPORTED_HOST';
}

export function isAllowedEbookDriveHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (ALLOWED_EBOOK_DRIVE_HOSTS.has(lower)) return true;
  if (lower.endsWith('.googleusercontent.com')) return true;
  return false;
}

export function isValidEbookDriveFileId(fileId: unknown): fileId is string {
  return typeof fileId === 'string' && EBOOK_DRIVE_FILE_ID_REGEX.test(fileId.trim());
}

/**
 * Extracts a validated Google Drive File ID strictly from HTTPS Google Drive
 * share/file/thumbnail/open/uc links (blocks arbitrary hosts and non-HTTPS schemes).
 */
export function parseEbookDriveLink(rawInput: string | null | undefined): ParsedEbookDriveLink {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!trimmed) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      thumbnailPreviewUrl: '',
      error: 'Google Drive link is required.',
      errorCode: 'INVALID_URL',
    };
  }

  // Support direct Google Drive File IDs (e.g. 1AbCdEfGhIjKlMnOpQrStUvWxYz123456)
  if (!trimmed.includes('/') && !trimmed.includes(':') && isValidEbookDriveFileId(trimmed)) {
    return {
      valid: true,
      fileId: trimmed,
      normalizedShareUrl: `https://drive.google.com/file/d/${trimmed}/view`,
      thumbnailPreviewUrl: buildEbookDriveThumbnailUrl(trimmed, 800),
      pdfPreviewUrl: buildEbookDrivePdfPreviewUrl(trimmed),
      pdfDownloadUrl: buildEbookDrivePdfDownloadUrl(trimmed),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      thumbnailPreviewUrl: '',
      error: 'Invalid URL or Drive File ID. Paste a full https://drive.google.com/... share link or a valid File ID.',
      errorCode: 'INVALID_URL',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      thumbnailPreviewUrl: '',
      error: 'Only HTTPS Google Drive links are allowed.',
      errorCode: 'INVALID_URL',
    };
  }

  if (!isAllowedEbookDriveHost(parsed.hostname)) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      thumbnailPreviewUrl: '',
      error: `Unsupported host "${parsed.hostname}". Please use a Google Drive link (drive.google.com).`,
      errorCode: 'UNSUPPORTED_HOST',
    };
  }

  // Reject folder links explicitly so admins get a clear actionable error
  if (/\/folders\//i.test(parsed.pathname)) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      thumbnailPreviewUrl: '',
      error: 'Google Drive folder links are not supported. Please provide a direct file share link.',
      errorCode: 'INVALID_URL',
    };
  }

  let fileId: string | null = null;

  // 1. Standard /file/(u/\d+/)?d/FILE_ID or /d/FILE_ID
  const pathDMatch =
    parsed.pathname.match(/\/file(?:\/u\/\d+)?\/d\/([a-zA-Z0-9_-]{10,120})(?:\/|$)/i) ||
    parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,120})(?:\/|$)/i);
  if (pathDMatch?.[1] && isValidEbookDriveFileId(pathDMatch[1])) {
    fileId = pathDMatch[1].trim();
  }

  // 2. Query parameter ?id=FILE_ID (open?id=..., uc?id=..., thumbnail?id=...)
  if (!fileId) {
    const idParam = parsed.searchParams.get('id');
    if (idParam && isValidEbookDriveFileId(idParam)) {
      fileId = idParam.trim();
    }
  }

  if (!fileId) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      thumbnailPreviewUrl: '',
      error:
        'Could not extract a valid Google Drive File ID. Expected format: https://drive.google.com/file/d/FILE_ID/view',
      errorCode: 'INVALID_URL',
    };
  }

  return {
    valid: true,
    fileId,
    normalizedShareUrl: `https://drive.google.com/file/d/${fileId}/view`,
    thumbnailPreviewUrl: buildEbookDriveThumbnailUrl(fileId, 800),
    pdfPreviewUrl: buildEbookDrivePdfPreviewUrl(fileId),
    pdfDownloadUrl: buildEbookDrivePdfDownloadUrl(fileId),
  };
}

/**
 * Returns Google's public embed/preview URL for a Drive-hosted PDF shared as "Anyone with the link — Viewer".
 */
export function buildEbookDrivePdfPreviewUrl(fileId: string): string {
  const safeId = fileId.trim();
  if (!isValidEbookDriveFileId(safeId)) return '';
  return `https://drive.google.com/file/d/${encodeURIComponent(safeId)}/preview`;
}

/**
 * Returns Google's minimal embed URL (?rm=minimal) for seamless rendering inside Nexora's
 * own book reader frame when raw PDF bytes cannot be streamed (e.g. download-disabled files).
 */
export function buildEbookDriveSeamlessEmbedUrl(fileId: string): string {
  const safeId = fileId.trim();
  if (!isValidEbookDriveFileId(safeId)) return '';
  return `https://drive.google.com/file/d/${encodeURIComponent(safeId)}/preview?rm=minimal`;
}

/**
 * Returns Google's public direct-download streaming URL for a Drive-hosted PDF shared as "Anyone with the link — Viewer".
 */
export function buildEbookDrivePdfDownloadUrl(fileId: string): string {
  const safeId = fileId.trim();
  if (!isValidEbookDriveFileId(safeId)) return '';
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(safeId)}&export=download&confirm=t`;
}

/**
 * Returns Google's fast public thumbnail CDN URL for previewing Drive-hosted cover images.
 */
export function buildEbookDriveThumbnailUrl(fileId: string, width = 800): string {
  const safeId = fileId.trim();
  if (!isValidEbookDriveFileId(safeId)) return '';
  const safeWidth = Math.max(120, Math.min(2000, Math.floor(Number(width) || 800)));
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(safeId)}&sz=w${safeWidth}`;
}

/**
 * Determines whether an e-book may be published based on backend verification results.
 * Blocks publishing if either thumbnail or PDF verification failed.
 */
export function canPublishWithDriveVerification(params: {
  thumbnailVerified: boolean;
  pdfVerified: boolean;
  thumbnailDriveFileId: string;
  pdfDriveFileId: string;
  validation?: EbookDriveValidationResult | null;
}): { allowed: boolean; reason?: string } {
  if (!isValidEbookDriveFileId(params.thumbnailDriveFileId)) {
    return {
      allowed: false,
      reason: 'A valid Google Drive Thumbnail File ID is required before publishing.',
    };
  }
  if (!isValidEbookDriveFileId(params.pdfDriveFileId)) {
    return {
      allowed: false,
      reason: 'A valid Google Drive PDF File ID is required before publishing.',
    };
  }
  if (params.validation && !params.validation.canPublish) {
    return {
      allowed: false,
      reason:
        params.validation.pdf?.error ||
        params.validation.thumbnail?.error ||
        'Both thumbnail and PDF files must pass backend verification before publishing.',
    };
  }
  if (!params.thumbnailVerified) {
    return {
      allowed: false,
      reason: 'Please verify that the Google Drive cover image is publicly accessible (Anyone with the link — Viewer) before publishing.',
    };
  }
  if (!params.pdfVerified) {
    return {
      allowed: false,
      reason: 'Please verify that the Google Drive PDF is publicly accessible (Anyone with the link — Viewer) before publishing.',
    };
  }
  return { allowed: true };
}

/**
 * Builds deterministic Firestore document IDs for E-Book student records.
 */
export function buildUserBookId(userId: string, ebookId: string): string {
  return `ub_${userId.trim()}_${ebookId.trim()}`;
}

export function buildEbookReadingProgressId(userId: string, ebookId: string): string {
  return `erp_${userId.trim()}_${ebookId.trim()}`;
}

export function formatBytesReadable(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatEbookPrice(price: number, accessType: 'free' | 'paid', currency = 'BDT'): string {
  if (accessType === 'free' || !Number.isFinite(price) || price <= 0) {
    return 'Free';
  }
  const symbol = currency === 'BDT' ? '৳' : `${currency} `;
  return `${symbol}${Math.round(price).toLocaleString('en-US')}`;
}
