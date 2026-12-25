export interface DeviceNotifiableItem {
  id: string;
  type: string;
  title?: string;
  titleBn?: string;
  message?: string;
  messageBn?: string;
  createdAtMs?: number;
  isRead?: boolean;
  action?: string;
  targetCourseId?: string;
  targetSubjectId?: string;
  targetChapterId?: string;
  targetClassId?: string;
  targetSlideId?: string;
  targetQuizId?: string;
  targetLiveId?: string;
  resourceUrl?: string;
  link?: string;
}

export interface SelectDeviceNotificationsResult<T extends DeviceNotifiableItem> {
  toFire: T[];
  nextShownIds: string[];
}

export const DEVICE_NOTIFICATION_TYPES = new Set<string>([
  'new_class',
  'live_reminder',
  'new_material',
  'new_chapter',
  'new_subject',
  'new_course',
  'announcement',
]);

// Types that may fire once on app open if missed while the app was closed/offline
export const MISSED_ALERT_CATCHUP_TYPES = new Set<string>([
  'new_class',
  'live_reminder',
]);

export const MISSED_ALERT_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours
export const MAX_SHOWN_DEVICE_NOTIF_IDS = 200;

/**
 * Resolve the Android notification channel ID for a given notification type.
 */
export function resolveNotificationChannelId(type?: string): string {
  switch ((type || '').trim().toLowerCase()) {
    case 'new_class':
    case 'new_material':
    case 'new_chapter':
    case 'new_subject':
    case 'new_course':
      return 'nexora_classes';
    case 'live_reminder':
      return 'nexora_live';
    case 'streak_reminder':
      return 'nexora_streak';
    default:
      return 'nexora_general';
  }
}

/**
 * Determine which incoming unread notifications should trigger an immediate device notification.
 * - Excludes streak reminders (handled directly by native scheduled streak alarm + FCM).
 * - Deduplicates strictly using alreadyShownIds.
 * - On initial snapshot load, seeds old IDs without spamming and catches up at most 2 recent
 *   unread class/live alerts created within the last 6 hours.
 * - On subsequent real-time updates, fires immediately for every new unread eligible notification.
 */
export function selectNewDeviceNotificationsToFire<T extends DeviceNotifiableItem>(params: {
  incomingList: T[];
  alreadyShownIds: Iterable<string>;
  isInitialLoad: boolean;
  nowMs?: number;
  notificationsEnabled?: boolean;
  maxCatchupOnInitialLoad?: number;
}): SelectDeviceNotificationsResult<T> {
  const nowMs = params.nowMs ?? Date.now();
  const maxCatchup = params.maxCatchupOnInitialLoad ?? 2;
  const shownList = Array.from(
    new Set(
      Array.from(params.alreadyShownIds || [])
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter(Boolean)
    )
  );
  const shownSet = new Set<string>(shownList);
  const toFire: T[] = [];

  // Sort newest first so catch-up picks the latest missed class alerts
  const ordered = [...(params.incomingList || [])].sort(
    (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
  );

  if (params.notificationsEnabled === false) {
    // Still record IDs so re-enabling notifications later won't replay old alerts
    for (const item of ordered) {
      if (item?.id && !shownSet.has(item.id)) {
        shownSet.add(item.id);
        shownList.push(item.id);
      }
    }
    return {
      toFire: [],
      nextShownIds: shownList.slice(-MAX_SHOWN_DEVICE_NOTIF_IDS),
    };
  }

  for (const item of ordered) {
    if (!item || !item.id || item.isRead) continue;

    const cleanId = item.id.trim();
    if (!cleanId || shownSet.has(cleanId)) continue;

    if (!DEVICE_NOTIFICATION_TYPES.has(item.type)) {
      shownSet.add(cleanId);
      shownList.push(cleanId);
      continue;
    }

    if (params.isInitialLoad) {
      const createdAtMs = typeof item.createdAtMs === 'number' ? item.createdAtMs : 0;
      const isRecent = createdAtMs > 0 && nowMs - createdAtMs <= MISSED_ALERT_MAX_AGE_MS;
      if (
        isRecent &&
        MISSED_ALERT_CATCHUP_TYPES.has(item.type) &&
        toFire.length < maxCatchup
      ) {
        toFire.push(item);
      }
      shownSet.add(cleanId);
      shownList.push(cleanId);
      continue;
    }

    // Real-time newly arriving notification while app is active/listening
    toFire.push(item);
    shownSet.add(cleanId);
    shownList.push(cleanId);
  }

  return {
    toFire,
    nextShownIds: shownList.slice(-MAX_SHOWN_DEVICE_NOTIF_IDS),
  };
}

/**
 * Build the device notification payload with deep-link metadata so tapping opens the class/content.
 */
export function buildDeviceNotificationPayload(
  item: DeviceNotifiableItem,
  language: 'bn' | 'en' = 'bn'
): {
  title: string;
  body: string;
  channelId: string;
  data: Record<string, string>;
} {
  const title = (language === 'bn' ? item.titleBn || item.title : item.title || item.titleBn) || 'Nexora';
  const body = (language === 'bn' ? item.messageBn || item.message : item.message || item.messageBn) || '';
  const channelId = resolveNotificationChannelId(item.type);

  const action =
    item.action ||
    (item.type === 'live_reminder'
      ? 'open_live'
      : item.type === 'new_class'
      ? 'open_class'
      : item.type === 'new_material'
      ? 'open_slide'
      : item.type === 'new_chapter'
      ? 'open_chapter'
      : item.type === 'new_subject' || item.type === 'new_course'
      ? 'open_course'
      : 'open_notifications');

  const data: Record<string, string> = {
    notificationId: item.id,
    type: item.type || 'system',
    action,
  };

  if (item.targetCourseId) {
    data.targetCourseId = item.targetCourseId;
    data.courseId = item.targetCourseId;
  }
  if (item.targetSubjectId) data.targetSubjectId = item.targetSubjectId;
  if (item.targetChapterId) {
    data.targetChapterId = item.targetChapterId;
    data.chapterId = item.targetChapterId;
  }
  if (item.targetClassId) {
    data.targetClassId = item.targetClassId;
    data.classId = item.targetClassId;
  }
  if (item.targetSlideId) {
    data.targetSlideId = item.targetSlideId;
    data.slideId = item.targetSlideId;
  }
  if (item.targetQuizId) {
    data.targetQuizId = item.targetQuizId;
    data.quizId = item.targetQuizId;
  }
  if (item.targetLiveId) {
    data.targetLiveId = item.targetLiveId;
    data.liveId = item.targetLiveId;
  }
  if (item.resourceUrl) data.resourceUrl = item.resourceUrl;
  if (item.link) data.url = item.link;

  return { title, body, channelId, data };
}
