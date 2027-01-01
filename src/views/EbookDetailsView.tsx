import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  ChevronLeft,
  Lock,
  BookOpen,
  ArrowRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { EbookCover } from '../components/ebooks/EbookCover';
import { EbookPurchaseModal } from '../components/ebooks/EbookPurchaseModal';
import { NexoraEbookReader } from '../components/ebooks/NexoraEbookReader';
import {
  claimFreeEbookLocally,
  getCachedStudentReadingProgressMapSync,
  getEbookClassBatchList,
  getLocalCachedPublishedBooksSync,
  getLocalCachedUserBooksSync,
  resolveEbookStrictlyLocal,
  type ResolvedEbookSource,
} from '../lib/ebookLocalReaderService';
import {
  getEbookQuotaCooldownMessage,
  isEbookQuotaCooldownActive,
  resolveEbookForReading,
} from '../lib/studentEbookService';
import {
  enterFirebaseReadingIsolation,
  suspendFirebaseReadingIsolation,
} from '../lib/firebaseReadingIsolation';
import { formatEbookPrice } from '../lib/ebookDriveUtils';
import type { Ebook, EbookReadingProgress, UserBook } from '../types';

/**
 * E-Book Details & Premium Minimal Reader Host View.
 *
 * Strictly separates Phase A (initial metadata + Google Drive URL/grant resolution)
 * from Phase B (mounting `<NexoraEbookReader />` with Firebase paused and zero
 * concurrent metadata fetches).
 */
