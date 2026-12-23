import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
  BookOpen,
  Search,
  Lock,
  ArrowRight,
  ChevronLeft,
  SlidersHorizontal,
  X,
  CheckCircle2,
  Clock,
  Library,
  Eye,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { AnimatedView } from '../components/common/AnimatedView';
import { EbookCover } from '../components/ebooks/EbookCover';
import { EbookPurchaseModal } from '../components/ebooks/EbookPurchaseModal';
import {
  claimFreeEbookLocally,
  ebookMatchesClassBatch,
  fetchPublishedEbooks,
  fetchStudentReadingProgressMap,
  fetchStudentUserBooks,
  filterAndSortEbooks,
  formatRelativeReadTime,
  getCachedPublishedBooksSync,
  getCachedStudentReadingProgressMapSync,
  getCachedStudentUserBooksSync,
  getEbookClassBatchList,
  hydrateLocalCatalogSnapshot,
  syncOwnedPaidBookGrantsForStore,
  type EbookStoreAccessFilter,
  type EbookStoreSort,
} from '../lib/studentEbookService';
import { getCachedOwnedBooksIdb } from '../lib/ebookPdfCache';
import {
  buildEbookDriveThumbnailUrl,
  formatEbookPrice,
  isValidEbookDriveFileId,
} from '../lib/ebookDriveUtils';
import { hasCachedViewDataSync, setCachedViewData } from '../lib/appViewCache';
import { isFirebasePausedForReading } from '../lib/firebaseReadingIsolation';
import { preloadCourseThumbnails } from '../lib/mediaUtils';
import { pushBackHandler } from '../lib/backHandler';
import type { Ebook, EbookReadingProgress, UserBook } from '../types';

type EbookSectionMode = 'hub' | 'store' | 'my_books';

