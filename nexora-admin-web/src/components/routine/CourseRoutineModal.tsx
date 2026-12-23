import React, { useState, useRef } from 'react';
import { Course, CourseRoutine } from '../../types';
import {
  uploadCourseRoutineFile,
  deleteCourseRoutineFile,
  validateRoutineFile,
  formatRoutineFileSize,
  downloadRoutineFile,
  saveCourseRoutineDriveLinks,
} from '../../lib/routineUtils';
import { isGoogleDriveUrl } from '../../lib/mediaUtils';
import {
  X,
  Upload,
  FileText,
  Calendar,
  Trash2,
  RefreshCw,
  Eye,
  CheckCircle2,
  AlertCircle,
  Download,
  Loader2,
  FileUp,
  Link as LinkIcon,
  Image as ImageIcon,
} from 'lucide-react';
import { RoutineViewerModal } from './RoutineViewerModal';
import { useTheme } from '../../context/ThemeContext';
import { useApp } from '../../context/AppContext';
import { pushBackHandler } from '../../lib/backHandler';

interface CourseRoutineModalProps {
  isOpen: boolean;
  onClose: () => void;
  course: Course | null;
  onRoutineUpdated: (routine: CourseRoutine | null) => Promise<void>;
}

export const CourseRoutineModal: React.FC<CourseRoutineModalProps> = ({
  isOpen,
  onClose,
  course,
  onRoutineUpdated,
}) => {
  const { resolvedTheme } = useTheme();
  const { setHideBottomNavigation } = useApp();
  const isDark = resolvedTheme === 'dark';

  // Intercept Android back button when Course Routine Modal is open
  React.useEffect(() => {
    if (!isOpen) return;

    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [isOpen, onClose]);

  React.useEffect(() => {
    if (isOpen) {
      setHideBottomNavigation(true);
    } else {
      setHideBottomNavigation(false);
    }
    return () => {
      setHideBottomNavigation(false);
    };
  }, [isOpen, setHideBottomNavigation]);
  const currentRoutine = course?.routine;
  const resolvedInitialDriveLinks =
    currentRoutine?.driveLink ||
    currentRoutine?.originalDriveUrl ||
    currentRoutine?.images?.join('\n') ||
    (currentRoutine?.fileUrl && !currentRoutine.storagePath ? currentRoutine.fileUrl : '');

  const [activeTab, setActiveTab] = useState<'drivelink' | 'upload'>('drivelink');
  const [driveFileType, setDriveFileType] = useState<'image' | 'pdf'>(
    currentRoutine?.fileType === 'pdf' ? 'pdf' : 'image'
  );
  const [driveLinkInput, setDriveLinkInput] = useState<string>(resolvedInitialDriveLinks);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!isOpen || !course) return;
    const routine = course.routine;
    setDriveFileType(routine?.fileType === 'pdf' ? 'pdf' : 'image');
    setDriveLinkInput(
      routine?.driveLink ||
        routine?.originalDriveUrl ||
        routine?.images?.join('\n') ||
        (routine?.fileUrl && !routine.storagePath ? routine.fileUrl : '')
    );
    setSelectedFile(null);
    setErrorMessage(null);
    setSuccessMessage(null);
  }, [isOpen, course?.id, course?.routine?.updatedAt]);

  if (!isOpen || !course) return null;

  const handleSaveDriveLinks = async () => {
    if (!driveLinkInput.trim() || !course.id) {
      setErrorMessage('অনুগ্রহ করে অন্তত একটি সঠিক লিঙ্ক দিন।');
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const updatedRoutine = await saveCourseRoutineDriveLinks(
        course.id,
        driveLinkInput,
        currentRoutine,
        driveFileType
      );

      await onRoutineUpdated(updatedRoutine);

      setSuccessMessage(
        currentRoutine
          ? 'গুগল ড্রাইভ রুটিন লিঙ্ক সফলভাবে আপডেট করা হয়েছে!'
          : 'গুগল ড্রাইভ রুটিন লিঙ্ক সফলভাবে কোর্সে সংযুক্ত করা হয়েছে!'
      );
    } catch (err: any) {
      console.error('[CourseRoutineModal] Save drive links error:', err);
      setErrorMessage(err?.message || 'রুটিন লিঙ্ক সেভ করতে সমস্যা হয়েছে।');
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateRoutineFile(file);
    if (!validation.valid) {
      setErrorMessage(validation.error || 'ফাইলের ধরন গ্রহণযোগ্য নয়');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedFile(null);
      return;
    }

    setSelectedFile(file);
  };

  const handleUploadOrReplace = async () => {
    if (!selectedFile || !course.id) return;

    setIsUploading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      // 1. Upload to Firebase Storage and sync Firestore routine document
      const uploadedRoutine = await uploadCourseRoutineFile(
        course.id,
        selectedFile,
        currentRoutine
      );

      // 2. Update Course in context & Firestore
      await onRoutineUpdated(uploadedRoutine);

      setSuccessMessage(
        currentRoutine
          ? 'রুটিন সফলভাবে পরিবর্তন (Replace) করা হয়েছে!'
          : 'রুটিন সফলভাবে আপলোড ও কোর্সে সংযুক্ত করা হয়েছে!'
      );
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: any) {
      console.error('[CourseRoutineModal] Upload error:', err);
      setErrorMessage(err?.message || 'রুটিন আপলোড করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!currentRoutine) return;
    const confirmDelete = window.confirm(
      `আপনি কি নিশ্চিত যে "${course.title || course.titleBn}" কোর্সের রুটিনটি মুছে ফেলতে চান?`
    );
    if (!confirmDelete) return;

    setIsDeleting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      // 1. Remove from Firebase Storage and Firestore /courseRoutines
      await deleteCourseRoutineFile(currentRoutine);

      // 2. Remove routine from course document in Firestore
      await onRoutineUpdated(null);

      setSuccessMessage('রুটিন সফলভাবে মুছে ফেলা হয়েছে।');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: any) {
      console.error('[CourseRoutineModal] Delete error:', err);
      setErrorMessage(err?.message || 'রুটিন মুছতে ব্যর্থ হয়েছে।');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <div
        id="course-routine-modal-overlay"
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      >
        <div
          id="course-routine-modal-card"
          className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl w-full max-w-xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="p-4 sm:p-5 border-b border-[var(--border-color)] flex items-center justify-between gap-3 bg-[var(--surface-secondary)]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2.5 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] shrink-0">
                <Calendar className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-[var(--text-heading)] truncate">
                  কোর্স রুটিন ম্যানেজমেন্ট
                </h3>
                <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                  {course.title || course.titleBn} (ID: {course.id})
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-primary)] rounded-xl transition-all cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Modal Body */}
          <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
            {/* Feedback Messages */}
            {errorMessage && (
              <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div
                className="p-3.5 rounded-2xl border dark:bg-emerald-950/30 dark:border-emerald-800/40 dark:text-emerald-300 text-xs flex items-center gap-2.5"
                style={isDark ? undefined : { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0', color: '#15803D' }}
              >
                <CheckCircle2
                  className="w-4 h-4 dark:text-emerald-400 shrink-0"
                  style={isDark ? undefined : { color: '#15803D' }}
                />
                <span>{successMessage}</span>
              </div>
            )}

            {/* Current Routine Card (if present) */}
            {currentRoutine?.fileUrl ? (
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    বর্তমান সংরক্ষিত রুটিন
                  </span>
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold border dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40"
                    style={isDark ? undefined : { backgroundColor: '#DCFCE7', color: '#15803D', borderColor: '#BBF7D0' }}
                  >
                    অ্যাক্টিভ রুটিন
                  </span>
                </div>

                <div className="flex items-center gap-3 p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                  <div className="p-2.5 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] shrink-0">
                    {currentRoutine.fileType === 'pdf' ? (
                      <FileText className="w-5 h-5 text-red-500" />
                    ) : (
                      <Calendar className="w-5 h-5" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate">
                      {currentRoutine.fileName || 'কোর্স রুটিন'}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      {currentRoutine.fileType === 'pdf' ? 'PDF ডকুমেন্ট' : 'ইমেজ ফাইল'}
                      {currentRoutine.fileSize && ` • ${formatRoutineFileSize(currentRoutine.fileSize)}`}
                      {currentRoutine.uploadedAt &&
                        ` • ${new Date(currentRoutine.uploadedAt).toLocaleDateString('bn-BD')}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsPreviewOpen(true)}
                      className="p-2 text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] rounded-lg transition-colors cursor-pointer"
                      title="ভিউ বা প্রিভিউ দেখুন"
                      aria-label="Preview routine"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadRoutineFile(currentRoutine)}
                      className="p-2 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-secondary)] rounded-lg transition-colors cursor-pointer"
                      title="ডাউনলোড করুন"
                      aria-label="Download routine"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={isDeleting}
                      className="p-2 text-red-500 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      title="রুটিন মুছে ফেলুন"
                      aria-label="Delete routine"
                    >
                      {isDeleting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-dashed border-[var(--border-color)] text-center">
                <Calendar className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2" />
                <p className="text-xs sm:text-sm font-medium text-[var(--text-secondary)]">
                  এই কোর্সে বর্তমানে কোনো রুটিন আপলোড করা নেই।
                </p>
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  শিক্ষার্থীরা তাদের কোর্স ড্যাশবোর্ডে রুটিন দেখতে পাবেন না।
                </p>
              </div>
            )}

            {/* Upload / Link Input Section */}
            <div className="space-y-4">
              <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                {currentRoutine ? 'রুটিন পরিবর্তন / সেভ করুন' : 'নতুন রুটিন যুক্ত করুন'}
              </label>

              {/* Tab Selector Buttons */}
              <div className="flex items-center gap-2 p-1 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setActiveTab('drivelink')}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    activeTab === 'drivelink'
                      ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] shadow-xs border border-[var(--border-color)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <LinkIcon className="w-4 h-4 text-[var(--brand-primary)]" />
                  <span>Google Drive / ইমেজ লিঙ্ক</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('upload')}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    activeTab === 'upload'
                      ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] shadow-xs border border-[var(--border-color)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <FileUp
                    className="w-4 h-4 dark:text-emerald-400"
                    style={isDark ? undefined : { color: '#15803D' }}
                  />
                  <span>ডিভাইস থেকে ফাইল আপলোড</span>
                </button>
              </div>

              {activeTab === 'drivelink' ? (
                <div className="space-y-4 p-4 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)]">
                  {/* File Type Selection */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[var(--text-heading)]">
                      ফাইলের ধরন সিলেক্ট করুন (File Type):
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDriveFileType('image')}
                        className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 border transition-all cursor-pointer ${
                          driveFileType === 'image'
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--brand-primary)] font-bold shadow-xs'
                            : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <ImageIcon className="w-4 h-4" />
                        <span>ছবি / ইমেজ (Image)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDriveFileType('pdf')}
                        className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 border transition-all cursor-pointer ${
                          driveFileType === 'pdf'
                            ? 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400 font-bold shadow-xs'
                            : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <FileText className="w-4 h-4 text-red-500" />
                        <span>পিডিএফ (PDF Document)</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5 font-mixed">
                      <LinkIcon className="w-4 h-4 text-[var(--brand-primary)]" />
                      <span>Google Drive এর {driveFileType === 'pdf' ? 'PDF' : 'ইমেজ'} শেয়ার লিংক বা URL</span>
                    </label>
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed font-mixed">
                      গুগল ড্রাইভের শেয়ারিং লিংক পেস্ট করুন। ফাইল আপলোড না করেই অ্যাপের ভেতরে রুটিন প্রিভিউ হবে।
                    </p>
                  </div>

                  <textarea
                    id="input-routine-drive-links"
                    rows={3}
                    value={driveLinkInput}
                    onChange={(e) => setDriveLinkInput(e.target.value)}
                    placeholder={
                      driveFileType === 'pdf'
                        ? 'উদাহরণ: https://drive.google.com/file/d/1ABCXYZ.../view?usp=sharing'
                        : 'উদাহরণ: https://drive.google.com/file/d/1ABCXYZ.../view?usp=sharing\n(একাধিক ছবি থাকলে প্রতি লাইনে একটি লিংক দিন)'
                    }
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-mono leading-relaxed resize-y"
                  />

                  {/* Permission warning banner */}
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-300 text-[11px] space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>গুরুত্বপূর্ণ অ্যাক্সেস নির্দেশিকা:</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-amber-700/90 dark:text-amber-300/90 pl-5">
                      Google Drive ফাইলে অবশ্যই <strong className="underline">"Anyone with the link → Viewer"</strong> পারমিশন দেওয়া থাকতে হবে, নতুবা শিক্ষার্থীরা অ্যাপের ভেতর ফাইল দেখতে পাবে না।
                    </p>
                  </div>

                  {isGoogleDriveUrl(driveLinkInput) && (
                    <div
                      className="flex items-center gap-2 p-2.5 rounded-xl border dark:bg-emerald-950/30 dark:border-emerald-800/40 dark:text-emerald-300 text-[11px] font-medium"
                      style={isDark ? undefined : { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0', color: '#15803D' }}
                    >
                      <CheckCircle2
                        className="w-4 h-4 dark:text-emerald-400 shrink-0"
                        style={isDark ? undefined : { color: '#15803D' }}
                      />
                      <span>Google Drive {driveFileType === 'pdf' ? 'PDF' : 'ইমেজ'} লিংক শনাক্ত করা হয়েছে!</span>
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={handleSaveDriveLinks}
                      disabled={isUploading || !driveLinkInput.trim()}
                      className="px-5 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>সেভ হচ্ছে...</span>
                        </>
                      ) : (
                        <>
                          <LinkIcon className="w-4 h-4" />
                          <span>{currentRoutine ? 'ড্রাইভ রুটিন লিঙ্ক আপডেট করুন' : 'ড্রাইভ রুটিন লিঙ্ক সেভ করুন'}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-[var(--border-color)] hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)]/20 transition-all rounded-2xl p-6 flex flex-col items-center justify-center cursor-pointer group text-center"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={handleFileChange}
                      className="hidden"
                    />

                    <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] group-hover:bg-[var(--brand-soft)] group-hover:text-[var(--brand-primary)] text-[var(--text-secondary)] transition-colors mb-3">
                      <FileUp className="w-6 h-6" />
                    </div>

                    <p className="text-xs sm:text-sm font-semibold text-[var(--text-heading)]">
                      {selectedFile ? selectedFile.name : 'ক্লিক করে ইমেজ বা PDF ফাইল বেছে নিন'}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] mt-1 max-w-sm">
                      সাপোর্টেড ফরম্যাট: JPG, PNG, WebP অথবা PDF (সর্বোচ্চ ২০ MB)
                    </p>

                    {selectedFile && (
                      <div className="mt-3 px-3 py-1 rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-medium flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>সাইজ: {formatRoutineFileSize(selectedFile.size)}</span>
                      </div>
                    )}
                  </div>

                  {selectedFile && (
                    <div className="flex items-center justify-between gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-red-500 rounded-xl transition-colors cursor-pointer"
                      >
                        বাতিল করুন
                      </button>

                      <button
                        type="button"
                        onClick={handleUploadOrReplace}
                        disabled={isUploading}
                        className="px-5 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                      >
                        {isUploading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>আপলোড হচ্ছে...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4" />
                            <span>
                              {currentRoutine ? 'রুটিন রিপ্লেস ও সেভ করুন' : 'রুটিন আপলোড ও সেভ করুন'}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Modal Footer */}
          <div className="p-4 border-t border-[var(--border-color)] flex items-center justify-between bg-[var(--surface-secondary)]">
            <span className="text-[11px] text-[var(--text-muted)]">
              Firebase Storage এবং Firestore এ সরাসরি সংরক্ষিত হবে
            </span>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs font-semibold transition-all cursor-pointer"
            >
              বন্ধ করুন
            </button>
          </div>
        </div>
      </div>

      {/* Routine Preview Modal */}
      {isPreviewOpen && currentRoutine && (
        <RoutineViewerModal
          isOpen={isPreviewOpen}
          onClose={() => setIsPreviewOpen(false)}
          routine={currentRoutine}
          courseTitle={course.title || course.titleBn}
        />
      )}
    </>
  );
};
