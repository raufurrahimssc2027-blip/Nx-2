import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
console.log('[Patch] Checking Capacitor Android core & plugins...');

// 1. Patch @codetrix-studio/capacitor-google-auth
const googleAuthDir = path.join(rootDir, 'node_modules', '@codetrix-studio', 'capacitor-google-auth', 'android');
if (fs.existsSync(googleAuthDir)) {
  const gradlePath = path.join(googleAuthDir, 'build.gradle');
  const manifestPath = path.join(googleAuthDir, 'src', 'main', 'AndroidManifest.xml');
  const googleAuthJavaPath = path.join(
    googleAuthDir,
    'src',
    'main',
    'java',
    'com',
    'codetrixstudio',
    'capacitor',
    'GoogleAuth',
    'GoogleAuth.java'
  );

  if (fs.existsSync(gradlePath)) {
    let gradle = fs.readFileSync(gradlePath, 'utf8');
    gradle = gradle.replace(/jcenter\(\)/g, 'mavenCentral()');

    if (!gradle.includes('namespace')) {
      gradle = gradle.replace(
        /android\s*\{/,
        'android {\n    namespace "com.codetrixstudio.capacitor.GoogleAuth.capacitorgoogleauth"'
      );
    }

    gradle = gradle.replace(/JavaVersion\.VERSION_17/g, 'JavaVersion.VERSION_21');
    gradle = gradle.replace(
      /com\.google\.android\.gms:play-services-auth:18\.\+/g,
      'com.google.android.gms:play-services-auth:21.3.0'
    );

    fs.writeFileSync(gradlePath, gradle, 'utf8');
    console.log('[Patch] Patched @codetrix-studio/capacitor-google-auth build.gradle');
  }

  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    manifest = manifest.replace(/package="[^"]*"/g, '');
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log('[Patch] Cleaned AndroidManifest.xml for capacitor-google-auth');
  }

  if (fs.existsSync(googleAuthJavaPath)) {
    let gJava = fs.readFileSync(googleAuthJavaPath, 'utf8');

    // Guard loadSignInClient against missing clientId or empty scopeArray
    if (!gJava.includes('if (clientId == null || clientId.trim().isEmpty())')) {
      gJava = gJava.replace(
        `  public void loadSignInClient (String clientId, boolean forceCodeForRefreshToken, String[] scopeArray) {
    GoogleSignInOptions.Builder googleSignInBuilder = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
      .requestIdToken(clientId)
      .requestEmail();`,
        `  public void loadSignInClient (String clientId, boolean forceCodeForRefreshToken, String[] scopeArray) {
    if (clientId == null || clientId.trim().isEmpty() || "Your Web Client Key".equals(clientId)) {
      googleSignInClient = null;
      return;
    }
    GoogleSignInOptions.Builder googleSignInBuilder = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
      .requestIdToken(clientId)
      .requestEmail();`
      );
    }

    // Guard signIn against null googleSignInClient
    if (!gJava.includes('Google Sign-In is not configured')) {
      gJava = gJava.replace(
        `  public void signIn(PluginCall call) {
    Intent signInIntent = googleSignInClient.getSignInIntent();
    startActivityForResult(call, signInIntent, "signInResult");
  }`,
        `  public void signIn(PluginCall call) {
    if (googleSignInClient == null) {
      call.reject("Google Sign-In is not configured on this build.");
      return;
    }
    Intent signInIntent = googleSignInClient.getSignInIntent();
    startActivityForResult(call, signInIntent, "signInResult");
  }`
      );
    }

    // Guard signOut against null googleSignInClient
    if (!gJava.includes('if (googleSignInClient == null) { call.resolve(); return; }')) {
      gJava = gJava.replace(
        `  public void signOut(final PluginCall call) {
    googleSignInClient.signOut()`,
        `  public void signOut(final PluginCall call) {
    if (googleSignInClient == null) { call.resolve(); return; }
    googleSignInClient.signOut()`
      );
    }

    // Guard empty scopeArray in loadSignInClient
    if (
      gJava.includes('Scope[] scopes = new Scope[scopeArray.length - 1];') &&
      !gJava.includes('if (scopeArray != null && scopeArray.length > 0 && !scopeArray[0].isEmpty())')
    ) {
      gJava = gJava.replace(
        `    Scope[] scopes = new Scope[scopeArray.length - 1];
    Scope firstScope = new Scope(scopeArray[0]);
    for (int i = 1; i < scopeArray.length; i++) {
      scopes[i - 1] = new Scope(scopeArray[i]);
    }
    googleSignInBuilder.requestScopes(firstScope, scopes);`,
        `    if (scopeArray != null && scopeArray.length > 0 && !scopeArray[0].isEmpty()) {
      Scope[] scopes = new Scope[scopeArray.length - 1];
      Scope firstScope = new Scope(scopeArray[0]);
      for (int i = 1; i < scopeArray.length; i++) {
        scopes[i - 1] = new Scope(scopeArray[i]);
      }
      googleSignInBuilder.requestScopes(firstScope, scopes);
    }`
      );
    }

    // Allow Firebase idToken login to succeed even if AccountManager getAuthToken throws on restricted Android OS
    if (
      gJava.includes('JSONObject accessTokenObject = getAuthToken(account.getAccount(), true);') &&
      !gJava.includes('String fallbackIdToken = account.getIdToken();')
    ) {
      gJava = gJava.replace(
        `        try {
          JSONObject accessTokenObject = getAuthToken(account.getAccount(), true);

          JSObject authentication = new JSObject();
          authentication.put("idToken", account.getIdToken());
          authentication.put(FIELD_ACCESS_TOKEN, accessTokenObject.get(FIELD_ACCESS_TOKEN));
          authentication.put(FIELD_TOKEN_EXPIRES, accessTokenObject.get(FIELD_TOKEN_EXPIRES));
          authentication.put(FIELD_TOKEN_EXPIRES_IN, accessTokenObject.get(FIELD_TOKEN_EXPIRES_IN));

          JSObject user = new JSObject();
          user.put("serverAuthCode", account.getServerAuthCode());
          user.put("idToken", account.getIdToken());
          user.put("authentication", authentication);

          user.put("name", account.getDisplayName());
          // Deprecated: Use \`user\` instead of \`displayName\`
          user.put("displayName", account.getDisplayName());
          user.put("email", account.getEmail());
          user.put("familyName", account.getFamilyName());
          user.put("givenName", account.getGivenName());
          user.put("id", account.getId());
          user.put("imageUrl", account.getPhotoUrl());

          call.resolve(user);
        } catch (Exception e) {
          e.printStackTrace();
          call.reject("Something went wrong while retrieving access token", e);
        }`,
        `        try {
          String accessToken = "";
          long tokenExpires = 0L;
          long tokenExpiresIn = 0L;
          try {
            JSONObject accessTokenObject = getAuthToken(account.getAccount(), true);
            accessToken = accessTokenObject.optString(FIELD_ACCESS_TOKEN, "");
            tokenExpires = accessTokenObject.optLong(FIELD_TOKEN_EXPIRES, 0L);
            tokenExpiresIn = accessTokenObject.optLong(FIELD_TOKEN_EXPIRES_IN, 0L);
          } catch (Exception tokenErr) {
            String fallbackIdToken = account.getIdToken();
            if (fallbackIdToken == null || fallbackIdToken.isEmpty()) {
              throw tokenErr;
            }
          }

          JSObject authentication = new JSObject();
          authentication.put("idToken", account.getIdToken());
          authentication.put(FIELD_ACCESS_TOKEN, accessToken);
          authentication.put(FIELD_TOKEN_EXPIRES, tokenExpires);
          authentication.put(FIELD_TOKEN_EXPIRES_IN, tokenExpiresIn);

          JSObject user = new JSObject();
          user.put("serverAuthCode", account.getServerAuthCode());
          user.put("idToken", account.getIdToken());
          user.put("authentication", authentication);

          user.put("name", account.getDisplayName());
          // Deprecated: Use \`user\` instead of \`displayName\`
          user.put("displayName", account.getDisplayName());
          user.put("email", account.getEmail());
          user.put("familyName", account.getFamilyName());
          user.put("givenName", account.getGivenName());
          user.put("id", account.getId());
          user.put("imageUrl", account.getPhotoUrl());

          call.resolve(user);
        } catch (Exception e) {
          e.printStackTrace();
          call.reject("Something went wrong while retrieving access token", e);
        }`
      );
    }

    fs.writeFileSync(googleAuthJavaPath, gJava, 'utf8');
    console.log('[Patch] Added null/config/idToken guards to GoogleAuth.java');
  }
}

