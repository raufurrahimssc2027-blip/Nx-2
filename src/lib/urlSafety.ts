/**
 * Strict client-side external & embed URL sanitizer to prevent javascript:/data:text/html
 * URI injection in window.open(), anchor tags, and iframe fallback sources.
 */

export function sanitizeExternalUrl(
  rawUrl: unknown,
  options: { allowDataDocumentOrImage?: boolean } = {}
): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return '';

  if (options.allowDataDocumentOrImage && /^data:/i.test(trimmed)) {
    const safeDataMatch = /^data:(?:application\/pdf|image\/(?:png|jpeg|jpg|webp|gif|bmp));base64,[A-Za-z0-9+/=]+$/i.test(
      trimmed
    );
    return safeDataMatch ? trimmed : '';
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function openSafeExternalUrl(rawUrl: unknown): boolean {
  const safeUrl = sanitizeExternalUrl(rawUrl);
  if (!safeUrl || typeof window === 'undefined') return false;
  window.open(safeUrl, '_blank', 'noopener,noreferrer');
  return true;
}
