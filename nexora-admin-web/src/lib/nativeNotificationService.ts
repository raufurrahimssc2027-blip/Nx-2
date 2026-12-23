import { Capacitor } from '@capacitor/core';
import { App as CapApp, URLOpenListenerEvent } from '@capacitor/app';
import { PushNotifications, PushNotificationSchema, ActionPerformed, Token } from '@capacitor/push-notifications';
import { LocalNotifications, LocalNotificationSchema, ActionPerformed as LocalActionPerformed } from '@capacitor/local-notifications';
import { doc, getDoc, updateDoc, arrayUnion, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';

export interface DeepLinkPayload {
  action?: string;
  type?: string;
  targetClassId?: string;
  classId?: string;
  lectureId?: string;
  targetCourseId?: string;
  courseId?: string;
  targetChapterId?: string;
  chapterId?: string;
  targetQuizId?: string;
  quizId?: string;
  targetLiveId?: string;
  liveId?: string;
  source?: string;
  url?: string;
  link?: string;
  [key: string]: any;
}

export interface NativeNotificationInitOptions {
  uid?: string;
  isReady?: boolean;
  onNavigate?: (destination: {
    type: 'class' | 'course' | 'chapter' | 'quiz' | 'live' | 'daily_streak' | 'notifications';
    params: {
      courseId?: string;
      chapterId?: string;
      classId?: string;
      quizId?: string;
      liveId?: string;
      [key: string]: any;
    };
  }) => void;
  onToast?: (message: string, type?: 'info' | 'success' | 'error' | 'warning') => void;
}

// Notification Channel IDs
export const NOTIFICATION_CHANNELS = {
  GENERAL: 'nexora_general',
  CLASSES: 'nexora_classes',
  STREAK: 'nexora_streak',
  LIVE: 'nexora_live',
} as const;

let isPushInitialized = false;
let isLocalInitialized = false;
let isAppUrlListenerInitialized = false;
let currentUid: string | null = null;
let latestDeviceToken: string | null = null;
let navigationHandler: NativeNotificationInitOptions['onNavigate'] | null = null;
let toastHandler: NativeNotificationInitOptions['onToast'] | null = null;

// Pending deep link queue for cold starts / killed app state
let pendingDeepLink: DeepLinkPayload | null = null;
let lastProcessedKey = '';
let lastProcessedTime = 0;

/**
 * Parses deep link payload or URL into structured navigation target.
 */
export function parseNotificationPayload(data: Record<string, any> | undefined): {
  type: 'class' | 'course' | 'chapter' | 'quiz' | 'live' | 'daily_streak' | 'notifications';
  params: Record<string, any>;
} | null {
  if (!data) return null;

  // 1. If payload contains raw URL (e.g. from Universal Link / App Link)
  const rawUrl = data.url || data.link;
  if (rawUrl && typeof rawUrl === 'string') {
    try {
      const parsed = new URL(rawUrl, 'https://nexora.education');
      const pathname = parsed.pathname.toLowerCase();
      const paramsObj: Record<string, string> = {};
      parsed.searchParams.forEach((val, key) => {
        paramsObj[key] = val;
      });

      if (pathname.includes('/class') || paramsObj.classId || paramsObj.lectureId) {
        return {
          type: 'class',
          params: {
            classId: paramsObj.classId || paramsObj.lectureId || pathname.split('/').pop(),
            courseId: paramsObj.courseId,
            chapterId: paramsObj.chapterId,
          },
        };
      }
      if (pathname.includes('/quiz') || paramsObj.quizId) {
        return {
          type: 'quiz',
          params: {
            quizId: paramsObj.quizId,
            courseId: paramsObj.courseId,
            chapterId: paramsObj.chapterId,
          },
        };
      }
      if (pathname.includes('/live') || paramsObj.liveId) {
        return {
          type: 'live',
          params: {
            liveId: paramsObj.liveId || pathname.split('/').pop(),
          },
        };
      }
      if (pathname.includes('/chapter') || (paramsObj.chapterId && paramsObj.courseId)) {
        return {
          type: 'chapter',
          params: {
            courseId: paramsObj.courseId,
            chapterId: paramsObj.chapterId,
          },
        };
      }
      if (pathname.includes('/course') || paramsObj.courseId) {
        return {
          type: 'course',
          params: {
            courseId: paramsObj.courseId || pathname.split('/').pop(),
          },
        };
      }
      if (pathname.includes('/streak')) {
        return { type: 'daily_streak', params: {} };
      }
    } catch (e) {
      console.warn('[NativeNotifications] URL parse notice:', e);
    }
  }

  // 2. Extract specific field identifiers
  const targetClassId = data.targetClassId || data.classId || data.lectureId;
  const targetCourseId = data.targetCourseId || data.courseId;
  const targetChapterId = data.targetChapterId || data.chapterId;
  const targetQuizId = data.targetQuizId || data.quizId;
  const targetLiveId = data.targetLiveId || data.liveId;
  const action = (data.action || data.type || '').toLowerCase();
  const source = (data.source || '').toLowerCase();

  // Class / Lecture deep link
  if (targetClassId || action === 'open_class') {
    return {
      type: 'class',
      params: {
        classId: targetClassId,
        courseId: targetCourseId,
        chapterId: targetChapterId,
      },
    };
  }

  // Quiz deep link
  if (targetQuizId || action === 'open_quiz' || action === 'quiz') {
    return {
      type: 'quiz',
      params: {
        quizId: targetQuizId,
        courseId: targetCourseId,
        chapterId: targetChapterId,
      },
    };
  }

  // Live Class deep link
  if (targetLiveId || action === 'open_live' || action === 'live_class') {
    return {
      type: 'live',
      params: {
        liveId: targetLiveId,
      },
    };
  }

  // Chapter deep link
  if (targetChapterId && targetCourseId) {
    return {
      type: 'chapter',
      params: {
        courseId: targetCourseId,
        chapterId: targetChapterId,
      },
    };
  }

  // Course deep link
  if (targetCourseId || action === 'open_course') {
    return {
      type: 'course',
      params: {
        courseId: targetCourseId,
      },
    };
  }

  // Daily Streak deep link
  if (action === 'daily_streak' || source === 'streak_reminder' || action === 'streak') {
    return {
      type: 'daily_streak',
      params: {},
    };
  }

  // Fallback to notifications view
  return {
    type: 'notifications',
    params: {},
  };
}

/**
 * Handles payload navigation when user taps an Android notification.
 * Works seamlessly across Foreground, Background, and Cold-Start / Killed app states.
 */
export function handleNotificationPayloadNavigation(data: Record<string, any> | undefined): void {
  if (!data) return;

  const parsed = parseNotificationPayload(data);
  if (!parsed) return;

  // Deduplication guard: Prevent duplicate execution within 1.5 seconds
  const key = `${parsed.type}_${JSON.stringify(parsed.params)}`;
  const now = Date.now();
  if (key === lastProcessedKey && now - lastProcessedTime < 1500) {
    console.log('[NativeNotifications] Duplicate deep link action debounced:', key);
    return;
  }
  lastProcessedKey = key;
  lastProcessedTime = now;

  console.log('[NativeNotifications] Executing Deep Link Destination:', parsed);

  if (navigationHandler) {
    navigationHandler(parsed);
  } else {
    console.log('[NativeNotifications] App still initializing; queuing deep link for cold start:', parsed);
    pendingDeepLink = data;
  }
}

/**
 * Flushes and executes any pending deep link that occurred before React / AppContext was ready.
 */
export function processPendingDeepLink(): void {
  if (!pendingDeepLink || !navigationHandler) return;

  const payload = pendingDeepLink;
  pendingDeepLink = null;
  console.log('[NativeNotifications] Flushing pending cold-start deep link:', payload);
  handleNotificationPayloadNavigation(payload);
}

/**
 * Creates Android Notification Channels with High Importance, Sound, Vibration, and Lock Screen Visibility.
 */
export async function createAndroidNotificationChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  try {
    // 1. General Announcements & System Channel
    await PushNotifications.createChannel({
      id: NOTIFICATION_CHANNELS.GENERAL,
      name: 'Nexora Announcements & Updates',
      description: 'General notices, announcements, and app updates',
      importance: 5, // High Importance (Heads-up notification)
      visibility: 1, // Public (Visible on lock screen)
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#2563EB',
    });

    // 2. New Classes & Lectures Channel
    await PushNotifications.createChannel({
      id: NOTIFICATION_CHANNELS.CLASSES,
      name: 'New Classes & Lectures',
      description: 'Instant alerts when new course videos or lectures are published',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#2563EB',
    });

    // 3. Daily Streak & Study Reminders Channel (Local Notifications)
    await LocalNotifications.createChannel({
      id: NOTIFICATION_CHANNELS.STREAK,
      name: 'Daily Study Streak Reminders',
      description: 'Daily reminders to maintain consistency and fulfill your study goal',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#2563EB',
    });

    // 4. Live Classes Channel
    await PushNotifications.createChannel({
      id: NOTIFICATION_CHANNELS.LIVE,
      name: 'Live Class Reminders',
      description: 'Alerts when live lectures or interactive sessions are starting',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#2563EB',
    });

    console.log('[NativeNotifications] Android Notification Channels successfully configured.');
  } catch (err) {
    console.warn('[NativeNotifications] Error creating Android channels:', err);
  }
}