// 1b. Sync server_client_id into android/app/src/main/res/values/strings.xml if available
(() => {
  let webClientId = (process.env.VITE_GOOGLE_WEB_CLIENT_ID || '').trim();
  if (!webClientId) {
    try {
      const fbCfgPath = path.join(rootDir, 'firebase-applet-config.json');
      if (fs.existsSync(fbCfgPath)) {
        const fbCfg = JSON.parse(fs.readFileSync(fbCfgPath, 'utf8'));
        if (fbCfg?.oAuthClientId) webClientId = String(fbCfg.oAuthClientId).trim();
      }
    } catch {}
  }
  if (!webClientId) {
    try {
      const gsPath = path.join(rootDir, 'google-services.json');
      if (fs.existsSync(gsPath)) {
        const gs = JSON.parse(fs.readFileSync(gsPath, 'utf8'));
        for (const c of gs?.client || []) {
          const webClient = (c?.oauth_client || []).find((o) => o?.client_type === 3 && o?.client_id);
          if (webClient?.client_id) {
            webClientId = String(webClient.client_id).trim();
            break;
          }
        }
      }
    } catch {}
  }

  const stringsXmlPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml');
  if (webClientId && fs.existsSync(stringsXmlPath)) {
    let xml = fs.readFileSync(stringsXmlPath, 'utf8');
    if (xml.includes('name="server_client_id"')) {
      xml = xml.replace(
        /<string name="server_client_id">[^<]*<\/string>/,
        `<string name="server_client_id">${webClientId}</string>`
      );
    } else {
      xml = xml.replace(
        '</resources>',
        `    <string name="server_client_id">${webClientId}</string>\n</resources>`
      );
    }
    fs.writeFileSync(stringsXmlPath, xml, 'utf8');
    console.log('[Patch] Updated server_client_id in strings.xml');
  }
})();

