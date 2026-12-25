package com.nexora.education;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.security.MessageDigest;
import java.util.Locale;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static long lastRendererRecoveryMs = 0L;
    private boolean webViewConfigured = false;
    private boolean listenerAttached = false;
    private boolean insetsListenerAttached = false;
    private Boolean preferredDarkBars = null;
    private float safeTopDp = 0f;
    private float safeBottomDp = 0f;
    private float safeLeftDp = 0f;
    private float safeRightDp = 0f;

    public class NexoraDeviceInfo {
        private String formatFingerprint(byte[] certBytes, String algorithm) {
            try {
                MessageDigest md = MessageDigest.getInstance(algorithm);
                byte[] digest = md.digest(certBytes);
                StringBuilder hex = new StringBuilder();
                for (int i = 0; i < digest.length; i++) {
                    if (i > 0) hex.append(':');
                    String h = Integer.toHexString(0xFF & digest[i]).toUpperCase();
                    if (h.length() == 1) hex.append('0');
                    hex.append(h);
                }
                return hex.toString();
            } catch (Throwable t) {
                return "";
            }
        }

        @JavascriptInterface
        public String getAppSignatureInfo() {
            JSONObject out = new JSONObject();
            try {
                String pkgName = getPackageName();
                out.put("packageName", pkgName);

                PackageManager pm = getPackageManager();
                Signature[] signatures = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    PackageInfo info = pm.getPackageInfo(pkgName, PackageManager.GET_SIGNING_CERTIFICATES);
                    SigningInfo signingInfo = info != null ? info.signingInfo : null;
                    if (signingInfo != null) {
                        signatures = signingInfo.hasMultipleSigners()
                            ? signingInfo.getApkContentsSigners()
                            : signingInfo.getSigningCertificateHistory();
                    }
                } else {
                    @SuppressWarnings("deprecation")
                    PackageInfo info = pm.getPackageInfo(pkgName, PackageManager.GET_SIGNATURES);
                    if (info != null) {
                        signatures = info.signatures;
                    }
                }

                if (signatures != null && signatures.length > 0 && signatures[0] != null) {
                    byte[] certBytes = signatures[0].toByteArray();
                    out.put("sha1", formatFingerprint(certBytes, "SHA-1"));
                    out.put("sha256", formatFingerprint(certBytes, "SHA-256"));
                }
            } catch (Throwable ignored) {
            }
            return out.toString();
        }

        @JavascriptInterface
        public void setSystemBarAppearance(final boolean isDark) {
            preferredDarkBars = isDark;
            runOnUiThread(() -> {
                applySystemBarAppearance(isDark);
                pushSafeAreaInsetsToWebView();
            });
        }
    }

    private boolean resolveCurrentDarkMode() {
        if (preferredDarkBars != null) {
            return preferredDarkBars;
        }
        int uiMode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return uiMode == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applySystemBarAppearance(boolean isDark) {
        try {
            Window window = getWindow();
            if (window == null) return;
            View decorView = window.getDecorView();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!isDark);
                controller.setAppearanceLightNavigationBars(!isDark);
            }
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void enableEdgeToEdgeWindow() {
        try {
            Window window = getWindow();
            if (window == null) return;

            WindowCompat.setDecorFitsSystemWindows(window, false);
            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.clearFlags(
                WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS |
                WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION
            );
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                window.setStatusBarContrastEnforced(false);
                window.setNavigationBarContrastEnforced(false);
            }

            applySystemBarAppearance(resolveCurrentDarkMode());
            attachWindowInsetsBridge(window.getDecorView());
        } catch (Throwable ignored) {
        }
    }

    private void attachWindowInsetsBridge(View decorView) {
        if (decorView == null) return;
        if (!insetsListenerAttached) {
            ViewCompat.setOnApplyWindowInsetsListener(decorView, (view, windowInsets) -> {
                try {
                    Insets bars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    float density = getResources().getDisplayMetrics().density;
                    if (density <= 0f) density = 1f;
                    safeTopDp = bars.top / density;
                    safeBottomDp = bars.bottom / density;
                    safeLeftDp = bars.left / density;
                    safeRightDp = bars.right / density;
                    pushSafeAreaInsetsToWebView();
                } catch (Throwable ignored) {
                }
                return windowInsets;
            });
            insetsListenerAttached = true;
        }
        ViewCompat.requestApplyInsets(decorView);
    }

    private void pushSafeAreaInsetsToWebView() {
        try {
            if (isFinishing() || isDestroyed() || bridge == null || bridge.getWebView() == null) {
                return;
            }
            WebView webView = bridge.getWebView();
            final String js = String.format(
                Locale.US,
                "(function(){var s=document.documentElement&&document.documentElement.style;if(!s)return;"
                    + "s.setProperty('--nexora-safe-top','%.2fpx');"
                    + "s.setProperty('--nexora-safe-bottom','%.2fpx');"
                    + "s.setProperty('--nexora-safe-left','%.2fpx');"
                    + "s.setProperty('--nexora-safe-right','%.2fpx');"
                    + "})();",
                safeTopDp,
                safeBottomDp,
                safeLeftDp,
                safeRightDp
            );
            webView.post(() -> {
                try {
                    if (!isFinishing() && !isDestroyed()) {
                        webView.evaluateJavascript(js, null);
                    }
                } catch (Throwable ignored) {
                }
            });
        } catch (Throwable ignored) {
        }
    }

    private void scheduleSafeAreaSync() {
        try {
            if (bridge == null || bridge.getWebView() == null) return;
            WebView webView = bridge.getWebView();
            pushSafeAreaInsetsToWebView();
            webView.postDelayed(this::pushSafeAreaInsetsToWebView, 250L);
            webView.postDelayed(this::pushSafeAreaInsetsToWebView, 800L);
        } catch (Throwable ignored) {
        }
    }

    private void configureWebView() {
        try {
            if (bridge == null || bridge.getWebView() == null) {
                return;
            }
            WebView webView = bridge.getWebView();

            if (!webViewConfigured) {
                webView.setBackgroundColor(ContextCompat.getColor(this, R.color.splashBackground));
                webView.setVerticalScrollBarEnabled(false);
                webView.setHorizontalScrollBarEnabled(false);
                webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
                if (webView.getParent() instanceof View) {
                    ((View) webView.getParent()).setOverScrollMode(View.OVER_SCROLL_NEVER);
                }
                webView.addJavascriptInterface(new NexoraDeviceInfo(), "NexoraDeviceInfo");
                WebSettings settings = webView.getSettings();
                settings.setJavaScriptEnabled(true);
                settings.setDomStorageEnabled(true);
                settings.setDatabaseEnabled(true);
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
                settings.setAllowFileAccess(true);
                settings.setAllowContentAccess(true);
                settings.setJavaScriptCanOpenWindowsAutomatically(true);
                settings.setBuiltInZoomControls(false);
                settings.setDisplayZoomControls(false);
                settings.setSupportZoom(false);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    settings.setOffscreenPreRaster(true);
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
                }
                webViewConfigured = true;
            }

            if (!listenerAttached) {
                bridge.addWebViewListener(new WebViewListener() {
                    @Override
                    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                        long now = System.currentTimeMillis();
                        if (now - lastRendererRecoveryMs > 3000L) {
                            lastRendererRecoveryMs = now;
                            runOnUiThread(() -> {
                                try {
                                    if (!isFinishing() && !isDestroyed()) {
                                        recreate();
                                    }
                                } catch (Throwable ignored) {
                                }
                            });
                            return true;
                        }
                        return false;
                    }
                });
                listenerAttached = true;
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NexoraAppUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        setTheme(R.style.AppTheme_NoActionBar);
        enableEdgeToEdgeWindow();
        configureWebView();
        scheduleSafeAreaSync();
    }

    @Override
    public void onStart() {
        super.onStart();
        enableEdgeToEdgeWindow();
        configureWebView();
        scheduleSafeAreaSync();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableEdgeToEdgeWindow();
            scheduleSafeAreaSync();
        }
    }
}