/**
 * Checks current notification permission status.
 */
export async function checkNotificationPermission(): Promise<{
  granted: boolean;
  pushState: string;
  localState: string;
}> {
  if (!Capacitor.isNativePlatform()) {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return {
        granted: Notification.permission === 'granted',
        pushState: Notification.permission,
        localState: Notification.permission,
      };
    }
    return { granted: true, pushState: 'granted', localState: 'granted' };
  }

  try {
    const pushStatus = await PushNotifications.checkPermissions();
    const localStatus = await LocalNotifications.checkPermissions();

    const isGranted =
      pushStatus.receive === 'granted' && localStatus.display === 'granted';

    return {
      granted: isGranted,
      pushState: pushStatus.receive,
      localState: localStatus.display,
    };
  } catch (err) {
    console.warn('[NativeNotifications] Permission check notice:', err);
    return { granted: false, pushState: 'prompt', localState: 'prompt' };
  }
}

/**
 * Requests Android 13+ (POST_NOTIFICATIONS) and standard notification permissions.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const res = await Notification.requestPermission();
      return res === 'granted';
    }
    return true;
  }

  try {
    // 1. Request Local Notification display permission
    const localRes = await LocalNotifications.requestPermissions();

    // 2. Request Push Notification receive permission (Triggers Android 13 POST_NOTIFICATIONS dialog)
    const pushRes = await PushNotifications.requestPermissions();

    const isGranted =
      pushRes.receive === 'granted' || localRes.display === 'granted';

    if (isGranted) {
      await PushNotifications.register();
      await createAndroidNotificationChannels();
    }

    return isGranted;
  } catch (err) {
    console.error('[NativeNotifications] Permission request error:', err);
    return false;
  }
}

/**
 * Registers device token into user document in Firestore.
 */
