import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  updateProfile,
  verifyBeforeUpdateEmail,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import {
  auth,
  confirmFirestoreWrite,
  db,
  formatFirestoreErrorMessage,
  storage,
} from './firebase';
import type { Language, UserProfile } from '../types';

export const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB (matches storage.rules)
export const MAX_RAW_PICKER_IMAGE_BYTES = 20 * 1024 * 1024; // Safety upper bound before resize

export const PROFILE_FIELD_LIMITS = {
  fullName: 120,
  displayName: 120,
  phoneNumber: 30,
  institution: 160,
  academicLevel: 80,
  bio: 500,
} as const;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const EXTENSION_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

export interface ProfileFormInput {
  fullName: string;
  displayName: string;
  phoneNumber: string;
  institution: string;
  academicLevel: string;
  bio: string;
}

export interface ProfileValidationResult {
  valid: boolean;
  errors: Partial<Record<keyof ProfileFormInput, string>>;
  sanitized: ProfileFormInput;
}

export type PhotoMutationAction =
  | { type: 'keep' }
  | { type: 'upload'; file: File }
  | { type: 'remove' };

export interface SaveStudentProfileResult {
  updatedFields: Partial<UserProfile>;
  photoURL: string;
  avatarStoragePath: string;
}

/**
 * Resolves a valid MIME content type for files picked from Desktop or Android gallery/WebView.
 */
export function resolveImageContentType(file: Pick<File, 'type' | 'name'>): string | null {
  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_IMAGE_MIME_TYPES.has(rawType)) return rawType;

  const fileName = (file.name || '').trim().toLowerCase();
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx + 1);
    if (EXTENSION_TO_MIME[ext]) {
      return EXTENSION_TO_MIME[ext];
    }
  }

  // Some Android gallery pickers provide content:// URIs without an extension or MIME type
  if (!rawType && !fileName) {
    return null;
  }
  return null;
}

export function validateProfileImageFile(
  file: Pick<File, 'type' | 'name' | 'size'>,
  language: Language = 'bn'
): { valid: boolean; contentType?: string; error?: string } {
  if (!file) {
    return {
      valid: false,
      error: language === 'bn' ? 'কোনো ছবি নির্বাচন করা হয়নি।' : 'No image file selected.',
    };
  }

  const resolvedMime = resolveImageContentType(file);
  if (!resolvedMime) {
    return {
      valid: false,
      error:
        language === 'bn'
          ? 'শুধুমাত্র JPG, PNG, WEBP বা GIF ফরম্যাটের ছবি আপলোড করা যাবে।'
          : 'Only JPG, PNG, WEBP, or GIF image files are supported.',
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      error:
        language === 'bn'
          ? 'নির্বাচিত ছবির ফাইলটি খালি বা নষ্ট।'
          : 'The selected image file is empty or unreadable.',
    };
  }

  if (file.size > MAX_RAW_PICKER_IMAGE_BYTES) {
    return {
      valid: false,
      error:
        language === 'bn'
          ? 'ছবির সাইজ অত্যন্ত বড়। অনুগ্রহ করে ৫ মেগাবাইটের মধ্যে ছবি নির্বাচন করুন।'
          : 'Image file is too large. Please select an image under 5MB.',
    };
  }

  // GIF files cannot be canvas-reencoded without breaking animation, so enforce 5MB strictly
  if (resolvedMime === 'image/gif' && file.size > MAX_PROFILE_IMAGE_BYTES) {
    return {
      valid: false,
      error:
        language === 'bn'
          ? 'GIF ছবির সাইজ ৫ মেগাবাইটের কম হতে হবে।'
          : 'GIF images must be 5MB or smaller.',
    };
  }

  return { valid: true, contentType: resolvedMime };
}

/**
 * Optimizes large camera/gallery photos via canvas so mobile uploads stay fast and strictly <= 5MB.
 */
