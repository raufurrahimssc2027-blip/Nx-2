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
  FolderTree,
  FileText,
  BrainCircuit,
  Radio,
  CheckCircle2,
  Lock,
  Sparkles,
  Layers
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

  return (
    <div className="min-h-screen text-slate-900 dark:text-white pb-16">
      {/* Top Banner / Navigation */}
      <header className="bg-[var(--surface-glass-solid)] backdrop-blur-md border-b border-[var(--border-header-glass)] sticky top-0 z-30 shadow-2xs transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-600 flex items-center justify-center text-white shadow">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold flex items-center gap-2">
                Nexora Uploader Workspace
                <span className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-xs font-semibold rounded-full">
                  Uploader Role
                </span>
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Signed in as {currentUser?.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={logout}
              className="px-3.5 py-2 bg-slate-100 hover:bg-rose-50 hover:text-rose-600 dark:bg-slate-800 dark:hover:bg-rose-950/50 text-slate-700 dark:text-slate-300 font-medium text-xs rounded-xl flex items-center gap-2 transition"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 space-y-6">
        {/* Permission Summary Card */}
        <AnimatedView glow="violet" glowSecondary="pink" glowIntensity="soft">
          <div className="glass-panel glass-tint-violet text-[var(--text-heading)] rounded-3xl p-6 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-violet-600 dark:text-violet-300 text-xs font-semibold uppercase tracking-wider">
                <ShieldCheck className="w-4 h-4" />
                Authorized Content Upload & Management
              </div>
              <h2 className="text-xl font-bold text-[var(--text-heading)]">Course & Sources Uploader Panel</h2>
              <p className="text-sm text-[var(--text-secondary)] max-w-2xl">
                You have access to manage courses, chapters, lecture videos, PDFs, and slide resources according to your assigned permissions.
              </p>
            </div>
            <div className="bg-[var(--surface-secondary)]/70 rounded-2xl p-4 text-xs space-y-1.5 min-w-[220px] border border-violet-500/20 text-[var(--text-primary)]">
              <div className="text-violet-600 dark:text-violet-300 font-semibold mb-1">Your Privileges:</div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>Create Courses: {permissions.canCreateCourse ? 'Yes' : 'No'}</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>Edit Courses: {permissions.canEditCourse ? 'Yes' : 'No'}</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>Delete Courses: {permissions.canDeleteCourse ? 'Allowed (Restricted)' : 'No'}</span>
              </div>
            </div>
          </div>
        </AnimatedView>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
          <button
            onClick={() => setActiveTab('courses')}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition ${
              activeTab === 'courses'
                ? 'bg-[var(--brand-primary)] text-white shadow'
                : 'glass-panel text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-color)]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            Course & Sources Workspace
          </button>
          <button
            onClick={() => setActiveTab('quizzes')}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition ${
              activeTab === 'quizzes'
                ? 'bg-[var(--brand-primary)] text-white shadow'
                : 'glass-panel text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-color)]'
            }`}
          >
            <BrainCircuit className="w-4 h-4" />
            Course Quizzes & MCQs
          </button>
          <button
            onClick={() => setActiveTab('live')}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition ${
              activeTab === 'live'
                ? 'bg-[var(--brand-primary)] text-white shadow'
                : 'glass-panel text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-color)]'
            }`}
          >
            <Radio className="w-4 h-4" />
            Live Classes
          </button>
        </div>

        {/* Tab Content */}
        <div>
          {activeTab === 'courses' && (
            <AdminCourseManagerTab
              courses={courses}
              onCreateCourse={permissions.canCreateCourse ? (createCourse || (async () => false)) : (async () => { showToast('Permission denied: cannot create courses', 'error'); return false; })}
              onUpdateCourse={permissions.canEditCourse ? (updateCourse || (async () => false)) : (async () => { showToast('Permission denied: cannot edit courses', 'error'); return false; })}
              onDeleteCourse={permissions.canDeleteCourse ? deleteCourse : (async () => { showToast('Permission denied: delete course is disabled for your uploader role', 'error'); })}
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
