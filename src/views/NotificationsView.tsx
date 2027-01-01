import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import {
  Bell,
  CheckCheck,
  Radio,
  BookOpen,
  Sparkles,
  Megaphone,
  BellRing,
  FileText,
  Flame,
  Layers,
  FolderOpen,
} from 'lucide-react';
import { NotificationType, NotificationItem } from '../types';
import { checkNotificationPermission, requestNotificationPermission } from '../lib/nativeNotificationService';

export const NotificationsView: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    notifications,
    markNotificationAsRead,
    markAllNotificationsAsRead,
    goBack,
    openLiveClass,
    openCourseDetails,
    openClassPlayer,
    openChapter,
    openQuiz,
    openSlideById,
    navigateTo,
    showToast,
  } = useApp();

  const [permissionGranted, setPermissionGranted] = useState<boolean>(true);
  const [requestingPerm, setRequestingPerm] = useState<boolean>(false);

  useEffect(() => {
    checkNotificationPermission().then((status) => {
      setPermissionGranted(status.granted);
    });
  }, []);

  const handleEnablePermission = async () => {
    setRequestingPerm(true);
    try {
      const granted = await requestNotificationPermission();
      setPermissionGranted(granted);
      if (granted) {
        showToast(
          language === 'bn' ? 'Android নোটিফিকেশন সফলভাবে চালু করা হয়েছে' : 'Android notifications enabled successfully',
          'success'
        );
      } else {
        showToast(
          language === 'bn' ? 'ফোনের সেটিংস থেকে নোটিফিকেশন পারমিশন দিন' : 'Please enable notification permissions in Android settings',
          'warning'
        );
      }
    } catch (e) {
      console.warn('Notification permission request error:', e);
    } finally {
      setRequestingPerm(false);
    }
  };

  const getCategoryIcon = (type: NotificationType) => {
    switch (type) {
      case 'live_reminder':
        return <Radio className="w-4 h-4 text-rose-500 animate-pulse" />;
      case 'new_class':
        return <BookOpen className="w-4 h-4 text-[var(--brand-primary)]" />;
      case 'new_material':
        return <FileText className="w-4 h-4 text-indigo-500" />;
      case 'streak_reminder':
        return <Flame className="w-4 h-4 text-amber-500 animate-bounce" />;
      case 'new_subject':
        return <FolderOpen className="w-4 h-4 text-violet-500" />;
      case 'new_chapter':
        return <Layers className="w-4 h-4 text-teal-500" />;
      case 'announcement':
        return <Megaphone className="w-4 h-4 text-amber-500" />;
      case 'access_granted':
        return <CheckCheck className="w-4 h-4 text-emerald-500" />;
      case 'new_course':
      case 'system':
      default:
        return <Sparkles className="w-4 h-4 text-sky-500" />;
    }
  };

  const handleNotificationClick = (n: NotificationItem) => {
    markNotificationAsRead(n.id);
    const targetLive = n.targetLiveId || n.liveId;
    const targetClass = n.targetClassId || n.classId || n.lectureId;
    const targetQuiz = n.targetQuizId || n.quizId;
    const targetChapter = n.targetChapterId || n.chapterId;
    const targetCourse = n.targetCourseId || n.courseId;
    const targetSlide = n.targetSlideId || (n as any).slideId;
    const resourceUrl = n.resourceUrl || (n as any).url;

    if (n.type === 'new_material' || targetSlide || n.action === 'open_slide' || n.action === 'open_pdf') {
      openSlideById(targetSlide, targetClass, targetCourse, resourceUrl);
    } else if (targetLive) {
      openLiveClass(targetLive);
    } else if (targetClass) {
      openClassPlayer(targetClass, targetCourse);
    } else if (targetQuiz) {
      openQuiz(targetCourse, targetChapter, targetQuiz);
    } else if (targetChapter && targetCourse) {
      openChapter(targetCourse, targetChapter);
    } else if (targetCourse) {
      openCourseDetails(targetCourse);
    } else if (n.type === 'streak_reminder' || (n.type as any) === 'daily_streak' || (n as any).action === 'daily_streak') {
      navigateTo('daily_streak');
    }
  };

  const unreadNotifications = notifications.filter((n) => !n.isRead);

  return (
    <div id="notifications-screen" className="min-h-screen app-canvas pb-28 transition-colors">
      <TopBar title={t('notificationsTitle')} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-3 space-y-4">
        
        {/* Android Notification Permission Prompt Banner if not granted */}
        {!permissionGranted && (
          <AnimatedView>
            <div className="p-4 rounded-3xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/30 flex items-center justify-between gap-3 shadow-2xs card-ambient-glow">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-2xl bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0">
                  <BellRing className="w-4.5 h-4.5 animate-bounce" />
                </div>
                <div className="min-w-0">
                  <h4 className="nx-card-title truncate">
                    {language === 'bn' ? 'Android নোটিফিকেশন চালু করুন' : 'Enable Android Notifications'}
                  </h4>
                  <p className="nx-secondary line-clamp-1">
                    {language === 'bn' ? 'নতুন ক্লাস ও ডেইলি স্ট্রিক আপডেট সরাসরি ফোনের নোটিফিকেশন বারে পান' : 'Get new class and daily streak alerts directly on your device'}
                  </p>
                </div>
              </div>

              <button
                onClick={handleEnablePermission}
                disabled={requestingPerm}
                className="px-3.5 py-1.5 rounded-xl bg-[var(--brand-primary)] hover:opacity-95 text-white font-semibold text-xs shadow-2xs active:scale-95 transition-all shrink-0 cursor-pointer button-text"
              >
                {language === 'bn' ? 'চালু করুন' : 'Enable'}
              </button>
            </div>
          </AnimatedView>
        )}

        {/* Header Action Bar */}
        <AnimatedView yOffset={14}>
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--text-secondary)] font-semibold">
              <span className="font-inter font-bold">{unreadNotifications.length}</span> {t('notificationsTitle')}
            </span>

            {unreadNotifications.length > 0 && (
              <button
                onClick={markAllNotificationsAsRead}
                className="text-xs font-semibold text-[var(--brand-primary)] hover:underline flex items-center gap-1 cursor-pointer button-text"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{t('markAllRead')}</span>
              </button>
            )}
          </div>
        </AnimatedView>

        {/* Notifications List */}
        {unreadNotifications.length === 0 ? (
          <AnimatedView>
            <EmptyState
              icon={Bell}
              title={t('noNotifications')}
              description={t('noNotificationsDesc')}
            />
          </AnimatedView>
        ) : (
          <div className="space-y-2.5">
            {unreadNotifications.map((n, idx) => {
              const title = language === 'bn' ? n.titleBn : n.title;
              const message = language === 'bn' ? n.messageBn : n.message;

              return (
                <AnimatedView key={n.id} staggerIndex={idx < 8 ? idx : 0}>
                  <div
                    onClick={() => handleNotificationClick(n)}
                    className="p-4 sm:p-4.5 rounded-3xl transition-all cursor-pointer flex items-start gap-3.5 shadow-2xs glass-panel bg-[var(--brand-soft)] border-[var(--brand-primary)]/30"
                  >
                    <div className="p-2.5 rounded-2xl glass-dock flex-shrink-0">
                      {getCategoryIcon(n.type)}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <h4 className="nx-card-title truncate">
                          {title}
                        </h4>
                        <span className="nx-caption font-normal font-inter flex-shrink-0">
                          {n.timestamp}
                        </span>
                      </div>

                      <p className="nx-secondary line-clamp-2 bengali-desc">
                        {message}
                      </p>
                    </div>

                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-primary)] flex-shrink-0 mt-2" />
                  </div>
                </AnimatedView>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
