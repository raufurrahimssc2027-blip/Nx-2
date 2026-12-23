// Nexora Firebase Cloud Messaging Service Worker for Background Push Notifications
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging-compat.js');

// Initialize Firebase compat app inside service worker
const firebaseConfig = {
  apiKey: "AIzaSyAIzQjditSwRdSQMXDDVJNS6cXI39Zxz3c",
  authDomain: "nexora-2023.firebaseapp.com",
  projectId: "nexora-2023",
  storageBucket: "nexora-2023.firebasestorage.app",
  messagingSenderId: "197598863377",
  appId: "1:197598863377:web:a0a8e32ed7615b2dc991b0",
  measurementId: "G-8V6E7L8NJF"
};

try {
  if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
  }
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    console.log('[FCM ServiceWorker] Received background message:', payload);
    const notificationTitle = payload.notification?.title || payload.data?.title || 'নতুন নোটিফিকেশন - Nexora';
    const tag = payload.data?.notificationId || payload.data?.targetClassId || payload.data?.targetSlideId || 'nexora_notification';
    const notificationOptions = {
      body: payload.notification?.body || payload.data?.body || 'Nexora অ্যাপে নতুন আপডেট এসেছে।',
      icon: '/icon-192.png',
      badge: '/favicon.png',
      data: payload.data || {},
      tag: `nexora_${tag}`,
      renotify: true,
      vibrate: [200, 100, 200],
    };

    self.registration.showNotification(notificationTitle, notificationOptions);
  });
} catch (err) {
  console.warn('[FCM ServiceWorker] Messaging initialization notice:', err);
}

// Handle Push event directly for WebPush / Custom payload
self.addEventListener('push', (event) => {
  if (!event.data) return;
  try {
    const data = event.data.json();
    const title = data.title || data.notification?.title || 'Nexora নোটিফিকেশন';
    const body = data.body || data.notification?.body || 'Nexora অ্যাপে নতুন আপডেট এসেছে।';
    const rawData = data.data || data;
    const tag = rawData.notificationId || rawData.targetClassId || rawData.targetSlideId || 'nexora_push';

    const options = {
      body,
      icon: '/icon-192.png',
      badge: '/favicon.png',
      data: rawData,
      tag: `nexora_${tag}`,
      renotify: true,
      vibrate: [200, 100, 200],
    };

    event.waitUntil(self.registration.showNotification(title, options));
  } catch (e) {
    console.warn('[SW Push] Parse payload notice:', e);
  }
});

// Handle Notification Click (Tap Action)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const courseId = data.targetCourseId || data.courseId || '';
  const chapterId = data.targetChapterId || data.chapterId || '';
  const classId = data.targetClassId || data.lectureId || data.classId || '';
  const slideId = data.targetSlideId || data.slideId || '';
  const liveId = data.targetLiveId || data.liveId || '';
  const quizId = data.targetQuizId || data.quizId || '';
  const resourceUrl = data.resourceUrl || '';
  const action = (data.action || data.type || '').toLowerCase();

  let targetUrl = '/';
  if (action === 'open_slide' || action === 'open_pdf' || slideId) {
    targetUrl = `/?slideId=${encodeURIComponent(slideId)}&classId=${encodeURIComponent(classId)}&courseId=${encodeURIComponent(courseId)}&resourceUrl=${encodeURIComponent(resourceUrl)}&action=open_slide`;
  } else if (action === 'open_class' || classId) {
    targetUrl = `/?courseId=${encodeURIComponent(courseId)}&chapterId=${encodeURIComponent(chapterId)}&classId=${encodeURIComponent(classId)}&action=open_class`;
  } else if (action === 'open_live' || liveId) {
    targetUrl = `/?liveId=${encodeURIComponent(liveId)}&action=open_live`;
  } else if (action === 'open_quiz' || quizId) {
    targetUrl = `/?quizId=${encodeURIComponent(quizId)}&courseId=${encodeURIComponent(courseId)}&action=open_quiz`;
  } else if (action === 'daily_streak' || data.source === 'streak_reminder') {
    targetUrl = '/?action=daily_streak';
  } else if (courseId) {
    targetUrl = `/?courseId=${encodeURIComponent(courseId)}&action=open_course`;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.postMessage({
            type: 'NEXORA_NOTIFICATION_CLICK',
            data: { courseId, chapterId, classId, slideId, liveId, quizId, action }
          });
          return client.focus().then(() => client.navigate(targetUrl));
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
