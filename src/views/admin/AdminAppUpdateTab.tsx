import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import { MandatoryUpdateScreen } from '../../components/update/MandatoryUpdateScreen';
import { OptionalUpdateDialog } from '../../components/update/OptionalUpdateDialog';
import {
  disableAdminAppUpdate,
  extractGoogleDriveFileId,
  formatApkSize,
  getAdminAppUpdateConfig,
  publishAdminAppUpdateConfig,
  saveAdminAppUpdateConfig,
  testAdminAppUpdateLink,
  validateGoogleDriveUrlClient,
} from '../../lib/appUpdateService';
import type {
  AppUpdateConfigFields,
  AppUpdateLinkTestResult,
  PublicAppUpdatePayload,
  StoredAppUpdateDocument,
} from '../../types/appUpdate';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileCheck2,
  HardDriveDownload,
  HelpCircle,
  Link2,
  PowerOff,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Smartphone,
  Wrench,
  XCircle,
  Video,
} from 'lucide-react';

const EMPTY_FORM: AppUpdateConfigFields = {
  latestVersionName: '1.0.0',
  latestVersionCode: 1,
  minSupportedVersionCode: 1,
  apkDriveUrl: '',
  tutorialVideoUrl: '',
  updateTitle: 'A New Version Is Available',
  updateDescription:
    'নতুন ফিচার, পারফরম্যান্স উন্নতি এবং নিরাপত্তা আপডেট পেতে Nexora-এর সর্বশেষ সংস্করণটি আপডেট করুন।',
  forceUpdate: false,
  optionalUpdate: false,
  maintenanceMode: false,
  maintenanceMessage:
    'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
};