// 2. Patch @capacitor/push-notifications PushNotificationsPlugin.java
const pushPluginJavaPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'push-notifications',
  'android',
  'src',
  'main',
  'java',
  'com',
  'capacitorjs',
  'plugins',
  'pushnotifications',
  'PushNotificationsPlugin.java'
);
if (fs.existsSync(pushPluginJavaPath)) {
  let pushJava = fs.readFileSync(pushPluginJavaPath, 'utf8');
  if (!pushJava.includes('import com.google.firebase.FirebaseApp;')) {
    pushJava = pushJava.replace(
      'import com.google.firebase.messaging.FirebaseMessaging;',
      'import com.google.firebase.FirebaseApp;\nimport com.google.firebase.messaging.FirebaseMessaging;'
    );
  }
  if (pushJava.includes('sendError(task.getException().getLocalizedMessage());')) {
    pushJava = pushJava.replace(
      'sendError(task.getException().getLocalizedMessage());',
      'sendError(task.getException() != null ? task.getException().getLocalizedMessage() : "FCM token error");'
    );
  }
  if (!pushJava.includes('FirebaseApp.getApps(getContext())')) {
    pushJava = pushJava.replace(
      `    @PluginMethod
    public void register(PluginCall call) {
        FirebaseMessaging.getInstance().setAutoInitEnabled(true);
        FirebaseMessaging.getInstance()
            .getToken()
            .addOnCompleteListener((task) -> {
                if (!task.isSuccessful()) {
                    sendError(task.getException() != null ? task.getException().getLocalizedMessage() : "FCM token error");
                    return;
                }
                sendToken(task.getResult());
            });
        call.resolve();
    }`,
      `    @PluginMethod
    public void register(PluginCall call) {
        try {
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                FirebaseApp.initializeApp(getContext());
            }
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                call.reject("Firebase not initialized");
                return;
            }
            FirebaseMessaging.getInstance().setAutoInitEnabled(true);
            FirebaseMessaging.getInstance()
                .getToken()
                .addOnCompleteListener((task) -> {
                    if (!task.isSuccessful()) {
                        sendError(task.getException() != null ? task.getException().getLocalizedMessage() : "FCM token error");
                        return;
                    }
                    sendToken(task.getResult());
                });
            call.resolve();
        } catch (Throwable t) {
            call.reject("Push registration failed: " + t.getMessage());
        }
    }`
    );
  }
  fs.writeFileSync(pushPluginJavaPath, pushJava, 'utf8');
  console.log('[Patch] Added FirebaseApp & try/catch guards to PushNotificationsPlugin.java');
}