async function prepareImageUploadPayload(
  file: File,
  resolvedMime: string,
  language: Language
): Promise<{ blob: Blob; contentType: string; extension: string }> {
  const mimeToExt = (mime: string) => {
    if (mime === 'image/png') return 'png';
    if (mime === 'image/webp') return 'webp';
    if (mime === 'image/gif') return 'gif';
    return 'jpg';
  };

  if (resolvedMime === 'image/gif' || typeof document === 'undefined') {
    if (file.size > MAX_PROFILE_IMAGE_BYTES) {
      throw new Error(
        language === 'bn'
          ? 'ছবির সাইজ ৫ মেগাবাইটের কম হতে হবে।'
          : 'Profile picture must be 5MB or smaller.'
      );
    }
    return {
      blob: file,
      contentType: resolvedMime,
      extension: mimeToExt(resolvedMime),
    };
  }

  // Decode and normalize dimensions if > 1.2MB or very large resolution
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
        image.src = objectUrl;
      });

      const maxSide = 1024;
      const shouldResize =
        img.naturalWidth > maxSide ||
        img.naturalHeight > maxSide ||
        file.size > 1.5 * 1024 * 1024;

      if (!shouldResize && file.size <= MAX_PROFILE_IMAGE_BYTES) {
        return {
          blob: file,
          contentType: resolvedMime,
          extension: mimeToExt(resolvedMime),
        };
      }

      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const targetW = Math.max(1, Math.round((img.naturalWidth || 512) * scale));
      const targetH = Math.max(1, Math.round((img.naturalHeight || 512) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (file.size <= MAX_PROFILE_IMAGE_BYTES) {
          return {
            blob: file,
            contentType: resolvedMime,
            extension: mimeToExt(resolvedMime),
          };
        }
        throw new Error('CANVAS_UNAVAILABLE');
      }

      ctx.drawImage(img, 0, 0, targetW, targetH);

      const outputMime = resolvedMime === 'image/png' ? 'image/webp' : 'image/jpeg';
      const compressedBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), outputMime, 0.86)
      );

      if (compressedBlob && compressedBlob.size <= MAX_PROFILE_IMAGE_BYTES) {
        return {
          blob: compressedBlob,
          contentType: outputMime,
          extension: mimeToExt(outputMime),
        };
      }

      // Second compression pass if still over 5MB
      const smallerBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.72)
      );
      if (smallerBlob && smallerBlob.size <= MAX_PROFILE_IMAGE_BYTES) {
        return {
          blob: smallerBlob,
          contentType: 'image/jpeg',
          extension: 'jpg',
        };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch (err: any) {
    if (err?.message === 'IMAGE_DECODE_FAILED') {
      throw new Error(
        language === 'bn'
          ? 'নির্বাচিত ফাইলটি বৈধ ছবি হিসেবে লোড করা যায়নি।'
          : 'Selected file could not be loaded as a valid image.'
      );
    }
  }

  if (file.size > MAX_PROFILE_IMAGE_BYTES) {
    throw new Error(
      language === 'bn'
        ? 'ছবির সাইজ ৫ মেগাবাইটের কম হতে হবে।'
        : 'Profile picture must be 5MB or smaller.'
    );
  }

  return {
    blob: file,
    contentType: resolvedMime,
    extension: mimeToExt(resolvedMime),
  };
}

