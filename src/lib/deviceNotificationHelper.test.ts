import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeviceNotificationPayload,
  MAX_SHOWN_DEVICE_NOTIF_IDS,
  MISSED_ALERT_MAX_AGE_MS,
  resolveNotificationChannelId,
  selectNewDeviceNotificationsToFire,
  type DeviceNotifiableItem,
} from './deviceNotificationHelper';

test('resolveNotificationChannelId maps types to expected Android channels', () => {
  assert.equal(resolveNotificationChannelId('new_class'), 'nexora_classes');
  assert.equal(resolveNotificationChannelId('new_material'), 'nexora_classes');
  assert.equal(resolveNotificationChannelId('new_chapter'), 'nexora_classes');
  assert.equal(resolveNotificationChannelId('new_subject'), 'nexora_classes');
  assert.equal(resolveNotificationChannelId('new_course'), 'nexora_classes');
  assert.equal(resolveNotificationChannelId('live_reminder'), 'nexora_live');
  assert.equal(resolveNotificationChannelId('streak_reminder'), 'nexora_streak');
  assert.equal(resolveNotificationChannelId('announcement'), 'nexora_general');
  assert.equal(resolveNotificationChannelId('unknown_type'), 'nexora_general');
  assert.equal(resolveNotificationChannelId(undefined), 'nexora_general');
});

test('initial load catches up at most 2 recent unread class/live alerts within 6 hours', () => {
  const now = 1_700_000_000_000;
  const incoming: DeviceNotifiableItem[] = [
    { id: 'cls_old', type: 'new_class', createdAtMs: now - MISSED_ALERT_MAX_AGE_MS - 1000 },
    { id: 'cls_read', type: 'new_class', createdAtMs: now - 1000, isRead: true },
    { id: 'streak_1', type: 'streak_reminder', createdAtMs: now - 500 },
    { id: 'ann_1', type: 'announcement', createdAtMs: now - 2000 },
    { id: 'cls_1', type: 'new_class', createdAtMs: now - 30_000 },
    { id: 'live_2', type: 'live_reminder', createdAtMs: now - 10_000 },
    { id: 'cls_3', type: 'new_class', createdAtMs: now - 60_000 },
  ];

  const result = selectNewDeviceNotificationsToFire({
    incomingList: incoming,
    alreadyShownIds: [],
    isInitialLoad: true,
    nowMs: now,
    notificationsEnabled: true,
    maxCatchupOnInitialLoad: 2,
  });

  assert.deepEqual(
    result.toFire.map((item) => item.id),
    ['live_2', 'cls_1']
  );
  assert.ok(result.nextShownIds.includes('cls_old'));
  assert.ok(result.nextShownIds.includes('ann_1'));
  assert.ok(result.nextShownIds.includes('cls_3'));
  assert.ok(result.nextShownIds.includes('streak_1'));
});

test('real-time updates fire immediately for newly added class and deduplicate repeats', () => {
  const now = 1_700_000_000_000;
  const existing: DeviceNotifiableItem[] = [
    { id: 'cls_100', type: 'new_class', createdAtMs: now - 10_000 },
  ];

  const first = selectNewDeviceNotificationsToFire({
    incomingList: existing,
    alreadyShownIds: ['cls_100'],
    isInitialLoad: false,
    nowMs: now,
  });
  assert.equal(first.toFire.length, 0);

  const incoming: DeviceNotifiableItem[] = [
    ...existing,
    { id: 'cls_101', type: 'new_class', createdAtMs: now },
    { id: 'mat_102', type: 'new_material', createdAtMs: now - 100 },
    { id: 'streak_103', type: 'streak_reminder', createdAtMs: now - 200 },
  ];

  const second = selectNewDeviceNotificationsToFire({
    incomingList: incoming,
    alreadyShownIds: first.nextShownIds,
    isInitialLoad: false,
    nowMs: now,
  });
  assert.deepEqual(
    second.toFire.map((item) => item.id),
    ['cls_101', 'mat_102']
  );

  // Repeat snapshot must not re-fire
  const third = selectNewDeviceNotificationsToFire({
    incomingList: incoming,
    alreadyShownIds: second.nextShownIds,
    isInitialLoad: false,
    nowMs: now,
  });
  assert.equal(third.toFire.length, 0);
});