export const EbooksView: React.FC = () => {
  const { currentUser, categories, showToast, openEbookDetails } = useApp();
  const { language } = useLanguage();

  const studentUid = currentUser?.uid || currentUser?.id || '';

  const [section, setSection] = useState<EbookSectionMode>('hub');
  const [books, setBooks] = useState<Ebook[]>(() => getCachedPublishedBooksSync());
  const [userBooks, setUserBooks] = useState<UserBook[]>(() =>
    studentUid ? getCachedStudentUserBooksSync(studentUid) : []
  );
  const [progressMap, setProgressMap] = useState<Record<string, EbookReadingProgress>>(() =>
    studentUid ? getCachedStudentReadingProgressMapSync(studentUid) : {}
  );
  const [hasLoaded, setHasLoaded] = useState<boolean>(
    () => getCachedPublishedBooksSync().length > 0 || hasCachedViewDataSync('pub:ebooksCatalogLoaded')
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const hasBooksRef = useRef<boolean>(books.length > 0);
  hasBooksRef.current = books.length > 0;

  // Store Filters (reproducing reference video 2-row filter controls + search/subject/sort)
  const [selectedClassBatchId, setSelectedClassBatchId] = useState<string>('all');
  const [selectedAccessType, setSelectedAccessType] = useState<EbookStoreAccessFilter>('all');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<EbookStoreSort>('newest');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(false);

  // My E-Books filter
  const [myBooksSearch, setMyBooksSearch] = useState('');
  const [myBooksClassFilter, setMyBooksClassFilter] = useState('all');

  // Action states
  const [purchaseModalBook, setPurchaseModalBook] = useState<Ebook | null>(null);
  const isUserAdmin = Boolean(
    currentUser &&
      (currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin')
  );

  const loadData = useCallback(async (options?: { forceRefresh?: boolean }) => {
    setLoadError(null);
    const forceRefresh = Boolean(options?.forceRefresh);
    let currentBooks: Ebook[] = [];
    let currentOwned: UserBook[] = [];
    if (!forceRefresh) {
      const cachedBooks = getCachedPublishedBooksSync();
      if (cachedBooks.length > 0) {
        currentBooks = cachedBooks;
        setBooks(cachedBooks);
        setHasLoaded(true);
      } else {
        const idbBooks = await hydrateLocalCatalogSnapshot();
        if (idbBooks.length > 0) {
          currentBooks = idbBooks;
          setBooks(idbBooks);
          setHasLoaded(true);
        }
      }
      if (studentUid) {
        const cachedOwned = getCachedStudentUserBooksSync(studentUid);
        if (cachedOwned.length > 0) {
          currentOwned = cachedOwned;
          setUserBooks(cachedOwned);
        } else {
          const idbOwned = await getCachedOwnedBooksIdb(studentUid);
          if (idbOwned.length > 0) {
            currentOwned = idbOwned;
            setUserBooks(idbOwned);
          }
        }
        setProgressMap(getCachedStudentReadingProgressMapSync(studentUid));
      } else {
        setUserBooks([]);
        setProgressMap({});
      }
    }
    if (!forceRefresh && isFirebasePausedForReading()) {
      setHasLoaded(true);
      return;
    }
    try {
      const [pubRes, ownedRes, progRes] = await Promise.allSettled([
        fetchPublishedEbooks({ forceRefresh }),
        studentUid ? fetchStudentUserBooks(studentUid, { forceRefresh }) : Promise.resolve([]),
        studentUid ? fetchStudentReadingProgressMap(studentUid) : Promise.resolve({}),
      ]);

      const errors: string[] = [];

      if (pubRes.status === 'fulfilled') {
        currentBooks = pubRes.value;
        setBooks(pubRes.value);
        setCachedViewData('pub:ebooksCatalogLoaded', true);
      } else if (forceRefresh || !hasBooksRef.current) {
        errors.push(
          pubRes.reason instanceof Error
            ? pubRes.reason.message
            : language === 'bn'
            ? 'ই-বুক তালিকা লোড করতে সমস্যা হয়েছে।'
            : 'Unable to load e-books right now.'
        );
      }

      if (ownedRes.status === 'fulfilled') {
        currentOwned = ownedRes.value;
        setUserBooks(ownedRes.value);
      } else if (forceRefresh || !hasBooksRef.current) {
        errors.push(
          ownedRes.reason instanceof Error
            ? ownedRes.reason.message
            : 'Unable to load My E-Books.'
        );
      }

      if (progRes.status === 'fulfilled') {
        setProgressMap(progRes.value);
      }

      // Pre-sync sealed 7-day Drive grants for owned paid books cleanly outside the Reader
      if (studentUid && currentBooks.length > 0 && currentOwned.length > 0) {
        void syncOwnedPaidBookGrantsForStore(studentUid, currentBooks, currentOwned);
      }

      if (errors.length > 0 && (forceRefresh || !hasBooksRef.current)) {
        setLoadError(errors.join(' '));
      }

      if (import.meta.env.DEV) {
        console.info('[E-Book Store Diagnostics]', {
          storeFetchStatus: pubRes.status,
          publishedCount: pubRes.status === 'fulfilled' ? pubRes.value.length : null,
          myBooksFetchStatus: ownedRes.status,
          ownedCount: ownedRes.status === 'fulfilled' ? ownedRes.value.length : null,
          error: errors.length > 0 ? errors.join(' | ') : null,
        });
      }
    } catch (err: any) {
      if (forceRefresh || !hasBooksRef.current) {
        setLoadError(
          err?.message ||
            (language === 'bn'
              ? 'ই-বুক তালিকা লোড করতে সমস্যা হয়েছে।'
              : 'Unable to load e-books right now.')
        );
      }
    } finally {
      setHasLoaded(true);
    }
  }, [studentUid, language]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Warm the first 8 e-book cover thumbnails so scrolling the store feels instant
  useEffect(() => {
    if (books.length === 0) return;
    const urls = books.slice(0, 8).map((b) =>
      b.thumbnailDriveFileId && isValidEbookDriveFileId(b.thumbnailDriveFileId)
        ? buildEbookDriveThumbnailUrl(b.thumbnailDriveFileId, 600)
        : b.thumbnailSourceUrl || ''
    );
    preloadCourseThumbnails(urls, 600, false);
  }, [books]);

  // Apply lightweight in-memory updates from the reader/details view without refetching Firestore
  useEffect(() => {
    const handleRefresh = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, any> | undefined>)?.detail;
      if (detail?.type === 'progress' && detail.ebookId && detail.progress) {
        setProgressMap((prev) => ({
          ...prev,
          [String(detail.ebookId)]: detail.progress as EbookReadingProgress,
        }));
        return;
      }
      if (detail?.type === 'ownership' && detail.userBook) {
        const ub = detail.userBook as UserBook;
        setUserBooks((prev) => (prev.some((x) => x.ebookId === ub.ebookId) ? prev : [ub, ...prev]));
        return;
      }
      const action = String(detail?.action || '');
      if (action === 'create' || action === 'update' || action === 'status' || action === 'archive' || action === 'delete') {
        void loadData({ forceRefresh: true });
        return;
      }
      void loadData();
    };
    window.addEventListener('nexora-ebooks-updated', handleRefresh);
    return () => window.removeEventListener('nexora-ebooks-updated', handleRefresh);
  }, [loadData]);

  // Reset subject filter when Class/Batch changes (subject options are derived from loaded books — 0 Firestore reads)
  useEffect(() => {
    setSelectedSubjectId('all');
  }, [selectedClassBatchId]);

  // Intercept Android/hardware back inside Store or My E-Books to return to the 2-card E-Book Hub
  useEffect(() => {
    if (section === 'hub') return;
    return pushBackHandler(() => {
      setSection('hub');
      return true;
    });
  }, [section]);

  const ownedBookIds = useMemo(() => new Set(userBooks.map((ub) => ub.ebookId)), [userBooks]);

  // Dynamic Class/Batch filter options with live counts (matching reference video!)
  const classBatchFilterOptions = useMemo(() => {
    const countMap = new Map<string, number>();
    const nameMap = new Map<string, string>();

    books.forEach((b) => {
      const assigned = getEbookClassBatchList(b);
      assigned.forEach(({ id, name }) => {
        countMap.set(id, (countMap.get(id) || 0) + 1);
        if (name && !nameMap.has(id)) {
          nameMap.set(id, name);
        }
      });
    });

    // Prefer Nexora's master `categories` order when available
    const ordered: { id: string; label: string; count: number }[] = [];
    const usedIds = new Set<string>();

    (categories || [])
      .filter((c) => c.isActive !== false)
      .forEach((c) => {
        const count = countMap.get(c.id) || 0;
        if (count > 0) {
          usedIds.add(c.id);
          ordered.push({
            id: c.id,
            label:
              language === 'bn'
                ? c.nameBn || c.nameEn || c.name || c.id
                : c.nameEn || c.name || c.nameBn || c.id,
            count,
          });
        }
      });

    // Include any books linked to a classBatchId not currently in active categories list
    countMap.forEach((count, id) => {
      if (usedIds.has(id)) return;
      ordered.push({
        id,
        label: nameMap.get(id) || id,
        count,
      });
    });

    return ordered;
  }, [books, categories, language]);

  // Dynamic subject filter options derived directly from loaded books (0 Firestore reads)
  const subjectFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    books
      .filter((b) => ebookMatchesClassBatch(b, selectedClassBatchId))
      .forEach((b) => {
        if (b.subjectId && !map.has(b.subjectId)) {
          map.set(b.subjectId, b.subjectName || b.subjectId);
        }
      });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [books, selectedClassBatchId]);

  const filteredStoreBooks = useMemo(
    () =>
      filterAndSortEbooks(books, {
        search: searchQuery,
        classBatchId: selectedClassBatchId,
        subjectId: selectedSubjectId,
        accessType: selectedAccessType,
        sort: sortBy,
      }),
    [books, searchQuery, selectedClassBatchId, selectedSubjectId, selectedAccessType, sortBy]
  );

  // Owned books joined with catalog metadata & progress
  const ownedBooksDetailed = useMemo(() => {
    const bookMap = new Map(books.map((b) => [b.id, b]));
    return userBooks
      .map((ub) => {
        const book = bookMap.get(ub.ebookId);
        if (!book) return null;
        return {
          userBook: ub,
          ebook: book,
          progress: progressMap[ub.ebookId] || null,
        };
      })
      .filter(Boolean) as {
      userBook: UserBook;
      ebook: Ebook;
      progress: EbookReadingProgress | null;
    }[];
  }, [userBooks, books, progressMap]);

  const continueReadingList = useMemo(() => {
    return ownedBooksDetailed
      .filter((item) => item.progress && item.progress.currentPage >= 1)
      .sort(
        (a, b) =>
          new Date(b.progress!.lastReadAt).getTime() - new Date(a.progress!.lastReadAt).getTime()
      );
  }, [ownedBooksDetailed]);

  const recentlyAddedList = useMemo(() => {
    return [...ownedBooksDetailed]
      .sort(
        (a, b) =>
          new Date(b.userBook.purchasedAt || b.userBook.createdAt).getTime() -
          new Date(a.userBook.purchasedAt || a.userBook.createdAt).getTime()
      )
      .slice(0, 6);
  }, [ownedBooksDetailed]);

  const filteredMyBooks = useMemo(() => {
    const q = myBooksSearch.trim().toLowerCase();
    return ownedBooksDetailed.filter(({ ebook }) => {
      if (!ebookMatchesClassBatch(ebook, myBooksClassFilter)) return false;
      if (q) {
        const classNames = getEbookClassBatchList(ebook).map((e) => e.name).join(' ');
        const hay = `${ebook.title} ${ebook.author} ${classNames} ${ebook.subjectName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ownedBooksDetailed, myBooksSearch, myBooksClassFilter]);

  const myBooksClassOptions = useMemo(() => {
    const map = new Map<string, string>();
    ownedBooksDetailed.forEach(({ ebook }) => {
      getEbookClassBatchList(ebook).forEach(({ id, name }) => {
        if (!map.has(id)) map.set(id, name);
      });
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [ownedBooksDetailed]);

  const openBookDirectly = useCallback(
    (ebook: Ebook, preview = false) => {
      if (ebook.accessType === 'free' && !preview && studentUid && !ownedBookIds.has(ebook.id)) {
        try {
          const res = claimFreeEbookLocally(studentUid, ebook);
          setUserBooks((prev) =>
            prev.some((ub) => ub.ebookId === ebook.id) ? prev : [res.userBook, ...prev]
          );
        } catch {
          // Best-effort local shelf record; never block direct online reading
        }
      }
      openEbookDetails(ebook.id, { preview, ebook });
    },
    [studentUid, ownedBookIds, openEbookDetails]
  );

  const hasActiveFilters =
    selectedClassBatchId !== 'all' ||
    selectedAccessType !== 'all' ||
    selectedSubjectId !== 'all' ||
    searchQuery.trim().length > 0 ||
    sortBy !== 'newest';

  const clearStoreFilters = () => {
    setSelectedClassBatchId('all');
    setSelectedAccessType('all');
    setSelectedSubjectId('all');
    setSearchQuery('');
    setSortBy('newest');
  };

  return (
    <div id="student-ebooks-view" className="w-full px-4 pt-4 pb-32 space-y-5">
      {section === 'hub' ? (
        <AnimatedView>
          <div className="space-y-5">
            <div className="space-y-1">
              <h1 className="nx-h1 text-[var(--text-heading)]">
                {language === 'bn' ? 'ই-বুক লাইব্রেরি' : 'E-Book Library'}
              </h1>
              <p className="nx-secondary text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'নতুন বই খুঁজতে স্টোরে যান অথবা আপনার সংগৃহীত বই ফুলস্ক্রিনে পড়ুন।'
                  : 'Browse new study guides in the Store or open your saved books fullscreen.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* 1. Book Store Card — native app glass-panel */}
              <button
                type="button"
                onClick={() => setSection('store')}
                className="group relative flex flex-col text-left rounded-3xl glass-panel border border-[var(--border-color)] hover:border-sky-500/45 p-5 sm:p-6 shadow-card interactive-card nexora-soft-card transition-[transform,border-color] duration-200 cursor-pointer overflow-hidden min-h-[196px]"
              >
                <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-sky-500/10 dark:bg-sky-400/12 blur-2xl transition-opacity duration-200 opacity-75 group-hover:opacity-100" />

                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                    <BookOpen className="h-6 w-6" />
                  </div>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)] group-hover:bg-[#2B8CFF] group-hover:text-white group-hover:border-[#2B8CFF] group-hover:translate-x-0.5 transition-all duration-200">
                    <ArrowRight className="h-4 w-4" />
                  </div>
                </div>

                <div className="relative z-10 mt-5 space-y-1.5">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--text-heading)]">
                    {language === 'bn' ? 'বুক স্টোর' : 'Book Store'}
                  </h2>
                  <p className="text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'ফ্রি ও প্রিমিয়াম ই-বুক, গাইড ও শর্ট নোট ঘুরে দেখুন।'
                      : 'Explore free and premium e-books, guides, and short notes.'}
                  </p>
                </div>

                <div className="relative z-10 mt-auto pt-4 flex items-center justify-between gap-3 border-t border-[var(--border-color)]/70">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {books.length > 0 && (
                      <div className="flex -space-x-2 shrink-0 py-0.5">
                        {books.slice(0, 3).map((b, idx) => (
                          <div
                            key={b.id ?? idx}
                            className="w-6 h-8 rounded-md overflow-hidden bg-[var(--surface-secondary)] border border-[var(--surface-primary)] shadow-sm shrink-0"
                          >
                            {b.thumbnailSourceUrl ? (
                              <img
                                src={b.thumbnailSourceUrl}
                                alt={b.title}
                                width={24}
                                height={32}
                                loading="eager"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full bg-sky-500/20" />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums truncate">
                      {books.length > 0
                        ? `${books.length} ${language === 'bn' ? 'টি বই উপলব্ধ' : 'books available'}`
                        : language === 'bn'
                        ? 'সব বই দেখুন'
                        : 'Browse catalog'}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-sky-600 dark:text-sky-400 whitespace-nowrap shrink-0">
                    {language === 'bn' ? 'প্রবেশ করুন' : 'Open'}
                  </span>
                </div>
              </button>

              {/* 2. My E-Books Card — native app glass-panel */}
              <button
                type="button"
                onClick={() => setSection('my_books')}
                className="group relative flex flex-col text-left rounded-3xl glass-panel border border-[var(--border-color)] hover:border-indigo-500/45 p-5 sm:p-6 shadow-card interactive-card nexora-soft-card transition-[transform,border-color] duration-200 cursor-pointer overflow-hidden min-h-[196px]"
              >
                <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-indigo-500/10 dark:bg-indigo-400/12 blur-2xl transition-opacity duration-200 opacity-75 group-hover:opacity-100" />

                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                    <Library className="h-6 w-6" />
                  </div>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)] group-hover:bg-indigo-500 group-hover:text-white group-hover:border-indigo-500 group-hover:translate-x-0.5 transition-all duration-200">
                    <ArrowRight className="h-4 w-4" />
                  </div>
                </div>

                <div className="relative z-10 mt-5 space-y-1.5">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--text-heading)]">
                    {language === 'bn' ? 'আমার ই-বুক' : 'My E-Books'}
                  </h2>
                  <p className="text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'আপনার সংগৃহীত বইগুলো সরাসরি ফুলস্ক্রিনে পড়ুন ও চালিয়ে যান।'
                      : 'Open and resume your personal books directly in fullscreen.'}
                  </p>
                </div>

                <div className="relative z-10 mt-auto pt-4 flex items-center justify-between gap-3 border-t border-[var(--border-color)]/70">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ownedBooksDetailed.length > 0 && (
                      <div className="flex -space-x-2 shrink-0 py-0.5">
                        {ownedBooksDetailed.slice(0, 3).map(({ ebook }, idx) => (
                          <div
                            key={ebook.id ?? idx}
                            className="w-6 h-8 rounded-md overflow-hidden bg-[var(--surface-secondary)] border border-[var(--surface-primary)] shadow-sm shrink-0"
                          >
                            {ebook.thumbnailSourceUrl ? (
                              <img
                                src={ebook.thumbnailSourceUrl}
                                alt={ebook.title}
                                width={24}
                                height={32}
                                loading="eager"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full bg-indigo-500/20" />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums truncate">
                      {ownedBooksDetailed.length > 0
                        ? `${ownedBooksDetailed.length} ${language === 'bn' ? 'টি বই সংগৃহীত' : 'books saved'}`
                        : language === 'bn'
                        ? 'এখনো কোনো বই নেই'
                        : 'No saved books yet'}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 whitespace-nowrap shrink-0">
                    {language === 'bn' ? 'প্রবেশ করুন' : 'Open'}
                  </span>
                </div>
              </button>
            </div>
          </div>
        </AnimatedView>
      ) : section === 'store' ? (
        <div className="space-y-4">
          {/* Inner Store Header */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSection('hub')}
              aria-label={language === 'bn' ? 'ই-বুক লাইব্রেরিতে ফিরুন' : 'Back to E-Book Library'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl glass-panel border border-[var(--border-color)] text-[var(--text-heading)] hover:border-[var(--brand-primary)]/40 active:scale-95 transition-all cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="nx-h2 text-[var(--text-heading)] truncate">
                {language === 'bn' ? 'বুক স্টোর' : 'Book Store'}
              </h1>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums truncate">
                {books.length} {language === 'bn' ? 'টি বই উপলব্ধ' : 'books available'}
              </p>
            </div>
          </div>

          {/* Reference Two-Row Filter Bars */}
          <div className="space-y-2.5">
            {/* Row 1: Dynamic Class/Batch Filter Buttons with live counts */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none -mx-1 px-1">
              <button
                type="button"
                onClick={() => setSelectedClassBatchId('all')}
                className={`min-h-10 shrink-0 rounded-full px-4 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-2 border cursor-pointer ${
                  selectedClassBatchId === 'all'
                    ? 'bg-[#2B8CFF] border-[#2B8CFF] text-white shadow-[0_0_20px_-4px_rgba(43,140,255,0.55)]'
                    : 'glass-panel border-[var(--border-color)] text-[var(--text-primary)] hover:border-sky-400/50'
                }`}
              >
                <span>{language === 'bn' ? 'সকল' : 'All'}</span>
                <span
                  className={`tabular-nums text-[11px] font-bold ${
                    selectedClassBatchId === 'all'
                      ? 'text-sky-100'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {books.length}
                </span>
              </button>

              {classBatchFilterOptions.map((opt) => {
                const active = selectedClassBatchId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSelectedClassBatchId(opt.id)}
                    className={`min-h-10 shrink-0 rounded-full px-4 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-2 border cursor-pointer ${
                      active
                        ? 'bg-[#2B8CFF] border-[#2B8CFF] text-white shadow-[0_0_20px_-4px_rgba(43,140,255,0.55)]'
                        : 'glass-panel border-[var(--border-color)] text-[var(--text-primary)] hover:border-sky-400/50'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span
                      className={`tabular-nums text-[11px] font-bold ${
                        active ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Row 2: Access Type Filter (All / Free / Paid) + Compact Search/Filter toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none">
                {(['all', 'free', 'paid'] as EbookStoreAccessFilter[]).map((type) => {
                  const active = selectedAccessType === type;
                  const label =
                    type === 'all'
                      ? language === 'bn'
                        ? 'সকল'
                        : 'All'
                      : type === 'free'
                      ? language === 'bn'
                        ? 'ফ্রি'
                        : 'Free'
                      : language === 'bn'
                      ? 'পেইড'
                      : 'Paid';
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSelectedAccessType(type)}
                      className={`min-h-9 shrink-0 rounded-full px-4 text-xs font-semibold whitespace-nowrap transition-colors border cursor-pointer ${
                        active
                          ? 'bg-[#2B8CFF] border-[#2B8CFF] text-white shadow-[0_0_18px_-5px_rgba(43,140,255,0.5)]'
                          : 'glass-panel border-[var(--border-color)] text-[var(--text-primary)] hover:border-sky-400/50'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowAdvancedFilters((prev) => !prev)}
                className={`min-h-9 rounded-xl px-3 text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                  showAdvancedFilters || searchQuery || selectedSubjectId !== 'all' || sortBy !== 'newest'
                    ? 'bg-sky-500/15 border-sky-400/40 text-sky-700 dark:text-sky-300'
                    : 'glass-panel border-[var(--border-color)] text-[var(--text-primary)]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{language === 'bn' ? 'সার্চ ও ফিল্টার' : 'Search & Sort'}</span>
              </button>
            </div>

            {/* Expandable Search + Subject + Sort Controls */}
            {showAdvancedFilters && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-2xl glass-panel border border-[var(--border-color)] p-3">
                <div className="relative">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      language === 'bn' ? 'বই বা লেখকের নাম খুঁজুন...' : 'Search title or author...'
                    }
                    className="w-full min-h-10 rounded-xl bg-slate-50 dark:bg-[#071324] border border-slate-200 dark:border-white/10 pl-9 pr-8 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={selectedSubjectId}
                  onChange={(e) => setSelectedSubjectId(e.target.value)}
                  aria-label="Filter by Subject"
                  className="w-full min-h-10 rounded-xl bg-slate-50 dark:bg-[#071324] border border-slate-200 dark:border-white/10 px-3 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-400"
                >
                  <option value="all">
                    {language === 'bn' ? 'সকল বিষয়' : 'All Subjects'}
                  </option>
                  {subjectFilterOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as EbookStoreSort)}
                  aria-label="Sort Books"
                  className="w-full min-h-10 rounded-xl bg-slate-50 dark:bg-[#071324] border border-slate-200 dark:border-white/10 px-3 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-400"
                >
                  <option value="newest">{language === 'bn' ? 'নতুনতম' : 'Newest'}</option>
                  <option value="title_asc">{language === 'bn' ? 'নাম (A–Z)' : 'Title (A–Z)'}</option>
                  <option value="price_asc">
                    {language === 'bn' ? 'কম থেকে বেশি মূল্য' : 'Price: Low to High'}
                  </option>
                  <option value="price_desc">
                    {language === 'bn' ? 'বেশি থেকে কম মূল্য' : 'Price: High to Low'}
                  </option>
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearStoreFilters}
                    className="sm:col-span-3 justify-self-start text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    {language === 'bn' ? 'সব ফিল্টার মুছুন' : 'Clear all filters'}
                  </button>
                )}
              </div>
            )}
          </div>

          {loadError && (
            <div className="rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-400/25 p-4 text-xs sm:text-sm text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void loadData()}
                className="font-semibold underline cursor-pointer shrink-0"
              >
                {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
              </button>
            </div>
          )}

          {/* Reference Book Card Stack (1-col mobile matching video, 2-col tablet, 3-col desktop) */}
          {!hasLoaded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="rounded-3xl glass-panel border border-[var(--border-color)] p-5 space-y-4 animate-pulse"
                >
                  <div className="mx-auto w-[180px] aspect-[3/4] rounded-xl bg-slate-200 dark:bg-white/8" />
                  <div className="h-3.5 w-2/3 rounded bg-slate-200 dark:bg-white/8" />
                  <div className="h-5 w-4/5 rounded bg-slate-200 dark:bg-white/10" />
                  <div className="h-10 w-full rounded bg-slate-200 dark:bg-white/8" />
                  <div className="flex gap-2.5">
                    <div className="h-11 flex-1 rounded-full bg-slate-200 dark:bg-white/10" />
                    <div className="h-11 w-24 rounded-full bg-slate-200 dark:bg-white/8" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredStoreBooks.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
              {filteredStoreBooks.map((ebook) => {
                const isOwned = ownedBookIds.has(ebook.id);
                const isFree = ebook.accessType === 'free';
                const canPreview = Boolean(ebook.previewEnabled && ebook.previewPages > 0);
                const canReadDirectly = isOwned || isFree || isUserAdmin;
                const priceText = formatEbookPrice(ebook.price, ebook.accessType, ebook.currency);

                return (
                  <article
                    key={ebook.id}
                    className="group flex h-full flex-col rounded-3xl glass-panel p-5 sm:p-6 shadow-card interactive-card nexora-soft-card nexora-soft-sheen transition-[border-color,transform] duration-200 hover:border-sky-400/45"
                  >
                    {/* Centered Tall 3:4 Portrait Cover (exact reference presentation) */}
                    <button
                      type="button"
                      onClick={() => openBookDirectly(ebook, canPreview && !canReadDirectly)}
                      className="mx-auto mb-5 w-[188px] sm:w-[196px] shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-xl"
                    >
                      <EbookCover
                        ebook={ebook}
                        size="md"
                        className="group-hover:-translate-y-1 group-hover:scale-[1.015]"
                      />
                    </button>

                    {/* Clean Metadata Row */}
                    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span
                        className={`font-bold tracking-wide uppercase ${
                          isFree
                            ? 'text-sky-600 dark:text-sky-400'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isFree ? 'FREE PDF' : 'PAID PDF'}
                      </span>
                      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                        ·
                      </span>
                      <span className="font-medium text-slate-600 dark:text-slate-300">
                        {ebook.classBatchName}
                      </span>
                      {ebook.subjectName && (
                        <>
                          <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                            ·
                          </span>
                          <span className="font-medium text-slate-500 dark:text-slate-400">
                            {ebook.subjectName}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Title */}
                    <h2
                      onClick={() => openBookDirectly(ebook, canPreview && !canReadDirectly)}
                      className="mb-2 text-lg sm:text-xl font-bold leading-snug text-slate-900 dark:text-white cursor-pointer hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                    >
                      {ebook.title}
                    </h2>

                    {/* Concise 2-3 Line Description */}
                    {ebook.description && (
                      <p className="mb-4 text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-300/90 line-clamp-3">
                        {ebook.description}
                      </p>
                    )}

                    {/* Bottom Aligned Price + Action Row */}
                    <div className="mt-auto space-y-3 pt-1">
                      <div className="flex items-baseline gap-2.5">
                        <span
                          className={`text-xl font-bold tabular-nums ${
                            isFree
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {isFree ? (language === 'bn' ? 'ফ্রি' : 'Free') : priceText}
                        </span>
                        {isOwned && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {language === 'bn' ? 'সংগৃহীত' : 'Owned'}
                          </span>
                        )}
                      </div>

                      {/* Side-by-Side Primary & Secondary Buttons (exact reference placement) */}
                      <div className="flex items-center gap-2.5">
                        {canReadDirectly ? (
                          <button
                            type="button"
                            onClick={() => openBookDirectly(ebook, false)}
                            className="min-h-11 flex-1 rounded-full bg-[#2B8CFF] hover:bg-[#1E7BF0] px-4 text-xs sm:text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-[0_0_20px_-6px_rgba(43,140,255,0.6)]"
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
                              setPurchaseModalBook(ebook);
                            }}
                            className="min-h-11 flex-1 rounded-full bg-[#2B8CFF] hover:bg-[#1E7BF0] px-4 text-xs sm:text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-[0_0_20px_-6px_rgba(43,140,255,0.6)]"
                          >
                            <span>{language === 'bn' ? 'কিনুন' : 'Buy Now'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            openBookDirectly(ebook, canPreview && !canReadDirectly)
                          }
                          className="min-h-11 rounded-full border border-slate-300 dark:border-white/20 bg-slate-50 dark:bg-white/[0.03] hover:bg-slate-100 dark:hover:bg-white/10 px-5 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {canPreview && !canReadDirectly ? (
                            <>
                              <Eye className="h-3.5 w-3.5" />
                              <span>{language === 'bn' ? 'প্রিভিউ' : 'Preview'}</span>
                            </>
                          ) : (
                            <span>{language === 'bn' ? 'বিস্তারিত' : 'Details'}</span>
                          )}
                        </button>
                      </div>

                      {/* Quiet Reference Footer Note (NO download button for students) */}
                      <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <Lock className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {ebook.author ? `${ebook.author} · ` : ''}
                          {ebook.totalPages > 0
                            ? `${ebook.totalPages} ${language === 'bn' ? 'পৃষ্ঠা' : 'pages'} · `
                            : ''}
                          {language === 'bn' ? 'শুধু অনলাইনে পড়ার জন্য' : 'Read online only'}
                        </span>
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="rounded-3xl glass-panel border border-[var(--border-color)] p-6 text-center space-y-2.5">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
                <BookOpen className="h-6 w-6" />
              </div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {language === 'bn'
                  ? 'এই ফিল্টারে কোনো ই-বুক পাওয়া যায়নি'
                  : 'No matching e-books found'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {language === 'bn'
                  ? 'অন্য ক্লাস/ব্যাচ বা সার্চ শব্দ ব্যবহার করে আবার চেষ্টা করুন।'
                  : 'Try adjusting your class, subject, or search filters.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearStoreFilters}
                  className="mt-1 min-h-10 rounded-full bg-sky-500 px-5 text-xs font-semibold text-white cursor-pointer"
                >
                  {language === 'bn' ? 'সব বই দেখুন' : 'Show all books'}
                </button>
              )}
            </div>
          )}

          {/* Reference Bottom Info Banner (00:10, 00:13, 00:14) */}
          <div className="flex items-center gap-3.5 rounded-2xl glass-panel border border-[var(--border-color)] px-4 py-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                {language === 'bn' ? 'আরও বই প্রস্তুত করা হচ্ছে।' : 'More books are being prepared.'}
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                {language === 'bn'
                  ? 'নতুন ই-বুক ও শর্ট নোট প্রকাশ হলে এখানে দেখা যাবে।'
                  : 'New study guides and short notes will appear here as soon as they are published.'}
              </p>
            </div>
          </div>
        </div>
      ) : (
        /* MY E-BOOKS — Personal Bookshelf (opens directly in fullscreen!) */
        <div className="space-y-6">
          {/* Inner My E-Books Header */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSection('hub')}
              aria-label={language === 'bn' ? 'ই-বুক লাইব্রেরিতে ফিরুন' : 'Back to E-Book Library'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl glass-panel border border-[var(--border-color)] text-[var(--text-heading)] hover:border-indigo-500/40 active:scale-95 transition-all cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="nx-h2 text-[var(--text-heading)] truncate">
                {language === 'bn' ? 'আমার ই-বুক' : 'My E-Books'}
              </h1>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums truncate">
                {ownedBooksDetailed.length} {language === 'bn' ? 'টি বই সংগৃহীত' : 'books saved'}
              </p>
            </div>
          </div>

          {ownedBooksDetailed.length === 0 ? (
            <div className="rounded-3xl glass-panel border border-[var(--border-color)] p-8 sm:p-10 text-center space-y-4">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
                <Library className="h-8 w-8" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-[var(--text-heading)]">
                  {language === 'bn'
                    ? 'আপনার বইয়ের তাক এখনো খালি'
                    : 'Your bookshelf is empty'}
                </h2>
                <p className="mx-auto max-w-sm text-xs sm:text-sm text-[var(--text-secondary)]">
                  {language === 'bn'
                    ? 'ই-বুক স্টোর থেকে ফ্রি বই সংগ্রহ করুন অথবা পছন্দের বই কিনে এখানে সাজিয়ে রাখুন।'
                    : 'Claim free study guides or purchase books from the Store to build your personal library.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSection('store')}
                className="min-h-11 rounded-full bg-[#2B8CFF] hover:bg-[#1E7BF0] px-6 text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer shadow-[0_0_22px_-6px_rgba(43,140,255,0.6)]"
              >
                <span>{language === 'bn' ? 'ই-বুক স্টোর দেখুন' : 'Visit E-Book Store'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              {/* Continue Reading */}
              {continueReadingList.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    {language === 'bn' ? 'পড়া চালিয়ে যান' : 'Continue Reading'}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {continueReadingList.slice(0, 4).map(({ ebook, progress }) => {
                      const pct = Math.min(100, Math.max(0, progress?.percentComplete || 0));
                      return (
                        <div
                          key={ebook.id}
                          className="flex gap-4 rounded-2xl glass-panel border border-[var(--border-color)] p-4 shadow-sm nexora-soft-card nexora-soft-sheen"
                        >
                          <div className="w-20 shrink-0">
                            <EbookCover ebook={ebook} size="sm" />
                          </div>
                          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                            <div className="space-y-1">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                                {ebook.title}
                              </h3>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {ebook.author}
                              </p>
                              <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>
                                  {language === 'bn'
                                    ? `পৃষ্ঠা ${progress?.currentPage || 1}${ebook.totalPages ? `/${ebook.totalPages}` : ''}`
                                    : `Page ${progress?.currentPage || 1}${ebook.totalPages ? ` of ${ebook.totalPages}` : ''}`}
                                  {' · '}
                                  {formatRelativeReadTime(progress?.lastReadAt, language)}
                                </span>
                              </p>
                            </div>
                            <div className="space-y-2">
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                                <div
                                  className="h-full rounded-full bg-sky-500 transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => openEbookDetails(ebook.id, { preview: false, ebook, fullscreen: true })}
                                className="min-h-9 w-full rounded-full bg-[#2B8CFF] hover:bg-[#1E7BF0] text-xs font-semibold text-white cursor-pointer transition-colors"
                              >
                                {language === 'bn' ? 'পড়া চালিয়ে যান' : 'Continue Reading'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Recently Added */}
              <section className="space-y-3">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  {language === 'bn' ? 'সম্প্রতি যুক্ত' : 'Recently Added'}
                </h2>
                <div className="flex gap-3.5 overflow-x-auto pb-2 scrollbar-none">
                  {recentlyAddedList.map(({ ebook }) => (
                    <button
                      key={ebook.id}
                      type="button"
                      onClick={() => openEbookDetails(ebook.id, { preview: false, ebook, fullscreen: true })}
                      className="w-[132px] sm:w-[144px] shrink-0 text-left space-y-2 group cursor-pointer"
                    >
                      <EbookCover
                        ebook={ebook}
                        size="sm"
                        className="group-hover:-translate-y-1"
                      />
                      <p className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                        {ebook.title}
                      </p>
                    </button>
                  ))}
                </div>
              </section>

              {/* All My Books */}
              <section className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <h2 className="nx-h2 text-slate-900 dark:text-white">
                    {language === 'bn' ? 'আমার সব বই' : 'All My Books'}{' '}
                    <span className="text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                      ({filteredMyBooks.length})
                    </span>
                  </h2>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 sm:w-52">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={myBooksSearch}
                        onChange={(e) => setMyBooksSearch(e.target.value)}
                        placeholder={language === 'bn' ? 'বই খুঁজুন...' : 'Search my books...'}
                        className="w-full min-h-9 rounded-xl glass-panel border border-[var(--border-color)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-sky-400"
                      />
                    </div>
                    {myBooksClassOptions.length > 1 && (
                      <select
                        value={myBooksClassFilter}
                        onChange={(e) => setMyBooksClassFilter(e.target.value)}
                        className="min-h-9 rounded-xl glass-panel border border-[var(--border-color)] px-2.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-sky-400"
                      >
                        <option value="all">{language === 'bn' ? 'সকল' : 'All'}</option>
                        {myBooksClassOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredMyBooks.map(({ ebook, progress }) => {
                    const pct = Math.min(100, Math.max(0, progress?.percentComplete || 0));
                    return (
                      <div
                        key={ebook.id}
                        className="flex flex-col rounded-2xl glass-panel border border-[var(--border-color)] p-4 space-y-3 nexora-soft-card nexora-soft-sheen"
                      >
                        <div className="flex gap-3.5">
                          <div className="w-16 shrink-0">
                            <EbookCover ebook={ebook} size="sm" />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                              {ebook.title}
                            </h3>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {ebook.author}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {ebook.classBatchName} · {ebook.subjectName}
                            </p>
                          </div>
                        </div>

                        <div className="mt-auto space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>
                              {progress?.isCompleted
                                ? language === 'bn'
                                  ? 'সম্পন্ন'
                                  : 'Completed'
                                : pct > 0
                                ? `${pct}%`
                                : language === 'bn'
                                ? 'শুরু হয়নি'
                                : 'Not started'}
                            </span>
                            {ebook.totalPages > 0 && (
                              <span>
                                {progress?.currentPage || 0}/{ebook.totalPages}
                              </span>
                            )}
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                            <div
                              className="h-full rounded-full bg-sky-500 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => openEbookDetails(ebook.id, { preview: false, ebook, fullscreen: true })}
                            className="min-h-10 w-full rounded-full bg-[#2B8CFF] hover:bg-[#1E7BF0] text-xs font-semibold text-white cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            <span>{language === 'bn' ? 'বই খুলুন' : 'Open Book'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* Paid E-Book Purchase Modal */}
      {purchaseModalBook && (
        <EbookPurchaseModal
          ebook={purchaseModalBook}
          onClose={() => setPurchaseModalBook(null)}
          onAlreadyOwned={() => void loadData()}
        />
      )}
    </div>
  );
};