export function validateProfileFormInput(
  input: Partial<ProfileFormInput>,
  language: Language = 'bn'
): ProfileValidationResult {
  const fullName = String(input.fullName ?? '').trim();
  const displayName = String(input.displayName ?? '').trim();
  const phoneNumber = String(input.phoneNumber ?? '').trim();
  const institution = String(input.institution ?? '').trim();
  const academicLevel = String(input.academicLevel ?? '').trim();
  const bio = String(input.bio ?? '').trim();

  const errors: Partial<Record<keyof ProfileFormInput, string>> = {};

  if (!fullName) {
    errors.fullName =
      language === 'bn' ? 'পূর্ণ নাম আবশ্যক।' : 'Full name is required.';
  } else if (fullName.length > PROFILE_FIELD_LIMITS.fullName) {
    errors.fullName =
      language === 'bn'
        ? `পূর্ণ নাম সর্বোচ্চ ${PROFILE_FIELD_LIMITS.fullName} অক্ষরের মধ্যে হতে হবে।`
        : `Full name must be ${PROFILE_FIELD_LIMITS.fullName} characters or fewer.`;
  }

  if (!displayName) {
    errors.displayName =
      language === 'bn' ? 'ডিসপ্লে নাম আবশ্যক।' : 'Display name is required.';
  } else if (displayName.length > PROFILE_FIELD_LIMITS.displayName) {
    errors.displayName =
      language === 'bn'
        ? `ডিসপ্লে নাম সর্বোচ্চ ${PROFILE_FIELD_LIMITS.displayName} অক্ষরের মধ্যে হতে হবে।`
        : `Display name must be ${PROFILE_FIELD_LIMITS.displayName} characters or fewer.`;
  }

  if (phoneNumber) {
    const digitsOnly = phoneNumber.replace(/\D/g, '');
    const allowedChars = /^[+\d\s\-()]+$/.test(phoneNumber);
    if (
      !allowedChars ||
      digitsOnly.length < 6 ||
      phoneNumber.length > PROFILE_FIELD_LIMITS.phoneNumber
    ) {
      errors.phoneNumber =
        language === 'bn'
          ? 'সঠিক ফোন নম্বর লিখুন (যেমন: 01XXXXXXXXX)।'
          : 'Please enter a valid phone number (e.g., 01XXXXXXXXX).';
    }
  }

  if (institution.length > PROFILE_FIELD_LIMITS.institution) {
    errors.institution =
      language === 'bn'
        ? `প্রতিষ্ঠানের নাম সর্বোচ্চ ${PROFILE_FIELD_LIMITS.institution} অক্ষরের মধ্যে হতে হবে।`
        : `Institution name must be ${PROFILE_FIELD_LIMITS.institution} characters or fewer.`;
  }

  if (academicLevel.length > PROFILE_FIELD_LIMITS.academicLevel) {
    errors.academicLevel =
      language === 'bn'
        ? `শ্রেণি / পর্যায় সর্বোচ্চ ${PROFILE_FIELD_LIMITS.academicLevel} অক্ষরের মধ্যে হতে হবে।`
        : `Academic level must be ${PROFILE_FIELD_LIMITS.academicLevel} characters or fewer.`;
  }

  if (bio.length > PROFILE_FIELD_LIMITS.bio) {
    errors.bio =
      language === 'bn'
        ? `সংক্ষিপ্ত পরিচিতি সর্বোচ্চ ${PROFILE_FIELD_LIMITS.bio} অক্ষরের মধ্যে হতে হবে।`
        : `Short bio must be ${PROFILE_FIELD_LIMITS.bio} characters or fewer.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: {
      fullName,
      displayName,
      phoneNumber,
      institution,
      academicLevel,
      bio,
    },
  };
}

export async function uploadStudentProfilePhoto(
  uid: string,
  file: File,
  language: Language = 'bn'
): Promise<{ downloadUrl: string; storagePath: string }> {
  const check = validateProfileImageFile(file, language);
  if (!check.valid || !check.contentType) {
    throw new Error(check.error || 'Invalid profile image file.');
  }

  const prepared = await prepareImageUploadPayload(file, check.contentType, language);
  const storagePath = `users/${uid}/profile/avatar_${Date.now()}.${prepared.extension}`;
  const fileRef = ref(storage, storagePath);

  await uploadBytes(fileRef, prepared.blob, {
    contentType: prepared.contentType,
    cacheControl: 'public, max-age=86400',
  });

  const downloadUrl = await getDownloadURL(fileRef);
  return { downloadUrl, storagePath };
}

export async function deleteStudentProfilePhoto(
  uid: string,
  storagePath?: string | null
): Promise<void> {
  const cleanPath = (storagePath || '').trim();
  if (!cleanPath || !cleanPath.startsWith(`users/${uid}/`)) {
    return;
  }
  try {
    await deleteObject(ref(storage, cleanPath));
  } catch (err: any) {
    const code = err?.code || '';
    if (code !== 'storage/object-not-found') {
      console.warn('[Profile Storage] Cleanup warning:', err);
    }
  }
}

export async function saveStudentProfile(params: {
  uid: string;
  currentProfile: UserProfile;
  form: ProfileFormInput;
  photoAction: PhotoMutationAction;
  language?: Language;
}): Promise<SaveStudentProfileResult> {
  const { uid, currentProfile, form, photoAction, language = 'bn' } = params;
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) {
    throw new Error(
      language === 'bn'
        ? 'প্রোফাইল আপডেট করতে অনুগ্রহ করে পুনরায় লগইন করুন।'
        : 'Please sign in again to update your profile.'
    );
  }

  const validation = validateProfileFormInput(form, language);
  if (!validation.valid) {
    const firstErr = Object.values(validation.errors).find(Boolean);
    throw new Error(
      firstErr ||
        (language === 'bn' ? 'সঠিক তথ্য প্রদান করুন।' : 'Please check your profile details.')
    );
  }

  const sanitized = validation.sanitized;
  const previousStoragePath = (currentProfile.avatarStoragePath || '').trim();

  let nextPhotoURL = (currentProfile.photoURL || currentProfile.avatarUrl || '').trim();
  let nextAvatarStoragePath = previousStoragePath;
  let nextAvatarSource: 'custom' | 'removed' | 'google' | undefined = currentProfile.avatarSource;
  let newlyUploadedPath = '';

  if (photoAction.type === 'upload') {
    const uploaded = await uploadStudentProfilePhoto(uid, photoAction.file, language);
    nextPhotoURL = uploaded.downloadUrl;
    nextAvatarStoragePath = uploaded.storagePath;
    nextAvatarSource = 'custom';
    newlyUploadedPath = uploaded.storagePath;
  } else if (photoAction.type === 'remove') {
    nextPhotoURL = '';
    nextAvatarStoragePath = '';
    nextAvatarSource = 'removed';
  }

  const firestorePayload: Record<string, any> = {
    fullName: sanitized.fullName,
    displayName: sanitized.displayName,
    name: sanitized.displayName,
    nameSource: 'custom',
    phoneNumber: sanitized.phoneNumber,
    phone: sanitized.phoneNumber,
    institution: sanitized.institution,
    academicLevel: sanitized.academicLevel,
    bio: sanitized.bio,
    updatedAt: serverTimestamp(),
  };

  if (photoAction.type === 'upload' || photoAction.type === 'remove') {
    firestorePayload.photoURL = nextPhotoURL;
    firestorePayload.avatarUrl = nextPhotoURL;
    firestorePayload.avatarStoragePath = nextAvatarStoragePath;
    firestorePayload.avatarSource = nextAvatarSource;
  }

  const userDocRef = doc(db, 'users', uid);

  try {
    try {
      await updateDoc(userDocRef, firestorePayload);
    } catch (err: any) {
      if (err?.code === 'not-found') {
        await setDoc(
          userDocRef,
          {
            uid,
            email: currentProfile.email || fbUser.email || '',
            role: currentProfile.role || 'student',
            accountNumber: currentProfile.accountNumber,
            ...firestorePayload,
          },
          { merge: true }
        );
      } else {
        throw err;
      }
    }

    await confirmFirestoreWrite({
      verifyDocRef: userDocRef,
      requireServerSnapExists: true,
      timeoutMs: 12000,
    });
  } catch (err) {
    // Roll back orphan storage upload if Firestore write failed
    if (newlyUploadedPath) {
      await deleteStudentProfilePhoto(uid, newlyUploadedPath).catch(() => {});
    }
    throw new Error(
      formatFirestoreErrorMessage(
        err,
        language === 'bn'
          ? 'প্রোফাইল সংরক্ষণ করতে সমস্যা হয়েছে।'
          : 'Failed to save your profile changes.'
      )
    );
  }

  // Clean up old replaced/removed storage file safely after Firestore persistence succeeds
  if (
    previousStoragePath &&
    (photoAction.type === 'remove' ||
      (photoAction.type === 'upload' && previousStoragePath !== newlyUploadedPath))
  ) {
    await deleteStudentProfilePhoto(uid, previousStoragePath);
  }

  // Sync Firebase Auth displayName and photoURL safely
  const authUpdate: { displayName?: string; photoURL?: string } = {};
  if (fbUser.displayName !== sanitized.displayName) {
    authUpdate.displayName = sanitized.displayName;
  }
  if (photoAction.type === 'upload' || photoAction.type === 'remove') {
    authUpdate.photoURL = nextPhotoURL;
  }
  if (Object.keys(authUpdate).length > 0) {
    try {
      await updateProfile(fbUser, authUpdate);
    } catch (authSyncErr) {
      console.warn('[Profile Auth Sync] Non-fatal updateProfile warning:', authSyncErr);
    }
  }

  // Keep student's referralCode display name aligned if present
  const refCode = (currentProfile.referralCode || '').trim();
  if (refCode) {
    updateDoc(doc(db, 'referralCodes', refCode), {
      name: sanitized.displayName,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  const nowIso = new Date().toISOString();
  const updatedFields: Partial<UserProfile> = {
    fullName: sanitized.fullName,
    displayName: sanitized.displayName,
    name: sanitized.displayName,
    nameSource: 'custom',
    phoneNumber: sanitized.phoneNumber,
    phone: sanitized.phoneNumber,
    institution: sanitized.institution,
    academicLevel: sanitized.academicLevel,
    bio: sanitized.bio,
    updatedAt: nowIso,
  };

  if (photoAction.type === 'upload' || photoAction.type === 'remove') {
    updatedFields.photoURL = nextPhotoURL;
    updatedFields.avatarUrl = nextPhotoURL;
    updatedFields.avatarStoragePath = nextAvatarStoragePath;
    updatedFields.avatarSource = nextAvatarSource;
  }

  return {
    updatedFields,
    photoURL: nextPhotoURL,
    avatarStoragePath: nextAvatarStoragePath,
  };
}

export function getAuthProviderFlags(fbUser?: FirebaseUser | null, profileProviders?: string[]) {
  const rawProviders =
    fbUser?.providerData
      ?.map((p) => p?.providerId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0) ||
    profileProviders ||
    [];
  const providers = Array.from(new Set(rawProviders));
  return {
    providers,
    hasPasswordProvider: providers.includes('password'),
    hasGoogleProvider: providers.includes('google.com'),
  };
}

export async function changeStudentPassword(params: {
  currentPassword: string;
  newPassword: string;
  language?: Language;
}): Promise<void> {
  const { currentPassword, newPassword, language = 'bn' } = params;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.email) {
    throw new Error(
      language === 'bn'
        ? 'পাসওয়ার্ড পরিবর্তন করতে অনুগ্রহ করে পুনরায় লগইন করুন।'
        : 'Please sign in again to change your password.'
    );
  }

  const { hasPasswordProvider } = getAuthProviderFlags(fbUser);
  if (!hasPasswordProvider) {
    throw new Error(
      language === 'bn'
        ? 'এই অ্যাকাউন্টটি গুগল দিয়ে লগইন করা। গুগল অ্যাকাউন্ট সেটিংস থেকে পাসওয়ার্ড পরিবর্তন করুন।'
        : 'This account uses Google Sign-In. Manage password settings in your Google Account.'
    );
  }

  if (!currentPassword) {
    throw new Error(
      language === 'bn' ? 'বর্তমান পাসওয়ার্ড লিখুন।' : 'Please enter your current password.'
    );
  }
  if (!newPassword || newPassword.length < 6) {
    throw new Error(
      language === 'bn'
        ? 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
        : 'New password must be at least 6 characters long.'
    );
  }
  if (currentPassword === newPassword) {
    throw new Error(
      language === 'bn'
        ? 'নতুন পাসওয়ার্ড অবশ্যই বর্তমান পাসওয়ার্ডের থেকে ভিন্ন হতে হবে।'
        : 'New password must be different from your current password.'
    );
  }

  try {
    const credential = EmailAuthProvider.credential(fbUser.email, currentPassword);
    await reauthenticateWithCredential(fbUser, credential);
    await updatePassword(fbUser, newPassword);
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      throw new Error(
        language === 'bn' ? 'বর্তমান পাসওয়ার্ড সঠিক নয়।' : 'Current password is incorrect.'
      );
    }
    if (code === 'auth/weak-password' || code === 'auth/password-does-not-meet-requirements') {
      throw new Error(
        language === 'bn'
          ? 'নতুন পাসওয়ার্ডটি আরও শক্তিশালী করুন (কমপক্ষে ৬ অক্ষর)।'
          : 'Please choose a stronger password (at least 6 characters).'
      );
    }
    if (code === 'auth/too-many-requests') {
      throw new Error(
        language === 'bn'
          ? 'অনেকবার ভুল চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
          : 'Too many attempts. Please try again later.'
      );
    }
    if (code === 'auth/requires-recent-login') {
      throw new Error(
        language === 'bn'
          ? 'নিরাপত্তার জন্য লগআউট করে আবার লগইন করুন।'
          : 'For your security, please sign out and sign in again before changing password.'
      );
    }
    throw new Error(
      err?.message ||
        (language === 'bn'
          ? 'পাসওয়ার্ড পরিবর্তন করা যায়নি।'
          : 'Could not update password. Please try again.')
    );
  }
}

export async function requestVerifiedEmailChange(params: {
  currentPassword: string;
  newEmail: string;
  language?: Language;
}): Promise<string> {
  const { currentPassword, newEmail, language = 'bn' } = params;
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.email) {
    throw new Error(
      language === 'bn'
        ? 'ইমেইল পরিবর্তন করতে অনুগ্রহ করে পুনরায় লগইন করুন।'
        : 'Please sign in again to update your email address.'
    );
  }

  const { hasPasswordProvider } = getAuthProviderFlags(fbUser);
  if (!hasPasswordProvider) {
    throw new Error(
      language === 'bn'
        ? 'গুগল সাইন-ইন অ্যাকাউন্টের ইমেইল পরিবর্তন করা যাবে না।'
        : 'Email cannot be changed directly for Google Sign-In accounts.'
    );
  }

  const cleanNewEmail = newEmail.replace(/\s+/g, '').toLowerCase().trim();
  const currentEmail = fbUser.email.replace(/\s+/g, '').toLowerCase().trim();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailRegex.test(cleanNewEmail)) {
    throw new Error(
      language === 'bn' ? 'সঠিক ইমেইল ঠিকানা লিখুন।' : 'Please enter a valid email address.'
    );
  }
  if (cleanNewEmail === currentEmail) {
    throw new Error(
      language === 'bn'
        ? 'নতুন ইমেইলটি বর্তমান ইমেইলের চেয়ে আলাদা হতে হবে।'
        : 'New email must be different from your current email.'
    );
  }
  if (!currentPassword) {
    throw new Error(
      language === 'bn'
        ? 'নিরাপত্তা যাচাইয়ের জন্য বর্তমান পাসওয়ার্ড লিখুন।'
        : 'Please enter your current password to verify your identity.'
    );
  }

  try {
    const credential = EmailAuthProvider.credential(fbUser.email, currentPassword);
    await reauthenticateWithCredential(fbUser, credential);
    await verifyBeforeUpdateEmail(fbUser, cleanNewEmail);
    return cleanNewEmail;
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      throw new Error(
        language === 'bn' ? 'বর্তমান পাসওয়ার্ড সঠিক নয়।' : 'Current password is incorrect.'
      );
    }
    if (code === 'auth/email-already-in-use') {
      throw new Error(
        language === 'bn'
          ? 'এই ইমেইল ঠিকানাটি ইতিমধ্যে অন্য অ্যাকাউন্টে ব্যবহৃত হচ্ছে।'
          : 'This email address is already used by another account.'
      );
    }
    if (code === 'auth/invalid-email') {
      throw new Error(
        language === 'bn' ? 'অবৈধ ইমেইল ঠিকানা।' : 'Invalid email address.'
      );
    }
    if (code === 'auth/too-many-requests') {
      throw new Error(
        language === 'bn'
          ? 'অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।'
          : 'Too many requests. Please wait a moment and try again.'
      );
    }
    throw new Error(
      err?.message ||
        (language === 'bn'
          ? 'ইমেইল ভেরিফিকেশন লিংক পাঠানো যায়নি।'
          : 'Could not send email verification link.')
    );
  }
}
