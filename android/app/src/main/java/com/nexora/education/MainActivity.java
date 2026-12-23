package com.nexora.education;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.security.MessageDigest;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static long lastRendererRecoveryMs = 0L;
    private boolean webViewConfigured = false;
    private boolean listenerAttached = false;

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
        configureWebView();
    }

    @Override
    public void onStart() {
        super.onStart();
        configureWebView();
    }
}
