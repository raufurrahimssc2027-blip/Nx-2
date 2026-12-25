import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  cancelNativeApkDownload,
  canRequestPackageInstalls,
  getNativeDownloadStatus,
  installDownloadedApk,
  openInstallUnknownAppsSettings,
  startNativeApkDownload,
  subscribeApkDownloadProgress,
} from './appUpdateService';
import type { ApkDownloadProgress, PublicAppUpdatePayload } from '../types/appUpdate';

export interface UseApkUpdaterOptions {
  update: PublicAppUpdatePayload | null;
  isPreview?: boolean;
}

export function useApkUpdater({ update, isPreview = false }: UseApkUpdaterOptions) {
  const [progress, setProgress] = useState<ApkDownloadProgress>({
    status: 'idle',
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  });
  const [needsUnknownAppsPermission, setNeedsUnknownAppsPermission] = useState(false);
  const [installLaunching, setInstallLaunching] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const waitingForPermissionReturnRef = useRef(false);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  // Subscribe to native DownloadManager progress events and restore ready APK status if already downloaded
  useEffect(() => {
    if (isPreview || !(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android')) return;
    let active = true;
    let removeListener: (() => void) | null = null;

    void getNativeDownloadStatus().then((st) => {
      if (active && st && st.status !== 'idle') {
        setProgress(st);
      }
    });

    void subscribeApkDownloadProgress((next) => {
      if (!active) return;
      setProgress(next);
      if (next.status === 'failed') {
        setActionMessage(next.error || 'ডাউনলোড ব্যর্থ হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
      } else if (next.status === 'completed') {
        setActionMessage(null);
      }
    }).then((unsub) => {
      if (!active) {
        unsub();
      } else {
        removeListener = unsub;
      }
    });

    return () => {
      active = false;
      if (removeListener) removeListener();
    };
  }, [isPreview]);

  // When returning from Android "Install Unknown Apps" settings, re-check permission & trigger install
  useEffect(() => {
    if (isPreview || !(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android')) return;
    let cancelled = false;
    let handle: { remove: () => Promise<void> } | null = null;

    void CapApp.addListener('appStateChange', async ({ isActive }) => {
      if (!isActive || cancelled || !waitingForPermissionReturnRef.current) return;
      const allowed = await canRequestPackageInstalls();
      if (allowed && !cancelled) {
        waitingForPermissionReturnRef.current = false;
        setNeedsUnknownAppsPermission(false);
        setActionMessage(null);
        const filePath = progressRef.current.filePath;
        setInstallLaunching(true);
        try {
          await installDownloadedApk(filePath);
        } catch (err: any) {
          setActionMessage(err?.message || 'APK ইনস্টল চালু করা যায়নি।');
        } finally {
          setInstallLaunching(false);
        }
      }
    }).then((h) => {
      if (cancelled) {
        void h.remove();
      } else {
        handle = h;
      }
    });

    return () => {
      cancelled = true;
      if (handle) void handle.remove();
    };
  }, [isPreview]);

  const handleStartDownload = useCallback(async () => {
    if (!update) return;
    setActionMessage(null);
    setNeedsUnknownAppsPermission(false);

    if (isPreview) {
      setProgress({
        status: 'downloading',
        downloadedBytes: 18 * 1024 * 1024,
        totalBytes: 42 * 1024 * 1024,
        percent: 43,
        message: 'Preview mode — simulated download progress',
      });
      window.setTimeout(() => {
        setProgress({
          status: 'completed',
          downloadedBytes: 42 * 1024 * 1024,
          totalBytes: 42 * 1024 * 1024,
          percent: 100,
        });
      }, 900);
      return;
    }

    const downloadUrl = update.directDownloadUrl || update.apkDriveUrl;
    if (!downloadUrl && !update.proxyDownloadUrl) {
      setProgress((prev) => ({ ...prev, status: 'failed' }));
      setActionMessage('আপডেট ডাউনলোড লিংক পাওয়া যায়নি। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।');
      return;
    }

    setProgress({
      status: 'preparing',
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      message: 'Google Drive লিংক যাচাই করা হচ্ছে...',
    });

    try {
      const res = await startNativeApkDownload({
        downloadUrl,
        fallbackProxyPath: update.proxyDownloadUrl,
        versionName: update.latestVersionName,
      });

      if (res.webFallbackTriggered) {
        setProgress({
          status: 'completed',
          downloadedBytes: 0,
          totalBytes: 0,
          percent: 100,
        });
        setActionMessage('ব্রাউজারে APK ডাউনলোড শুরু হয়েছে।');
      }
    } catch (err: any) {
      setProgress((prev) => ({
        ...prev,
        status: 'failed',
        error: err?.message,
      }));
      setActionMessage(err?.message || 'APK ডাউনলোড শুরু করা যায়নি।');
    }
  }, [isPreview, update]);

  const handleCancelDownload = useCallback(async () => {
    setActionMessage(null);
    if (isPreview) {
      setProgress({ status: 'idle', downloadedBytes: 0, totalBytes: 0, percent: 0 });
      return;
    }
    try {
      await cancelNativeApkDownload();
      setProgress({ status: 'cancelled', downloadedBytes: 0, totalBytes: 0, percent: 0 });
    } catch (err: any) {
      setActionMessage(err?.message || 'ডাউনলোড বাতিল করা যায়নি।');
    }
  }, [isPreview]);

  const handleInstallApk = useCallback(async () => {
    setActionMessage(null);
    if (isPreview) {
      setActionMessage('Preview মোডে ইনস্টল শুরু করা হয়নি।');
      return;
    }

    setInstallLaunching(true);
    try {
      const result = await installDownloadedApk(progress.filePath);
      if (result.needsPermission) {
        setNeedsUnknownAppsPermission(true);
        waitingForPermissionReturnRef.current = true;
      } else if (!result.started) {
        setActionMessage('ইনস্টলার চালু করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } catch (err: any) {
      setActionMessage(err?.message || 'APK ইনস্টল ব্যর্থ হয়েছে।');
    } finally {
      setInstallLaunching(false);
    }
  }, [isPreview, progress.filePath]);

  const handleOpenUnknownAppsSettings = useCallback(async () => {
    if (isPreview) return;
    waitingForPermissionReturnRef.current = true;
    try {
      await openInstallUnknownAppsSettings();
    } catch (err: any) {
      setActionMessage(err?.message || 'সেটিংস খোলা যায়নি। অনুগ্রহ করে ম্যানুয়ালি Settings থেকে অনুমতি দিন।');
    }
  }, [isPreview]);

  return {
    progress,
    needsUnknownAppsPermission,
    installLaunching,
    actionMessage,
    handleStartDownload,
    handleCancelDownload,
    handleInstallApk,
    handleOpenUnknownAppsSettings,
  };
}
