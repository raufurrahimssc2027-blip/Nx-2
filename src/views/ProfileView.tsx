import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  LogOut,
  Mail,
  Phone,
  RotateCcw,
  Save,
  School,
  ShieldCheck,
  Trash2,
  User,
  AlertCircle,
  Loader2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { TopBar } from '../components/common/TopBar';
import { UserAvatar } from '../components/common/UserAvatar';
import { AnimatedView } from '../components/common/AnimatedView';
import { AppearanceAccentSection } from '../components/profile/AppearanceAccentSection';
import { auth } from '../lib/firebase';
import { pushBackHandler } from '../lib/backHandler';
import {
  changeStudentPassword,
  getAuthProviderFlags,
  PROFILE_FIELD_LIMITS,
  requestVerifiedEmailChange,
  saveStudentProfile,
  validateProfileFormInput,
  validateProfileImageFile,
  type PhotoMutationAction,
  type ProfileFormInput,
} from '../lib/studentProfileService';

const ACADEMIC_LEVEL_PRESETS = [
  'SSC',
  'HSC',
  'Class 9',
  'Class 10',
  'Admission',
  'University',
];

function formatAccountCreatedDate(
  createdAt?: string,
  joinedDate?: string,
  language: 'bn' | 'en' = 'bn'
): string {
  if (createdAt) {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    }
  }
  if (joinedDate) return joinedDate;
  return language === 'bn' ? 'তথ্য নেই' : 'Not available';
}

