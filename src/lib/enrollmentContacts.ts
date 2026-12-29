import { doc, onSnapshot, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { EnrollmentContactSettings } from '../types';

export const DEFAULT_ENROLLMENT_CONTACTS: EnrollmentContactSettings = {
  telegramUsername: 'RaufurRahim',
  telegramDisplayName: '@RaufurRahim',
  whatsappNumber: '+8801306556832',
  whatsappDisplayName: 'Nexora Education',
  appDownloadDriveUrl: 'https://drive.google.com/file/d/1soeNzRHWTfd571O67LfQPO43B9y3smP4/view?usp=drivesdk',
};

/**
 * Extracts a Google Drive file ID from common share/download URLs.
 */
export function extractAppDownloadDriveFileId(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'drive.usercontent.google.com') {
      return null;
    }

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam.trim())) {
      return idParam.trim();
    }

    const pathMatch =
      parsed.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{10,120})/) ||
      parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,120})/);
    if (pathMatch && pathMatch[1]) {
      return pathMatch[1];
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Validates an Android APK Google Drive share/download link for web homepage download button.
 */
export function validateAppDownloadDriveUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  fileId: string | null;
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: '',
      fileId: null,
      error: 'অনুগ্রহ করে Google Drive APK লিংক দিন।',
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return {
        valid: false,
        normalizedUrl: '',
        fileId: null,
        error: 'নিরাপত্তার জন্য লিংকটি অবশ্যই https:// দিয়ে শুরু হতে হবে।',
      };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'drive.usercontent.google.com') {
      return {
        valid: false,
        normalizedUrl: '',
        fileId: null,
        error: 'শুধুমাত্র সঠিক Google Drive লিংক (drive.google.com) গ্রহণযোগ্য।',
      };
    }
    if (parsed.pathname.includes('/drive/folders/')) {
      return {
        valid: false,
        normalizedUrl: '',
        fileId: null,
        error: 'ফোল্ডার লিংক নয়, APK ফাইলের শেয়ার লিংক দিন (যেমন: /file/d/FILE_ID/view)।',
      };
    }
    const fileId = extractAppDownloadDriveFileId(trimmed);
    if (!fileId) {
      return {
        valid: false,
        normalizedUrl: '',
        fileId: null,
        error: 'সঠিক Google Drive ফাইল লিংক দিন (যেমন: https://drive.google.com/file/d/FILE_ID/view?usp=sharing)।',
      };
    }
    return {
      valid: true,
      normalizedUrl: trimmed,
      fileId,
    };
  } catch {
    return {
      valid: false,
      normalizedUrl: '',
      fileId: null,
      error: 'ভুল URL ফরম্যাট। অনুগ্রহ করে একটি বৈধ Google Drive লিংক পেস্ট করুন।',
    };
  }
}

/**
 * Strips leading '@' and whitespace from a handle
 */
export function cleanHandle(handle: string): string {
  if (!handle) return '';
  return handle.trim().replace(/^@+/, '');
}

/**
 * Strips non-digit characters to format a phone number for wa.me links.
 * E.g., "+8801306556832" or "+880 1306-556832" -> "8801306556832"
 */
export function cleanPhoneNumber(phone: string): string {
  if (!phone) return '';
  return phone.replace(/[^\d]/g, '');
}

/**
 * Builds a direct Telegram messaging URL with pre-filled message
 */
export function buildTelegramLink(username: string, message: string): string {
  const clean = cleanHandle(username) || DEFAULT_ENROLLMENT_CONTACTS.telegramUsername;
  const encoded = encodeURIComponent(message);
  return `https://t.me/${clean}?text=${encoded}`;
}

/**
 * Builds a direct WhatsApp messaging URL with pre-filled message
 * Formats the destination phone number as pure digits for wa.me.
 * Defaults to the configured phone number (+8801306556832).
 */
export function buildWhatsAppLink(target: string, message: string): string {
  const digitsOnly = cleanPhoneNumber(target) || cleanPhoneNumber(DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber);
  const encoded = encodeURIComponent(message);
  return `https://wa.me/${digitsOnly}?text=${encoded}`;
}

/**
 * Subscribes to real-time enrollment contact & web app download settings from Firestore
 * (Single shared document settings/enrollmentContact — zero extra reads or listeners)
 */