// 3. Patch @capacitor/android SystemBars.java (fixes UI-thread NPE in onDOMReady + NumberFormatException in getWebViewMajorVersion)
const systemBarsJavaPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'android',
  'capacitor',
  'src',
  'main',
  'java',
  'com',
  'getcapacitor',
  'plugin',
  'SystemBars.java'
);
if (fs.existsSync(systemBarsJavaPath)) {
  let sbJava = fs.readFileSync(systemBarsJavaPath, 'utf8');

  // Fix NPE on res.equals("true") when evaluateJavascript returns null
  if (sbJava.includes('hasViewportCover = res.equals("true");')) {
    sbJava = sbJava.replace(
      `        if (INSETS_HANDLING_CSS.equals(insetsHandling)) {
            getActivity().runOnUiThread(() -> {
                this.bridge.getWebView().evaluateJavascript(viewportMetaJSFunction, (res) -> {
                    hasViewportCover = res.equals("true");

                    getBridge().getWebView().requestApplyInsets();
                });
            });
        }`,
      `        if (INSETS_HANDLING_CSS.equals(insetsHandling) && getActivity() != null && this.bridge != null && this.bridge.getWebView() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    if (this.bridge == null || this.bridge.getWebView() == null) return;
                    this.bridge.getWebView().evaluateJavascript(viewportMetaJSFunction, (res) -> {
                        try {
                            hasViewportCover = "true".equals(res);
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                getBridge().getWebView().requestApplyInsets();
                            }
                        } catch (Throwable ignored) {}
                    });
                } catch (Throwable ignored) {}
            });
        }`
    );
  }

  // Guard initSafeAreaCSSVariables parent null check
  if (sbJava.includes('View v = (View) this.getBridge().getWebView().getParent();')) {
    sbJava = sbJava.replace(
      `                View v = (View) this.getBridge().getWebView().getParent();
                insets = ViewCompat.getRootWindowInsets(v);`,
      `                Object parent = (this.getBridge() != null && this.getBridge().getWebView() != null) ? this.getBridge().getWebView().getParent() : null;
                insets = (parent instanceof View) ? ViewCompat.getRootWindowInsets((View) parent) : null;`
    );
  }

  // Guard initWindowInsetsListener parent null check
  if (sbJava.includes('ViewCompat.setOnApplyWindowInsetsListener((View) getBridge().getWebView().getParent(), (v, insets) -> {')) {
    sbJava = sbJava.replace(
      '        ViewCompat.setOnApplyWindowInsetsListener((View) getBridge().getWebView().getParent(), (v, insets) -> {',
      `        Object wbParent = (getBridge() != null && getBridge().getWebView() != null) ? getBridge().getWebView().getParent() : null;
        if (!(wbParent instanceof View)) {
            return;
        }
        ViewCompat.setOnApplyWindowInsetsListener((View) wbParent, (v, insets) -> {`
    );
  }

  // Guard getWebViewMajorVersion against NumberFormatException or empty/weird OEM version strings
  if (sbJava.includes('return Integer.valueOf(versionSegments[0]);') && !sbJava.includes('versionSegments[0].matches')) {
    sbJava = sbJava.replace(
      `        PackageInfo info = WebViewCompat.getCurrentWebViewPackage(getContext());
        if (info != null && info.versionName != null) {
            String[] versionSegments = info.versionName.split("\\\\.");
            return Integer.valueOf(versionSegments[0]);
        }`,
      `        try {
            PackageInfo info = WebViewCompat.getCurrentWebViewPackage(getContext());
            if (info != null && info.versionName != null && !info.versionName.isEmpty()) {
                String[] versionSegments = info.versionName.split("\\\\.");
                if (versionSegments.length > 0 && versionSegments[0].matches("\\\\d+")) {
                    return Integer.valueOf(versionSegments[0]);
                }
            }
        } catch (Throwable ignored) {}`
    );
  }

  fs.writeFileSync(systemBarsJavaPath, sbJava, 'utf8');
  console.log('[Patch] Added NPE & NumberFormat guards to SystemBars.java');
}