async function saveDeviceTokenToFirestore(uid: string, token: string): Promise<void> {
  if (!uid || !token) return;

  try {
    localStorage.setItem(`nexora_fcm_token_${uid}`, token);

    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);

    if (snap.exists()) {
      await updateDoc(userRef, {
        fcmTokens: arrayUnion(token),
        fcmToken: token,
        lastNotificationTokenUpdate: serverTimestamp(),
      });
      console.log('[NativeNotifications] Device token successfully registered in Firestore for user:', uid);
    }
  } catch (err) {
    console.warn('[NativeNotifications] Error saving token to Firestore:', err);
  }
}

/**
 * Initializes Native Android Push & Local Notifications on app launch.
 */
export async function initNativeNotifications(options: NativeNotificationInitOptions): Promise<void> {
  currentUid = options.uid || null;
  navigationHandler = options.onNavigate || null;
  toastHandler = options.onToast || null;

  // If user is logged in, sync any stored or recent device token
  if (currentUid) {
    const cachedToken = latestDeviceToken || (typeof window !== 'undefined' ? localStorage.getItem(`nexora_fcm_token_${currentUid}`) : null);
    if (cachedToken) {
      saveDeviceTokenToFirestore(currentUid, cachedToken).catch(() => {});
    }
  }

  // If we have a pending deep link and navigation handler is now ready, process it
  if (navigationHandler && pendingDeepLink) {
    processPendingDeepLink();
  }

  if (!Capacitor.isNativePlatform()) {
    console.log('[NativeNotifications] Non-native environment; using web push fallback.');
    return;
  }

  // 1. Configure Android Channels
  await createAndroidNotificationChannels();

  // 2. Listen to Universal / App Link open events
  if (!isAppUrlListenerInitialized) {
    try {
      await CapApp.addListener('appUrlOpen', (event: URLOpenListenerEvent) => {
        console.log('[NativeNotifications] App opened with URL:', event.url);
        if (event.url) {
          handleNotificationPayloadNavigation({ url: event.url });
        }
      });
      isAppUrlListenerInitialized = true;
    } catch (e) {
      console.warn('[NativeNotifications] AppUrlOpen listener notice:', e);
    }
  }

  // 3. Set up Push Notifications listeners (once per session)
  if (!isPushInitialized) {
    try {
      // Token Registration
      await PushNotifications.addListener('registration', async (token: Token) => {
        console.log('[NativeNotifications] Push registration token received:', token.value);
        latestDeviceToken = token.value;
        if (currentUid) {
          await saveDeviceTokenToFirestore(currentUid, token.value);
        }
      });

      // Registration Error
      await PushNotifications.addListener('registrationError', (error: any) => {
        console.warn('[NativeNotifications] Push registration error:', error);
      });

      // Push Received in Foreground
      await PushNotifications.addListener('pushNotificationReceived', async (notification: PushNotificationSchema) => {
        console.log('[NativeNotifications] Push received in foreground:', notification);

        // Show a local Android notification so it appears in the notification shade even if the app is open!
        try {
          await LocalNotifications.schedule({
            notifications: [
              {
                id: Math.floor(Math.random() * 1000000) + 1,
                title: notification.title || 'Nexora',
                body: notification.body || '',
                channelId: notification.data?.channelId || NOTIFICATION_CHANNELS.GENERAL,
                extra: notification.data || {},
                smallIcon: 'ic_launcher',
                largeIcon: 'ic_launcher',
                iconColor: '#2563EB',
              },
            ],
          });
        } catch (e) {
          console.warn('[NativeNotifications] Foreground local display notice:', e);
        }
      });

      // Notification Action / Tap Performed (Background & Cold Start)
      await PushNotifications.addListener('pushNotificationActionPerformed', (action: ActionPerformed) => {
        console.log('[NativeNotifications] Push notification tapped:', action);
        handleNotificationPayloadNavigation(action.notification.data);
      });

      isPushInitialized = true;
    } catch (err) {
      console.warn('[NativeNotifications] Error initializing Push listeners:', err);
    }
  }

  // 4. Set up Local Notifications listeners (once per session)
  if (!isLocalInitialized) {
    try {
      await LocalNotifications.addListener('localNotificationActionPerformed', (action: LocalActionPerformed) => {
        console.log('[NativeNotifications] Local notification tapped:', action);
        handleNotificationPayloadNavigation(action.notification.extra);
      });
      isLocalInitialized = true;
    } catch (err) {
      console.warn('[NativeNotifications] Error initializing Local listeners:', err);
    }
  }

  // 5. Check permissions and register
  try {
    const { granted } = await checkNotificationPermission();
    if (granted) {
      await PushNotifications.register();
    }
  } catch (err) {
    console.warn('[NativeNotifications] Auto-register notice:', err);
  }
}