test('notificationsEnabled false suppresses alerts while recording IDs so re-enabling does not replay them', () => {
  const now = 1_700_000_000_000;
  const incoming: DeviceNotifiableItem[] = [
    { id: 'cls_muted', type: 'new_class', createdAtMs: now },
  ];

  const muted = selectNewDeviceNotificationsToFire({
    incomingList: incoming,
    alreadyShownIds: [],
    isInitialLoad: false,
    nowMs: now,
    notificationsEnabled: false,
  });
  assert.equal(muted.toFire.length, 0);
  assert.ok(muted.nextShownIds.includes('cls_muted'));

  const reEnabled = selectNewDeviceNotificationsToFire({
    incomingList: incoming,
    alreadyShownIds: muted.nextShownIds,
    isInitialLoad: false,
    nowMs: now,
    notificationsEnabled: true,
  });
  assert.equal(reEnabled.toFire.length, 0);
});

test('shown ID history stays bounded to MAX_SHOWN_DEVICE_NOTIF_IDS', () => {
  const manyIds = Array.from({ length: MAX_SHOWN_DEVICE_NOTIF_IDS + 20 }, (_, i) => `id_${i}`);
  const result = selectNewDeviceNotificationsToFire({
    incomingList: [{ id: 'cls_latest', type: 'new_class', createdAtMs: Date.now() }],
    alreadyShownIds: manyIds,
    isInitialLoad: false,
  });
  assert.equal(result.nextShownIds.length, MAX_SHOWN_DEVICE_NOTIF_IDS);
  assert.equal(result.nextShownIds[result.nextShownIds.length - 1], 'cls_latest');
});

test('buildDeviceNotificationPayload preserves deep-link identifiers and Bengali copy', () => {
  const payload = buildDeviceNotificationPayload(
    {
      id: 'notif_cls_42',
      type: 'new_class',
      title: 'New Class Added',
      titleBn: 'নতুন ক্লাস যুক্ত হয়েছে',
      message: 'Vector Part 1 is live',
      messageBn: 'ভেক্টর পর্ব ১ এখন উন্মুক্ত',
      targetCourseId: 'course_phy',
      targetSubjectId: 'sub_1',
      targetChapterId: 'chap_2',
      targetClassId: 'lec_42',
      link: '/class/lec_42',
    },
    'bn'
  );

  assert.equal(payload.title, 'নতুন ক্লাস যুক্ত হয়েছে');
  assert.equal(payload.body, 'ভেক্টর পর্ব ১ এখন উন্মুক্ত');
  assert.equal(payload.channelId, 'nexora_classes');
  assert.equal(payload.data.notificationId, 'notif_cls_42');
  assert.equal(payload.data.action, 'open_class');
  assert.equal(payload.data.targetCourseId, 'course_phy');
  assert.equal(payload.data.courseId, 'course_phy');
  assert.equal(payload.data.targetSubjectId, 'sub_1');
  assert.equal(payload.data.targetChapterId, 'chap_2');
  assert.equal(payload.data.chapterId, 'chap_2');
  assert.equal(payload.data.targetClassId, 'lec_42');
  assert.equal(payload.data.classId, 'lec_42');
  assert.equal(payload.data.url, '/class/lec_42');

  const livePayload = buildDeviceNotificationPayload(
    {
      id: 'notif_live_7',
      type: 'live_reminder',
      title: 'Live Class Starting',
      message: 'Join now',
      targetLiveId: 'live_7',
    },
    'en'
  );
  assert.equal(livePayload.channelId, 'nexora_live');
  assert.equal(livePayload.data.action, 'open_live');
  assert.equal(livePayload.data.targetLiveId, 'live_7');
  assert.equal(livePayload.data.liveId, 'live_7');
});