export const EbookDetailsView: React.FC = () => {
  const {
    currentUser,
    selectedEbookId,
    selectedEbookSnapshot,
    ebookDetailsPreviewMode,
    ebookDetailsAutoFullscreen,
    openEbookDetails,
    goBack,
    showToast,
  } = useApp();
  const { language } = useLanguage();

  const studentUid = currentUser?.uid || currentUser?.id || '';

  const [allBooks, setAllBooks] = useState<Ebook[]>(() => {
    const cached = getLocalCachedPublishedBooksSync();
    if (
      selectedEbookSnapshot &&
      selectedEbookSnapshot.id === selectedEbookId &&
      !cached.some((b) => b.id === selectedEbookSnapshot.id)
    ) {
      return [selectedEbookSnapshot, ...cached];
    }
    return cached;
  });
  const [userBooks, setUserBooks] = useState<UserBook[]>(() =>
    studentUid ? getLocalCachedUserBooksSync(studentUid) : []
  );
  const [progress, setProgress] = useState<EbookReadingProgress | null>(() => {
    if (!selectedEbookId) return null;
    const progMap = getCachedStudentReadingProgressMapSync(studentUid || 'guest');
    return progMap[selectedEbookId] || null;
  });
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);
  const [resolvedSource, setResolvedSource] = useState<ResolvedEbookSource | null>(null);
  const [resolvingSource, setResolvingSource] = useState<boolean>(Boolean(selectedEbookId));
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [readerFullscreen, setReaderFullscreen] = useState(Boolean(ebookDetailsAutoFullscreen));

  useEffect(() => {
    setReaderFullscreen(Boolean(ebookDetailsAutoFullscreen));
  }, [selectedEbookId, ebookDetailsAutoFullscreen]);

  // Purchase modal state
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);

  const isUserAdmin = Boolean(
    currentUser &&
      (currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin')
  );

  const requestSeqRef = useRef(0);

  // Strict Zero-Firestore Mode: keep Firebase paused across the entire E-Book Reader workflow
  useEffect(() => {
    return enterFirebaseReadingIsolation();
  }, []);

  // Temporarily re-enable Firebase only if the user explicitly taps Buy Now to open the purchase modal
  useEffect(() => {
    if (!showPurchaseModal) return;
    return suspendFirebaseReadingIsolation();
  }, [showPurchaseModal]);

  const loadAndResolve = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const isStale = () => seq !== requestSeqRef.current;

    if (!selectedEbookId) {
      setResolvedSource(null);
      setResolveError(null);
      setResolvingSource(false);
      setLoadingMeta(false);
      return;
    }

    const effectiveUid = studentUid || 'guest';
    const progMap = getCachedStudentReadingProgressMapSync(effectiveUid);
    setProgress(progMap[selectedEbookId] || null);
    setResolvingSource(true);
    setResolveError(null);

    try {
      const result = await resolveEbookStrictlyLocal({
        ebookId: selectedEbookId,
        studentUid,
        bookSnapshot: selectedEbookSnapshot,
        preferPreview: ebookDetailsPreviewMode,
      });
      if (isStale()) return;

      if (result.catalogBooks.length > 0) {
        setAllBooks(result.catalogBooks);
      }
      setUserBooks(result.userBooks);

      if (result.ok && result.source) {
        setResolvedSource(result.source);
        setResolveError(null);
        return;
      }

      const needsSingleRemoteResolve =
        result.reason === 'SOURCE_NOT_IN_LOCAL_CATALOG' ||
        result.reason === 'PREVIEW_NOT_IN_LOCAL_CACHE' ||
        (isUserAdmin && result.reason === 'PURCHASE_REQUIRED');

      if (needsSingleRemoteResolve && !isEbookQuotaCooldownActive()) {
        // Single non-retried lookup ONLY for uncached books lacking a local Drive URL or sealed grant.
        // Uses server-cached `/api/ebooks/:id/source` (no client Firestore listeners/queries/retries).
        const remoteRes = await resolveEbookForReading(selectedEbookId, {
          preview: ebookDetailsPreviewMode,
        });
        if (isStale()) return;

        if (remoteRes.ok && remoteRes.source && remoteRes.book) {
          const resolvedBook = remoteRes.book;
          setAllBooks((prev) =>
            prev.some((b) => b.id === resolvedBook.id)
              ? prev.map((b) => (b.id === resolvedBook.id ? resolvedBook : b))
              : [resolvedBook, ...prev]
          );
          if (studentUid) {
            setUserBooks(getLocalCachedUserBooksSync(studentUid));
          }
          setResolvedSource(remoteRes.source);
          setResolveError(null);
          return;
        }

        setResolvedSource(null);
        setResolveError(
          remoteRes.error ||
            (language === 'bn'
              ? 'এই মুহূর্তে ই-বুকটির উৎস অনলাইনে লোড করা যাচ্ছে না।'
              : 'Book source could not be loaded online right now.')
        );
        return;
      }

      setResolvedSource(null);
      if (needsSingleRemoteResolve || result.reason === 'INVALID_BOOK_ID') {
        setResolveError(
          isEbookQuotaCooldownActive()
            ? getEbookQuotaCooldownMessage()
            : language === 'bn'
            ? 'এই মুহূর্তে ই-বুকটি অনলাইনে খোলা যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।'
            : 'Unable to open this e-book online right now. Please try again.'
        );
      } else {
        setResolveError(null);
      }
    } finally {
      if (!isStale()) {
        setLoadingMeta(false);
        setResolvingSource(false);
      }
    }
  }, [studentUid, selectedEbookId, selectedEbookSnapshot, ebookDetailsPreviewMode, isUserAdmin, language]);

  useEffect(() => {
    void loadAndResolve();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [loadAndResolve]);

  const handleRequestFreshSource = useCallback(() => {
    void loadAndResolve();
  }, [loadAndResolve]);

  const ebook = useMemo(
    () =>
      allBooks.find((b) => b.id === selectedEbookId) ||
      (selectedEbookSnapshot && selectedEbookSnapshot.id === selectedEbookId
        ? selectedEbookSnapshot
        : null),
    [allBooks, selectedEbookId, selectedEbookSnapshot]
  );

  const activeResolvedSource =
    ebook && resolvedSource && resolvedSource.ebookId === ebook.id ? resolvedSource : null;

  const isOwned = useMemo(
    () => Boolean(ebook && userBooks.some((ub) => ub.ebookId === ebook.id)),
    [ebook, userBooks]
  );

  const isFree = ebook?.accessType === 'free';
  const canPreview = Boolean(ebook?.previewEnabled && ebook.previewPages > 0);
  const canOpenReader = Boolean(
    ebook && (isFree || (currentUser && (isOwned || canPreview || isUserAdmin)))
  );

  const relatedBooks = useMemo(() => {
    if (!ebook) return [];
    const currentCatIds = new Set(getEbookClassBatchList(ebook).map((c) => c.id));
    return allBooks
      .filter((b) => b.id !== ebook.id)
      .sort((a, b) => {
        const aHasSharedCat = getEbookClassBatchList(a).some((c) => currentCatIds.has(c.id));
        const bHasSharedCat = getEbookClassBatchList(b).some((c) => currentCatIds.has(c.id));
        const aScore = (aHasSharedCat ? 2 : 0) + (a.subjectId === ebook.subjectId ? 1 : 0);
        const bScore = (bHasSharedCat ? 2 : 0) + (b.subjectId === ebook.subjectId ? 1 : 0);
        return bScore - aScore;
      })
      .slice(0, 4);
  }, [allBooks, ebook]);

  // Quietly mirror opened free books into local My E-Books shelf (0 Firestore requests, no save banner/toast)
  useEffect(() => {
    if (!ebook || ebook.accessType !== 'free' || !studentUid || isOwned) return;
    try {
      const res = claimFreeEbookLocally(studentUid, ebook);
      setUserBooks((prev) =>
        prev.some((ub) => ub.ebookId === ebook.id) ? prev : [res.userBook, ...prev]
      );
      window.dispatchEvent(
        new CustomEvent('nexora-ebooks-updated', {
          detail: { type: 'ownership', ebookId: ebook.id, userBook: res.userBook },
        })
      );
    } catch {
      // Ignore local storage errors
    }
  }, [ebook, studentUid, isOwned]);

  if (loadingMeta && !ebook) {
    return (
      <div className="min-h-screen px-4 pt-6 pb-20 max-w-3xl mx-auto space-y-5 animate-pulse">
        <div className="h-10 w-2/3 rounded-xl bg-slate-200 dark:bg-white/10" />
        <div className="h-[60dvh] w-full rounded-2xl bg-slate-200 dark:bg-white/8" />
        <div className="h-24 w-full rounded-2xl bg-slate-200 dark:bg-white/8" />
      </div>
    );
  }

  if (!ebook) {
    if (resolveError) {
      return (
        <div className="min-h-screen px-4 pt-14 max-w-md mx-auto text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-500">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            {language === 'bn' ? 'এই মুহূর্তে ই-বুক লোড করা যাচ্ছে না' : 'Unable to open this e-book'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400">
            {resolveError === '__DEFAULT_ERROR__'
              ? language === 'bn'
                ? 'এই মুহূর্তে ই-বুক লোড করা যাচ্ছে না।'
                : 'Unable to open this e-book right now.'
              : resolveError}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={goBack}
              className="min-h-11 rounded-full border border-slate-200 dark:border-white/15 bg-white dark:bg-[#1D1D23] px-5 text-sm font-semibold text-slate-800 dark:text-zinc-200 cursor-pointer"
            >
              {language === 'bn' ? 'ফিরে যান' : 'Go Back'}
            </button>
            <button
              type="button"
              onClick={handleRequestFreshSource}
              className="min-h-11 rounded-full bg-[#2B8CFF] px-6 text-sm font-semibold text-white cursor-pointer"
            >
              {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen px-4 pt-14 max-w-md mx-auto text-center space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/12 text-sky-500">
          <BookOpen className="h-7 w-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          {language === 'bn' ? 'ই-বুকটি পাওয়া যায়নি' : 'E-Book not found'}
        </h2>
        <button
          type="button"
          onClick={goBack}
          className="min-h-11 rounded-full bg-[#2B8CFF] px-6 text-sm font-semibold text-white cursor-pointer"
        >
          {language === 'bn' ? 'ফিরে যান' : 'Go Back'}
        </button>
      </div>
    );
  }

  const priceText = formatEbookPrice(ebook.price, ebook.accessType, ebook.currency);

  return (
    <div id="ebook-details-view" className="min-h-screen w-full pb-28">
      {/* Show compact details header only when reader is not open (avoids double headers!) */}
      {!canOpenReader && (
        <header className="sticky top-0 z-30 w-full border-b border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-[#141418]/92 backdrop-blur-md">
          <div className="mx-auto max-w-3xl px-4 py-3 flex items-center gap-3">
            <button
              type="button"
              onClick={goBack}
              aria-label="Back"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-white/12 bg-white dark:bg-[#1D1D23] text-slate-800 dark:text-white cursor-pointer active:scale-95 transition-transform"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                {language === 'bn' ? 'ই-বুক বিস্তারিত' : 'E-Book Details'}
              </p>
              <h1 className="truncate nx-card-title text-slate-900 dark:text-white">
                {ebook.title}
              </h1>
            </div>
          </div>
        </header>
      )}

      <main className={`mx-auto ${canOpenReader ? 'max-w-6xl px-1.5 sm:px-4 pt-2 sm:pt-3' : 'max-w-3xl px-4 pt-5'} space-y-5`}>
        {canOpenReader ? (
          activeResolvedSource ? (
            <NexoraEbookReader
              key={`${activeResolvedSource.ebookId}_${activeResolvedSource.previewMode ? 'p' : 'f'}_${ebookDetailsAutoFullscreen ? 'fs' : 'std'}`}
              ebook={ebook}
              resolvedSource={activeResolvedSource}
              studentUid={studentUid || 'guest'}
              isOwned={isOwned || isFree || (activeResolvedSource.accessType === 'paid' && !activeResolvedSource.previewMode)}
              isPreviewRequest={activeResolvedSource.previewMode}
              initialProgress={progress}
              initialFullscreen={ebookDetailsAutoFullscreen}
              onBack={goBack}
              onProgressSaved={(saved) => setProgress(saved)}
              onToast={(msg, type) => showToast(msg, type)}
              onFullscreenChange={setReaderFullscreen}
              onRequestFreshSource={handleRequestFreshSource}
            />
          ) : resolvingSource || !resolveError ? (
            <div className={`flex flex-col items-center justify-center gap-3 w-full px-6 text-center glass-panel ${
              ebookDetailsAutoFullscreen
                ? 'fixed inset-0 z-[90] h-[100dvh]'
                : 'h-[78dvh] sm:h-[82dvh] min-h-[540px] rounded-2xl'
            }`}>
              <Loader2 className="h-7 w-7 animate-spin text-[var(--brand-primary)]" />
              <p className="text-xs sm:text-sm font-medium text-[var(--text-secondary)]">
                {language === 'bn' ? 'বই খোলা হচ্ছে...' : 'Opening book...'}
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 w-full h-[78dvh] sm:h-[82dvh] min-h-[540px] rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-[#F4F4F6] dark:bg-[#121215] px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300">
                <AlertCircle className="h-6 w-6" />
              </div>
              <h2 className="nx-card-title text-zinc-900 dark:text-zinc-100">
                {language === 'bn' ? 'এই মুহূর্তে ই-বুক লোড করা যাচ্ছে না' : 'Unable to open this e-book'}
              </h2>
              <p className="max-w-sm nx-secondary text-zinc-600 dark:text-zinc-400">
                {resolveError === '__DEFAULT_ERROR__'
                  ? language === 'bn'
                    ? 'এই মুহূর্তে ই-বুক লোড করা যাচ্ছে না।'
                    : 'Unable to open this e-book right now.'
                  : resolveError}
              </p>
              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={goBack}
                  className="min-h-10 rounded-xl border border-slate-200 dark:border-white/12 bg-white dark:bg-[#1D1D23] px-4 text-xs sm:text-sm font-medium text-slate-800 dark:text-zinc-200 cursor-pointer"
                >
                  {language === 'bn' ? 'ফিরে যান' : 'Go Back'}
                </button>
                <button
                  type="button"
                  onClick={handleRequestFreshSource}
                  className="min-h-10 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-5 text-xs sm:text-sm font-semibold text-[var(--btn-primary-text)] cursor-pointer"
                >
                  {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
                </button>
              </div>
            </div>
          )
        ) : (
          <section className="rounded-3xl glass-panel border border-[var(--border-color)] p-5 sm:p-6 flex flex-col sm:flex-row items-center sm:items-start gap-6 shadow-sm">
            <div className="w-40 sm:w-44 shrink-0">
              <EbookCover ebook={ebook} size="md" />
            </div>
            <div className="flex-1 min-w-0 text-center sm:text-left space-y-3">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 text-xs font-medium text-slate-500 dark:text-zinc-400">
                <span>{isFree ? 'FREE PDF' : 'PAID PDF'}</span>
                <span aria-hidden="true">·</span>
                <span>{getEbookClassBatchList(ebook).map((c) => c.name).join(', ')}</span>
                {ebook.subjectName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{ebook.subjectName}</span>
                  </>
                )}
              </div>
              <h2 className="nx-h1 text-slate-900 dark:text-white">
                {ebook.title}
              </h2>
              <p
                className={`text-2xl font-bold tabular-nums ${
                  isFree ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'
                }`}
              >
                {isFree ? (language === 'bn' ? 'ফ্রি' : 'Free') : priceText}
              </p>
              <p className="flex items-center justify-center sm:justify-start gap-1.5 nx-secondary text-slate-500 dark:text-zinc-400">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {!currentUser
                    ? language === 'bn'
                      ? 'পড়তে বা প্রিভিউ দেখতে অনুগ্রহ করে লগইন করুন।'
                      : 'Sign in to read or preview this e-book.'
                    : language === 'bn'
                    ? 'এই বইটিতে প্রিভিউ চালু নেই। সম্পূর্ণ বই পড়তে সংগ্রহ করুন।'
                    : 'Preview is disabled. Get the full e-book to start reading.'}
                </span>
              </p>
              <div className="pt-1 flex justify-center sm:justify-start">
                {isOwned ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    {language === 'bn' ? 'সংগৃহীত' : 'Owned'}
                  </span>
                ) : isFree ? (
                  <button
                    type="button"
                    onClick={handleRequestFreshSource}
                    className="min-h-11 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-6 text-sm font-semibold text-[var(--btn-primary-text)] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <BookOpen className="h-4 w-4" />
                    <span>{language === 'bn' ? 'পড়ুন' : 'Open Book'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (!currentUser) {
                        showToast(
                          language === 'bn'
                            ? 'কেনার জন্য প্রথমে লগইন করুন।'
                            : 'Please sign in first to buy this e-book.',
                          'warning'
                        );
                        return;
                      }
                      setShowPurchaseModal(true);
                    }}
                    className="min-h-11 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-6 text-sm font-semibold text-[var(--btn-primary-text)] cursor-pointer"
                  >
                    {language === 'bn' ? 'এখনই কিনুন' : 'Buy Now'}
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Below-the-reader Details Sections (hidden while reader is fullscreen) */}
        {!readerFullscreen && (
          <div className={`${canOpenReader ? 'px-2 sm:px-0' : ''} space-y-5`}>
            {/* Purchase Banner only for unowned paid books (never prompt to save free books) */}
            {!isOwned && !isFree && !isUserAdmin && (
              <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl glass-panel border border-[var(--border-color)] p-4 sm:p-5">
                <div className="space-y-0.5">
                  <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                    {language === 'bn' ? 'প্রিভিউ ভালো লেগেছে?' : 'Enjoyed the preview?'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    {language === 'bn'
                      ? 'সম্পূর্ণ ই-বুক পড়ে চালিয়ে যেতে এখনই সংগ্রহ করুন।'
                      : 'Get the full e-book to keep reading.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!currentUser) {
                      showToast(
                        language === 'bn'
                          ? 'কেনার জন্য প্রথমে লগইন করুন।'
                          : 'Please sign in first to buy this e-book.',
                        'warning'
                      );
                      return;
                    }
                    setShowPurchaseModal(true);
                  }}
                  className="min-h-10 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-5 text-xs sm:text-sm font-semibold text-[var(--btn-primary-text)] cursor-pointer whitespace-nowrap"
                >
                  {language === 'bn' ? 'কিনুন' : 'Buy Now'}
                </button>
              </section>
            )}

            {/* About This Book */}
            <section className="rounded-2xl glass-panel border border-[var(--border-color)] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-500 dark:text-zinc-400">
                  {language === 'bn' ? 'বইটি সম্পর্কে' : 'About this book'}
                </h2>
                {(isOwned || isFree) && progress?.percentComplete ? (
                  <span className="text-xs font-medium text-indigo-600 dark:text-indigo-300 tabular-nums">
                    {progress.percentComplete}% {language === 'bn' ? 'পড়া হয়েছে' : 'read'}
                  </span>
                ) : null}
              </div>
              <p className="nx-body text-slate-700 dark:text-zinc-200 whitespace-pre-line">
                {ebook.description ||
                  (language === 'bn'
                    ? 'এই বইয়ের বিস্তারিত বিবরণ এখনো যুক্ত করা হয়নি।'
                    : 'No description has been provided for this e-book yet.')}
              </p>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200/80 dark:border-white/[0.07] text-xs">
                <div>
                  <dt className="text-slate-500 dark:text-zinc-400">
                    {language === 'bn' ? 'লেখক' : 'Author'}
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                    {ebook.author || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-zinc-400">
                    {language === 'bn' ? 'ক্লাস / ব্যাচ' : 'Class / Batch'}
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 line-clamp-2">
                    {getEbookClassBatchList(ebook).map((c) => c.name).join(', ') || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-zinc-400">
                    {language === 'bn' ? 'বিষয়' : 'Subject'}
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                    {ebook.subjectName || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-zinc-400">
                    {language === 'bn' ? 'মোট পৃষ্ঠা' : 'Total Pages'}
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {ebook.totalPages > 0 ? ebook.totalPages : '—'}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Related E-Books */}
            {relatedBooks.length > 0 && (
              <section className="space-y-3 pt-1">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    {language === 'bn' ? 'আরও ই-বুক' : 'More e-books'}
                  </p>
                  <h2 className="nx-h2 text-slate-900 dark:text-white">
                    {language === 'bn' ? 'আপনার পছন্দ হতে পারে' : 'You may also like'}
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
                  {relatedBooks.map((item) => {
                    const itemFree = item.accessType === 'free';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          openEbookDetails(item.id, {
                            preview: Boolean(
                              item.previewEnabled &&
                                !itemFree &&
                                !isUserAdmin &&
                                !userBooks.some((ub) => ub.ebookId === item.id)
                            ),
                            ebook: item,
                          })
                        }
                        className="group flex flex-col text-left rounded-2xl glass-panel border border-[var(--border-color)] p-3 transition-colors hover:border-[var(--brand-primary)]/40 cursor-pointer"
                      >
                        <div className="mb-3">
                          <EbookCover
                            ebook={item}
                            size="sm"
                            className="group-hover:-translate-y-0.5"
                          />
                        </div>
                        <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                          {item.title}
                        </h3>
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {item.classBatchName}
                          {item.totalPages > 0
                            ? ` · ${item.totalPages} ${language === 'bn' ? 'পৃষ্ঠা' : 'p.'}`
                            : ''}
                        </p>
                        <div className="mt-auto pt-2.5 flex items-center justify-between">
                          <span
                            className={`text-xs sm:text-sm font-semibold tabular-nums ${
                              itemFree
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {itemFree
                              ? language === 'bn'
                                ? 'ফ্রি'
                                : 'Free'
                              : formatEbookPrice(item.price, item.accessType, item.currency)}
                          </span>
                          <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-[var(--brand-primary)] transition-colors" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {showPurchaseModal && (
        <EbookPurchaseModal
          ebook={ebook}
          onClose={() => setShowPurchaseModal(false)}
          onAlreadyOwned={() => void loadAndResolve()}
        />
      )}
    </div>
  );
};
