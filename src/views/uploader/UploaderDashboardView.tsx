import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { AdminCourseManagerTab } from '../admin/AdminCourseManagerTab';
import { AdminQuizManagerTab } from '../admin/AdminQuizManagerTab';
import { AdminLiveClassTab } from '../admin/AdminLiveClassTab';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  BookOpen,
  ShieldCheck,
  LogOut,
  BrainCircuit,
  Radio,
  CheckCircle2,
  XCircle,
} from 'lucide-react';

type UploaderTab = 'courses' | 'quizzes' | 'live';

export const UploaderDashboardView: React.FC = () => {
  const { language } = useLanguage();
  const {
    currentUser,
    logout,
    courses,
    liveClasses = [],
    createCourse,
    updateCourse,
    deleteCourse,
    createLiveClass,
    updateLiveClassStatus,
    deleteLiveClass,
    showToast,
  } = useApp();
  const [activeTab, setActiveTab] = useState<UploaderTab>('courses');

  const permissions = currentUser?.uploaderRecord?.permissions || {
    canCreateCourse: true,
    canEditCourse: true,
    canDeleteCourse: false,
    canManageCategories: false,
    canManageRoutines: true,
    canManageChapterLibrary: true,
    canManageCourseQuizzes: true,
    allowedCourseIds: [],
  };

  const totalSubjects = courses.reduce((sum, c) => sum + (c.subjects?.length || 0), 0);
  const totalLiveSessions = liveClasses.filter((l) => l.status === 'live' || l.status === 'upcoming').length;

  const tabs: { id: UploaderTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    {
      id: 'courses',
      label: language === 'bn' ? 'কোর্স ও সোর্স' : 'Courses & Sources',
      icon: BookOpen,
    },
    {
      id: 'quizzes',
      label: language === 'bn' ? 'কুইজ ও টেস্ট' : 'Quizzes & Tests',
      icon: BrainCircuit,
    },
    {
      id: 'live',
      label: language === 'bn' ? 'লাইভ ক্লাস' : 'Live Classes',
      icon: Radio,
    },
  ];

  const permissionItems = [
    { label: language === 'bn' ? 'কোর্স তৈরি' : 'Create Courses', allowed: Boolean(permissions.canCreateCourse) },
    { label: language === 'bn' ? 'কোর্স সম্পাদনা' : 'Edit Courses', allowed: Boolean(permissions.canEditCourse) },
    { label: language === 'bn' ? 'কোর্স মুছা' : 'Delete Courses', allowed: Boolean(permissions.canDeleteCourse) },
  ];

  return (
    <div className="min-h-screen app-canvas text-[var(--text-primary)] pb-16 overflow-x-clip">
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-30 bg-[var(--surface-glass-solid)] backdrop-blur-md border-b border-[var(--border-header-glass)] transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-violet-600 flex items-center justify-center text-white shadow-sm shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-bold text-[var(--text-heading)] leading-tight">
                  {language === 'bn' ? 'নেক্সোরা আপলোডার ওয়ার্কস্পেস' : 'Nexora Uploader Workspace'}
                </h1>
                <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 px-2 py-0.5 rounded-md whitespace-nowrap">
                  {language === 'bn' ? 'আপলোডার' : 'Uploader'}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] truncate">
                {currentUser?.email || (language === 'bn' ? 'সক্রিয় সেশন' : 'Active session')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={logout}
            className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 border border-[var(--border-color)] text-[var(--text-primary)] font-semibold text-xs flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>{language === 'bn' ? 'সাইন আউট' : 'Sign Out'}</span>
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-5">
        {/* Workspace Overview Card */}
        <AnimatedView glow="violet" glowSecondary="blue" glowIntensity="soft">
          <div className="glass-panel rounded-3xl border border-[var(--border-color)] p-5 sm:p-6 shadow-sm">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
              <div className="space-y-2 min-w-0">
                <div className="flex items-center gap-2 text-indigo-600 dark:text-violet-300 text-xs font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>{language === 'bn' ? 'কনটেন্ট আপলোড ও ব্যবস্থাপনা' : 'Content Upload & Management'}</span>
                </div>
                <h2 className="nx-h2 text-[var(--text-heading)] leading-snug">
                  {language === 'bn' ? 'কোর্স, কুইজ ও লাইভ ক্লাস প্যানেল' : 'Course, Quiz & Live Class Panel'}
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
                  {language === 'bn'
                    ? 'আপনার অনুমোদিত পারমিশন অনুযায়ী কোর্স, অধ্যায়, লেকচার ভিডিও, পিডিএফ, কুইজ এবং লাইভ সেশন পরিচালনা করুন।'
                    : 'Manage courses, chapters, lecture videos, PDFs, quizzes, and live sessions based on your assigned permissions.'}
                </p>
              </div>

              {/* Clean Single-Row Summary & Permissions */}
              <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-4 shrink-0 pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-[var(--border-color)] lg:pl-6">
                <div className="grid grid-cols-3 gap-4 text-left tabular-nums">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                      {language === 'bn' ? 'কোর্স' : 'Courses'}
                    </div>
                    <div className="text-xl font-bold text-[var(--text-heading)] mt-0.5">{courses.length}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                      {language === 'bn' ? 'বিষয়' : 'Subjects'}
                    </div>
                    <div className="text-xl font-bold text-[var(--text-heading)] mt-0.5">{totalSubjects}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                      {language === 'bn' ? 'লাইভ' : 'Live'}
                    </div>
                    <div className="text-xl font-bold text-[var(--text-heading)] mt-0.5">{totalLiveSessions}</div>
                  </div>
                </div>

                <div className="hidden sm:block w-px h-10 bg-[var(--border-color)] lg:hidden xl:block" />

                <div className="space-y-1.5 text-xs">
                  {permissionItems.map((item) => (
                    <div key={item.label} className="flex items-center gap-2 whitespace-nowrap">
                      {item.allowed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      )}
                      <span className={item.allowed ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-muted)]'}>
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </AnimatedView>

        {/* Segmented Navigation Tabs */}
        <div className="w-full p-1.5 rounded-2xl glass-dock border border-[var(--border-color)] flex items-center gap-1.5 overflow-x-auto no-scrollbar touch-scroll">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 min-w-[140px] py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)] hover:bg-[var(--surface-secondary)]/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Tab Workspace */}
        <div className="min-w-0">
          {activeTab === 'courses' && (
            <AdminCourseManagerTab
              courses={courses}
              isSuperAdmin={false}
              onCreateCourse={
                permissions.canCreateCourse
                  ? createCourse || (async () => false)
                  : async () => {
                      showToast(
                        language === 'bn' ? 'অনুমতি নেই: কোর্স তৈরি বন্ধ রয়েছে' : 'Permission denied: cannot create courses',
                        'error'
                      );
                      return false;
                    }
              }
              onUpdateCourse={
                permissions.canEditCourse
                  ? updateCourse || (async () => false)
                  : async () => {
                      showToast(
                        language === 'bn' ? 'অনুমতি নেই: কোর্স সম্পাদনা বন্ধ রয়েছে' : 'Permission denied: cannot edit courses',
                        'error'
                      );
                      return false;
                    }
              }
              onDeleteCourse={
                permissions.canDeleteCourse
                  ? deleteCourse || (async () => false)
                  : async () => {
                      showToast(
                        language === 'bn' ? 'অনুমতি নেই: কোর্স মুছা বন্ধ রয়েছে' : 'Permission denied: delete course is disabled',
                        'error'
                      );
                      return false;
                    }
              }
            />
          )}

          {activeTab === 'quizzes' && <AdminQuizManagerTab />}

          {activeTab === 'live' && (
            <AdminLiveClassTab
              courses={courses}
              liveClasses={liveClasses}
              onCreateLiveClass={createLiveClass || (async () => false)}
              onUpdateLiveClassStatus={updateLiveClassStatus || (async () => false)}
              onDeleteLiveClass={deleteLiveClass || (async () => false)}
            />
          )}
        </div>
      </main>
    </div>
  );
};
