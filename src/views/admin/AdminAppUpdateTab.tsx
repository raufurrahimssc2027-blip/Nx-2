import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import { OptionalUpdateDialog } from '../../components/update/OptionalUpdateDialog';
import { MandatoryUpdateScreen } from '../../components/update/MandatoryUpdateScreen';
import {
  EXPECTED_NEXORA_PACKAGE,
  parseApkFile,
  type ParsedApkMetadata,
} from '../../lib/apkManifestParser';
import {
  DEFAULT_UPDATE_MESSAGE,
  DEFAULT_UPDATE_TITLE,
  disableDirectAppUpdate,
  extractGoogleDriveFileId,
  extractVersionFromApkReference,
  formatApkSize,
  getDirectAdminAppUpdateConfig,
  openExternalUpdateUrl,
  publishDirectAppUpdate,
  validateApkDownloadUrlClient,
  validateYouTubeTutorialUrl,
} from '../../lib/appUpdateService';
import type {
  PublicAppUpdatePayload,
  StoredAppUpdateDocument,
} from '../../types/appUpdate';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  FileArchive,
  HardDriveDownload,
  HelpCircle,
  Link2,
  Lock,
  PackageCheck,
  Play,
  PowerOff,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Smartphone,
  Upload,
  XCircle,
} from 'lucide-react';

type VersionEntryMode = 'manual' | 'apk';