export const ProfileView: React.FC = () => {
  const { currentUser, goBack, showToast, updateCurrentUserProfile, logoutUser } = useApp();
  const { language, t } = useLanguage();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fullNameInputRef = useRef<HTMLInputElement | null>(null);

  const initialFormValues = useMemo<ProfileFormInput>(() => {
    const baseName = (currentUser?.displayName || currentUser?.name || '').trim();
    return {
      fullName: (currentUser?.fullName || baseName).trim(),
      displayName: baseName,
      phoneNumber: (currentUser?.phoneNumber || currentUser?.phone || '').trim(),
      institution: (currentUser?.institution || '').trim(),
      academicLevel: (currentUser?.academicLevel || '').trim(),
      bio: (currentUser?.bio || '').trim(),
    };
  }, [
    currentUser?.fullName,
    currentUser?.displayName,
    currentUser?.name,
    currentUser?.phoneNumber,
    currentUser?.phone,
    currentUser?.institution,
    currentUser?.academicLevel,
    currentUser?.bio,
  ]);

  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState<ProfileFormInput>(initialFormValues);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ProfileFormInput, string>>>({});
  const [photoAction, setPhotoAction] = useState<PhotoMutationAction>({ type: 'keep' });
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  // Security & modals
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  const [showEmailModal, setShowEmailModal] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailModalPassword, setEmailModalPassword] = useState('');
  const [emailModalError, setEmailModalError] = useState<string | null>(null);
  const [isSendingEmailVerif, setIsSendingEmailVerif] = useState(false);

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  // Sync form defaults when external Firestore listener updates while not actively editing
  useEffect(() => {
    if (!isEditing) {
      setForm(initialFormValues);
      setFieldErrors({});
    }
  }, [initialFormValues, isEditing]);

  // Revoke preview blob URL on replacement or unmount
  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  // Android hardware back handler for open modals or edit mode
  useEffect(() => {
    if (showPasswordModal) {
      return pushBackHandler(() => {
        if (!isUpdatingPassword) setShowPasswordModal(false);
        return true;
      });
    }
    if (showEmailModal) {
      return pushBackHandler(() => {
        if (!isSendingEmailVerif) setShowEmailModal(false);
        return true;
      });
    }
    if (showLogoutConfirm) {
      return pushBackHandler(() => {
        setShowLogoutConfirm(false);
        return true;
      });
    }
    return undefined;
  }, [
    showPasswordModal,
    isUpdatingPassword,
    showEmailModal,
    isSendingEmailVerif,
    showLogoutConfirm,
  ]);

  const fbUser = auth.currentUser;
  const { providers, hasPasswordProvider, hasGoogleProvider } = useMemo(
    () => getAuthProviderFlags(fbUser, currentUser?.authProviders),
    [fbUser, currentUser?.authProviders]
  );

  const persistedAvatarUrl = (currentUser?.avatarUrl || currentUser?.photoURL || '').trim();
  const displayedAvatarUrl = useMemo(() => {
    if (photoAction.type === 'remove') return '';
    if (photoAction.type === 'upload' && previewObjectUrl) return previewObjectUrl;
    return persistedAvatarUrl;
  }, [photoAction, previewObjectUrl, persistedAvatarUrl]);

  const hasUnsavedChanges = useMemo(() => {
    if (photoAction.type !== 'keep') return true;
    return (
      form.fullName.trim() !== initialFormValues.fullName ||
      form.displayName.trim() !== initialFormValues.displayName ||
      form.phoneNumber.trim() !== initialFormValues.phoneNumber ||
      form.institution.trim() !== initialFormValues.institution ||
      form.academicLevel.trim() !== initialFormValues.academicLevel ||
      form.bio.trim() !== initialFormValues.bio
    );
  }, [form, initialFormValues, photoAction]);

  const clearPreviewUrl = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      setPreviewObjectUrl(null);
    }
  };

  const handleOpenPicker = () => {
    if (isSaving) return;
    fileInputRef.current?.click();
  };

  const handlePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateProfileImageFile(file, language);
    if (!validation.valid) {
      showToast(validation.error || 'Invalid image file', 'error');
      return;
    }

    clearPreviewUrl();
    const objUrl = URL.createObjectURL(file);
    setPreviewObjectUrl(objUrl);
    setPhotoAction({ type: 'upload', file });
    setSaveError(null);
    if (!isEditing) {
      setIsEditing(true);
    }
  };

  const handleMarkRemovePhoto = () => {
    clearPreviewUrl();
    setPhotoAction({ type: 'remove' });
    setSaveError(null);
    if (!isEditing) {
      setIsEditing(true);
    }
  };

  const handleDiscardPhotoChange = () => {
    clearPreviewUrl();
    setPhotoAction({ type: 'keep' });
    setSaveError(null);
  };

  const handleStartEditing = () => {
    setIsEditing(true);
    setSaveError(null);
    window.setTimeout(() => {
      fullNameInputRef.current?.focus();
    }, 60);
  };

  const handleCancelEditing = () => {
    clearPreviewUrl();
    setPhotoAction({ type: 'keep' });
    setForm(initialFormValues);
    setFieldErrors({});
    setSaveError(null);
    setIsEditing(false);
  };

  const handleFieldChange = (field: keyof ProfileFormInput, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
    if (saveError) setSaveError(null);
  };

  const handleSaveProfile = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!currentUser || isSaving) return;

    const validation = validateProfileFormInput(form, language);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setIsEditing(true);
      const firstErr = Object.values(validation.errors).find(Boolean);
      if (firstErr) {
        setSaveError(firstErr);
        showToast(firstErr, 'error');
      }
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    setFieldErrors({});

    try {
      const result = await saveStudentProfile({
        uid: currentUser.uid || currentUser.id,
        currentProfile: currentUser,
        form: validation.sanitized,
        photoAction,
        language,
      });

      updateCurrentUserProfile(result.updatedFields);
      clearPreviewUrl();
      setPhotoAction({ type: 'keep' });
      setForm(validation.sanitized);
      setIsEditing(false);
      showToast(t('profileSavedSuccess'), 'success');
    } catch (err: any) {
      const msg =
        err?.message ||
        (language === 'bn'
          ? 'প্রোফাইল সংরক্ষণ করা যায়নি।'
          : 'Unable to save profile changes.');
      setSaveError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyAccountId = () => {
    if (!currentUser?.accountNumber) return;
    navigator.clipboard?.writeText(currentUser.accountNumber);
    setCopiedId(true);
    showToast(
      language === 'bn'
        ? `${currentUser.accountNumber} কপি হয়েছে`
        : `${currentUser.accountNumber} copied`,
      'success'
    );
    window.setTimeout(() => setCopiedId(false), 2000);
  };

  const handleSubmitPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUpdatingPassword) return;
    setPasswordError(null);

    if (!currentPassword) {
      setPasswordError(
        language === 'bn' ? 'বর্তমান পাসওয়ার্ড লিখুন।' : 'Please enter your current password.'
      );
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setPasswordError(
        language === 'bn'
          ? 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
          : 'New password must be at least 6 characters.'
      );
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError(
        language === 'bn'
          ? 'নতুন পাসওয়ার্ড দুটি মিলছে না।'
          : 'New passwords do not match.'
      );
      return;
    }

    setIsUpdatingPassword(true);
    try {
      await changeStudentPassword({
        currentPassword,
        newPassword,
        language,
      });
      setShowPasswordModal(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      showToast(t('passwordUpdatedSuccess'), 'success');
    } catch (err: any) {
      setPasswordError(
        err?.message ||
          (language === 'bn' ? 'পাসওয়ার্ড আপডেট ব্যর্থ হয়েছে।' : 'Failed to update password.')
      );
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleSubmitEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSendingEmailVerif) return;
    setEmailModalError(null);

    setIsSendingEmailVerif(true);
    try {
      await requestVerifiedEmailChange({
        currentPassword: emailModalPassword,
        newEmail: newEmailInput,
        language,
      });
      setShowEmailModal(false);
      setNewEmailInput('');
      setEmailModalPassword('');
      showToast(t('emailVerificationSentSuccess'), 'success');
    } catch (err: any) {
      setEmailModalError(
        err?.message ||
          (language === 'bn'
            ? 'ভেরিফিকেশন লিংক পাঠানো যায়নি।'
            : 'Failed to send verification link.')
      );
    } finally {
      setIsSendingEmailVerif(false);
    }
  };

  const accountCreatedText = formatAccountCreatedDate(
    currentUser?.createdAt,
    currentUser?.joinedDate,
    language
  );

  const authMethodText = useMemo(() => {
    const labels: string[] = [];
    if (hasGoogleProvider) labels.push('Google');
    if (hasPasswordProvider) {
      labels.push(language === 'bn' ? 'ইমেইল ও পাসওয়ার্ড' : 'Email & Password');
    }
    if (labels.length === 0 && providers.length > 0) {
      labels.push(...providers);
    }
    return labels.join(' · ') || 'Firebase Auth';
  }, [hasGoogleProvider, hasPasswordProvider, language, providers]);

  const roleText =
    currentUser?.role === 'admin'
      ? currentUser.adminRole === 'super_admin'
        ? language === 'bn'
          ? 'সুপার অ্যাডমিন'
          : 'Super Admin'
        : language === 'bn'
        ? 'অ্যাডমিন'
        : 'Admin'
      : language === 'bn'
      ? 'শিক্ষার্থী'
      : 'Student';

  const isEmailVerified = Boolean(currentUser?.emailVerified || hasGoogleProvider);

  return (
    <div className="min-h-screen flex flex-col pb-12">
      <TopBar
        title={t('myProfile')}
        showBack={true}
        onBack={goBack}
        showSearch={false}
        showNotifications={false}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 space-y-5">
        {/* Hidden File Picker supporting Android Gallery & Desktop Images */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/*"
          onChange={handlePhotoSelected}
          className="hidden"
          aria-label={t('uploadPhoto')}
        />

        {/* Section A: Profile Header */}
        <AnimatedView glow="brand" glowIntensity="subtle">
          <section className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-5">
              {/* Editable Profile Picture */}
              <div className="flex items-center gap-4">
                <div className="relative shrink-0">
                  <UserAvatar
                    src={displayedAvatarUrl}
                    name={form.displayName || currentUser?.name}
                    size="xl"
                    className="!w-22 !h-22 sm:!w-24 sm:!h-24 !rounded-3xl !text-2xl ring-2 ring-[var(--brand-primary)]/25"
                  />
                  <button
                    type="button"
                    onClick={handleOpenPicker}
                    disabled={isSaving}
                    aria-label={t('changePhoto')}
                    title={t('changePhoto')}
                    className="absolute -bottom-1.5 -right-1.5 w-9 h-9 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--btn-primary-hover)] text-[var(--brand-on-primary)] shadow-md flex items-center justify-center border-2 border-[var(--surface-primary)] cursor-pointer transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)]"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                </div>

                <div className="min-w-0 sm:hidden flex-1 space-y-1">
                  <h2 className="nx-h2 truncate">
                    {form.displayName || currentUser?.name || (language === 'bn' ? 'শিক্ষার্থী' : 'Student')}
                  </h2>
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    {roleText} · <span className="font-inter font-semibold">{currentUser?.accountNumber || 'NX-000001'}</span>
                  </p>
                  <p className="text-xs text-[var(--text-muted)] truncate font-inter">
                    {currentUser?.email}
                  </p>
                </div>
              </div>

              {/* Desktop Name & Actions */}
              <div className="flex-1 min-w-0 space-y-3">
                <div className="hidden sm:block space-y-1">
                  <h2 className="nx-h2 truncate">
                    {form.displayName || currentUser?.name || (language === 'bn' ? 'শিক্ষার্থী' : 'Student')}
                  </h2>
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    {roleText} · <span className="font-inter font-semibold">{currentUser?.accountNumber || 'NX-000001'}</span>
                  </p>
                  <p className="text-xs text-[var(--text-muted)] truncate font-inter">
                    {currentUser?.email}
                  </p>
                </div>

                {/* Photo & Edit Controls (44px touch targets) */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleOpenPicker}
                    disabled={isSaving}
                    className="min-h-11 px-3.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--brand-soft)] text-[var(--text-primary)] hover:text-[var(--brand-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer active:scale-95"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{displayedAvatarUrl ? t('changePhoto') : t('uploadPhoto')}</span>
                  </button>

                  {(displayedAvatarUrl || photoAction.type === 'upload') && (
                    <button
                      type="button"
                      onClick={
                        photoAction.type === 'upload'
                          ? handleDiscardPhotoChange
                          : handleMarkRemovePhoto
                      }
                      disabled={isSaving}
                      className="min-h-11 px-3.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--error-soft)] text-[var(--text-secondary)] hover:text-[var(--error-text)] border border-[var(--border-color)] hover:border-[var(--error-border)] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer active:scale-95"
                    >
                      {photoAction.type === 'upload' ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t('discardPhotoPreview')}</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('removePhoto')}</span>
                        </>
                      )}
                    </button>
                  )}

                  {photoAction.type === 'remove' && persistedAvatarUrl && (
                    <button
                      type="button"
                      onClick={handleDiscardPhotoChange}
                      disabled={isSaving}
                      className="min-h-11 px-3.5 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t('discardPhotoPreview')}</span>
                    </button>
                  )}

                  {!isEditing && (
                    <button
                      type="button"
                      onClick={handleStartEditing}
                      className="min-h-11 px-4 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer active:scale-95 ml-auto"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{t('editProfile')}</span>
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-[var(--text-muted)]">
                  {t('photoRequirementsHint')}
                  {photoAction.type !== 'keep' && (
                    <span className="font-semibold text-[var(--brand-primary)]">
                      {' '}·{' '}
                      {language === 'bn'
                        ? 'সংরক্ষণ করলে পরিবর্তন স্থায়ী হবে'
                        : 'Save changes to apply photo update'}
                    </span>
                  )}
                </p>
              </div>
            </div>
          </section>
        </AnimatedView>

        {/* Section B: Personal Information Form */}
        <AnimatedView delay={30}>
          <form
            onSubmit={handleSaveProfile}
            className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between gap-3 pb-1 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <h3 className="nx-h3">
                  {t('personalInfoSection')}
                </h3>
              </div>
              {!isEditing && (
                <button
                  type="button"
                  onClick={handleStartEditing}
                  className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer flex items-center gap-1 min-h-9 px-2"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{t('editProfile')}</span>
                </button>
              )}
            </div>

            {saveError && (
              <div className="p-3 rounded-2xl bg-[var(--error-soft)] border border-[var(--error-border)] text-[var(--error-text)] text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Full Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-full-name"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {t('fullNameLabel')} <span className="text-[var(--error-base)]">*</span>
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={fullNameInputRef}
                    id="profile-full-name"
                    type="text"
                    value={form.fullName}
                    maxLength={PROFILE_FIELD_LIMITS.fullName}
                    disabled={!isEditing || isSaving}
                    onChange={(e) => handleFieldChange('fullName', e.target.value)}
                    placeholder={t('fullNamePlaceholder')}
                    className={`w-full min-h-11 pl-10 pr-3.5 rounded-2xl text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border transition-colors outline-none disabled:opacity-75 disabled:bg-[var(--surface-secondary)]/60 ${
                      fieldErrors.fullName
                        ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                        : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                    }`}
                  />
                </div>
                {fieldErrors.fullName && (
                  <p className="text-[11px] text-[var(--error-text)]">{fieldErrors.fullName}</p>
                )}
              </div>

              {/* Display Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-display-name"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {t('displayNameLabel')} <span className="text-[var(--error-base)]">*</span>
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="profile-display-name"
                    type="text"
                    value={form.displayName}
                    maxLength={PROFILE_FIELD_LIMITS.displayName}
                    disabled={!isEditing || isSaving}
                    onChange={(e) => handleFieldChange('displayName', e.target.value)}
                    placeholder={t('displayNamePlaceholder')}
                    className={`w-full min-h-11 pl-10 pr-3.5 rounded-2xl text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border transition-colors outline-none disabled:opacity-75 disabled:bg-[var(--surface-secondary)]/60 ${
                      fieldErrors.displayName
                        ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                        : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                    }`}
                  />
                </div>
                {fieldErrors.displayName && (
                  <p className="text-[11px] text-[var(--error-text)]">{fieldErrors.displayName}</p>
                )}
              </div>

              {/* Phone Number */}
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-phone-number"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {t('phoneNumberLabel')}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="profile-phone-number"
                    type="tel"
                    inputMode="tel"
                    value={form.phoneNumber}
                    maxLength={PROFILE_FIELD_LIMITS.phoneNumber}
                    disabled={!isEditing || isSaving}
                    onChange={(e) => handleFieldChange('phoneNumber', e.target.value)}
                    placeholder={t('phoneNumberPlaceholder')}
                    className={`w-full min-h-11 pl-10 pr-3.5 rounded-2xl text-sm font-inter bg-[var(--surface-input)] text-[var(--text-primary)] border transition-colors outline-none disabled:opacity-75 disabled:bg-[var(--surface-secondary)]/60 ${
                      fieldErrors.phoneNumber
                        ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                        : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                    }`}
                  />
                </div>
                {fieldErrors.phoneNumber && (
                  <p className="text-[11px] text-[var(--error-text)]">{fieldErrors.phoneNumber}</p>
                )}
              </div>

              {/* Academic Level */}
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-academic-level"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {t('academicLevelLabel')}
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="profile-academic-level"
                    type="text"
                    list="nexora-academic-level-options"
                    value={form.academicLevel}
                    maxLength={PROFILE_FIELD_LIMITS.academicLevel}
                    disabled={!isEditing || isSaving}
                    onChange={(e) => handleFieldChange('academicLevel', e.target.value)}
                    placeholder={t('academicLevelPlaceholder')}
                    className={`w-full min-h-11 pl-10 pr-3.5 rounded-2xl text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border transition-colors outline-none disabled:opacity-75 disabled:bg-[var(--surface-secondary)]/60 ${
                      fieldErrors.academicLevel
                        ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                        : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                    }`}
                  />
                  <datalist id="nexora-academic-level-options">
                    {ACADEMIC_LEVEL_PRESETS.map((level) => (
                      <option key={level} value={level} />
                    ))}
                  </datalist>
                </div>
                {fieldErrors.academicLevel && (
                  <p className="text-[11px] text-[var(--error-text)]">{fieldErrors.academicLevel}</p>
                )}
              </div>
            </div>

            {/* Institution */}
            <div className="space-y-1.5">
              <label
                htmlFor="profile-institution"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {t('institutionLabel')}
              </label>
              <div className="relative">
                <School className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="profile-institution"
                  type="text"
                  value={form.institution}
                  maxLength={PROFILE_FIELD_LIMITS.institution}
                  disabled={!isEditing || isSaving}
                  onChange={(e) => handleFieldChange('institution', e.target.value)}
                  placeholder={t('institutionPlaceholder')}
                  className={`w-full min-h-11 pl-10 pr-3.5 rounded-2xl text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border transition-colors outline-none disabled:opacity-75 disabled:bg-[var(--surface-secondary)]/60 ${
                    fieldErrors.institution
                      ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                      : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                  }`}
                />
              </div>
              {fieldErrors.institution && (
                <p className="text-[11px] text-[var(--error-text)]">{fieldErrors.institution}</p>
              )}
            </div>

            {/* Short Bio */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="profile-bio"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {t('bioLabel')}
                </label>
                <span className="text-[11px] font-inter text-[var(--text-muted)]">
                  {form.bio.length}/{PROFILE_FIELD_LIMITS.bio}
                </span>
              </div>
              <textarea
                id="profile-bio"
                rows={3}
                value={form.bio}
                maxLength={PROFILE_FIELD_LIMITS.bio}
                disabled={!isEditing || isSaving}
                onChange={(e) => handleFieldChange('bio', e.target.value)}
                placeholder={t('bioPlaceholder')}
                className={`w-full p-3.5 rounded-2xl text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border transition-colors outline-none resize-y disabled:opacity-75 disabled:bg-[var(--surface-secondary)]/60 ${
                  fieldErrors.bio
                    ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                    : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                }`}
              />
              {fieldErrors.bio && (
                <p className="text-[11px] text-[var(--error-text)]">{fieldErrors.bio}</p>
              )}
            </div>

            {/* Authenticated Email (Read-only in normal editor) */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="profile-email-readonly"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {t('emailLabel')}
                </label>
                {hasPasswordProvider && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewEmailInput('');
                      setEmailModalPassword('');
                      setEmailModalError(null);
                      setShowEmailModal(true);
                    }}
                    className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                  >
                    {t('changeEmailBtn')}
                  </button>
                )}
              </div>
              <div className="relative">
                <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="profile-email-readonly"
                  type="email"
                  value={currentUser?.email || ''}
                  readOnly
                  disabled
                  className="w-full min-h-11 pl-10 pr-3.5 rounded-2xl text-sm font-inter bg-[var(--surface-secondary)]/60 text-[var(--text-secondary)] border border-[var(--border-color)] cursor-not-allowed"
                />
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                {t('emailReadOnlyNotice')}
              </p>
            </div>

            {/* Save & Cancel Controls */}
            {(isEditing || hasUnsavedChanges) && (
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={handleCancelEditing}
                  disabled={isSaving}
                  className="min-h-11 px-4 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !hasUnsavedChanges}
                  className="min-h-11 px-5 rounded-2xl btn-nexora-primary text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{t('savingProfile')}</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>{t('saveProfile')}</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </form>
        </AnimatedView>

        {/* Section C: Account Information */}
        <AnimatedView delay={55}>
          <section className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
            <div className="flex items-center gap-2.5 pb-1 border-b border-[var(--border-subtle)]">
              <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <h3 className="nx-h3">
                {t('accountInfoSection')}
              </h3>
            </div>

            <dl className="divide-y divide-[var(--border-subtle)] text-xs sm:text-sm">
              <div className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {t('studentEmailLabel')}
                </dt>
                <dd className="flex items-center gap-2 font-inter font-semibold text-[var(--text-primary)] break-all">
                  <span>{currentUser?.email || '-'}</span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                      isEmailVerified
                        ? 'text-[var(--success-text)]'
                        : 'text-[var(--warning-text)]'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isEmailVerified ? t('verifiedLabel') : t('unverifiedLabel')}</span>
                  </span>
                </dd>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {t('accountNumberLabel')}
                </dt>
                <dd className="flex items-center gap-2">
                  <span className="font-inter font-bold text-[var(--brand-primary)]">
                    {currentUser?.accountNumber || 'NX-000001'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyAccountId}
                    className="min-h-9 px-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--brand-soft)] text-[var(--text-primary)] hover:text-[var(--brand-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--success-base)]" />
                        <span>{t('copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('copyAccountNo')}</span>
                      </>
                    )}
                  </button>
                </dd>
              </div>

              <div className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {language === 'bn' ? 'রোল নম্বর (৬ ডিজিট)' : 'Roll Number (6 digits)'}
                </dt>
                <dd className="font-mono font-bold text-[var(--text-primary)]">
                  {currentUser?.rollNumber || '—'}
                </dd>
              </div>

              <div className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {language === 'bn' ? 'রেজিস্ট্রেশন নম্বর (১০ ডিজিট)' : 'Registration Number (10 digits)'}
                </dt>
                <dd className="font-mono font-bold text-[var(--text-primary)]">
                  {currentUser?.registrationNumber || '—'}
                </dd>
              </div>

              <div className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {t('accountCreatedLabel')}
                </dt>
                <dd className="font-semibold text-[var(--text-primary)]">
                  {accountCreatedText}
                </dd>
              </div>

              <div className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {t('accountTypeLabel')}
                </dt>
                <dd className="font-semibold text-[var(--text-primary)]">
                  {roleText}
                </dd>
              </div>

              <div className="pt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <dt className="text-[var(--text-secondary)] font-medium">
                  {t('signInMethodsLabel')}
                </dt>
                <dd className="font-semibold text-[var(--text-primary)] font-inter">
                  {authMethodText}
                </dd>
              </div>
            </dl>
          </section>
        </AnimatedView>

        {/* Section C2: Appearance / Dynamic Accent Color */}
        <AnimatedView delay={70}>
          <AppearanceAccentSection />
        </AnimatedView>

        {/* Section D: Security Settings */}
        <AnimatedView delay={80}>
          <section className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
            <div className="flex items-center gap-2.5 pb-1 border-b border-[var(--border-subtle)]">
              <div className="w-8 h-8 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <KeyRound className="w-4 h-4" />
              </div>
              <h3 className="nx-h3">
                {t('securitySettingsSection')}
              </h3>
            </div>

            {hasPasswordProvider ? (
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
                    {t('changePasswordTitle')}
                  </h4>
                  <p className="text-xs text-[var(--text-muted)]">
                    {t('changePasswordDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCurrentPassword('');
                    setNewPassword('');
                    setConfirmNewPassword('');
                    setPasswordError(null);
                    setShowPasswordModal(true);
                  }}
                  className="min-h-11 px-4 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--border-color)] text-xs font-semibold shrink-0 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{t('changePasswordTitle')}</span>
                </button>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[var(--brand-soft)]/60 border border-[var(--brand-primary)]/20 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[var(--brand-primary)] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
                    {t('googleSecurityTitle')}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    {t('googleSecurityNotice')}
                  </p>
                </div>
              </div>
            )}

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(true)}
                className="w-full min-h-11 rounded-2xl bg-[var(--error-soft)] border border-[var(--error-border)] text-[var(--error-text)] hover:bg-[var(--error-base)] hover:text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('logout')}</span>
              </button>
            </div>
          </section>
        </AnimatedView>
      </main>

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <form
            onSubmit={handleSubmitPasswordChange}
            data-glow="brand"
            data-glow-level={2}
            className="max-w-md w-full p-5 sm:p-6 rounded-3xl glass-modal space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">
                  {t('changePasswordTitle')}
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {t('changePasswordDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isUpdatingPassword && setShowPasswordModal(false)}
                className="p-2 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {passwordError && (
              <div className="p-3 rounded-2xl bg-[var(--error-soft)] border border-[var(--error-border)] text-[var(--error-text)] text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{passwordError}</span>
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  {t('currentPasswordLabel')}
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPw ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={isUpdatingPassword}
                    required
                    className="w-full min-h-11 pl-3.5 pr-11 rounded-2xl text-sm font-inter bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] focus:border-[var(--brand-primary)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPw((v) => !v)}
                    aria-label="Toggle password visibility"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-[var(--text-muted)] cursor-pointer"
                  >
                    {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  {t('newPasswordLabel')}
                </label>
                <div className="relative">
                  <input
                    type={showNewPw ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={isUpdatingPassword}
                    minLength={6}
                    required
                    className="w-full min-h-11 pl-3.5 pr-11 rounded-2xl text-sm font-inter bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] focus:border-[var(--brand-primary)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((v) => !v)}
                    aria-label="Toggle password visibility"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-[var(--text-muted)] cursor-pointer"
                  >
                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  {t('confirmNewPasswordLabel')}
                </label>
                <input
                  type={showNewPw ? 'text' : 'password'}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  disabled={isUpdatingPassword}
                  minLength={6}
                  required
                  className="w-full min-h-11 px-3.5 rounded-2xl text-sm font-inter bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] focus:border-[var(--brand-primary)] outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                disabled={isUpdatingPassword}
                className="flex-1 min-h-11 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs font-semibold cursor-pointer"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={isUpdatingPassword}
                className="flex-1 min-h-11 rounded-2xl btn-nexora-primary text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isUpdatingPassword && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{t('updatePasswordBtn')}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Verified Email Update Modal */}
      {showEmailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <form
            onSubmit={handleSubmitEmailChange}
            data-glow="brand"
            data-glow-level={2}
            className="max-w-md w-full p-5 sm:p-6 rounded-3xl glass-modal space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">
                  {t('changeEmailModalTitle')}
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {t('changeEmailModalDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSendingEmailVerif && setShowEmailModal(false)}
                className="p-2 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {emailModalError && (
              <div className="p-3 rounded-2xl bg-[var(--error-soft)] border border-[var(--error-border)] text-[var(--error-text)] text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{emailModalError}</span>
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  {t('newEmailLabel')}
                </label>
                <input
                  type="email"
                  value={newEmailInput}
                  onChange={(e) => setNewEmailInput(e.target.value)}
                  disabled={isSendingEmailVerif}
                  placeholder={t('emailPlaceholder')}
                  required
                  className="w-full min-h-11 px-3.5 rounded-2xl text-sm font-inter bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] focus:border-[var(--brand-primary)] outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                  {t('currentPasswordLabel')}
                </label>
                <input
                  type="password"
                  value={emailModalPassword}
                  onChange={(e) => setEmailModalPassword(e.target.value)}
                  disabled={isSendingEmailVerif}
                  required
                  className="w-full min-h-11 px-3.5 rounded-2xl text-sm font-inter bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] focus:border-[var(--brand-primary)] outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowEmailModal(false)}
                disabled={isSendingEmailVerif}
                className="flex-1 min-h-11 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs font-semibold cursor-pointer"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={isSendingEmailVerif}
                className="flex-1 min-h-11 rounded-2xl btn-nexora-primary text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSendingEmailVerif && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{t('sendEmailVerificationBtn')}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Logout Confirmation Dialog */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="red" data-glow-level={2} className="max-w-xs w-full p-5 rounded-3xl glass-modal space-y-4 text-center glow-modal">
            <div className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] text-[var(--error-text)] flex items-center justify-center mx-auto">
              <LogOut className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h4 className="text-base font-bold text-[var(--text-heading)]">{t('logout')}</h4>
              <p className="text-xs text-[var(--text-secondary)]">{t('logoutConfirm')}</p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={logoutUser}
                className="flex-1 min-h-11 rounded-2xl bg-[var(--error-base)] hover:opacity-90 text-white font-bold text-xs cursor-pointer"
              >
                {t('logout')}
              </button>
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 min-h-11 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] font-bold text-xs cursor-pointer"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
