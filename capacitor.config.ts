import type { CapacitorConfig } from '@capacitor/cli';
import fs from 'node:fs';
import path from 'node:path';

function resolveGoogleWebClientId(): string {
  const envId = (process.env.VITE_GOOGLE_WEB_CLIENT_ID || '').trim();
  if (envId) return envId;

  try {
    const fbCfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(fbCfgPath)) {
      const fbCfg = JSON.parse(fs.readFileSync(fbCfgPath, 'utf8'));
      if (fbCfg?.oAuthClientId && String(fbCfg.oAuthClientId).trim()) {
        return String(fbCfg.oAuthClientId).trim();
      }
    }
  } catch {}

  try {
    const candidatePaths = [
      path.resolve(process.cwd(), 'android/app/google-services.json'),
      path.resolve(process.cwd(), 'google-services.json'),
    ];
    for (const gsPath of candidatePaths) {
      if (!fs.existsSync(gsPath)) continue;
      const gs = JSON.parse(fs.readFileSync(gsPath, 'utf8'));
      const clients = gs?.client;
      if (Array.isArray(clients)) {
        for (const c of clients) {
          const oauthList = c?.oauth_client;
          if (Array.isArray(oauthList)) {
            const webClient = oauthList.find((o: any) => o?.client_type === 3 && o?.client_id);
            if (webClient?.client_id) {
              return String(webClient.client_id).trim();
            }
          }
        }
      }
    }
  } catch {}

  return '';
}

const googleWebClientId = resolveGoogleWebClientId();

const config: CapacitorConfig = {
  appId: 'com.nexora.education',
  appName: 'Nexora',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: [
      'https://*.vidinfra.com',
      'https://vidinfra.com',
      'https://*.tenbytecdn.com',
      'https://*.tenbyte.io',
      'https://*.youtube.com',
      'https://*.youtube-nocookie.com',
      'https://*.googlevideo.com',
      'https://*.google.com',
      'https://*.googleapis.com',
      'https://*.googleusercontent.com',
      'https://*.gstatic.com',
      'https://*.vimeo.com',
      'https://*.mediadelivery.net',
      'https://*.b-cdn.net',
      'https://*.bunny.net',
      'https://*.dailymotion.com',
      'https://*.cloudflarestream.com',
      'https://*.videodelivery.net',
      'https://*.firebaseapp.com',
      'https://*.firebaseio.com',
      'https://*.sslcommerz.com',
      'https://*.nexora.education',
      'https://nexora.education',
      'https://ais-*.run.app',
    ],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    resolveServiceWorkerRequests: false,
  },
  plugins: {
    CapacitorCookies: {
      enabled: false,
    },
    CapacitorHttp: {
      enabled: false,
    },
    StatusBar: {
      overlaysWebView: true,
      style: 'DEFAULT',
      backgroundColor: '#00000000',
    },
    GoogleAuth: {
      scopes: ['profile', 'email'],
      serverClientId: googleWebClientId,
      clientId: googleWebClientId,
      androidClientId: googleWebClientId,
      forceCodeForRefreshToken: false,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    LocalNotifications: {
      smallIcon: 'ic_notification',
      iconColor: '#2563EB',
    },
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: true,
      launchFadeOutDuration: 0,
      backgroundColor: '#F8FAFC',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: false,
    },
  },
};

export default config;