/**
 * Schedules or updates Daily Streak Reminders in Android System Alarm/Notification Manager.
 * Ensures notifications are triggered even when app is CLOSED, in background, or phone is LOCKED.
 */
export async function scheduleDailyStreakSystemReminder(params: {
  enabled: boolean;
  reminderTime?: string; // "19:00" / "20:30"
  currentStreak?: number;
  isCompletedToday?: boolean;
}): Promise<void> {
  const { enabled, reminderTime = '19:00', currentStreak = 0, isCompletedToday = false } = params;

  if (!Capacitor.isNativePlatform()) return;

  const STREAK_REMINDER_NOTIFICATION_ID = 90210;

  try {
    // 1. Always cancel existing scheduled streak reminder first to avoid duplicates
    await LocalNotifications.cancel({
      notifications: [{ id: STREAK_REMINDER_NOTIFICATION_ID }],
    });

    if (!enabled) {
      console.log('[NativeNotifications] Daily Streak reminder disabled by user setting.');
      return;
    }

    // Parse reminder time (e.g. "19:00" -> hour: 19, minute: 0)
    const [hourStr, minuteStr] = reminderTime.split(':');
    const hour = parseInt(hourStr || '19', 10);
    const minute = parseInt(minuteStr || '0', 10);

    const title = currentStreak > 0
      ? `🔥 ${currentStreak} দিনের স্ট্রিক ধরে রাখুন!`
      : '🔥 আজকের পড়াশোনার লক্ষ্য পূরণ করুন!';

    const body = isCompletedToday
      ? 'আজকের স্ট্রিক সম্পন্ন হয়েছে! দারুণ অগ্রগতি। কালকের জন্য প্রস্তুত থাকুন 💙'
      : 'ধারাবাহিকতায় গড়ুন আপনার সাফল্য! আজকের পড়ার লক্ষ্য পূরণ করতে এখনই নেক্সোরায় আসুন।';

    // 2. Schedule recurring daily local notification
    await LocalNotifications.schedule({
      notifications: [
        {
          id: STREAK_REMINDER_NOTIFICATION_ID,
          title,
          body,
          channelId: NOTIFICATION_CHANNELS.STREAK,
          smallIcon: 'ic_launcher',
          largeIcon: 'ic_launcher',
          iconColor: '#2563EB',
          schedule: {
            on: {
              hour,
              minute,
            },
            repeats: true,
            allowWhileIdle: true, // Triggers even in Android Doze / Battery saving mode
          },
          extra: {
            action: 'daily_streak',
            source: 'streak_reminder',
          },
        },
      ],
    });

    console.log(`[NativeNotifications] Scheduled Daily Streak reminder for ${hour}:${String(minute).padStart(2, '0')} daily.`);
  } catch (err) {
    console.warn('[NativeNotifications] Error scheduling daily streak notification:', err);
  }
}

/**
 * Triggers an immediate Android system notification.
 */
export async function triggerImmediateSystemNotification(params: {
  title: string;
  body: string;
  channelId?: string;
  data?: Record<string, any>;
}): Promise<void> {
  const { title, body, channelId = NOTIFICATION_CHANNELS.GENERAL, data = {} } = params;

  if (Capacitor.isNativePlatform()) {
    try {
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor(Math.random() * 1000000) + 1,
            title,
            body,
            channelId,
            extra: data,
            smallIcon: 'ic_launcher',
            largeIcon: 'ic_launcher',
            iconColor: '#2563EB',
          },
        ],
      });
      console.log(`[NativeNotifications] Immediate system notification triggered: ${title}`);
    } catch (err) {
      console.warn('[NativeNotifications] Error triggering immediate notification:', err);
    }
  } else if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/favicon.png',
        data,
      });
    } catch (err) {
      console.warn('[NativeNotifications] Web Notification trigger notice:', err);
    }
  }
}