export function subscribeEnrollmentContactSettings(
  onChange: (settings: EnrollmentContactSettings) => void
): () => void {
  try {
    const docRef = doc(db, 'settings', 'enrollmentContact');
    return onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const rawDriveUrl = typeof data.appDownloadDriveUrl === 'string' ? data.appDownloadDriveUrl.trim() : '';
          const resolvedDriveUrl =
            rawDriveUrl || (data.appDownloadCleared === true ? '' : DEFAULT_ENROLLMENT_CONTACTS.appDownloadDriveUrl || '');
          onChange({
            id: snap.id,
            telegramUsername: data.telegramUsername || DEFAULT_ENROLLMENT_CONTACTS.telegramUsername,
            telegramDisplayName: data.telegramDisplayName || DEFAULT_ENROLLMENT_CONTACTS.telegramDisplayName,
            whatsappNumber: data.whatsappNumber || DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber,
            whatsappDisplayName: data.whatsappDisplayName || DEFAULT_ENROLLMENT_CONTACTS.whatsappDisplayName,
            appDownloadDriveUrl: resolvedDriveUrl,
            appDownloadUpdatedAt: typeof data.appDownloadUpdatedAt === 'string' ? data.appDownloadUpdatedAt : undefined,
            appDownloadUpdatedBy: typeof data.appDownloadUpdatedBy === 'string' ? data.appDownloadUpdatedBy : undefined,
            updatedAt: data.updatedAt,
            updatedBy: data.updatedBy,
          });
        } else {
          onChange(DEFAULT_ENROLLMENT_CONTACTS);
        }
      },
      (error) => {
        console.warn('[EnrollmentContacts] Listener notice (using default fallback):', error);
        onChange(DEFAULT_ENROLLMENT_CONTACTS);
      }
    );
  } catch (err) {
    console.warn('[EnrollmentContacts] Init notice:', err);
    onChange(DEFAULT_ENROLLMENT_CONTACTS);
    return () => {};
  }
}

/**
 * Saves updated enrollment contact handles to Firestore
 */
export async function saveEnrollmentContactSettings(
  settings: {
    telegramUsername?: string;
    telegramDisplayName?: string;
    whatsappNumber?: string;
    whatsappDisplayName?: string;
  },
  adminEmail?: string
): Promise<boolean> {
  const cleanTelegram = cleanHandle(settings.telegramUsername || '') || DEFAULT_ENROLLMENT_CONTACTS.telegramUsername;
  const telegramDisplayName = (settings.telegramDisplayName || '').trim() || DEFAULT_ENROLLMENT_CONTACTS.telegramDisplayName;
  const rawWhatsApp = (settings.whatsappNumber || '').trim() || DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber;
  const whatsappDisplayName = (settings.whatsappDisplayName || '').trim() || DEFAULT_ENROLLMENT_CONTACTS.whatsappDisplayName;

  const docRef = doc(db, 'settings', 'enrollmentContact');
  await setDoc(
    docRef,
    {
      telegramUsername: cleanTelegram,
      telegramDisplayName,
      whatsappNumber: rawWhatsApp,
      whatsappDisplayName,
      updatedAt: new Date().toISOString(),
      updatedBy: adminEmail || 'Admin',
      serverTimestamp: serverTimestamp(),
    },
    { merge: true }
  );

  return true;
}

/**
 * Saves only the web-only Android APK Google Drive download link in settings/enrollmentContact.
 * Pass empty string to clear the link and hide the download button on web.
 */
export async function saveAppDownloadDriveUrl(
  driveUrl: string,
  adminEmail?: string
): Promise<boolean> {
  const trimmed = (driveUrl || '').trim();
  if (trimmed) {
    const check = validateAppDownloadDriveUrl(trimmed);
    if (!check.valid) {
      throw new Error(check.error || 'ভুল Google Drive লিংক।');
    }
  }

  const docRef = doc(db, 'settings', 'enrollmentContact');
  await setDoc(
    docRef,
    {
      appDownloadDriveUrl: trimmed,
      appDownloadCleared: trimmed.length === 0,
      appDownloadUpdatedAt: new Date().toISOString(),
      appDownloadUpdatedBy: adminEmail || 'Admin',
      serverTimestamp: serverTimestamp(),
    },
    { merge: true }
  );

  return true;
}
