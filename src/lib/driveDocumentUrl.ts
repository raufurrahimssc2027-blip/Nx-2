/**
 * Shared pure Google Drive / Docs / Slides / Sheet embed URL resolver.
 * Extracted cleanly from DocumentViewer so Course Slide Preview and Nexora E-Book
 * Reader share the exact same URL resolution logic with zero Firebase dependencies.
 */

import { sanitizeExternalUrl } from './urlSafety';

export type DocumentEmbedServiceType =
  | 'google_slides'
  | 'google_drive'
  | 'google_docs'
  | 'google_sheets'
  | 'other';

export interface ParsedDocumentEmbedUrl {
  embedUrl: string;
  isGoogleService: boolean;
  serviceType: DocumentEmbedServiceType;
  fileId?: string;
}

const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,120}$/;

/**
 * Parses Google Drive, Google Slides, Google Docs, and Google Sheets links
 * into their official, supported embed endpoints for direct in-frame presentation.
 */
export function parseDocumentEmbedUrl(
  rawUrl: string,
  explicitSourceType?: string
): ParsedDocumentEmbedUrl {
  if (!rawUrl) {
    return {
      embedUrl: '',
      isGoogleService: false,
      serviceType: 'other',
    };
  }

  const trimmed = rawUrl.trim();

  // Extract hash if present (e.g., #slide=id.p4 or #slide=id.g...)
  const hashMatch = trimmed.match(/(#slide=[a-zA-Z0-9_.-]+)/);
  const hash = hashMatch ? hashMatch[1] : '';

  // 1. Google Slides (Published to web)
  // Format: https://docs.google.com/presentation/d/e/PUBLISHED_ID/(pub|embed)
  const publishedMatch = trimmed.match(/docs\.google\.com\/presentation\/d\/e\/([a-zA-Z0-9_-]+)/);
  if (publishedMatch && publishedMatch[1]) {
    const pubId = publishedMatch[1];
    return {
      embedUrl: `https://docs.google.com/presentation/d/e/${pubId}/embed?start=false&loop=false&delayms=3000${hash}`,
      isGoogleService: true,
      serviceType: 'google_slides',
      fileId: pubId,
    };
  }

  // 2. Google Slides (Standard Presentation)
  // Format: https://docs.google.com/presentation/d/PRESENTATION_ID/(edit|view|preview|present|embed)
  const slidesMatch = trimmed.match(/docs\.google\.com\/presentation\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
  if (slidesMatch && slidesMatch[1]) {
    const slideId = slidesMatch[1];
    return {
      embedUrl: `https://docs.google.com/presentation/d/${slideId}/embed?start=false&loop=false&delayms=3000${hash}`,
      isGoogleService: true,
      serviceType: 'google_slides',
      fileId: slideId,
    };
  }

  // 3. Google Drive files (PDFs, presentations, docs, or sheets stored in Drive)
  if (
    trimmed.includes('drive.google.com') ||
    trimmed.includes('docs.google.com/file') ||
    trimmed.includes('drive.usercontent.google.com')
  ) {
    const driveFileMatch =
      trimmed.match(/\/file(?:\/u\/\d+)?\/d\/([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/\/open\?[^#]*[?&]id=([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/\/uc\?[^#]*[?&]id=([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);

    if (driveFileMatch && driveFileMatch[1]) {
      const fileId = driveFileMatch[1];
      return {
        embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
        isGoogleService: true,
        serviceType: 'google_drive',
        fileId,
      };
    }
  }

  // 4. Google Docs
  // Format: https://docs.google.com/document/d/DOC_ID/(edit|view|preview)
  const docMatch = trimmed.match(/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
  if (docMatch && docMatch[1]) {
    const docId = docMatch[1];
    return {
      embedUrl: `https://docs.google.com/document/d/${docId}/preview`,
      isGoogleService: true,
      serviceType: 'google_docs',
      fileId: docId,
    };
  }

  // 5. Google Sheets
  // Format: https://docs.google.com/spreadsheets/d/SHEET_ID/(edit|view|preview)
  const sheetMatch = trimmed.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch && sheetMatch[1]) {
    const sheetId = sheetMatch[1];
    return {
      embedUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/preview`,
      isGoogleService: true,
      serviceType: 'google_sheets',
      fileId: sheetId,
    };
  }

  // 6. Direct Drive File ID shortcut (only when caller supplies a bare ID)
  if (!trimmed.includes('/') && !trimmed.includes(':') && VALID_DRIVE_ID_RE.test(trimmed)) {
    return {
      embedUrl: `https://drive.google.com/file/d/${trimmed}/preview`,
      isGoogleService: true,
      serviceType: 'google_drive',
      fileId: trimmed,
    };
  }

  // Fallback if marked as Google Docs/Slides without matching URL regex
  let fallbackEmbed = trimmed;
  if (explicitSourceType === 'google_docs') {
    if (!fallbackEmbed.includes('/preview')) {
      fallbackEmbed = fallbackEmbed.replace(/\/edit.*$/, '/preview');
    }
  } else if (explicitSourceType === 'google_slides') {
    if (!fallbackEmbed.includes('/embed')) {
      fallbackEmbed = fallbackEmbed.replace(/\/edit.*$/, '/embed?start=false&loop=false&delayms=3000');
    }
  }

  const safeFallbackEmbed = sanitizeExternalUrl(fallbackEmbed, {
    allowDataDocumentOrImage: true,
  });

  const isGoogle =
    Boolean(safeFallbackEmbed) &&
    (trimmed.includes('google.com') ||
      explicitSourceType === 'google_slides' ||
      explicitSourceType === 'google_docs');

  return {
    embedUrl: safeFallbackEmbed,
    isGoogleService: isGoogle,
    serviceType: explicitSourceType === 'google_slides' ? 'google_slides' : 'other',
  };
}

/**
 * Resolves an E-Book's Google Drive / Docs / Slides URL into the exact same embed URL
 * format used by Slide Preview (`DocumentViewer`).
 */
export function resolveEbookSlideEmbed(params: {
  pdfSourceUrl?: string | null;
  drivePdfUrl?: string | null;
  pdfDriveFileId?: string | null;
}): ParsedDocumentEmbedUrl {
  const cleanSourceUrl = typeof params.pdfSourceUrl === 'string' ? params.pdfSourceUrl.trim() : '';
  const cleanFileId = typeof params.pdfDriveFileId === 'string' ? params.pdfDriveFileId.trim() : '';
  const cleanDrivePdfUrl = typeof params.drivePdfUrl === 'string' ? params.drivePdfUrl.trim() : '';

  if (cleanSourceUrl) {
    const parsedSource = parseDocumentEmbedUrl(cleanSourceUrl);
    if (parsedSource.embedUrl) {
      return parsedSource;
    }
  }
  if (cleanFileId && VALID_DRIVE_ID_RE.test(cleanFileId)) {
    return parseDocumentEmbedUrl(`https://drive.google.com/file/d/${cleanFileId}/view`);
  }
  if (cleanDrivePdfUrl) {
    return parseDocumentEmbedUrl(cleanDrivePdfUrl);
  }
  return {
    embedUrl: '',
    isGoogleService: false,
    serviceType: 'other',
  };
}