// 4. Patch @capacitor/android Bridge.java (fixes WebView.getCurrentWebViewPackage() NPE, ServiceWorkerController crash, and unhandled plugin RuntimeException)
const bridgeJavaPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'android',
  'capacitor',
  'src',
  'main',
  'java',
  'com',
  'getcapacitor',
  'Bridge.java'
);
if (fs.existsSync(bridgeJavaPath)) {
  let bridgeJava = fs.readFileSync(bridgeJavaPath, 'utf8');

  // Guard WebView.getCurrentWebViewPackage() returning null or null versionName
  if (
    bridgeJava.includes('PackageInfo info = WebView.getCurrentWebViewPackage();') &&
    !bridgeJava.includes('if (info == null || info.versionName == null)')
  ) {
    bridgeJava = bridgeJava.replace(
      `        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageInfo info = WebView.getCurrentWebViewPackage();
            Pattern pattern = Pattern.compile("(\\\\d+)");
            Matcher matcher = pattern.matcher(info.versionName);`,
      `        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageInfo info = WebView.getCurrentWebViewPackage();
            if (info == null || info.versionName == null) {
                return true;
            }
            Pattern pattern = Pattern.compile("(\\\\d+)");
            Matcher matcher = pattern.matcher(info.versionName);`
    );
  }

  // Guard ServiceWorkerController.getInstance()
  if (
    bridgeJava.includes('ServiceWorkerController swController = ServiceWorkerController.getInstance();') &&
    !bridgeJava.includes('Logger.warn("ServiceWorkerController unavailable"')
  ) {
    bridgeJava = bridgeJava.replace(
      `        if (config.isResolveServiceWorkerRequests()) {
            ServiceWorkerController swController = ServiceWorkerController.getInstance();
            swController.setServiceWorkerClient(
                new ServiceWorkerClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        return getLocalServer().shouldInterceptRequest(request);
                    }
                }
            );
        }`,
      `        if (config.isResolveServiceWorkerRequests()) {
            try {
                ServiceWorkerController swController = ServiceWorkerController.getInstance();
                swController.setServiceWorkerClient(
                    new ServiceWorkerClient() {
                        @Override
                        public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                            return getLocalServer().shouldInterceptRequest(request);
                        }
                    }
                );
            } catch (Throwable swErr) {
                Logger.warn("ServiceWorkerController unavailable: " + swErr.getMessage());
            }
        }`
    );
  }

  // Prevent non-fatal plugin exceptions on CapacitorPlugins thread from killing the entire app process
  if (bridgeJava.includes('throw new RuntimeException(ex);')) {
    bridgeJava = bridgeJava.replace(
      `                } catch (Exception ex) {
                    Logger.error("Serious error executing plugin", ex);
                    throw new RuntimeException(ex);
                }`,
      `                } catch (Throwable ex) {
                    Logger.error("Serious error executing plugin", ex);
                    if (call != null) {
                        call.errorCallback("Plugin execution error: " + ex.getMessage());
                    }
                }`
    );
  }

  fs.writeFileSync(bridgeJavaPath, bridgeJava, 'utf8');
  console.log('[Patch] Added WebView/Plugin crash guards to Bridge.java');
}

// 5. Patch @capacitor/screen-orientation ScreenOrientation.java against null Display on API 30+
const screenOrientationJavaPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'screen-orientation',
  'android',
  'src',
  'main',
  'java',
  'com',
  'capacitorjs',
  'plugins',
  'screenorientation',
  'ScreenOrientation.java'
);
if (fs.existsSync(screenOrientationJavaPath)) {
  let soJava = fs.readFileSync(screenOrientationJavaPath, 'utf8');
  if (soJava.includes('activity.getDisplay().getRotation()')) {
    soJava = soJava.replace(
      'return fromRotationToOrientationType(activity.getDisplay().getRotation());',
      'android.view.Display display = activity.getDisplay();\n            return fromRotationToOrientationType(display != null ? display.getRotation() : getLegacyDisplayRotation());'
    );
    fs.writeFileSync(screenOrientationJavaPath, soJava, 'utf8');
    console.log('[Patch] Added null Display guard to ScreenOrientation.java');
  }
}

// 6. Ensure android/variables.gradle uses compileSdkVersion = 36 for Capacitor 8.5.0 / androidx.core 1.17.0
const variablesGradlePath = path.join(rootDir, 'android', 'variables.gradle');
if (fs.existsSync(variablesGradlePath)) {
  let vars = fs.readFileSync(variablesGradlePath, 'utf8');
  vars = vars.replace(/compileSdkVersion\s*=\s*\d+/g, 'compileSdkVersion = 36');
  vars = vars.replace(/targetSdkVersion\s*=\s*\d+/g, 'targetSdkVersion = 36');
  fs.writeFileSync(variablesGradlePath, vars, 'utf8');
  console.log('[Patch] Set compileSdkVersion = 36 & targetSdkVersion = 36 in variables.gradle');
}

console.log('[Patch] Finished Android core & plugin preparation.');
