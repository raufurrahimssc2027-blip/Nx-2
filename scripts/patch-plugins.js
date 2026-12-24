import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
console.log('[Patch] Applying minimal verified Capacitor Android plugin patches...');

// 1. @codetrix-studio/capacitor-google-auth@3.4.0-rc.4
//    Required because this plugin still ships jcenter(), Java 17, play-services-auth:18.+,
//    and lacks null/empty guards in GoogleAuth.java.
const googleAuthDir = path.join(rootDir, 'node_modules', '@codetrix-studio', 'capacitor-google-auth', 'android');
if (fs.existsSync(googleAuthDir)) {
  const gradlePath = path.join(googleAuthDir, 'build.gradle');
  if (fs.existsSync(gradlePath)) {
    let gradle = fs.readFileSync(gradlePath, 'utf8');
    const updated = gradle
      .replace(/jcenter\(\)/g, 'mavenCentral()')
      .replace(/JavaVersion\.VERSION_17/g, 'JavaVersion.VERSION_21')
      .replace(
        /com\.google\.android\.gms:play-services-auth:18\.\+/g,
        'com.google.android.gms:play-services-auth:21.3.0'
      );
    if (updated !== gradle) {
      fs.writeFileSync(gradlePath, updated, 'utf8');
      console.log('[Patch] Updated capacitor-google-auth build.gradle (mavenCentral, Java 21, play-services-auth:21.3.0)');
    }
  }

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
  if (fs.existsSync(googleAuthJavaPath)) {
    let gJava = fs.readFileSync(googleAuthJavaPath, 'utf8');
    const orig = gJava;

    if (!gJava.includes('if (clientId == null || clientId.trim().isEmpty()')) {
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

    if (!gJava.includes('if (googleSignInClient == null) { call.resolve(); return; }')) {
      gJava = gJava.replace(
        `  public void signOut(final PluginCall call) {
    googleSignInClient.signOut()`,
        `  public void signOut(final PluginCall call) {
    if (googleSignInClient == null) { call.resolve(); return; }
    googleSignInClient.signOut()`
      );
    }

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
          authentication.put(FIELD_TOKEN_EXPIRES_IN, accessTokenObject.get(FIELD_TOKEN_EXPIRES_IN));`,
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
          authentication.put(FIELD_TOKEN_EXPIRES_IN, tokenExpiresIn);`
      );
    }

    if (gJava !== orig) {
      fs.writeFileSync(googleAuthJavaPath, gJava, 'utf8');
      console.log('[Patch] Added null/scope/idToken guards to GoogleAuth.java');
    }
  }
}

// 2. Sync Google Web OAuth client_id into android/app/src/main/res/values/strings.xml
//    Required so capacitor-google-auth falls back to the matching server_client_id from google-services.json.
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
      const candidatePaths = [
        path.join(rootDir, 'android', 'app', 'google-services.json'),
        path.join(rootDir, 'google-services.json'),
      ];
      for (const gsPath of candidatePaths) {
        if (!fs.existsSync(gsPath)) continue;
        const gs = JSON.parse(fs.readFileSync(gsPath, 'utf8'));
        for (const c of gs?.client || []) {
          const webClient = (c?.oauth_client || []).find((o) => o?.client_type === 3 && o?.client_id);
          if (webClient?.client_id) {
            webClientId = String(webClient.client_id).trim();
            break;
          }
        }
        if (webClientId) break;
      }
    } catch {}
  }

  const stringsXmlPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml');
  if (webClientId && fs.existsSync(stringsXmlPath)) {
    let xml = fs.readFileSync(stringsXmlPath, 'utf8');
    const updated = xml.includes('name="server_client_id"')
      ? xml.replace(
          /<string name="server_client_id">[^<]*<\/string>/,
          `<string name="server_client_id">${webClientId}</string>`
        )
      : xml.replace(
          '</resources>',
          `    <string name="server_client_id">${webClientId}</string>\n</resources>`
        );
    if (updated !== xml) {
      fs.writeFileSync(stringsXmlPath, updated, 'utf8');
      console.log('[Patch] Synced server_client_id in strings.xml');
    }
  }
})();

// 3. @capacitor/push-notifications@8.1.2 — null-check task.getException() and guard missing FirebaseApp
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
  const origPush = pushJava;
  pushJava = pushJava.replace(
    'sendError(task.getException().getLocalizedMessage());',
    'sendError(task.getException() != null ? task.getException().getLocalizedMessage() : "FCM token error");'
  );
  if (
    pushJava.includes('    @PluginMethod\n    public void register(PluginCall call) {\n        FirebaseMessaging.getInstance().setAutoInitEnabled(true);') &&
    !pushJava.includes('Push notifications are unavailable on this build')
  ) {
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
    }

    @PluginMethod
    public void unregister(PluginCall call) {
        FirebaseMessaging.getInstance().setAutoInitEnabled(false);
        FirebaseMessaging.getInstance().deleteToken();
        call.resolve();
    }`,
      `    @PluginMethod
    public void register(PluginCall call) {
        try {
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
        } catch (Exception e) {
            sendError(e.getMessage() != null ? e.getMessage() : "FirebaseMessaging unavailable");
            call.reject("Push notifications are unavailable on this build: " + e.getMessage());
        }
    }

    @PluginMethod
    public void unregister(PluginCall call) {
        try {
            FirebaseMessaging.getInstance().setAutoInitEnabled(false);
            FirebaseMessaging.getInstance().deleteToken();
        } catch (Exception ignored) {
        }
        call.resolve();
    }`
    );
  }
  if (pushJava !== origPush) {
    fs.writeFileSync(pushPluginJavaPath, pushJava, 'utf8');
    console.log('[Patch] Updated PushNotificationsPlugin.java with null/init guards');
  }
}

// 4. @capacitor/android@8.5.0 SystemBars.java — null-safe res check & safe WebView major version parse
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
  const orig = sbJava;

  sbJava = sbJava.replace('hasViewportCover = res.equals("true");', 'hasViewportCover = "true".equals(res);');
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

  if (sbJava !== orig) {
    fs.writeFileSync(systemBarsJavaPath, sbJava, 'utf8');
    console.log('[Patch] Added null/format guards in SystemBars.java');
  }
}

// 5. @capacitor/android@8.5.0 Bridge.java — null-check WebView.getCurrentWebViewPackage()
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
  const bridgeJava = fs.readFileSync(bridgeJavaPath, 'utf8');
  if (
    bridgeJava.includes('PackageInfo info = WebView.getCurrentWebViewPackage();') &&
    !bridgeJava.includes('if (info == null || info.versionName == null)')
  ) {
    const updated = bridgeJava.replace(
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
    if (updated !== bridgeJava) {
      fs.writeFileSync(bridgeJavaPath, updated, 'utf8');
      console.log('[Patch] Added WebView package null guard in Bridge.java');
    }
  }
}

// 6. @capacitor/screen-orientation@8.0.1 — guard null Display on API 30+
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
  const soJava = fs.readFileSync(screenOrientationJavaPath, 'utf8');
  if (soJava.includes('return fromRotationToOrientationType(activity.getDisplay().getRotation());')) {
    const updated = soJava.replace(
      'return fromRotationToOrientationType(activity.getDisplay().getRotation());',
      'android.view.Display display = activity.getDisplay();\n            return fromRotationToOrientationType(display != null ? display.getRotation() : getLegacyDisplayRotation());'
    );
    if (updated !== soJava) {
      fs.writeFileSync(screenOrientationJavaPath, updated, 'utf8');
      console.log('[Patch] Added null Display guard in ScreenOrientation.java');
    }
  }
}

console.log('[Patch] Done.');