export const AdminAppUpdateTab: React.FC = () => {
  const { showToast } = useApp();

  const [storedDoc, setStoredDoc] = useState<StoredAppUpdateDocument | null>(null);
  const [form, setForm] = useState<AppUpdateConfigFields>(EMPTY_FORM);
  const [isLoading, setIsLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    'save' | 'publish' | 'disable' | 'test' | null
  >(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [linkTestResult, setLinkTestResult] = useState<AppUpdateLinkTestResult | null>(null);
  const [previewMode, setPreviewMode] = useState<
    'mandatory' | 'maintenance' | 'optional' | null
  >(null);

  const loadConfig = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await getAdminAppUpdateConfig();
      setStoredDoc(res.config);
      setForm(res.config.draft || EMPTY_FORM);
    } catch (err: any) {
      setLoadError(err?.message || 'App Update কনফিগারেশন লোড করা যায়নি।');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const parsedFileId = useMemo(
    () => extractGoogleDriveFileId(form.apkDriveUrl),
    [form.apkDriveUrl]
  );

  const previewPayload: PublicAppUpdatePayload = useMemo(
    () => ({
      latestVersionName: form.latestVersionName || '1.0.1',
      latestVersionCode: Math.max(1, Number(form.latestVersionCode) || 2),
      minSupportedVersionCode: Math.max(1, Number(form.minSupportedVersionCode) || 1),
      apkDriveUrl: form.apkDriveUrl,
      tutorialVideoUrl: form.tutorialVideoUrl || '',
      driveFileId: parsedFileId,
      directDownloadUrl: parsedFileId
        ? `https://drive.usercontent.google.com/download?id=${parsedFileId}&export=download&confirm=t`
        : null,
      proxyDownloadUrl: '/api/app-update/download',
      updateTitle: form.updateTitle || 'A New Version Is Available',
      updateDescription: form.updateDescription,
      forceUpdate: form.forceUpdate,
      optionalUpdate: form.optionalUpdate,
      maintenanceMode: form.maintenanceMode,
      maintenanceMessage: form.maintenanceMessage,
      publishedAt: storedDoc?.publishedAt || new Date().toISOString(),
    }),
    [form, parsedFileId, storedDoc?.publishedAt]
  );

  const validateClientForm = (requireDriveUrl: boolean): string | null => {
    if (!form.latestVersionName.trim()) {
      return 'Latest Version Name প্রদান করুন (যেমন: 1.0.6)।';
    }
    const latestCode = Number(form.latestVersionCode);
    const minCode = Number(form.minSupportedVersionCode);
    if (!Number.isInteger(latestCode) || latestCode < 1) {
      return 'Latest Version Code অবশ্যই একটি ধনাত্মক পূর্ণসংখ্যা হতে হবে।';
    }
    if (!Number.isInteger(minCode) || minCode < 1) {
      return 'Min Supported Version Code অবশ্যই ১ বা তার বেশি পূর্ণসংখ্যা হতে হবে।';
    }
    if (minCode > latestCode) {
      return 'Min Supported Version Code কখনোই Latest Version Code-এর চেয়ে বড় হতে পারবে না।';
    }
    if (form.apkDriveUrl.trim()) {
      const urlCheck = validateGoogleDriveUrlClient(form.apkDriveUrl);
      if (!urlCheck.valid) {
        return urlCheck.error || 'সঠিক Google Drive APK শেয়ার লিংক দিন।';
      }
    } else if (requireDriveUrl && !form.maintenanceMode) {
      return 'আপডেট Publish করার আগে Google Drive APK শেয়ার লিংক দিন।';
    }
    if (form.maintenanceMode && !form.maintenanceMessage.trim()) {
      return 'Maintenance Mode চালু থাকলে Maintenance Message লিখুন।';
    }
    return null;
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const errMsg = validateClientForm(false);
    if (errMsg) {
      showToast(errMsg, 'error');
      return;
    }

    setBusyAction('save');
    try {
      const res = await saveAdminAppUpdateConfig(form);
      setStoredDoc(res.config);
      setForm(res.config.draft);
      showToast('আপডেট কনফিগারেশন ড্রাফট হিসেবে সংরক্ষিত হয়েছে!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'কনফিগারেশন সংরক্ষণ ব্যর্থ হয়েছে।', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishUpdate = async () => {
    const errMsg = validateClientForm(true);
    if (errMsg) {
      showToast(errMsg, 'error');
      return;
    }

    setBusyAction('publish');
    try {
      const res = await publishAdminAppUpdateConfig(form);
      setStoredDoc(res.config);
      setForm(res.config.draft);
      showToast(
        res.config.status === 'maintenance'
          ? 'Maintenance Mode লাইভ করা হয়েছে!'
          : `v${res.config.published?.latestVersionName} আপডেট সফলভাবে Publish করা হয়েছে!`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'আপডেট Publish করা যায়নি।', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisableUpdate = async () => {
    setBusyAction('disable');
    try {
      const res = await disableAdminAppUpdate();
      setStoredDoc(res.config);
      showToast('লাইভ অ্যাপ আপডেট ও মেইনটেন্যান্স বন্ধ (Disable) করা হয়েছে।', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Disable করা যায়নি।', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestLink = async () => {
    const urlCheck = validateGoogleDriveUrlClient(form.apkDriveUrl);
    if (!urlCheck.valid) {
      setLinkTestResult({
        ok: false,
        valid: false,
        fileId: null,
        normalizedShareUrl: form.apkDriveUrl,
        resolvedDownloadUrl: null,
        fileName: null,
        contentType: null,
        contentLength: null,
        isApkZipSignature: false,
        requiresConfirmationBypass: false,
        error: urlCheck.error,
      });
      showToast(urlCheck.error || 'সঠিক Google Drive লিংক দিন।', 'error');
      return;
    }

    setBusyAction('test');
    setLinkTestResult(null);
    try {
      const res = await testAdminAppUpdateLink(form.apkDriveUrl.trim());
      setLinkTestResult(res);
      if (res.ok && res.valid) {
        showToast('Google Drive APK লিংক যাচাই সফল হয়েছে!', 'success');
      } else {
        showToast(res.error || 'লিংক যাচাইয়ে সমস্যা পাওয়া গেছে।', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'ডাউনলোড লিংক টেস্ট করা যায়নি।', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  if (isLoading) {
    return (
      <div className="p-12 flex flex-col items-center justify-center text-[var(--text-secondary)] space-y-3">
        <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-primary)]" />
        <span className="text-xs font-semibold">App Update সেটিংস লোড করা হচ্ছে...</span>
      </div>
    );
  }

  const published = storedDoc?.published;
  const liveStatus = storedDoc?.status || 'disabled';

  return (
    <div id="admin-app-update-tab" className="space-y-6">
      {/* Status Overview Banner */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-600/15 to-violet-600/15 border border-blue-500/25 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="nx-h2 text-[var(--text-heading)]">
                  Android APK Update Management
                </h2>
                <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-mono font-bold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                  com.nexora.education
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-2xl leading-relaxed">
                Google Drive-এ হোস্ট করা নতুন APK রিলিজ, Mandatory/Optional আপডেট এবং Maintenance Mode নিয়ন্ত্রণ করুন।
              </p>
            </div>
          </div>

          {/* Live Published Status Box */}
          <div className="w-full lg:w-auto flex flex-wrap items-center gap-3 bg-[var(--surface-secondary)] px-4 py-3 rounded-2xl border border-[var(--border-color)]">
            <div className="flex items-center gap-2">
              {liveStatus === 'active' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : liveStatus === 'maintenance' ? (
                <Wrench className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              ) : (
                <XCircle className="w-4 h-4 text-slate-500" />
              )}
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Live Status
                </p>
                <p className="text-xs font-bold text-[var(--text-primary)]">
                  {liveStatus === 'active'
                    ? `Published • v${published?.latestVersionName} (#${published?.latestVersionCode})`
                    : liveStatus === 'maintenance'
                    ? 'Maintenance Mode Active'
                    : 'Updates Disabled'}
                </p>
              </div>
            </div>

            {storedDoc?.isPublished && published && (
              <div className="pl-3 border-l border-[var(--border-color)] text-[11px] font-mono text-[var(--text-secondary)]">
                <div>Min Build: #{published.minSupportedVersionCode}</div>
                <div>
                  Mode:{' '}
                  {published.maintenanceMode
                    ? 'Maintenance'
                    : published.forceUpdate
                    ? 'Mandatory'
                    : published.optionalUpdate
                    ? 'Optional'
                    : 'Info Only'}
                </div>
              </div>
            )}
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

      {/* Main Configuration & Actions Grid */}
      <form onSubmit={handleSaveConfig} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Update Configuration Fields */}
        <div className="lg:col-span-7 space-y-5">
          <AnimatedView>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
                <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2">
                  <HardDriveDownload className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>রিলিজ ও ভার্সন কনফিগারেশন</span>
                </h3>
                {storedDoc?.updatedAt && storedDoc.updatedBy !== 'system' && (
                  <span className="text-[11px] text-[var(--text-secondary)] font-mono">
                    Saved: {new Date(storedDoc.updatedAt).toLocaleString()}
                  </span>
                )}
              </div>

              {/* Version Name + Version Code + Min Supported */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[var(--text-primary)] block">
                    Latest Version Name
                  </label>
                  <input
                    type="text"
                    value={form.latestVersionName}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, latestVersionName: e.target.value }))
                    }
                    placeholder="1.0.6"
                    className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    required
                  />
                  <p className="text-[11px] text-[var(--text-secondary)]">যেমন: 1.0.6</p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[var(--text-primary)] block">
                    Latest Version Code
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={form.latestVersionCode}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        latestVersionCode: Math.max(1, parseInt(e.target.value || '1', 10)),
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    required
                  />
                  <p className="text-[11px] text-[var(--text-secondary)]">Gradle versionCode</p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[var(--text-primary)] block">
                    Min Supported Code
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={form.minSupportedVersionCode}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        minSupportedVersionCode: Math.max(1, parseInt(e.target.value || '1', 10)),
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    required
                  />
                  <p className="text-[11px] text-[var(--text-secondary)]">এর নিচে Mandatory ব্লক</p>
                </div>
              </div>

              {/* Google Drive APK URL */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Google Drive APK Share URL</span>
                  </label>
                  {parsedFileId && (
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                      ID: {parsedFileId.slice(0, 14)}...
                    </span>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={form.apkDriveUrl}
                    onChange={(e) => {
                      setForm((prev) => ({ ...prev, apkDriveUrl: e.target.value }));
                      setLinkTestResult(null);
                    }}
                    placeholder="https://drive.google.com/file/d/FILE_ID/view?usp=sharing"
                    className="flex-1 px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <button
                    type="button"
                    onClick={handleTestLink}
                    disabled={busyAction !== null}
                    className="px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-blue-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {busyAction === 'test' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Testing...</span>
                      </>
                    ) : (
                      <>
                        <FileCheck2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Test Download Link</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Live Drive Link Test Result */}
                {linkTestResult && (
                  <div
                    className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${
                      linkTestResult.ok && linkTestResult.valid
                        ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold">
                      {linkTestResult.ok && linkTestResult.valid ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          <span>APK লিংক যাচাই সফল (Verified Android APK)</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                          <span>লিংক যাচাই ব্যর্থ হয়েছে</span>
                        </>
                      )}
                    </div>
                    {linkTestResult.ok && linkTestResult.valid ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] font-mono opacity-90">
                        <div>File: {linkTestResult.fileName || 'nexora-update.apk'}</div>
                        <div>Size: {formatApkSize(linkTestResult.contentLength)}</div>
                        <div>ZIP/APK Header: Verified (PK)</div>
                        <div>
                          Drive Virus-Scan Bypass:{' '}
                          {linkTestResult.requiresConfirmationBypass ? 'Auto-Handled' : 'Direct'}
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] leading-relaxed">{linkTestResult.error}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Tutorial Video URL */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Tutorial Video URL (YouTube / Google Drive)</span>
                </label>
                <input
                  type="url"
                  value={form.tutorialVideoUrl || ''}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, tutorialVideoUrl: e.target.value }))
                  }
                  placeholder="https://www.youtube.com/watch?v=... or Google Drive video link"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                <p className="text-[11px] text-[var(--text-secondary)]">
                  শিক্ষার্থীদের আপডেট ইনস্টল করার নিয়ম দেখানোর জন্য YouTube বা Google Drive ভিডিও লিংক দিন।
                </p>
              </div>

              {/* Update Title & Description */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-primary)] block">
                  Update Title
                </label>
                <input
                  type="text"
                  value={form.updateTitle}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, updateTitle: e.target.value }))
                  }
                  placeholder="A New Version Is Available"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-primary)] block">
                  Update Description / Release Notes
                </label>
                <textarea
                  rows={3}
                  value={form.updateDescription}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, updateDescription: e.target.value }))
                  }
                  placeholder="নতুন ভার্সনে যা যা যুক্ত হয়েছে..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
                />
              </div>

              {/* Update Policy Switches */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <label className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between gap-2 cursor-pointer">
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      Force Update
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      বাধ্যতামূলক আপডেট
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.forceUpdate}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setForm((prev) => ({
                        ...prev,
                        forceUpdate: checked,
                        optionalUpdate: checked ? false : prev.optionalUpdate,
                      }));
                    }}
                    className="w-4 h-4 accent-blue-600 cursor-pointer"
                  />
                </label>

                <label className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between gap-2 cursor-pointer">
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      Optional Update
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      &ldquo;Later&rdquo; বাটনসহ
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.optionalUpdate}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setForm((prev) => ({
                        ...prev,
                        optionalUpdate: checked,
                        forceUpdate: checked ? false : prev.forceUpdate,
                      }));
                    }}
                    className="w-4 h-4 accent-blue-600 cursor-pointer"
                  />
                </label>

                <label className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between gap-2 cursor-pointer">
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      Maintenance
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      অ্যাপ সাময়িক বন্ধ
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.maintenanceMode}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, maintenanceMode: e.target.checked }))
                    }
                    className="w-4 h-4 accent-amber-600 cursor-pointer"
                  />
                </label>
              </div>

              {/* Maintenance Message */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-primary)] block">
                  Maintenance Message
                </label>
                <textarea
                  rows={2}
                  value={form.maintenanceMessage}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, maintenanceMessage: e.target.value }))
                  }
                  placeholder="সার্ভার মেইনটেন্যান্সের সময় শিক্ষার্থীদের দেখানো বার্তা..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-amber-500/30 resize-none"
                />
              </div>
            </div>
          </AnimatedView>
        </div>

        {/* Right Column: Actions, Preview & Guide */}
        <div className="lg:col-span-5 space-y-5">
          <AnimatedView staggerIndex={1}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
              <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>অ্যাকশন ও পাবলিশ কন্ট্রোল</span>
              </h3>

              <div className="space-y-2.5">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-blue-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'save' ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Save Update Configuration</span>
                    </>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewMode(form.maintenanceMode ? 'maintenance' : 'mandatory')
                    }
                    className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-indigo-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Preview Update Screen</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewMode('optional')}
                    className="min-h-[44px] px-3 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-indigo-500/10 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Eye className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Preview Optional</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handlePublishUpdate}
                  disabled={busyAction !== null}
                  className="w-full min-h-[48px] px-4 py-3 rounded-2xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'publish' ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Publish হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Rocket className="w-4 h-4" />
                      <span>Publish Update</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDisableUpdate}
                  disabled={busyAction !== null || !storedDoc?.isPublished}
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

          <AnimatedView staggerIndex={2}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-heading)]">
                <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Google Drive ও APK আপলোড নির্দেশিকা</span>
              </div>
              <ol className="text-[11px] text-[var(--text-secondary)] space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  নতুন APK বিল্ড করার সময় অবশ্যই আগের মতো একই{' '}
                  <code className="font-mono text-[var(--text-primary)]">com.nexora.education</code>{' '}
                  প্যাকেজ আইডি ও কী-স্টোর ব্যবহার করুন এবং <code className="font-mono">versionCode</code>{' '}
                  ১ বাড়ান।
                </li>
                <li>
                  APK ফাইলটি Google Drive-এ আপলোড করে Share →{' '}
                  <span className="font-semibold text-[var(--text-primary)]">
                    &ldquo;Anyone with the link&rdquo; → Viewer
                  </span>{' '}
                  সিলেক্ট করুন।
                </li>
                <li>
                  শেয়ার লিংক পেস্ট করে{' '}
                  <span className="font-semibold text-[var(--text-primary)]">Test Download Link</span>{' '}
                  দিয়ে যাচাই করুন, তারপর{' '}
                  <span className="font-semibold text-[var(--text-primary)]">Publish Update</span>{' '}
                  চাপুন।
                </li>
              </ol>
            </div>
          </AnimatedView>
        </div>
      </form>

      {/* Admin Live Preview Overlays */}
      {(previewMode === 'mandatory' || previewMode === 'maintenance') && (
        <MandatoryUpdateScreen
          mode={previewMode}
          installedVersionName="1.0.0"
          installedVersionCode={1}
          update={previewPayload}
          isPreview={true}
          onExitPreview={() => setPreviewMode(null)}
          onRecheck={() => showToast('Preview মোডে রিকানেক্ট টেস্ট সম্পন্ন হয়েছে।', 'info')}
        />
      )}

      {previewMode === 'optional' && (
        <OptionalUpdateDialog
          installedVersionName="1.0.0"
          installedVersionCode={1}
          update={previewPayload}
          isPreview={true}
          onDismissLater={() => setPreviewMode(null)}
        />
      )}
    </div>
  );
};
