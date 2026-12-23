import { getMessaging, type MulticastMessage, type BatchResponse } from 'firebase-admin/messaging';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminApp, getAdminFirestorePrepared } from '../firebaseAdmin';

export interface DispatchNotificationPayload {
  notificationId: string;
  title: string;
  body: string;
  channelId?: 'nexora_classes' | 'nexora_streak' | 'nexora_general' | 'nexora_live' | string;
  tokens: string[];
  tokenToUidMap?: Record<string, string>;
  data?: Record<string, any>;
}

export interface DispatchNotificationResult {
  success: boolean;
  deliveredCount: number;
  failureCount: number;
  tokensTargeted: number;
  prunedTokensCount: number;
  unregisteredTokens: string[];
  adminSdkAvailable: boolean;
  errorMessage?: string;
}

/**
 * Dispatches an FCM Multicast notification to Android and Web devices using Firebase Admin SDK.
 * - Formats Android channel, high priority, ic_notification icon, color #2563EB, lockscreen visibility.
 * - Formats WebPush payload with icons and badge.
 * - Automatically detects and prunes unregistered or invalid device tokens from users in Firestore.
 */
export async function dispatchFcmMulticast(
  payload: DispatchNotificationPayload
): Promise<DispatchNotificationResult> {
  const {
    notificationId,
    title,
    body,
    channelId = 'nexora_general',
    tokens,
    tokenToUidMap = {},
    data = {},
  } = payload;

  const uniqueTokens = Array.from(
    new Set(
      tokens.filter(
        (t) =>
          typeof t === 'string' &&
          t.trim().length > 15 &&
          !t.startsWith('device_token_')
      )
    )
  );

  if (uniqueTokens.length === 0) {
    return {
      success: true,
      deliveredCount: 0,
      failureCount: 0,
      tokensTargeted: 0,
      prunedTokensCount: 0,
      unregisteredTokens: [],
      adminSdkAvailable: true,
    };
  }

  const adminApp = getAdminApp();
  if (!adminApp) {
    console.warn(
      '[Notification Dispatcher] Firebase Admin SDK is uninitialized. Skipping FCM push.'
    );
    return {
      success: false,
      deliveredCount: 0,
      failureCount: uniqueTokens.length,
      tokensTargeted: uniqueTokens.length,
      prunedTokensCount: 0,
      unregisteredTokens: [],
      adminSdkAvailable: false,
      errorMessage: 'Firebase Admin SDK credentials not available for FCM push.',
    };
  }

  // Stringify data payload (FCM strictly requires string values in data map)
  const sanitizedData: Record<string, string> = {};
  if (data && typeof data === 'object') {
    Object.entries(data).forEach(([key, val]) => {
      if (val !== undefined && val !== null) {
        sanitizedData[key] = typeof val === 'string' ? val : JSON.stringify(val);
      }
    });
  }
  sanitizedData.notificationId = notificationId || `notif_${Date.now()}`;
  sanitizedData.title = title;
  sanitizedData.body = body;
  sanitizedData.channelId = channelId;

  // Construct deterministic FCM Multicast message
  const multicastMessage: MulticastMessage = {
    tokens: uniqueTokens,
    notification: {
      title,
      body,
    },
    data: sanitizedData,
    android: {
      priority: 'high',
      ttl: 24 * 60 * 60, // 24 hours
      notification: {
        channelId,
        title,
        body,
        icon: 'ic_notification',
        color: '#2563EB',
        sound: 'default',
        tag: notificationId, // Deduplication tag prevents duplicate notifications in tray
        defaultVibrateTimings: true,
        defaultLightSettings: true,
        defaultSound: true,
        visibility: 'public',
        priority: 'high',
        clickAction: 'FCM_PLUGIN_ACTIVITY',
      },
    },
    webpush: {
      headers: {
        Urgency: 'high',
      },
      notification: {
        title,
        body,
        icon: '/icon-192.png',
        badge: '/favicon.png',
        tag: notificationId,
        data: sanitizedData,
      },
    },
  };

  let deliveredCount = 0;
  let failureCount = 0;
  const deadTokens: string[] = [];

  try {
    const messaging = getMessaging(adminApp);
    const response: BatchResponse = await messaging.sendEachForMulticast(multicastMessage);

    deliveredCount = response.successCount;
    failureCount = response.failureCount;

    response.responses.forEach((resp, index) => {
      if (!resp.success && resp.error) {
        const errCode = resp.error.code;
        const targetToken = uniqueTokens[index];
        if (
          errCode === 'messaging/registration-token-not-registered' ||
          errCode === 'messaging/invalid-registration-token'
        ) {
          deadTokens.push(targetToken);
        }
      }
    });

    console.log(
      `[Notification Dispatcher] Sent notification "${title}" (ID: ${notificationId}) -> Delivered: ${deliveredCount}, Failed: ${failureCount}, Dead tokens: ${deadTokens.length}`
    );
  } catch (fcmErr: any) {
    console.error('[Notification Dispatcher] FCM Multicast dispatch error:', fcmErr?.message || fcmErr);
    return {
      success: false,
      deliveredCount: 0,
      failureCount: uniqueTokens.length,
      tokensTargeted: uniqueTokens.length,
      prunedTokensCount: 0,
      unregisteredTokens: [],
      adminSdkAvailable: true,
      errorMessage: fcmErr?.message || 'FCM Multicast error',
    };
  }

  // Prune dead/unregistered tokens from Firestore
  let prunedTokensCount = 0;
  if (deadTokens.length > 0) {
    try {
      const adminDb = getAdminFirestorePrepared();
      if (adminDb) {
        for (const deadToken of deadTokens) {
          const matchedUid = tokenToUidMap[deadToken];
          if (matchedUid) {
            await adminDb
              .collection('users')
              .doc(matchedUid)
              .update({
                fcmTokens: FieldValue.arrayRemove(deadToken),
                updatedAt: new Date().toISOString(),
              })
              .catch(() => {});
            prunedTokensCount++;
          }
        }
      }
    } catch (pruneErr) {
      console.warn('[Notification Dispatcher] Token pruning notice:', pruneErr);
    }
  }

  return {
    success: true,
    deliveredCount,
    failureCount,
    tokensTargeted: uniqueTokens.length,
    prunedTokensCount,
    unregisteredTokens: deadTokens,
    adminSdkAvailable: true,
  };
}