export const AdminAppUpdateTab: React.FC = () => {
  const { showToast } = useApp();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [storedDoc, setStoredDoc] = useState<StoredAppUpdateDocument | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Version Entry Mode: 'manual' (fastest for GitHub APK builds) or 'apk' (on-device manifest scan)
  const [versionEntryMode, setVersionEntryMode] = useState<VersionEntryMode>('manual');
  const [manualVersionCode, setManualVersionCode] = useState('2');
  const [manualVersionName, setManualVersionName] = useState('1.0.2');
  const [versionNameCustomized, setVersionNameCustomized] = useState(false);
  const [autoDetectedHint, setAutoDetectedHint] = useState<string | null>(null);

  // Local APK Inspector State (read-only parsed manifest metadata — never uploaded to Firebase)
  const [parsedApk, setParsedApk] = useState<ParsedApkMetadata | null>(null);
  const [apkParsing, setApkParsing] = useState(false);
  const [apkParseError, setApkParseError] = useState<string | null>(null);

  // Local Draft Form Fields (never published until admin clicks Publish Update)
  const [apkUrl, setApkUrl] = useState('');
  const [tutorialYoutubeUrl, setTutorialYoutubeUrl] = useState('');
  const [updateTitle, setUpdateTitle] = useState(DEFAULT_UPDATE_TITLE);
  const [updateMessage, setUpdateMessage] = useState(DEFAULT_UPDATE_MESSAGE);
  const [changelog, setChangelog] = useState('');
  const [forceUpdate, setForceUpdate] = useState(false);
  const [enabled, setEnabled] = useState(true);

  const [busyAction, setBusyAction] = useState<'publish' | 'disable' | null>(null);
  const [publishConfirmation, setPublishConfirmation] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'optional' | 'force' | null>(null);

  const loadConfig = useCallback(async () => {
    setLoadError(null);
    try {
      const config = await getDirectAdminAppUpdateConfig();
      setStoredDoc(config);
      const src = config.published || config.draft;
      if (src) {
        setApkUrl(config.apkUrl || src.apkDriveUrl || '');
        setTutorialYoutubeUrl(config.tutorialYoutubeUrl || src.tutorialVideoUrl || '');
        setUpdateTitle(config.updateTitle || src.updateTitle || DEFAULT_UPDATE_TITLE);
        setUpdateMessage(config.updateMessage || src.updateDescription || DEFAULT_UPDATE_MESSAGE);
        setChangelog(config.changelog || src.changelog || '');
        setForceUpdate(Boolean(config.forceUpdate ?? src.forceUpdate));
        setEnabled(config.enabled ?? true);
      }

      const publishedCode = config.isPublished
        ? config.versionCode ?? config.published?.latestVersionCode ?? 0
        : 0;
      const draftCode = config.versionCode ?? config.draft?.latestVersionCode ?? 0;
      const suggestedCode =
        publishedCode > 0 ? publishedCode + 1 : draftCode > 0 ? draftCode : 2;
      setManualVersionCode(String(suggestedCode));
      setManualVersionName(`1.0.${suggestedCode}`);
      setVersionNameCustomized(false);
    } catch (err: any) {
      setLoadError(err?.message || 'Firestore থেকে App Update সেটিংস লোড করা যায়নি।');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const urlValidation = useMemo(() => validateApkDownloadUrlClient(apkUrl), [apkUrl]);
  const parsedFileId = useMemo(() => extractGoogleDriveFileId(apkUrl), [apkUrl]);
  const tutorialValidation = useMemo(
    () => validateYouTubeTutorialUrl(tutorialYoutubeUrl),
    [tutorialYoutubeUrl]
  );

  const currentPublishedCode = storedDoc?.isPublished
    ? storedDoc.versionCode ?? storedDoc.published?.latestVersionCode ?? 0
    : 0;
  const currentPublishedName = storedDoc?.isPublished
    ? storedDoc.versionName ?? storedDoc.published?.latestVersionName ?? ''
    : '';
  const currentPublishedForce = Boolean(
    storedDoc?.isPublished && (storedDoc.forceUpdate ?? storedDoc.published?.forceUpdate)
  );
  const currentPublishedHasTutorial = Boolean(
    storedDoc?.isPublished &&
      (storedDoc.tutorialYoutubeUrl || storedDoc.published?.tutorialVideoUrl)
  );

  const handleManualVersionCodeChange = (rawVal: string) => {
    const cleaned = rawVal.replace(/[^\d]/g, '').slice(0, 7);
    setManualVersionCode(cleaned);
    setPublishConfirmation(null);
    setPublishError(null);
    setAutoDetectedHint(null);
    if (!versionNameCustomized && cleaned) {
      const codeNum = Number.parseInt(cleaned, 10);
      if (Number.isInteger(codeNum) && codeNum > 0) {
        setManualVersionName(`1.0.${codeNum}`);
      }
    }
  };

  const handleApkUrlChange = (rawVal: string) => {
    setApkUrl(rawVal);
    setPublishConfirmation(null);
    setPublishError(null);

    if (versionEntryMode === 'manual') {
      const extracted = extractVersionFromApkReference(rawVal);
      if (extracted) {
        setManualVersionCode(String(extracted.versionCode));
        if (!versionNameCustomized) {
          setManualVersionName(extracted.versionName);
        }
        setAutoDetectedHint(
          `লিংক থেকে স্বয়ংক্রিয়ভাবে versionCode ${extracted.versionCode} (v${extracted.versionName}) শনাক্ত হয়েছে`
        );
      } else {
        setAutoDetectedHint(null);
      }
    }
  };

  const handleSelectApkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setApkParsing(true);
    setApkParseError(null);
    setParsedApk(null);
    setPublishConfirmation(null);
    setPublishError(null);
    setAutoDetectedHint(null);

    try {
      const metadata = await parseApkFile(file, EXPECTED_NEXORA_PACKAGE);
      setParsedApk(metadata);
      setVersionEntryMode('apk');
      setManualVersionCode(String(metadata.versionCode));
      setManualVersionName(metadata.versionName);
      setVersionNameCustomized(false);
      showToast(
        `APK যাচাই হয়েছে: v${metadata.versionName} (code ${metadata.versionCode})`,
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'APK ফাইল থেকে ভার্সন তথ্য পড়া যায়নি।';
      setApkParseError(msg);
      showToast(msg, 'error');
    } finally {
      setApkParsing(false);
      e.target.value = '';
    }
  };

  const parsedManualCode = Number.parseInt(manualVersionCode.trim(), 10);
  const effectiveVersionCode =
    versionEntryMode === 'apk'
      ? parsedApk?.versionCode ?? 0
      : Number.isInteger(parsedManualCode)
      ? parsedManualCode
      : 0;
  const effectiveVersionName =
    versionEntryMode === 'apk'
      ? parsedApk?.versionName ?? ''
      : manualVersionName.trim() || (effectiveVersionCode > 0 ? `1.0.${effectiveVersionCode}` : '');

  // Non-blocking warning if versionCode is not newer than current published version
  const versionNotNewerWarning = useMemo(() => {
    if (!storedDoc?.isPublished || currentPublishedCode <= 0 || effectiveVersionCode <= 0) {
      return null;
    }
    if (effectiveVersionCode <= currentPublishedCode) {
      return `লক্ষ্য করুন: নতুন versionCode (${effectiveVersionCode}) বর্তমান প্রকাশিত versionCode (${currentPublishedCode})-এর সমান বা ছোট। যেসব শিক্ষার্থীর ফোনে versionCode ${effectiveVersionCode} বা বেশি ইনস্টল আছে তারা আপডেট পপআপ দেখবে না (তবে লিংক বা মেসেজ সংশোধনের জন্য তবুও Publish করা যাবে)।`;
    }
    return null;
  }, [effectiveVersionCode, storedDoc?.isPublished, currentPublishedCode]);

  const validationError = useMemo(() => {
    if (versionEntryMode === 'apk') {
      if (!parsedApk) {
        return 'APK Scan মোডে আপনার ডিভাইস থেকে Nexora .apk ফাইল সিলেক্ট করুন অথবা Fast Manual মোডে সরাসরি versionCode লিখুন।';
      }
      if (apkParseError) {
        return apkParseError;
      }
      if (parsedApk.packageName !== EXPECTED_NEXORA_PACKAGE) {
        return `প্যাকেজ নাম অবশ্যই ${EXPECTED_NEXORA_PACKAGE} হতে হবে।`;
      }
    } else {
      if (!Number.isInteger(effectiveVersionCode) || effectiveVersionCode < 1 || effectiveVersionCode > 10000000) {
        return 'সঠিক Version Code লিখুন (যেমন: 15 বা 16 — ১ থেকে ১০০০০০০০ এর মধ্যে পূর্ণসংখ্যা)।';
      }
      if (!effectiveVersionName.trim()) {
        return 'Version Name লিখুন (যেমন: 1.0.15)।';
      }
    }

    const trimmedUrl = apkUrl.trim();
    if (enabled || trimmedUrl.length > 0) {
      if (!urlValidation.valid) {
        return (
          urlValidation.error ||
          'সঠিক HTTPS APK ডাউনলোড লিংক দিন (Google Drive বা GitHub Release লিংক)।'
        );
      }
    }

    if (!tutorialValidation.valid) {
      return tutorialValidation.error || 'সঠিক YouTube টিউটোরিয়াল লিংক দিন অথবা ফাঁকা রাখুন।';
    }
    if (!updateTitle.trim()) {
      return 'Update Title লিখুন।';
    }
    if (!updateMessage.trim()) {
      return 'Update Message লিখুন।';
    }
    return null;
  }, [
    versionEntryMode,
    parsedApk,
    apkParseError,
    effectiveVersionCode,
    effectiveVersionName,
    apkUrl,
    enabled,
    urlValidation,
    tutorialValidation,
    updateTitle,
    updateMessage,
  ]);

  const handlePublishUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction !== null) return;

    if (validationError) {
      setPublishError(validationError);
      showToast(validationError, 'error');
      return;
    }

    setBusyAction('publish');
    setPublishConfirmation(null);
    setPublishError(null);
    try {
      const normalizedUrl =
        apkUrl.trim().length > 0 ? urlValidation.normalizedShareUrl || apkUrl.trim() : '';

      const savedDoc = await publishDirectAppUpdate({
        versionCode: effectiveVersionCode,
        versionName: effectiveVersionName.trim(),
        packageName: EXPECTED_NEXORA_PACKAGE,
        apkUrl: normalizedUrl,
        tutorialVideoUrl: tutorialYoutubeUrl.trim(),
        updateTitle: updateTitle.trim(),
        updateMessage: updateMessage.trim(),
        changelog: changelog.trim(),
        forceUpdate,
        enabled,
        apkFileName:
          versionEntryMode === 'apk' && parsedApk ? parsedApk.fileName : null,
        apkFileSizeBytes:
          versionEntryMode === 'apk' && parsedApk ? parsedApk.fileSizeBytes : null,
      });
      setStoredDoc(savedDoc);
      const modeLabel = forceUpdate ? 'Force Update ON' : 'Optional Update';
      const confirmationText = enabled
        ? `Firestore-এ v${savedDoc.versionName} (code ${savedDoc.versionCode}, ${modeLabel}) সফলভাবে Publish করা হয়েছে!`
        : `v${savedDoc.versionName} (code ${savedDoc.versionCode}) সংরক্ষিত হয়েছে (Enabled: Off)।`;
      setPublishConfirmation(confirmationText);
      showToast(confirmationText, 'success');
    } catch (err: any) {
      const errMsg = err?.message || 'Firestore-এ আপডেট Publish করা যায়নি।';
      setPublishError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisableUpdate = async () => {
    if (busyAction !== null) return;
    setBusyAction('disable');
    setPublishConfirmation(null);
    setPublishError(null);
    try {
      const updated = await disableDirectAppUpdate();
      setStoredDoc(updated);
      setEnabled(false);
      showToast('শিক্ষার্থীদের জন্য অ্যাপ আপডেট পপআপ বন্ধ (Disable) করা হয়েছে।', 'info');
    } catch (err: any) {
      const errMsg = err?.message || 'আপডেট Disable করা যায়নি।';
      setPublishError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const previewPayload: PublicAppUpdatePayload = useMemo(() => {
    const versionName =
      effectiveVersionName || currentPublishedName || '1.0.12';
    const versionCode =
      effectiveVersionCode > 0 ? effectiveVersionCode : currentPublishedCode || 12;
    const cleanUrl = urlValidation.normalizedShareUrl || apkUrl.trim();
    const cleanTutorial =
      !tutorialValidation.isEmpty && tutorialValidation.valid ? tutorialValidation.watchUrl : '';
    const isForce = previewMode === 'force' ? true : previewMode === 'optional' ? false : forceUpdate;
    return {
      versionCode,
      versionName,
      packageName: EXPECTED_NEXORA_PACKAGE,
      apkUrl: cleanUrl,
      latestVersionName: versionName,
      latestVersionCode: versionCode,
      minSupportedVersionCode: 1,
      apkDriveUrl: cleanUrl,
      tutorialVideoUrl: cleanTutorial,
      tutorialYoutubeUrl: cleanTutorial,
      driveFileId: parsedFileId,
      directDownloadUrl: urlValidation.directDownloadUrl || null,
      proxyDownloadUrl: null,
      updateTitle: updateTitle.trim() || DEFAULT_UPDATE_TITLE,
      updateDescription: updateMessage.trim() || DEFAULT_UPDATE_MESSAGE,
      changelog: changelog.trim(),
      forceUpdate: isForce,
      optionalUpdate: !isForce,
      maintenanceMode: false,
      maintenanceMessage: '',
      publishedAt: storedDoc?.publishedAt || new Date().toISOString(),
    };
  }, [
    effectiveVersionName,
    effectiveVersionCode,
    currentPublishedName,
    currentPublishedCode,
    urlValidation,
    apkUrl,
    tutorialValidation,
    previewMode,
    forceUpdate,
    parsedFileId,
    updateTitle,
    updateMessage,
    changelog,
    storedDoc?.publishedAt,
  ]);

  if (isLoading) {
    return (
      <div className="p-12 flex flex-col items-center justify-center text-[var(--text-secondary)] space-y-3">
        <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-primary)]" />
        <span className="text-xs font-semibold">Firestore থেকে App Update তথ্য লোড হচ্ছে...</span>
      </div>
    );
  }

  const isCurrentlyPublished = Boolean(storedDoc?.isPublished);

  return (
    <div id="admin-app-update-tab" className="space-y-6">
      {/* Header & Current Published Version Banner */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-600/15 to-violet-600/15 border border-blue-500/25 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="nx-h2 text-[var(--text-heading)]">
                  Android APK Update Manager
                </h2>
                <span className="text-xs font-mono text-[var(--text-secondary)]">
                  · {EXPECTED_NEXORA_PACKAGE}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-2xl leading-relaxed">
                GitHub APK-এর Version Code সরাসরি লিখে (সবচেয়ে দ্রুত) অথবা লোকাল APK স্ক্যান করে Google Drive বা GitHub Release লিংকসহ সরাসরি Firestore-এ আপডেট Publish করুন।
              </p>
            </div>
          </div>

          <div className="w-full lg:w-auto flex flex-wrap items-center gap-3 bg-[var(--surface-secondary)] px-4 py-3 rounded-2xl border border-[var(--border-color)]">
            <div className="flex items-center gap-2.5">
              {isCurrentlyPublished ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              ) : (
                <XCircle className="w-5 h-5 text-slate-500 flex-shrink-0" />
              )}
              <div>
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Currently Published
                </p>
                <p className="text-xs font-bold text-[var(--text-primary)]">
                  {isCurrentlyPublished
                    ? `Enabled · v${currentPublishedName} (code ${currentPublishedCode})`
                    : 'Updates Disabled'}
                </p>
                {isCurrentlyPublished && (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {currentPublishedForce ? 'Force Update ON' : 'Optional Update'}
                    {currentPublishedHasTutorial ? ' · YouTube Tutorial Ready' : ' · No Tutorial'}
                  </p>
                )}
                {storedDoc?.publishedAt && (
                  <p className="text-[10px] font-mono text-[var(--text-secondary)]">
                    Published: {new Date(storedDoc.publishedAt).toLocaleString()}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </AnimatedView>

      {loadError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadConfig}
            className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {publishConfirmation && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span className="font-semibold">{publishConfirmation}</span>
        </div>
      )}

      {publishError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span className="font-semibold leading-relaxed">{publishError}</span>
        </div>
      )}

      <form noValidate onSubmit={handlePublishUpdate} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Version Entry + Download Link + Tutorial + Update Mode */}
        <div className="lg:col-span-7 space-y-5">
          {/* Step 1: Version Code & Version Name (Fast Manual or APK Scan) */}
          <AnimatedView>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
                <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2">
                  <FileArchive className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>১. অ্যাপ ভার্সন নির্ধারণ</span>
                </h3>
                <div className="inline-flex rounded-xl bg-[var(--surface-secondary)] p-1 border border-[var(--border-color)]">
                  <button
                    type="button"
                    onClick={() => {
                      setVersionEntryMode('manual');
                      setPublishError(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                      versionEntryMode === 'manual'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Fast Manual</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVersionEntryMode('apk');
                      setPublishError(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                      versionEntryMode === 'apk'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Upload className="w-3 h-3" />
                    <span>APK Scan</span>
                  </button>
                </div>
              </div>

              {versionEntryMode === 'manual' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-bold text-[var(--text-primary)]">
                          Version Code (যেমন: 15)
                        </label>
                        {currentPublishedCode > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              handleManualVersionCodeChange(String(currentPublishedCode + 1))
                            }
                            className="text-[10px] font-mono font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            Next: {currentPublishedCode + 1}
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={manualVersionCode}
                        onChange={(e) => handleManualVersionCodeChange(e.target.value)}
                        placeholder="15"
                        className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-sm font-mono font-bold text-blue-600 dark:text-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[var(--text-primary)] block">
                        Version Name (যেমন: 1.0.15)
                      </label>
                      <input
                        type="text"
                        value={manualVersionName}
                        onChange={(e) => {
                          setManualVersionName(e.target.value.slice(0, 40));
                          setVersionNameCustomized(true);
                          setPublishConfirmation(null);
                          setPublishError(null);
                        }}
                        placeholder="1.0.15"
                        className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-sm font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    GitHub-এ তৈরি APK নামের শেষের সংখ্যা (যেমন <code className="font-mono">Nexora-v1.0.15-code15.apk</code> হলে <code className="font-mono font-bold text-[var(--text-primary)]">15</code>) লিখলেই হবে — ফাইল ডাউনলোড বা স্ক্যান ছাড়াই সাথে সাথে Publish করা যাবে।
                  </p>

                  {autoDetectedHint && (
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>{autoDetectedHint}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    onChange={handleSelectApkFile}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={apkParsing || busyAction !== null}
                    className="w-full p-4 rounded-2xl border-2 border-dashed border-blue-500/35 hover:border-blue-500/70 bg-blue-500/5 hover:bg-blue-500/10 transition-all flex flex-col sm:flex-row items-center justify-between gap-3 cursor-pointer disabled:opacity-60 text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
                        {apkParsing ? (
                          <RefreshCw className="w-5 h-5 animate-spin" />
                        ) : (
                          <Upload className="w-5 h-5" />
                        )}
                      </div>
                      <div>
                        <p className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
                          {apkParsing
                            ? 'AndroidManifest.xml বিশ্লেষণ করা হচ্ছে...'
                            : parsedApk
                            ? `Selected: ${parsedApk.fileName}`
                            : 'Select APK (ফোন বা পিসি থেকে .apk সিলেক্ট করুন)'}
                        </p>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          শুধুমাত্র AndroidManifest.xml পড়া হবে; APK ফাইল Firebase-এ আপলোড হবে না।
                        </p>
                      </div>
                    </div>
                    <span className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold whitespace-nowrap">
                      {parsedApk ? 'Change APK' : 'Select APK'}
                    </span>
                  </button>

                  {apkParseError && (
                    <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                        <span>{apkParseError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setApkParseError(null);
                          setVersionEntryMode('manual');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-[11px] font-bold whitespace-nowrap cursor-pointer self-start sm:self-center"
                      >
                        Fast Manual-এ যান
                      </button>
                    </div>
                  )}

                  {parsedApk && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                          <span className="text-[11px] text-[var(--text-secondary)] block">
                            Version Name
                          </span>
                          <span className="text-sm font-mono font-bold text-[var(--text-primary)]">
                            {parsedApk.versionName}
                          </span>
                        </div>

                        <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                          <span className="text-[11px] text-[var(--text-secondary)] block">
                            Version Code
                          </span>
                          <span className="text-sm font-mono font-bold text-blue-600 dark:text-blue-400">
                            {parsedApk.versionCode}
                          </span>
                        </div>

                        <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                          <span className="text-[11px] text-[var(--text-secondary)] block">
                            File Size
                          </span>
                          <span className="text-sm font-mono font-bold text-[var(--text-primary)]">
                            {formatApkSize(parsedApk.fileSizeBytes)}
                          </span>
                        </div>
                      </div>

                      <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
                          <PackageCheck className="w-4 h-4 flex-shrink-0" />
                          <span>Package Verified: {parsedApk.packageName}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--text-secondary)] truncate max-w-full">
                          {parsedApk.fileName}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {versionNotNewerWarning && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{versionNotNewerWarning}</span>
                </div>
              )}
            </div>
          </AnimatedView>

          {/* Step 2: APK Download Link, YouTube Tutorial & Update Details */}
          <AnimatedView staggerIndex={1}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
                <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2">
                  <HardDriveDownload className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>২. ডাউনলোড লিংক, টিউটোরিয়াল ও আপডেট তথ্য</span>
                </h3>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Drive / GitHub / HTTPS
                </span>
              </div>

              {/* APK Download URL (Google Drive, GitHub Release, or Direct HTTPS) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>APK Download Link (Google Drive বা GitHub Release)</span>
                  </label>
                  {urlValidation.valid && urlValidation.sourceType && (
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                      {urlValidation.sourceType === 'drive' && parsedFileId
                        ? `Drive ID: ${parsedFileId.slice(0, 14)}...`
                        : urlValidation.sourceType === 'github'
                        ? 'GitHub Release ✓'
                        : 'Direct HTTPS ✓'}
                    </span>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={apkUrl}
                    onChange={(e) => handleApkUrlChange(e.target.value)}
                    placeholder="https://github.com/.../releases/download/.../Nexora-v1.0.15-code15.apk অথবা Drive লিংক"
                    className="flex-1 px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  {urlValidation.valid && (
                    <button
                      type="button"
                      onClick={() => void openExternalUpdateUrl(apkUrl)}
                      className="px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-blue-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
                    >
                      Open Link
                    </button>
                  )}
                </div>

                {apkUrl.trim().length > 0 && !urlValidation.valid && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                    {urlValidation.error}
                  </p>
                )}

                <p className="text-[11px] text-[var(--text-secondary)]">
                  Google Drive হলে <strong className="text-[var(--text-primary)]">Anyone with the link → Viewer</strong> অন রাখুন; আর GitHub Release-এর <code className="font-mono">.apk</code> লিংক দিলে শিক্ষার্থীর ফোনে এক ক্লিকেই সরাসরি ডাউনলোড শুরু হবে।
                </p>
              </div>

              {/* YouTube Tutorial URL (Optional) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Play className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>YouTube Tutorial URL (ঐচ্ছিক)</span>
                  </label>
                  {!tutorialValidation.isEmpty && tutorialValidation.valid && tutorialValidation.videoId && (
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                      Video ID: {tutorialValidation.videoId}
                    </span>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={tutorialYoutubeUrl}
                    onChange={(e) => {
                      setTutorialYoutubeUrl(e.target.value);
                      setPublishConfirmation(null);
                      setPublishError(null);
                    }}
                    placeholder="https://youtu.be/... বা youtube.com/watch?v=... বা /shorts/..."
                    className="flex-1 px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  {!tutorialValidation.isEmpty && tutorialValidation.valid && (
                    <button
                      type="button"
                      onClick={() => void openExternalUpdateUrl(tutorialValidation.watchUrl)}
                      className="px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-indigo-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
                    >
                      Test Video
                    </button>
                  )}
                </div>

                {!tutorialValidation.isEmpty && !tutorialValidation.valid && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                    {tutorialValidation.error}
                  </p>
                )}
                <p className="text-[11px] text-[var(--text-secondary)]">
                  ফাঁকা রাখলে আপডেট পপআপে টিউটোরিয়াল কার্ডটি লুকানো থাকবে। watch, youtu.be এবং Shorts লিংক সমর্থিত।
                </p>
              </div>

              {/* Force Update ON/OFF Toggle */}
              <label
                className={`p-4 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                  forceUpdate
                    ? 'bg-indigo-500/10 border-indigo-500/35'
                    : 'bg-[var(--surface-secondary)] border-[var(--border-color)]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <Lock
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      forceUpdate ? 'text-indigo-600 dark:text-indigo-300' : 'text-[var(--text-secondary)]'
                    }`}
                  />
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      Force Update {forceUpdate ? '(ON)' : '(OFF)'}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] leading-relaxed block mt-0.5">
                      {forceUpdate
                        ? 'চালু থাকলে পুরোনো ভার্সনের শিক্ষার্থীরা Close বা "পরে করব" দেখবে না; আপডেট না করা পর্যন্ত মূল অ্যাপে প্রবেশ বন্ধ থাকবে।'
                        : 'বন্ধ থাকলে পুরোনো ভার্সনের শিক্ষার্থীরা "পরে করব" চেপে পপআপ বন্ধ করে অ্যাপ ব্যবহার করতে পারবে।'}
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={forceUpdate}
                  onChange={(e) => {
                    setForceUpdate(e.target.checked);
                    setPublishConfirmation(null);
                  }}
                  className="w-4 h-4 accent-indigo-600 cursor-pointer shrink-0"
                />
              </label>

              {/* Update Title */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-primary)] block">
                  Update Title
                </label>
                <input
                  type="text"
                  value={updateTitle}
                  onChange={(e) => setUpdateTitle(e.target.value)}
                  maxLength={160}
                  placeholder={DEFAULT_UPDATE_TITLE}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              {/* Update Message */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-primary)] block">
                  Update Message
                </label>
                <textarea
                  rows={2}
                  value={updateMessage}
                  onChange={(e) => setUpdateMessage(e.target.value)}
                  maxLength={2000}
                  placeholder={DEFAULT_UPDATE_MESSAGE}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
                />
              </div>

              {/* What's New / Changelog */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-primary)] block">
                  What&apos;s New / Changelog (ঐচ্ছিক)
                </label>
                <textarea
                  rows={3}
                  value={changelog}
                  onChange={(e) => setChangelog(e.target.value)}
                  maxLength={4000}
                  placeholder="• নতুন পারফরম্যান্স উন্নতি&#10;• বাগ ফিক্স এবং উন্নত অভিজ্ঞতা"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
                />
              </div>

              {/* Enable Update Toggle */}
              <label className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-[var(--text-primary)] block">
                    Enable Update Popup
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    চালু থাকলে পুরোনো ভার্সনের শিক্ষার্থীরা অ্যাপ ওপেন করলে আপডেট পপআপ দেখবে।
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 cursor-pointer"
                />
              </label>
            </div>
          </AnimatedView>
        </div>

        {/* Right Column: Publish Actions, Preview & Guide */}
        <div className="lg:col-span-5 space-y-5">
          <AnimatedView staggerIndex={2}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
              <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>পাবলিশ কন্ট্রোল (Firestore Direct)</span>
              </h3>

              <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)] font-medium">Target Version</span>
                <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                  {effectiveVersionCode > 0
                    ? `v${effectiveVersionName} (code ${effectiveVersionCode})`
                    : 'Not set'}
                </span>
              </div>

              {validationError && (
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>{validationError}</span>
                </div>
              )}

              {publishError && (
                <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>{publishError}</span>
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className={`w-full min-h-[48px] px-4 py-3 rounded-2xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 ${
                    validationError ? 'opacity-75' : ''
                  }`}
                >
                  {busyAction === 'publish' ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Firestore-এ সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Rocket className="w-4 h-4" />
                      <span>Publish Update</span>
                    </>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('optional')}
                    className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-indigo-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>Optional Preview</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewMode('force')}
                    className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-indigo-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>Force Preview</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDisableUpdate}
                  disabled={busyAction !== null || !isCurrentlyPublished}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-45"
                >
                  {busyAction === 'disable' ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>বন্ধ করা হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <PowerOff className="w-4 h-4" />
                      <span>Disable Update</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </AnimatedView>

          <AnimatedView staggerIndex={3}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-heading)]">
                <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>সবচেয়ে দ্রুত আপডেট প্রকাশের ধাপ</span>
              </div>
              <ol className="text-[11px] text-[var(--text-secondary)] space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  GitHub Actions বিল্ড শেষে তৈরি হওয়া{' '}
                  <code className="font-mono">Nexora-v1.0.xx-codexx.apk</code>-এর{' '}
                  <strong className="text-[var(--text-primary)]">GitHub Release লিংক</strong> কপি করুন (অথবা Google Drive-এ আপলোড করে <strong className="text-[var(--text-primary)]">Anyone with the link → Viewer</strong> দিন)।
                </li>
                <li>
                  এখানে <strong className="text-[var(--text-primary)]">APK Download Link</strong> ঘরে লিংকটি পেস্ট করুন — GitHub Release লিংক দিলে{' '}
                  <code className="font-mono">versionCode</code> ও <code className="font-mono">versionName</code> নিজে থেকেই বসে যাবে (অথবা Fast Manual ঘরে কোড লিখুন)।
                </li>
                <li>
                  প্রয়োজনমতো Force Update ON/OFF ও YouTube টিউটোরিয়াল সেট করে <strong className="text-[var(--text-primary)]">Publish Update</strong> চাপুন — সাথে সাথে পুরোনো সব ভার্সনে আপডেট দেখাবে।
                </li>
              </ol>
            </div>
          </AnimatedView>
        </div>
      </form>

      {previewMode === 'optional' && (
        <OptionalUpdateDialog
          installedVersionName="1.0.10"
          installedVersionCode={Math.max(1, (previewPayload.latestVersionCode || 2) - 1)}
          update={previewPayload}
          isPreview={true}
          onDismissLater={() => setPreviewMode(null)}
        />
      )}

      {previewMode === 'force' && (
        <MandatoryUpdateScreen
          mode="mandatory"
          installedVersionName="1.0.10"
          installedVersionCode={Math.max(1, (previewPayload.latestVersionCode || 2) - 1)}
          update={previewPayload}
          isPreview={true}
          onExitPreview={() => setPreviewMode(null)}
        />
      )}
    </div>
  );
};
