package com.nexora.education;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "NexoraAppUpdate")
public class NexoraAppUpdatePlugin extends Plugin {
    private static final String PREFS_NAME = "nexora_app_update_prefs";
    private static final String PREF_DOWNLOAD_ID = "active_download_id";
    private static final String PREF_APK_PATH = "verified_apk_path";
    private static final String USER_AGENT =
        "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

    private final ExecutorService workerExecutor = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService pollerExecutor = Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> activePollTask = null;
    private volatile long activeDownloadId = -1L;
    private volatile long expectedTotalBytes = -1L;
    private volatile String activeApkPath = null;
    private volatile boolean cancelledByUser = false;

    private static class ResolvedDownloadTarget {
        String finalUrl;
        String cookieHeader;
        long contentLength;
    }

    @Override
    public void load() {
        super.load();
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            long savedId = prefs.getLong(PREF_DOWNLOAD_ID, -1L);
            String savedPath = prefs.getString(PREF_APK_PATH, null);
            if (savedPath != null && new File(savedPath).exists()) {
                activeApkPath = savedPath;
            }
            if (savedId > 0L) {
                activeDownloadId = savedId;
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopPoller();
        try {
            workerExecutor.shutdownNow();
            pollerExecutor.shutdownNow();
        } catch (Throwable ignored) {
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            String pkgName = context.getPackageName();
            PackageInfo pInfo = pm.getPackageInfo(pkgName, 0);

            long versionCode;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                versionCode = pInfo.getLongVersionCode();
            } else {
                @SuppressWarnings("deprecation")
                long legacyCode = pInfo.versionCode;
                versionCode = legacyCode;
            }

            JSObject ret = new JSObject();
            ret.put("packageName", pkgName);
            ret.put("versionName", pInfo.versionName != null ? pInfo.versionName : "1.0");
            ret.put("versionCode", versionCode);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("Unable to read installed app version: " + t.getMessage());
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                allowed = getContext().getPackageManager().canRequestPackageInstalls();
            } catch (Throwable t) {
                allowed = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallUnknownAppsSettings(PluginCall call) {
        try {
            Context context = getContext();
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName())
                );
            } else {
                intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);

            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("Unable to open Install Unknown Apps settings: " + t.getMessage());
        }
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String url = rawUrl != null ? rawUrl.trim() : "";
        if (url.isEmpty() || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            call.reject("Valid HTTPS/HTTP URL is required.");
            return;
        }
        try {
            Context context = getContext();
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);

            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("Unable to open external browser link: " + t.getMessage());
        }
    }

    @PluginMethod
    public void startApkDownload(PluginCall call) {
        String downloadUrl = call.getString("downloadUrl", "").trim();
        String fallbackProxyUrl = call.getString("fallbackProxyUrl", "").trim();
        String rawFileName = call.getString("fileName", "nexora-update.apk").trim();
        String safeFileName = sanitizeFileName(rawFileName);

        if (downloadUrl.isEmpty() && fallbackProxyUrl.isEmpty()) {
            call.reject("Download URL is required.");
            return;
        }

        cancelledByUser = false;
        stopPoller();

        JSObject preparing = new JSObject();
        preparing.put("status", "preparing");
        preparing.put("downloadedBytes", 0L);
        preparing.put("totalBytes", 0L);
        preparing.put("percent", 0);
        preparing.put("message", "Preparing APK download...");
        notifyListeners("downloadProgress", preparing);

        workerExecutor.execute(() -> {
            try {
                Context context = getContext();
                DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) {
                    emitFailure("DOWNLOAD_MANAGER_UNAVAILABLE", "Android DownloadManager is unavailable on this device.");
                    call.reject("Android DownloadManager unavailable.");
                    return;
                }

                // Cancel previous in-flight updater download if active
                if (activeDownloadId > 0L) {
                    try {
                        dm.remove(activeDownloadId);
                    } catch (Throwable ignored) {}
                    activeDownloadId = -1L;
                }

                File downloadDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (downloadDir == null) {
                    emitFailure("STORAGE_UNAVAILABLE", "App download storage directory is unavailable.");
                    call.reject("Storage directory unavailable.");
                    return;
                }
                if (!downloadDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    downloadDir.mkdirs();
                }

                // Clean only previous updater APKs (never touch app data/auth/cache)
                cleanupOldUpdaterApks(downloadDir);

                ResolvedDownloadTarget target = null;
                try {
                    if (!downloadUrl.isEmpty()) {
                        target = resolveGoogleDriveOrDirectTarget(downloadUrl);
                    }
                } catch (Throwable primaryErr) {
                    if (!fallbackProxyUrl.isEmpty() && fallbackProxyUrl.startsWith("https://")) {
                        target = resolveGoogleDriveOrDirectTarget(fallbackProxyUrl);
                    } else {
                        throw primaryErr;
                    }
                }

                if (target == null && !fallbackProxyUrl.isEmpty()) {
                    target = resolveGoogleDriveOrDirectTarget(fallbackProxyUrl);
                }
                if (target == null || target.finalUrl == null || !target.finalUrl.startsWith("https://")) {
                    emitFailure("LINK_UNAVAILABLE", "Could not resolve a valid HTTPS APK download link.");
                    call.reject("Invalid resolved download link.");
                    return;
                }

                // Check available storage before starting DownloadManager
                long requiredBytes = target.contentLength > 0 ? target.contentLength + (40L * 1024L * 1024L) : (60L * 1024L * 1024L);
                long freeBytes = getAvailableStorageBytes(downloadDir);
                if (freeBytes > 0 && freeBytes < requiredBytes) {
                    emitFailure(
                        "INSUFFICIENT_STORAGE",
                        "ডিভাইসে পর্যাপ্ত ফ্রি স্টোরেজ নেই। অনুগ্রহ করে অন্তত " + Math.ceil(requiredBytes / (1024.0 * 1024.0)) + " MB জায়গা খালি করুন।"
                    );
                    call.reject("Insufficient storage space.");
                    return;
                }

                File destFile = new File(downloadDir, safeFileName);
                if (destFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    destFile.delete();
                }

                expectedTotalBytes = target.contentLength;
                activeApkPath = destFile.getAbsolutePath();

                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(target.finalUrl));
                request.setTitle("Nexora Update");
                request.setDescription("Downloading Nexora Education APK");
                request.setMimeType("application/vnd.android.package-archive");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);
                request.setAllowedOverMetered(true);
                request.setAllowedOverRoaming(true);
                request.addRequestHeader("User-Agent", USER_AGENT);
                if (target.cookieHeader != null && !target.cookieHeader.isEmpty()) {
                    request.addRequestHeader("Cookie", target.cookieHeader);
                }
                request.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, safeFileName);

                long id = dm.enqueue(request);
                activeDownloadId = id;

                SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                    .putLong(PREF_DOWNLOAD_ID, id)
                    .putString(PREF_APK_PATH, destFile.getAbsolutePath())
                    .apply();

                startDownloadPoller(dm, id, destFile);

                JSObject res = new JSObject();
                res.put("started", true);
                res.put("downloadId", id);
                res.put("totalBytes", expectedTotalBytes);
                res.put("filePath", destFile.getAbsolutePath());
                call.resolve(res);
            } catch (Throwable err) {
                String msg = err.getMessage() != null ? err.getMessage() : "Download initialization failed.";
                String code = msg.contains("PRIVATE") ? "PRIVATE_OR_LOGIN_REQUIRED" : "NETWORK_ERROR";
                emitFailure(code, msg);
                call.reject(msg);
            }
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelledByUser = true;
        stopPoller();
        try {
            Context context = getContext();
            DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null && activeDownloadId > 0L) {
                dm.remove(activeDownloadId);
            }
            if (activeApkPath != null) {
                File f = new File(activeApkPath);
                if (f.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
            activeDownloadId = -1L;
            activeApkPath = null;
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply();

            JSObject cancelled = new JSObject();
            cancelled.put("status", "cancelled");
            cancelled.put("downloadedBytes", 0L);
            cancelled.put("totalBytes", 0L);
            cancelled.put("percent", 0);
            notifyListeners("downloadProgress", cancelled);

            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("Cancel failed: " + t.getMessage());
        }
    }

    @PluginMethod
    public void getDownloadStatus(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            if (activeApkPath != null) {
                File f = new File(activeApkPath);
                if (f.exists() && isValidNexoraApk(f)) {
                    PackageInfo info = getContext().getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
                    ret.put("status", "completed");
                    ret.put("filePath", f.getAbsolutePath());
                    ret.put("downloadedBytes", f.length());
                    ret.put("totalBytes", f.length());
                    ret.put("percent", 100);
                    if (info != null) {
                        ret.put("archiveVersionName", info.versionName != null ? info.versionName : "");
                        ret.put("archiveVersionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode);
                    }
                    call.resolve(ret);
                    return;
                }
            }

            if (activeDownloadId > 0L) {
                DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    Cursor cursor = dm.query(new DownloadManager.Query().setFilterById(activeDownloadId));
                    if (cursor != null) {
                        try {
                            if (cursor.moveToFirst()) {
                                int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                                long dl = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                                long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                                if (total <= 0 && expectedTotalBytes > 0) total = expectedTotalBytes;
                                int pct = total > 0 ? (int) Math.min(100, Math.round((dl * 100.0) / total)) : 0;

                                ret.put("downloadedBytes", dl);
                                ret.put("totalBytes", total);
                                ret.put("percent", pct);
                                if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING) {
                                    ret.put("status", "downloading");
                                } else if (status == DownloadManager.STATUS_PAUSED) {
                                    ret.put("status", "paused");
                                } else if (status == DownloadManager.STATUS_SUCCESSFUL) {
                                    ret.put("status", "completed");
                                    ret.put("filePath", activeApkPath != null ? activeApkPath : "");
                                } else {
                                    ret.put("status", "failed");
                                }
                                call.resolve(ret);
                                return;
                            }
                        } finally {
                            cursor.close();
                        }
                    }
                }
            }

            ret.put("status", "idle");
            ret.put("downloadedBytes", 0L);
            ret.put("totalBytes", 0L);
            ret.put("percent", 0);
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("status", "idle");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        try {
            Context context = getContext();
            String explicitPath = call.getString("filePath", "").trim();
            String targetPath = !explicitPath.isEmpty() ? explicitPath : activeApkPath;

            if (targetPath == null || targetPath.isEmpty()) {
                call.reject("No downloaded APK file found.");
                return;
            }

            File apkFile = new File(targetPath);
            if (!apkFile.exists() || !isValidNexoraApk(apkFile)) {
                call.reject("Downloaded APK file is missing or invalid. Please re-download the update.");
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                boolean canInstall = context.getPackageManager().canRequestPackageInstalls();
                if (!canInstall) {
                    JSObject res = new JSObject();
                    res.put("started", false);
                    res.put("needsPermission", true);
                    call.resolve(res);
                    return;
                }
            }

            Uri apkUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                apkFile
            );

            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(installIntent);

            JSObject res = new JSObject();
            res.put("started", true);
            res.put("needsPermission", false);
            call.resolve(res);
        } catch (Throwable t) {
            call.reject("Failed to launch Android APK installer: " + t.getMessage());
        }
    }

    private void startDownloadPoller(DownloadManager dm, long downloadId, File destFile) {
        stopPoller();
        activePollTask = pollerExecutor.scheduleWithFixedDelay(() -> {
            if (cancelledByUser) {
                stopPoller();
                return;
            }
            Cursor cursor = null;
            try {
                cursor = dm.query(new DownloadManager.Query().setFilterById(downloadId));
                if (cursor == null || !cursor.moveToFirst()) {
                    return;
                }

                int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                long downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                if (total <= 0L && expectedTotalBytes > 0L) {
                    total = expectedTotalBytes;
                }
                int percent = total > 0L ? (int) Math.min(99, Math.round((downloaded * 100.0) / total)) : 0;

                if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING || status == DownloadManager.STATUS_PAUSED) {
                    JSObject progress = new JSObject();
                    progress.put("status", status == DownloadManager.STATUS_PAUSED ? "paused" : "downloading");
                    progress.put("downloadedBytes", downloaded);
                    progress.put("totalBytes", total);
                    progress.put("percent", percent);
                    notifyListeners("downloadProgress", progress);
                } else if (status == DownloadManager.STATUS_SUCCESSFUL) {
                    stopPoller();
                    JSObject verifying = new JSObject();
                    verifying.put("status", "verifying");
                    verifying.put("downloadedBytes", destFile.length());
                    verifying.put("totalBytes", destFile.length());
                    verifying.put("percent", 100);
                    notifyListeners("downloadProgress", verifying);

                    if (!destFile.exists() || !isValidNexoraApk(destFile)) {
                        if (destFile.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            destFile.delete();
                        }
                        activeApkPath = null;
                        emitFailure(
                            "INVALID_APK",
                            "ডাউনলোড করা ফাইলটি সঠিক Nexora APK নয় (সম্ভবত ড্রাইভ লিংকটি পাবলিক নয় বা ফাইলটি নষ্ট হয়েছে)।"
                        );
                        return;
                    }

                    activeApkPath = destFile.getAbsolutePath();
                    PackageInfo pkgInfo = getContext().getPackageManager().getPackageArchiveInfo(activeApkPath, 0);

                    JSObject done = new JSObject();
                    done.put("status", "completed");
                    done.put("filePath", activeApkPath);
                    done.put("downloadedBytes", destFile.length());
                    done.put("totalBytes", destFile.length());
                    done.put("percent", 100);
                    if (pkgInfo != null) {
                        done.put("archiveVersionName", pkgInfo.versionName != null ? pkgInfo.versionName : "");
                        done.put("archiveVersionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pkgInfo.getLongVersionCode() : pkgInfo.versionCode);
                    }
                    notifyListeners("downloadProgress", done);
                } else if (status == DownloadManager.STATUS_FAILED) {
                    stopPoller();
                    int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                    String errorCode = "NETWORK_ERROR";
                    String errorMsg = "APK download failed (code " + reason + ").";
                    if (reason == DownloadManager.ERROR_INSUFFICIENT_SPACE) {
                        errorCode = "INSUFFICIENT_STORAGE";
                        errorMsg = "ডিভাইসে পর্যাপ্ত স্টোরেজ নেই। কিছু ফাইল ডিলিট করে আবার চেষ্টা করুন।";
                    } else if (reason == DownloadManager.ERROR_HTTP_DATA_ERROR || reason == 404 || reason == 403) {
                        errorCode = "LINK_UNAVAILABLE";
                        errorMsg = "ডাউনলোড লিংকটি কাজ করছে না বা অ্যাক্সেস সীমিত।";
                    }
                    emitFailure(errorCode, errorMsg);
                }
            } catch (Throwable err) {
                stopPoller();
                emitFailure("NETWORK_ERROR", err.getMessage() != null ? err.getMessage() : "Download error.");
            } finally {
                if (cursor != null) {
                    cursor.close();
                }
            }
        }, 250, 400, TimeUnit.MILLISECONDS);
    }

    private void stopPoller() {
        if (activePollTask != null) {
            try {
                activePollTask.cancel(true);
            } catch (Throwable ignored) {}
            activePollTask = null;
        }
    }

    private void emitFailure(String errorCode, String message) {
        JSObject fail = new JSObject();
        fail.put("status", "failed");
        fail.put("errorCode", errorCode);
        fail.put("error", message);
        notifyListeners("downloadProgress", fail);
    }

    private String sanitizeFileName(String name) {
        String clean = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!clean.toLowerCase().endsWith(".apk")) {
            clean = clean + ".apk";
        }
        if (!clean.startsWith("nexora-update-")) {
            clean = "nexora-update-" + clean;
        }
        return clean;
    }

    private void cleanupOldUpdaterApks(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && f.getName().startsWith("nexora-update-") && f.getName().endsWith(".apk")) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    private long getAvailableStorageBytes(File dir) {
        try {
            StatFs stat = new StatFs(dir.getAbsolutePath());
            return stat.getAvailableBytes();
        } catch (Throwable t) {
            return -1L;
        }
    }

    /**
     * Checks ZIP magic bytes (`PK\x03\x04`) and verifies PackageManager parses this file as `com.nexora.education`.
     */
    private boolean isValidNexoraApk(File file) {
        if (file == null || !file.exists() || file.length() < 65536L) {
            return false;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] header = new byte[4];
            if (fis.read(header) != 4) return false;
            if (header[0] != 0x50 || header[1] != 0x4B || header[2] != 0x03 || header[3] != 0x04) {
                return false;
            }
        } catch (Throwable t) {
            return false;
        }

        try {
            PackageInfo archiveInfo = getContext()
                .getPackageManager()
                .getPackageArchiveInfo(file.getAbsolutePath(), 0);
            if (archiveInfo == null || archiveInfo.packageName == null) {
                return false;
            }
            return getContext().getPackageName().equals(archiveInfo.packageName);
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * Resolves Google Drive share/uc URLs including large-file virus-scan HTML confirmation pages
     * without downloading the full APK during pre-flight.
     */
    private ResolvedDownloadTarget resolveGoogleDriveOrDirectTarget(String startUrl) throws Exception {
        String currentUrl = startUrl;
        String fileId = extractDriveFileId(startUrl);
        if (fileId != null && !startUrl.contains("/api/app-update/download")) {
            currentUrl = "https://drive.usercontent.google.com/download?id="
                + URLEncoder.encode(fileId, "UTF-8")
                + "&export=download&confirm=t";
        }

        Map<String, String> cookies = new LinkedHashMap<>();
        long contentLength = -1L;

        for (int hop = 0; hop < 8; hop++) {
            URL urlObj = new URL(currentUrl);
            if (!"https".equalsIgnoreCase(urlObj.getProtocol())) {
                throw new IllegalArgumentException("Only HTTPS APK URLs are allowed.");
            }

            HttpURLConnection conn = (HttpURLConnection) urlObj.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Range", "bytes=0-2047");
            String cookieHeader = buildCookieHeader(cookies);
            if (!cookieHeader.isEmpty()) {
                conn.setRequestProperty("Cookie", cookieHeader);
            }

            int code = conn.getResponseCode();
            collectCookies(conn, cookies);

            if (code >= 300 && code < 400) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.isEmpty()) break;
                URL next = new URL(urlObj, location);
                if (next.getHost() != null && next.getHost().toLowerCase().contains("accounts.google.com")) {
                    throw new IllegalStateException("PRIVATE_DRIVE_FILE: File is not publicly shared.");
                }
                currentUrl = next.toString();
                continue;
            }

            String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase() : "";
            String contentRange = conn.getHeaderField("Content-Range");
            if (contentRange != null) {
                Matcher m = Pattern.compile("bytes\\s+\\d+-\\d+/(\\d+)").matcher(contentRange);
                if (m.find()) {
                    try {
                        contentLength = Long.parseLong(m.group(1));
                    } catch (NumberFormatException ignored) {}
                }
            }
            if (contentLength <= 0L) {
                long cl = conn.getContentLengthLong();
                if (cl > 0L) contentLength = cl;
            }

            if (code >= 200 && code < 300 && contentType.contains("text/html")) {
                String html = readSmallBody(conn, 262144);
                conn.disconnect();
                String confirmed = extractDriveConfirmationUrl(html, fileId);
                if (confirmed != null) {
                    currentUrl = confirmed;
                    continue;
                }
                throw new IllegalStateException("Google Drive returned HTML instead of an APK file.");
            }

            conn.disconnect();
            if (code >= 400) {
                throw new IllegalStateException("Server returned HTTP " + code + " while verifying APK link.");
            }

            ResolvedDownloadTarget target = new ResolvedDownloadTarget();
            target.finalUrl = currentUrl;
            target.cookieHeader = buildCookieHeader(cookies);
            target.contentLength = contentLength;
            return target;
        }

        ResolvedDownloadTarget target = new ResolvedDownloadTarget();
        target.finalUrl = currentUrl;
        target.cookieHeader = buildCookieHeader(cookies);
        target.contentLength = contentLength;
        return target;
    }

    private String extractDriveFileId(String url) {
        if (url == null) return null;
        if (!url.contains("drive.google.com") && !url.contains("drive.usercontent.google.com") && !url.contains("docs.google.com")) {
            return null;
        }
        Matcher m = Pattern.compile("(?:/file/d/|/d/|[?&]id=)([a-zA-Z0-9_-]{10,120})").matcher(url);
        return m.find() ? m.group(1) : null;
    }

    private String extractDriveConfirmationUrl(String html, String fallbackFileId) {
        if (html == null || html.isEmpty()) return null;
        Matcher formMatcher = Pattern.compile(
            "<form[^>]*action=[\"']([^\"']*download[^\"']*)[\"'][^>]*>([\\s\\S]*?)</form>",
            Pattern.CASE_INSENSITIVE
        ).matcher(html);

        if (formMatcher.find()) {
            String action = formMatcher.group(1).replace("&amp;", "&");
            String body = formMatcher.group(2);
            StringBuilder query = new StringBuilder();
            Matcher inputMatcher = Pattern.compile("<input[^>]+>", Pattern.CASE_INSENSITIVE).matcher(body);
            while (inputMatcher.find()) {
                String tag = inputMatcher.group(0);
                Matcher nameM = Pattern.compile("name=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(tag);
                Matcher valM = Pattern.compile("value=[\"']([^\"']*)[\"']", Pattern.CASE_INSENSITIVE).matcher(tag);
                if (nameM.find()) {
                    String k = nameM.group(1);
                    String v = valM.find() ? valM.group(1).replace("&amp;", "&") : "";
                    if (query.length() > 0) query.append('&');
                    try {
                        query.append(URLEncoder.encode(k, "UTF-8")).append('=').append(URLEncoder.encode(v, "UTF-8"));
                    } catch (Throwable ignored) {}
                }
            }
            if (action.startsWith("/")) {
                action = "https://drive.usercontent.google.com" + action;
            }
            if (query.length() > 0) {
                return action + (action.contains("?") ? "&" : "?") + query;
            }
            return action;
        }

        Matcher confirmM = Pattern.compile("confirm=([a-zA-Z0-9_-]+)").matcher(html);
        Matcher uuidM = Pattern.compile("uuid=([a-zA-Z0-9_-]+)").matcher(html);
        if ((confirmM.find() || uuidM.find()) && fallbackFileId != null) {
            String confirm = confirmM.find(0) ? confirmM.group(1) : "t";
            String url = "https://drive.usercontent.google.com/download?id=" + fallbackFileId + "&export=download&confirm=" + confirm;
            if (uuidM.find(0)) {
                url += "&uuid=" + uuidM.group(1);
            }
            return url;
        }
        return null;
    }

    private void collectCookies(HttpURLConnection conn, Map<String, String> cookies) {
        Map<String, List<String>> headers = conn.getHeaderFields();
        if (headers == null) return;
        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            if (entry.getKey() != null && entry.getKey().equalsIgnoreCase("Set-Cookie") && entry.getValue() != null) {
                for (String raw : entry.getValue()) {
                    String pair = raw.split(";")[0];
                    int eq = pair.indexOf('=');
                    if (eq > 0) {
                        cookies.put(pair.substring(0, eq).trim(), pair.substring(eq + 1).trim());
                    }
                }
            }
        }
    }

    private String buildCookieHeader(Map<String, String> cookies) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : cookies.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private String readSmallBody(HttpURLConnection conn, int maxChars) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            char[] buf = new char[4096];
            int read;
            while ((read = reader.read(buf)) != -1 && sb.length() < maxChars) {
                sb.append(buf, 0, Math.min(read, maxChars - sb.length()));
            }
            return sb.toString();
        } catch (Throwable t) {
            return "";
        }
    }
}
