import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Filter,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  getActiveCategories,
  getActiveDivisions,
  getCategoryDisplayName,
  getDivisionDisplayName,
} from '../../lib/categoryService';
import {
  buildEbookDrivePdfPreviewUrl,
  buildEbookDriveThumbnailUrl,
  canPublishWithDriveVerification,
  formatBytesReadable,
  formatEbookPrice,
  parseEbookDriveLink,
} from '../../lib/ebookDriveUtils';
import {
  computeEbookDashboardStats,
  deleteEbookViaApi,
  fetchAdminEbookPdfBlob,
  fetchAdminEbooksAndStats,
  fetchAdminEbookThumbnailBlob,
  fetchAdminPreviewDrivePdfBlob,
  getFirestoreUpgradeUrl,
  loadSubjectsForClassBatch,
  saveEbookViaApi,
  sendAdminVerificationEmail,
  updateEbookStatusViaApi,
  validateEbookDriveLinksViaApi,
  type EbookSaveDiagnostics,
  type SubjectLibraryOption,
} from '../../lib/ebookService';
import {
  CourseCategoryDivisionPicker,
  type CourseCategorySelectionItem,
} from '../../components/admin/CourseCategoryDivisionPicker';
import {
  ebookMatchesClassBatch,
  getEbookClassBatchList,
} from '../../lib/studentEbookService';
import { getCachedViewDataSync, hasCachedViewDataSync, setCachedViewData } from '../../lib/appViewCache';
import type {
  Ebook,
  EbookAccessType,
  EbookDriveValidationResult,
  EbookStatus,
} from '../../types';

const PAGE_SIZE = 10;

function formatDateShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getStatusBadgeClasses(status: EbookStatus): string {
  if (status === 'published') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (status === 'archived') {
    return 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';
  }
  return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
}

export const AdminEbookManagerTab: React.FC = () => {
  const { language } = useLanguage();
  const { currentUser, categories, showToast } = useApp();
  const isBn = language === 'bn';

  const activeCategories = useMemo(() => getActiveCategories(categories), [categories]);

  const adminUid = currentUser?.uid || '';
  const ebooksCacheKey = adminUid ? `admin:${adminUid}:ebooks` : '';
  const initialCached = ebooksCacheKey
    ? getCachedViewDataSync<{ ebooks: Ebook[]; totalReaders: number }>(ebooksCacheKey)
    : undefined;

  // Data state
  const [ebooks, setEbooks] = useState<Ebook[]>(() => initialCached?.ebooks ?? []);
  const [totalReaders, setTotalReaders] = useState<number>(() => initialCached?.totalReaders ?? 0);
  const stats = useMemo(() => computeEbookDashboardStats(ebooks, totalReaders), [ebooks, totalReaders]);
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !(ebooksCacheKey && hasCachedViewDataSync(ebooksCacheKey))
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const hasCachedRef = useRef<boolean>(Boolean(ebooksCacheKey && hasCachedViewDataSync(ebooksCacheKey)));

  // Public Google Drive Mode (no OAuth account connection required)

  // Filter & Pagination state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | EbookStatus>('all');
  const [filterAccess, setFilterAccess] = useState<'all' | EbookAccessType>('all');
  const [filterClassBatchId, setFilterClassBatchId] = useState('');
  const [filterSubjectId, setFilterSubjectId] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Add / Edit Modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<Ebook | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formAuthor, setFormAuthor] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formThumbnailLink, setFormThumbnailLink] = useState('');
  const [formPdfLink, setFormPdfLink] = useState('');
  const [formClassBatchAssignments, setFormClassBatchAssignments] = useState<CourseCategorySelectionItem[]>([]);
  const [formClassBatchId, setFormClassBatchId] = useState('');
  const [formDivisionId, setFormDivisionId] = useState('');
  const [formSubjectId, setFormSubjectId] = useState('');
  const [formCustomSubjectName, setFormCustomSubjectName] = useState('');
  const [formAccessType, setFormAccessType] = useState<EbookAccessType>('free');
  const [formPrice, setFormPrice] = useState('0');
  const [formRegularPrice, setFormRegularPrice] = useState('0');
  const [formDiscountedPrice, setFormDiscountedPrice] = useState('');
  const [formPreviewEnabled, setFormPreviewEnabled] = useState(false);
  const [formPreviewPages, setFormPreviewPages] = useState('10');
  const [formStatus, setFormStatus] = useState<EbookStatus>('draft');
  const [formTotalPages, setFormTotalPages] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [showDraftSaveOffer, setShowDraftSaveOffer] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const formErrorRef = useRef<HTMLDivElement | null>(null);
  const formScrollRef = useRef<HTMLFormElement | null>(null);
  const [lastSaveDiag, setLastSaveDiag] = useState<(EbookSaveDiagnostics & {
    storeRefreshStatus: string;
    finalDisplayStatus: string;
  }) | null>(null);

  // Subject Library options for selected Class/Batch + Division
  const [subjectOptions, setSubjectOptions] = useState<SubjectLibraryOption[]>([]);
  const [isLoadingSubjects, setIsLoadingSubjects] = useState(false);

  // Drive Verification state inside Add/Edit Modal
  const [isValidatingDrive, setIsValidatingDrive] = useState(false);
  const [driveValidation, setDriveValidation] = useState<EbookDriveValidationResult | null>(null);
  const [thumbnailVerified, setThumbnailVerified] = useState(false);
  const [pdfVerified, setPdfVerified] = useState(false);
  const [verifiedThumbId, setVerifiedThumbId] = useState('');
  const [verifiedPdfId, setVerifiedPdfId] = useState('');
  const [thumbPreviewFailed, setThumbPreviewFailed] = useState(false);

  // Book Preview Modal state
  const [previewBook, setPreviewBook] = useState<Ebook | null>(null);
  const [previewPdfBlobUrl, setPreviewPdfBlobUrl] = useState<string | null>(null);
  const [previewDriveEmbedUrl, setPreviewDriveEmbedUrl] = useState<string | null>(null);
  const [previewThumbBlobUrl, setPreviewThumbBlobUrl] = useState<string | null>(null);
  const [isLoadingPdfPreview, setIsLoadingPdfPreview] = useState(false);
  const [pdfPreviewError, setPdfPreviewError] = useState<string | null>(null);
  const [isSendingVerifyEmail, setIsSendingVerifyEmail] = useState(false);
  const activePdfUrlRef = useRef<string | null>(null);
  const activeThumbUrlRef = useRef<string | null>(null);

  // Confirmation modals (Archive & Delete)
  const [bookToArchive, setBookToArchive] = useState<Ebook | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [bookToDelete, setBookToDelete] = useState<Ebook | null>(null);
  const [deletePurchaseConflict, setDeletePurchaseConflict] = useState<{ count: number; message: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Busy row status update tracker
  const [busyStatusBookId, setBusyStatusBookId] = useState<string | null>(null);

  const loadAllData = useCallback(async () => {
    if (!hasCachedRef.current) {
      setIsLoading(true);
    }
    setLoadError(null);
    try {
      const listRes = await fetchAdminEbooksAndStats();
      setEbooks(listRes.ebooks);
      setTotalReaders(listRes.stats.totalReaders);
      if (ebooksCacheKey) {
        setCachedViewData(ebooksCacheKey, {
          ebooks: listRes.ebooks,
          totalReaders: listRes.stats.totalReaders,
        });
        hasCachedRef.current = true;
      }
    } catch (err: any) {
      if (!hasCachedRef.current) {
        setLoadError(err?.message || 'Failed to load e-book records.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [ebooksCacheKey]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      if (activePdfUrlRef.current) URL.revokeObjectURL(activePdfUrlRef.current);
      if (activeThumbUrlRef.current) URL.revokeObjectURL(activeThumbUrlRef.current);
    };
  }, []);

  // Load Subject Library whenever Class/Batch or Division changes in the form
  useEffect(() => {
    if (!isFormOpen || !formClassBatchId) {
      setSubjectOptions([]);
      return;
    }
    let cancelled = false;
    setIsLoadingSubjects(true);
    loadSubjectsForClassBatch(formClassBatchId, formDivisionId || null)
      .then((list) => {
        if (!cancelled) {
          setSubjectOptions(list);
          if (editingBook && editingBook.subjectId && !list.some((s) => s.id === editingBook.subjectId)) {
            setSubjectOptions([
              { id: editingBook.subjectId, name: editingBook.subjectName, source: 'library' },
              ...list,
            ]);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSubjects(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isFormOpen, formClassBatchId, formDivisionId, editingBook]);

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterStatus, filterAccess, filterClassBatchId, filterSubjectId]);

  // Derived parsed Drive links for instant inline validation feedback
  const parsedThumbLink = useMemo(
    () => (formThumbnailLink.trim() ? parseEbookDriveLink(formThumbnailLink) : null),
    [formThumbnailLink]
  );
  const parsedPdfLink = useMemo(
    () => (formPdfLink.trim() ? parseEbookDriveLink(formPdfLink) : null),
    [formPdfLink]
  );

  // Invalidate verification flags automatically if Admin changes either Drive File ID
  const effectiveThumbVerified =
    Boolean(parsedThumbLink?.valid && parsedThumbLink.fileId && thumbnailVerified && parsedThumbLink.fileId === verifiedThumbId);
  const effectivePdfVerified =
    Boolean(parsedPdfLink?.valid && parsedPdfLink.fileId && pdfVerified && parsedPdfLink.fileId === verifiedPdfId);

  const selectedCategory = useMemo(
    () => activeCategories.find((c) => c.id === formClassBatchId) || null,
    [activeCategories, formClassBatchId]
  );
  const availableDivisions = useMemo(
    () => (selectedCategory ? getActiveDivisions(selectedCategory) : []),
    [selectedCategory]
  );

  const filterSubjectChoices = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of ebooks) {
      if (filterClassBatchId && !ebookMatchesClassBatch(b, filterClassBatchId)) continue;
      if (b.subjectId) map.set(b.subjectId, b.subjectName || b.subjectId);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [ebooks, filterClassBatchId]);

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ebooks.filter((book) => {
      if (filterStatus !== 'all' && book.status !== filterStatus) return false;
      if (filterAccess !== 'all' && book.accessType !== filterAccess) return false;
      if (filterClassBatchId && !ebookMatchesClassBatch(book, filterClassBatchId)) return false;
      if (filterSubjectId && book.subjectId !== filterSubjectId) return false;
      if (!q) return true;
      const allClassNames = getEbookClassBatchList(book).map((c) => c.name).join(' ').toLowerCase();
      return (
        book.title.toLowerCase().includes(q) ||
        book.author.toLowerCase().includes(q) ||
        allClassNames.includes(q) ||
        book.subjectName.toLowerCase().includes(q)
      );
    });
  }, [ebooks, searchQuery, filterStatus, filterAccess, filterClassBatchId, filterSubjectId]);

  const totalPages = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
  const paginatedBooks = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredBooks.slice(start, start + PAGE_SIZE);
  }, [filteredBooks, currentPage]);



  const openAddModal = () => {
    setEditingBook(null);
    setFormTitle('');
    setFormAuthor('');
    setFormDescription('');
    setFormThumbnailLink('');
    setFormPdfLink('');
    const defaultClassBatchId = activeCategories[0]?.id || '';
    setFormClassBatchAssignments(
      defaultClassBatchId ? [{ categoryId: defaultClassBatchId, divisionId: '' }] : []
    );
    setFormClassBatchId(defaultClassBatchId);
    setFormDivisionId('');
    setFormSubjectId('');
    setFormCustomSubjectName('');
    setFormAccessType('free');
    setFormPrice('0');
    setFormRegularPrice('0');
    setFormDiscountedPrice('');
    setFormPreviewEnabled(false);
    setFormPreviewPages('10');
    setFormStatus('draft');
    setFormTotalPages(0);
    setFormError(null);
    setShowDraftSaveOffer(false);
    setDriveValidation(null);
    setThumbnailVerified(false);
    setPdfVerified(false);
    setVerifiedThumbId('');
    setVerifiedPdfId('');
    setThumbPreviewFailed(false);
    setIsFormOpen(true);
  };

  const openEditModal = (book: Ebook) => {
    setEditingBook(book);
    setFormTitle(book.title);
    setFormAuthor(book.author);
    setFormDescription(book.description || '');
    setFormThumbnailLink(
      book.thumbnailDriveFileId
        ? `https://drive.google.com/file/d/${book.thumbnailDriveFileId}/view`
        : book.thumbnailSourceUrl || ''
    );
    setFormPdfLink(
      book.pdfSourceUrl ||
        (book.pdfDriveFileId ? `https://drive.google.com/file/d/${book.pdfDriveFileId}/view` : '')
    );
    const existingList = getEbookClassBatchList(book);
    setFormClassBatchAssignments(
      existingList.map((entry, idx) => ({
        categoryId: entry.id,
        divisionId: idx === 0 ? book.divisionId || '' : '',
      }))
    );
    setFormClassBatchId(book.classBatchId);
    setFormDivisionId(book.divisionId || '');
    setFormSubjectId(book.subjectId);
    setFormCustomSubjectName('');
    setFormAccessType(book.accessType);
    const initialRegular =
      book.accessType === 'paid'
        ? book.regularPrice && book.regularPrice > 0
          ? book.regularPrice
          : book.price || 0
        : 0;
    const initialDiscount =
      book.accessType === 'paid' &&
      book.discountedPrice &&
      book.discountedPrice > 0 &&
      book.discountedPrice < initialRegular
        ? String(book.discountedPrice)
        : '';
    setFormPrice(String(book.price || 0));
    setFormRegularPrice(String(initialRegular));
    setFormDiscountedPrice(initialDiscount);
    setFormPreviewEnabled(Boolean(book.previewEnabled));
    setFormPreviewPages(String(book.previewPages || 10));
    setFormStatus(book.status);
    setFormTotalPages(book.totalPages || 0);
    setFormError(null);
    setShowDraftSaveOffer(false);
    setDriveValidation(null);
    setThumbnailVerified(Boolean(book.thumbnailVerified));
    setPdfVerified(Boolean(book.pdfVerified));
    setVerifiedThumbId(book.thumbnailDriveFileId || '');
    setVerifiedPdfId(book.pdfDriveFileId || '');
    setThumbPreviewFailed(false);
    setIsFormOpen(true);
  };

  const handleValidateDriveFiles = async () => {
    setFormError(null);
    if (!formThumbnailLink.trim() && !formPdfLink.trim()) {
      setFormError('Enter a Google Drive Thumbnail link and PDF link to verify.');
      return;
    }
    setIsValidatingDrive(true);
    try {
      const result = await validateEbookDriveLinksViaApi({
        thumbnailLink: formThumbnailLink.trim(),
        pdfLink: formPdfLink.trim(),
      });
      setDriveValidation(result);

      if (result.thumbnail?.ok && result.thumbnail.fileId) {
        setThumbnailVerified(true);
        setVerifiedThumbId(result.thumbnail.fileId);
        setThumbPreviewFailed(false);
      } else if (formThumbnailLink.trim()) {
        setThumbnailVerified(false);
        setVerifiedThumbId('');
      }

      if (result.pdf?.ok && result.pdf.fileId) {
        setPdfVerified(true);
        setVerifiedPdfId(result.pdf.fileId);
        if (result.pdf.totalPages && result.pdf.totalPages > 0) {
          setFormTotalPages(result.pdf.totalPages);
        }
      } else if (formPdfLink.trim()) {
        setPdfVerified(false);
        setVerifiedPdfId('');
      }

      if (result.canPublish) {
        showToast(
          isBn ? 'থাম্বনেইল এবং PDF সফলভাবে যাচাই হয়েছে।' : 'Thumbnail and PDF verified successfully.',
          'success'
        );
      } else {
        showToast(result.message || 'Verification found issues. Review details below.', 'error');
      }
    } catch (err: any) {
      setFormError(err?.message || 'Drive verification failed.');
    } finally {
      setIsValidatingDrive(false);
    }
  };

  const reportFormError = useCallback(
    (msg: string, offerDraft = false) => {
      setFormError(msg);
      setShowDraftSaveOffer(offerDraft);
      showToast(msg, 'error');
      window.setTimeout(() => {
        if (formErrorRef.current) {
          formErrorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (formScrollRef.current) {
          formScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }, 40);
    },
    [showToast]
  );

  const buildSafeCustomSubjectId = (name: string): string => {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    return slug ? `sub_custom_${slug}` : `sub_custom_${Date.now().toString(36)}`;
  };

  const executeSaveBook = async (overrideStatus?: EbookStatus) => {
    if (isSavingRef.current) return;
    setFormError(null);
    setShowDraftSaveOffer(false);

    if (!formTitle.trim()) {
      reportFormError('Book Name is required.');
      return;
    }
    if (!formAuthor.trim()) {
      reportFormError('Author Name is required.');
      return;
    }
    if (!formClassBatchId) {
      reportFormError('Please select a Class/Batch.');
      return;
    }

    const useCustomSubject = subjectOptions.length === 0 && !formSubjectId;
    const resolvedSubjectId = useCustomSubject
      ? formCustomSubjectName.trim()
        ? buildSafeCustomSubjectId(formCustomSubjectName.trim())
        : 'sub_general'
      : formSubjectId;
    const resolvedSubjectName = useCustomSubject
      ? formCustomSubjectName.trim() || 'General'
      : subjectOptions.find((s) => s.id === formSubjectId)?.name ||
        editingBook?.subjectName ||
        formSubjectId;

    if (!resolvedSubjectId) {
      reportFormError('Please select a Subject or enter a Subject Name.');
      return;
    }

    if (!parsedThumbLink?.valid || !parsedThumbLink.fileId) {
      reportFormError(
        parsedThumbLink?.error || 'Please enter a valid Google Drive Thumbnail link or File ID.'
      );
      return;
    }
    if (!parsedPdfLink?.valid || !parsedPdfLink.fileId) {
      reportFormError(parsedPdfLink?.error || 'Please enter a valid Google Drive PDF link or File ID.');
      return;
    }

    const isPaid = formAccessType === 'paid';
    const rawRegular = isPaid ? Number(formRegularPrice || formPrice) : 0;
    if (isPaid && (!Number.isFinite(rawRegular) || rawRegular <= 0)) {
      reportFormError('Paid e-books must have a Regular Price greater than 0.');
      return;
    }
    const regularPriceVal = isPaid ? Math.round(rawRegular) : null;
    const hasDiscountInput = isPaid && formDiscountedPrice.trim() !== '';
    let discountedPriceVal: number | null = null;
    if (hasDiscountInput) {
      const rawDiscount = Number(formDiscountedPrice);
      if (!Number.isFinite(rawDiscount) || rawDiscount < 0) {
        reportFormError('Discounted Price must be a valid non-negative number.');
        return;
      }
      if (rawDiscount > 0 && regularPriceVal && rawDiscount >= regularPriceVal) {
        reportFormError('Discounted Price must be lower than the Regular Price.');
        return;
      }
      if (rawDiscount > 0) {
        discountedPriceVal = Math.round(rawDiscount);
      }
    }
    const effectiveNumericPrice = isPaid ? discountedPriceVal ?? regularPriceVal ?? 0 : 0;

    const targetStatus: EbookStatus = overrideStatus || formStatus;

    let finalThumbVerified = effectiveThumbVerified;
    let finalPdfVerified = effectivePdfVerified;
    let finalTotalPages = Math.max(0, Math.floor(Number(formTotalPages) || 0));
    let finalPdfFileName = driveValidation?.pdf?.fileName || null;
    let finalPdfMimeType = driveValidation?.pdf?.mimeType || editingBook?.pdfMimeType || 'application/pdf';
    let finalPdfFileSizeBytes = driveValidation?.pdf?.fileSizeBytes ?? editingBook?.pdfFileSizeBytes ?? null;
    let finalPdfAccessMode = driveValidation?.pdf?.accessMode || editingBook?.pdfAccessMode || 'unknown';

    if (targetStatus === 'published') {
      if (!finalThumbVerified || !finalPdfVerified) {
        setIsValidatingDrive(true);
        try {
          const autoResult = await validateEbookDriveLinksViaApi({
            thumbnailLink: parsedThumbLink.normalizedShareUrl,
            pdfLink: parsedPdfLink.normalizedShareUrl,
          });
          setDriveValidation(autoResult);
          if (autoResult.thumbnail?.ok && autoResult.thumbnail.fileId) {
            finalThumbVerified = true;
            setThumbnailVerified(true);
            setVerifiedThumbId(autoResult.thumbnail.fileId);
          }
          if (autoResult.pdf?.ok && autoResult.pdf.fileId) {
            finalPdfVerified = true;
            setPdfVerified(true);
            setVerifiedPdfId(autoResult.pdf.fileId);
            finalPdfFileName = autoResult.pdf.fileName || finalPdfFileName;
            finalPdfMimeType = autoResult.pdf.mimeType || finalPdfMimeType;
            finalPdfFileSizeBytes = autoResult.pdf.fileSizeBytes ?? finalPdfFileSizeBytes;
            finalPdfAccessMode = autoResult.pdf.accessMode || finalPdfAccessMode;
            if (autoResult.pdf.totalPages && autoResult.pdf.totalPages > 0) {
              finalTotalPages = autoResult.pdf.totalPages;
              setFormTotalPages(autoResult.pdf.totalPages);
            }
          }
          if (!autoResult.canPublish) {
            reportFormError(
              autoResult.pdf?.error ||
                autoResult.thumbnail?.error ||
                autoResult.message ||
                'Cannot publish before both Thumbnail and PDF pass Drive verification. You can save as Draft (Pending Verification) right now.',
              true
            );
            return;
          }
        } catch (verifyErr: any) {
          reportFormError(
            verifyErr?.message ||
              'Drive verification failed. Check that both links are set to "Anyone with the link" (Viewer), or save as Draft.',
            true
          );
          return;
        } finally {
          setIsValidatingDrive(false);
        }
      }

      const check = canPublishWithDriveVerification({
        thumbnailVerified: finalThumbVerified,
        pdfVerified: finalPdfVerified,
        thumbnailDriveFileId: parsedThumbLink.fileId,
        pdfDriveFileId: parsedPdfLink.fileId,
      });
      if (!check.allowed) {
        reportFormError(
          check.reason ||
            'Cannot publish before both Thumbnail and PDF pass Drive verification. You can save as Draft (Pending Verification) right now.',
          true
        );
        return;
      }
    }

    const selectedClassObj = activeCategories.find((c) => c.id === formClassBatchId);
    const selectedDivObj = availableDivisions.find((d) => d.id === formDivisionId);

    const existingNameMap = new Map(
      (editingBook ? getEbookClassBatchList(editingBook) : []).map((e) => [e.id, e.name])
    );
    const orderedIds: string[] = [];
    const orderedNames: string[] = [];
    const seenIds = new Set<string>();
    const appendClassBatch = (rawId: string) => {
      const id = String(rawId || '').trim();
      if (!id || seenIds.has(id) || orderedIds.length >= 30) return;
      seenIds.add(id);
      const catObj = activeCategories.find((c) => c.id === id) || categories.find((c) => c.id === id);
      const label = catObj
        ? getCategoryDisplayName(catObj, 'en')
        : existingNameMap.get(id) || id;
      orderedIds.push(id);
      orderedNames.push(label);
    };
    appendClassBatch(formClassBatchId);
    for (const row of formClassBatchAssignments) {
      appendClassBatch(row.categoryId);
    }

    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const result = await saveEbookViaApi({
        id: editingBook?.id,
        title: formTitle.trim(),
        author: formAuthor.trim(),
        description: formDescription.trim(),
        thumbnailLink: parsedThumbLink.normalizedShareUrl,
        pdfLink: parsedPdfLink.normalizedShareUrl,
        thumbnailDriveFileId: parsedThumbLink.fileId,
        pdfDriveFileId: parsedPdfLink.fileId,
        classBatchId: formClassBatchId,
        classBatchName: selectedClassObj
          ? getCategoryDisplayName(selectedClassObj, 'en')
          : editingBook?.classBatchName || formClassBatchId,
        classBatchIds: orderedIds,
        classBatchNames: orderedNames,
        divisionId: formDivisionId || null,
        divisionName: selectedDivObj ? getDivisionDisplayName(selectedDivObj, 'en') : null,
        subjectId: resolvedSubjectId,
        subjectName: resolvedSubjectName,
        accessType: formAccessType,
        price: effectiveNumericPrice,
        regularPrice: regularPriceVal,
        discountedPrice: discountedPriceVal,
        currency: 'BDT',
        totalPages: finalTotalPages,
        previewEnabled: formPreviewEnabled,
        previewPages: formPreviewEnabled ? Math.max(1, Math.floor(Number(formPreviewPages) || 1)) : 0,
        status: targetStatus,
        thumbnailVerified: finalThumbVerified,
        pdfVerified: finalPdfVerified,
        pdfFileName: finalPdfFileName,
        pdfMimeType: finalPdfMimeType,
        pdfFileSizeBytes: finalPdfFileSizeBytes,
        pdfAccessMode: finalPdfAccessMode,
        driveVerifiedAt:
          finalThumbVerified && finalPdfVerified
            ? new Date().toISOString()
            : editingBook?.driveVerifiedAt || null,
      }, { existingBook: editingBook });

      if (!result?.diagnostics?.verified || !result.ebook?.id) {
        throw new Error('Save completed without Firestore server verification. Please refresh and verify.');
      }

      const savedBook = result.ebook;
      const savedStatus = savedBook.status;

      // Update local state immediately (matches Class Management pattern — zero redundant collection re-reads)
      setEbooks((prev) => {
        const exists = prev.some((b) => b.id === savedBook.id);
        const nextList = exists
          ? prev.map((b) => (b.id === savedBook.id ? savedBook : b))
          : [savedBook, ...prev];
        nextList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        return nextList;
      });

      // Dispatch live Store refresh event
      let storeRefreshStatus = 'skipped_not_published';
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('nexora-ebooks-updated', {
            detail: { ebookId: savedBook.id, action: editingBook ? 'update' : 'create', status: savedStatus },
          })
        );
        storeRefreshStatus = savedStatus === 'published' ? 'dispatched' : 'dispatched_non_public';
      }

      const finalDisplayStatus =
        savedStatus === 'published'
          ? 'published_visible_in_store'
          : savedStatus === 'draft'
          ? 'draft_hidden_from_store'
          : 'archived_hidden_from_store';

      const diagSummary = {
        ...result.diagnostics,
        storeRefreshStatus,
        finalDisplayStatus,
      };
      setLastSaveDiag(diagSummary);
      if (import.meta.env.DEV) {
        console.info('[E-Book Save Diagnostics]', diagSummary);
      }

      const successMessage =
        savedStatus === 'published'
          ? editingBook
            ? isBn
              ? 'ই-বুক আপডেট ও Firestore-এ যাচাই হয়েছে (স্টোরে দৃশ্যমান)।'
              : `E-book updated & verified in Firestore (${savedBook.id}). Live in Store.`
            : isBn
            ? 'নতুন ই-বুক যোগ ও Firestore-এ যাচাই হয়েছে (স্টোরে দৃশ্যমান)।'
            : `E-book published & verified in Firestore (${savedBook.id}). Live in Store.`
          : savedStatus === 'draft'
          ? isBn
            ? 'ই-বুক Draft হিসেবে Firestore-এ সেভ হয়েছে (Publish না করা পর্যন্ত স্টোরে দেখাবে না)।'
            : `Verified in Firestore (${savedBook.id}) as Draft — hidden from Store until published.`
          : isBn
          ? 'ই-বুক Archive হিসেবে Firestore-এ সংরক্ষিত হয়েছে।'
          : `Verified in Firestore (${savedBook.id}) as Archived — hidden from Store.`;

      showToast(successMessage, savedStatus === 'published' ? 'success' : 'info');
      setIsFormOpen(false);
    } catch (err: any) {
      if (import.meta.env.DEV) {
        console.error('[E-Book Save Diagnostics] FAILED:', err);
      }
      reportFormError(
        err?.message || 'Failed to save e-book.',
        Boolean(err?.canSaveAsDraft)
      );
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSaveBook = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSaveBook();
  };

  const handleTogglePublish = async (book: Ebook) => {
    const nextStatus: EbookStatus = book.status === 'published' ? 'draft' : 'published';
    setBusyStatusBookId(book.id);
    try {
      let verificationMetadata:
        | {
            thumbnailVerified: boolean;
            pdfVerified: boolean;
            driveVerifiedAt: string;
            totalPages?: number;
          }
        | undefined;

      if (nextStatus === 'published' && (!book.thumbnailVerified || !book.pdfVerified)) {
        const thumbLink = book.thumbnailSourceUrl || book.thumbnailDriveFileId;
        const pdfLink = book.pdfSourceUrl || book.pdfDriveFileId;
        if (thumbLink && pdfLink) {
          const autoCheck = await validateEbookDriveLinksViaApi({
            thumbnailLink: thumbLink,
            pdfLink,
          });
          if (!autoCheck.canPublish) {
            throw new Error(
              autoCheck.pdf?.error ||
                autoCheck.thumbnail?.error ||
                autoCheck.message ||
                'Could not verify public Google Drive access for this e-book.'
            );
          }
          verificationMetadata = {
            thumbnailVerified: true,
            pdfVerified: true,
            driveVerifiedAt: new Date().toISOString(),
            totalPages:
              autoCheck.pdf?.totalPages && autoCheck.pdf.totalPages > 0
                ? autoCheck.pdf.totalPages
                : undefined,
          };
        }
      }

      const res = await updateEbookStatusViaApi(book.id, nextStatus, book, verificationMetadata);
      if (!res.verified) {
        throw new Error('Status change could not be verified in Firestore.');
      }
      const updatedAt = new Date().toISOString();
      setEbooks((prev) =>
        prev.map((b) =>
          b.id === book.id
            ? {
                ...b,
                status: nextStatus,
                updatedAt,
                ...(verificationMetadata
                  ? {
                      thumbnailVerified: verificationMetadata.thumbnailVerified,
                      pdfVerified: verificationMetadata.pdfVerified,
                      driveVerifiedAt: verificationMetadata.driveVerifiedAt,
                      ...(verificationMetadata.totalPages ? { totalPages: verificationMetadata.totalPages } : {}),
                    }
                  : {}),
              }
            : b
        )
      );
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('nexora-ebooks-updated', {
            detail: { ebookId: book.id, action: 'status', status: nextStatus },
          })
        );
      }
      showToast(
        nextStatus === 'published'
          ? `E-book published & verified (${book.id}). Now visible in Store.`
          : `E-book moved to Draft (${book.id}). Hidden from Store.`,
        nextStatus === 'published' ? 'success' : 'info'
      );
    } catch (err: any) {
      showToast(err?.message || 'Status update failed.', 'error');
    } finally {
      setBusyStatusBookId(null);
    }
  };

  const handleConfirmArchive = async () => {
    if (!bookToArchive) return;
    setIsArchiving(true);
    try {
      const targetId = bookToArchive.id;
      const res = await updateEbookStatusViaApi(targetId, 'archived', bookToArchive);
      if (!res.verified) {
        throw new Error('Archive status could not be verified in Firestore.');
      }
      const updatedAt = new Date().toISOString();
      setEbooks((prev) =>
        prev.map((b) => (b.id === targetId ? { ...b, status: 'archived' as EbookStatus, updatedAt } : b))
      );
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('nexora-ebooks-updated', {
            detail: { ebookId: targetId, action: 'archive', status: 'archived' },
          })
        );
      }
      showToast('E-book archived & verified. Student purchase history and reading progress remain safe.', 'info');
      setBookToArchive(null);
    } catch (err: any) {
      showToast(err?.message || 'Failed to archive e-book.', 'error');
    } finally {
      setIsArchiving(false);
    }
  };

  const handleConfirmDelete = async (force = false) => {
    if (!bookToDelete) return;
    setIsDeleting(true);
    try {
      const targetId = bookToDelete.id;
      const res = await deleteEbookViaApi(targetId, force);
      if (res.hasPurchases) {
        setDeletePurchaseConflict({
          count: res.purchaseCount || 1,
          message: res.error || 'Students own this book. Archive it instead to preserve records.',
        });
        return;
      }
      setEbooks((prev) => prev.filter((b) => b.id !== targetId));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('nexora-ebooks-updated', {
            detail: { ebookId: targetId, action: 'delete' },
          })
        );
      }
      showToast('E-book removed from catalog. Student purchase records preserved.', 'info');
      setBookToDelete(null);
      setDeletePurchaseConflict(null);
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete e-book.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSendVerificationEmail = async () => {
    if (isSendingVerifyEmail) return;
    setIsSendingVerifyEmail(true);
    try {
      const res = await sendAdminVerificationEmail();
      if (res.ok) {
        showToast(
          isBn
            ? `ভেরিফিকেশন লিঙ্ক ${res.email}-এ পাঠানো হয়েছে। ইমেইল কনফার্ম করে "Re-check" চাপুন।`
            : `Verification link sent to ${res.email}. Confirm your email, then click Re-check.`,
          'success'
        );
      } else {
        showToast(res.error || 'Could not send verification email.', 'error');
      }
    } finally {
      setIsSendingVerifyEmail(false);
    }
  };

  const isUnverifiedEmailError = (msg: string | null | undefined) => {
    if (!msg) return false;
    const lower = msg.toLowerCase();
    return msg.includes('ভেরিফাইড') || lower.includes('email_verified') || lower.includes('verify your email');
  };

  const isQuotaErrorMessage = (msg: string | null | undefined) => {
    if (!msg) return false;
    const lower = msg.toLowerCase();
    return lower.includes('quota exceeded') || lower.includes('resource-exhausted') || lower.includes('resource_exhausted');
  };

  const openBookPreview = async (book: Ebook) => {
    setPreviewBook(book);
    setPdfPreviewError(null);
    setPreviewDriveEmbedUrl(null);
    if (activePdfUrlRef.current) {
      URL.revokeObjectURL(activePdfUrlRef.current);
      activePdfUrlRef.current = null;
    }
    if (activeThumbUrlRef.current) {
      URL.revokeObjectURL(activeThumbUrlRef.current);
      activeThumbUrlRef.current = null;
    }
    setPreviewPdfBlobUrl(null);
    setPreviewThumbBlobUrl(null);
    setIsLoadingPdfPreview(true);

    // Avoid unnecessary Firestore read when public Drive thumbnail URL is already known
    if (!buildEbookDriveThumbnailUrl(book.thumbnailDriveFileId, 600)) {
      fetchAdminEbookThumbnailBlob(book.id)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          activeThumbUrlRef.current = url;
          setPreviewThumbBlobUrl(url);
        })
        .catch(() => {});
    }

    const embedUrl = book.pdfDriveFileId ? buildEbookDrivePdfPreviewUrl(book.pdfDriveFileId) : '';
    try {
      // Use direct Drive stream route when pdfDriveFileId is already loaded (0 Firestore reads!)
      const pdfBlob = book.pdfDriveFileId
        ? await fetchAdminPreviewDrivePdfBlob(book.pdfDriveFileId)
        : await fetchAdminEbookPdfBlob(book.id);
      const url = URL.createObjectURL(pdfBlob);
      activePdfUrlRef.current = url;
      setPreviewPdfBlobUrl(url);
    } catch (err: any) {
      // Gracefully fall back to Google Drive's official public /preview embed iframe
      // (works for view-only/download-disabled PDFs and even when Firestore quota is exhausted)
      if (embedUrl) {
        setPreviewDriveEmbedUrl(embedUrl);
        setPdfPreviewError(null);
      } else {
        setPdfPreviewError(
          err?.message || 'PDF preview requires authorized Google Drive access.'
        );
      }
    } finally {
      setIsLoadingPdfPreview(false);
    }
  };

  const openDraftPdfPreview = async () => {
    if (!parsedPdfLink?.fileId) return;
    setPdfPreviewError(null);
    setPreviewDriveEmbedUrl(null);
    setPreviewBook({
      id: editingBook?.id || 'draft_preview',
      title: formTitle || 'Unsaved E-Book Preview',
      author: formAuthor || '—',
      description: formDescription,
      thumbnailDriveFileId: parsedThumbLink?.fileId || '',
      thumbnailSourceUrl: parsedThumbLink?.thumbnailPreviewUrl || '',
      classBatchId: formClassBatchId,
      classBatchName: selectedCategory ? getCategoryDisplayName(selectedCategory, 'en') : '',
      subjectId: formSubjectId,
      subjectName: subjectOptions.find((s) => s.id === formSubjectId)?.name || '',
      accessType: formAccessType,
      price: formAccessType === 'free' ? 0 : Number(formPrice) || 0,
      currency: 'BDT',
      totalPages: formTotalPages,
      previewEnabled: formPreviewEnabled,
      previewPages: Number(formPreviewPages) || 0,
      status: formStatus,
      thumbnailVerified: effectiveThumbVerified,
      pdfVerified: effectivePdfVerified,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: '',
    });
    if (activePdfUrlRef.current) {
      URL.revokeObjectURL(activePdfUrlRef.current);
      activePdfUrlRef.current = null;
    }
    setPreviewPdfBlobUrl(null);
    setIsLoadingPdfPreview(true);
    const embedUrl = buildEbookDrivePdfPreviewUrl(parsedPdfLink.fileId);
    try {
      const blob = await fetchAdminPreviewDrivePdfBlob(parsedPdfLink.fileId);
      const url = URL.createObjectURL(blob);
      activePdfUrlRef.current = url;
      setPreviewPdfBlobUrl(url);
    } catch (err: any) {
      if (embedUrl) {
        setPreviewDriveEmbedUrl(embedUrl);
        setPdfPreviewError(null);
      } else {
        setPdfPreviewError(err?.message || 'PDF preview unavailable.');
      }
    } finally {
      setIsLoadingPdfPreview(false);
    }
  };

  const closeBookPreview = () => {
    setPreviewBook(null);
    if (activePdfUrlRef.current) {
      URL.revokeObjectURL(activePdfUrlRef.current);
      activePdfUrlRef.current = null;
    }
    if (activeThumbUrlRef.current) {
      URL.revokeObjectURL(activeThumbUrlRef.current);
      activeThumbUrlRef.current = null;
    }
    setPreviewPdfBlobUrl(null);
    setPreviewDriveEmbedUrl(null);
    setPreviewThumbBlobUrl(null);
    setPdfPreviewError(null);
  };

  return (
    <div className="space-y-5">
      {/* Header & Google Drive Authorization Status */}
      <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[var(--brand-primary)]/15 text-[var(--brand-primary)] flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="nx-h2 text-[var(--text-heading)]">
              {isBn ? 'ই-বুক ম্যানেজমেন্ট' : 'E-Book Management'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {isBn
                ? 'পাবলিক Google Drive লিঙ্ক (Anyone with the link — Viewer) ব্যবহার করে ই-বুক ক্যাটালগ পরিচালনা করুন।'
                : 'Manage e-books using public Google Drive links (Anyone with the link — Viewer) with zero account connection required.'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                Public Google Drive Mode
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadAllData()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm hover:opacity-95 active:scale-95 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add New E-Book
          </button>
        </div>
      </div>

      {/* A. E-Book Dashboard KPI Cards (100% Real Firebase Data) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          {
            label: 'Total Books',
            value: stats.totalBooks,
            sub: stats.archivedBooks > 0 ? `${stats.archivedBooks} archived` : 'Catalog total',
            icon: BookOpen,
            accent: 'text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/20',
          },
          {
            label: 'Published',
            value: stats.publishedBooks,
            sub: 'Live catalog',
            icon: Globe,
            accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
          },
          {
            label: 'Drafts',
            value: stats.draftBooks,
            sub: 'Pending review',
            icon: FileText,
            accent: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20',
          },
          {
            label: 'Free Books',
            value: stats.freeBooks,
            sub: 'Open access',
            icon: Sparkles,
            accent: 'text-teal-600 dark:text-teal-400 bg-teal-500/10 border-teal-500/20',
          },
          {
            label: 'Paid Books',
            value: stats.paidBooks,
            sub: 'Purchase gated',
            icon: Lock,
            accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
          },
          {
            label: 'Total Readers',
            value: stats.totalReaders,
            sub: 'Active userBooks',
            icon: Users,
            accent: 'text-violet-600 dark:text-violet-400 bg-violet-500/10 border-violet-500/20',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {card.label}
                </span>
                <span className={`w-7 h-7 rounded-lg border flex items-center justify-center ${card.accent}`}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
              </div>
              <div>
                <div className="text-2xl font-bold text-[var(--text-heading)] tabular-nums">
                  {isLoading ? '—' : card.value.toLocaleString('en-US')}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{card.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Public Google Drive Mode Informational Notice */}
      <div className="p-4 sm:p-5 rounded-3xl border bg-sky-500/5 border-sky-500/25 flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-[var(--surface-primary)] border border-sky-500/25 flex items-center justify-center shrink-0">
          <HardDrive className="w-5 h-5 text-sky-600 dark:text-sky-400" />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              Public Google Drive Mode
            </h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-bold">
              No OAuth Required
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Public Google Drive Mode — Upload your PDF to Google Drive and set General Access to{' '}
            <strong className="text-[var(--text-heading)]">Anyone with the link (Viewer)</strong>. No Google Drive account connection required.
          </p>
        </div>
      </div>

      {/* Development-Only Persistence Diagnostics */}
      {import.meta.env.DEV && lastSaveDiag && (
        <div className="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/25 text-[11px] font-mono text-[var(--text-primary)] flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            <strong>Write:</strong> {lastSaveDiag.writeStatus} ({lastSaveDiag.persistedVia})
          </span>
          <span>
            <strong>ID:</strong> {lastSaveDiag.documentId}
          </span>
          <span>
            <strong>Verified:</strong> {lastSaveDiag.verified ? 'yes' : 'no'} (private:{' '}
            {lastSaveDiag.privateSourceVerified ? 'yes' : 'no'})
          </span>
          <span>
            <strong>DB:</strong> {lastSaveDiag.projectId}/{lastSaveDiag.databaseId}
          </span>
          <span>
            <strong>Store Refresh:</strong> {lastSaveDiag.storeRefreshStatus}
          </span>
          <span>
            <strong>Display:</strong> {lastSaveDiag.finalDisplayStatus}
          </span>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by book title, author, class/batch, or subject..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)] pr-1">
              <Filter className="w-3.5 h-3.5" />
            </div>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'all' | EbookStatus)}
              className="px-2.5 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
            >
              <option value="all">All Status</option>
              <option value="published">Published</option>
              <option value="draft">Draft</option>
              <option value="archived">Archived</option>
            </select>

            <select
              value={filterAccess}
              onChange={(e) => setFilterAccess(e.target.value as 'all' | EbookAccessType)}
              className="px-2.5 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
            >
              <option value="all">Free & Paid</option>
              <option value="free">Free Only</option>
              <option value="paid">Paid Only</option>
            </select>

            <select
              value={filterClassBatchId}
              onChange={(e) => {
                setFilterClassBatchId(e.target.value);
                setFilterSubjectId('');
              }}
              className="px-2.5 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 max-w-[180px]"
            >
              <option value="">All Classes/Batches</option>
              {activeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {getCategoryDisplayName(c, language)}
                </option>
              ))}
            </select>

            {filterSubjectChoices.length > 0 && (
              <select
                value={filterSubjectId}
                onChange={(e) => setFilterSubjectId(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 max-w-[180px]"
              >
                <option value="">All Subjects</option>
                {filterSubjectChoices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* B. Book Management List */}
      <div className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden">
        {loadError && (
          <div className="p-4 bg-rose-500/10 border-b border-rose-500/20 text-xs text-rose-700 dark:text-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="break-words">{loadError}</span>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isUnverifiedEmailError(loadError) && (
                <button
                  type="button"
                  disabled={isSendingVerifyEmail}
                  onClick={() => void handleSendVerificationEmail()}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {isSendingVerifyEmail ? 'Sending...' : 'Send Verification Email'}
                </button>
              )}
              {isQuotaErrorMessage(loadError) && (
                <a
                  href={getFirestoreUpgradeUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                >
                  Open Console <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={() => void loadAllData()}
                className="underline font-semibold cursor-pointer"
              >
                {isUnverifiedEmailError(loadError) ? 'Re-check' : 'Retry'}
              </button>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-[var(--text-secondary)]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--brand-primary)]" />
            <span className="text-xs font-medium">Loading e-book catalog...</span>
          </div>
        ) : paginatedBooks.length === 0 ? (
          <div className="py-16 px-4 flex flex-col items-center justify-center text-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[var(--surface-secondary)] flex items-center justify-center text-[var(--text-secondary)]">
              <BookOpen className="w-6 h-6" />
            </div>
            <div>
              <h3 className="nx-card-title text-[var(--text-heading)]">
                {ebooks.length === 0 ? 'No E-Books Yet' : 'No matching e-books'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-sm">
                {ebooks.length === 0
                  ? 'Add your first e-book with verified public Google Drive cover image and PDF links (Anyone with the link — Viewer).'
                  : 'Try adjusting your search query or filters.'}
              </p>
            </div>
            {ebooks.length === 0 && (
              <button
                type="button"
                onClick={openAddModal}
                className="mt-1 px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add First E-Book
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Responsive Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-color)] bg-[var(--surface-secondary)]/50 text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wide">
                    <th className="py-3 px-4">Book</th>
                    <th className="py-3 px-3">Class / Batch</th>
                    <th className="py-3 px-3">Subject</th>
                    <th className="py-3 px-3">Access</th>
                    <th className="py-3 px-3">Price</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Created</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)] text-xs">
                  {paginatedBooks.map((book) => {
                    const thumbSrc =
                      buildEbookDriveThumbnailUrl(book.thumbnailDriveFileId, 240) ||
                      book.thumbnailSourceUrl;
                    return (
                      <tr
                        key={book.id}
                        className="hover:bg-[var(--surface-secondary)]/40 transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 min-w-[220px]">
                            <div className="w-10 h-14 rounded-lg overflow-hidden bg-[var(--surface-secondary)] border border-[var(--border-color)] shrink-0 flex items-center justify-center">
                              {thumbSrc ? (
                                <img
                                  src={thumbSrc}
                                  alt={book.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                />
                              ) : (
                                <ImageIcon className="w-4 h-4 text-[var(--text-secondary)]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-[var(--text-heading)] truncate max-w-[240px]">
                                {book.title}
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)] truncate">
                                {book.author}
                              </div>
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                                <span>{book.totalPages > 0 ? `${book.totalPages} pages` : 'Pages pending'}</span>
                                {book.thumbnailVerified && book.pdfVerified ? (
                                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                                    <CheckCircle2 className="w-3 h-3" /> Verified
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold">
                                    <ShieldAlert className="w-3 h-3" /> Unverified
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-[var(--text-primary)] whitespace-nowrap">
                          {(() => {
                            const assignedList = getEbookClassBatchList(book);
                            const allLabel = assignedList.map((c) => c.name).join(', ');
                            const extraCount = Math.max(0, assignedList.length - 1);
                            return (
                              <div title={allLabel}>
                                <div>
                                  {book.classBatchName}
                                  {extraCount > 0 && (
                                    <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded bg-[var(--brand-primary)]/10 text-[var(--brand-primary)] text-[11px] font-bold">
                                      +{extraCount}
                                    </span>
                                  )}
                                </div>
                                {book.divisionName && (
                                  <div className="text-[11px] text-[var(--text-secondary)]">{book.divisionName}</div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-3 text-[var(--text-primary)] whitespace-nowrap">
                          {book.subjectName}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold uppercase ${
                              book.accessType === 'free'
                                ? 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25'
                                : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25'
                            }`}
                          >
                            {book.accessType}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-semibold text-[var(--text-heading)] whitespace-nowrap">
                          {formatEbookPrice(book.price, book.accessType, book.currency)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold capitalize ${getStatusBadgeClasses(book.status)}`}
                          >
                            {book.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-[var(--text-secondary)] whitespace-nowrap">
                          {formatDateShort(book.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openBookPreview(book)}
                              title="View & Preview PDF"
                              className="p-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--brand-primary)]/15 border border-[var(--border-color)] text-[var(--text-primary)] cursor-pointer transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(book)}
                              title="Edit E-Book"
                              className="p-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-sky-500/15 border border-[var(--border-color)] text-[var(--text-primary)] cursor-pointer transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busyStatusBookId === book.id}
                              onClick={() => void handleTogglePublish(book)}
                              title={book.status === 'published' ? 'Unpublish (Move to Draft)' : 'Publish'}
                              className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                                book.status === 'published'
                                  ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                  : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                              }`}
                            >
                              {busyStatusBookId === book.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : book.status === 'published' ? (
                                'Unpublish'
                              ) : (
                                'Publish'
                              )}
                            </button>
                            {book.status !== 'archived' && (
                              <button
                                type="button"
                                onClick={() => setBookToArchive(book)}
                                title="Archive (Preserve Purchases)"
                                className="p-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-slate-500/20 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                              >
                                <Archive className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setBookToDelete(book);
                                setDeletePurchaseConflict(null);
                              }}
                              title="Delete"
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-600 dark:text-rose-400 cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Layout */}
            <div className="md:hidden divide-y divide-[var(--border-color)]">
              {paginatedBooks.map((book) => {
                const thumbSrc =
                  buildEbookDriveThumbnailUrl(book.thumbnailDriveFileId, 240) ||
                  book.thumbnailSourceUrl;
                return (
                  <div key={book.id} className="p-4 space-y-3">
                    <div className="flex gap-3">
                      <div className="w-14 h-20 rounded-xl overflow-hidden bg-[var(--surface-secondary)] border border-[var(--border-color)] shrink-0 flex items-center justify-center">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={book.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-[var(--text-secondary)]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="nx-card-title text-[var(--text-heading)] line-clamp-2">
                            {book.title}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold capitalize shrink-0 ${getStatusBadgeClasses(book.status)}`}
                          >
                            {book.status}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">{book.author}</p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                          <span>{getEbookClassBatchList(book).map((c) => c.name).join(', ')}</span>
                          <span>•</span>
                          <span>{book.subjectName}</span>
                          <span>•</span>
                          <span className="font-semibold text-[var(--text-heading)]">
                            {formatEbookPrice(book.price, book.accessType, book.currency)}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Added {formatDateShort(book.createdAt)} •{' '}
                          {book.totalPages > 0 ? `${book.totalPages} pages` : 'Pages pending'}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void openBookPreview(book)}
                        className="flex-1 min-w-[70px] py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" /> View
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(book)}
                        className="flex-1 min-w-[70px] py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        disabled={busyStatusBookId === book.id}
                        onClick={() => void handleTogglePublish(book)}
                        className="flex-1 min-w-[85px] py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {book.status === 'published' ? 'Unpublish' : 'Publish'}
                      </button>
                      {book.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={() => setBookToArchive(book)}
                          className="p-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-secondary)] cursor-pointer"
                          title="Archive"
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setBookToDelete(book);
                          setDeletePurchaseConflict(null);
                        }}
                        className="p-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination Footer */}
            <div className="px-4 py-3 border-t border-[var(--border-color)] flex items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
              <span>
                Showing{' '}
                <strong className="text-[var(--text-heading)]">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredBooks.length)}
                </strong>{' '}
                of <strong className="text-[var(--text-heading)]">{filteredBooks.length}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--surface-primary)] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 font-semibold text-[var(--text-heading)]">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--surface-primary)] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* C/D/E. Add / Edit E-Book Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-sm">
          <div className="w-full max-w-3xl max-h-[92vh] rounded-3xl glass-panel border border-[var(--border-color)] shadow-2xl flex flex-col overflow-hidden bg-[var(--surface-primary)]">
            <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between gap-3">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {editingBook ? 'Edit E-Book' : 'Add New E-Book'}
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  {editingBook
                    ? `Preserves Book ID (${editingBook.id}) and all student purchase records.`
                    : 'Enter book details, pick Class/Batch & Subject from existing libraries, and verify Google Drive files.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-2 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form ref={formScrollRef} onSubmit={handleSaveBook} noValidate className="overflow-y-auto p-5 space-y-5 flex-1">
              {formError && (
                <div
                  ref={formErrorRef}
                  className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="break-words">{formError}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isUnverifiedEmailError(formError) && (
                      <button
                        type="button"
                        disabled={isSendingVerifyEmail}
                        onClick={() => void handleSendVerificationEmail()}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 text-white text-[11px] font-bold shrink-0 cursor-pointer hover:opacity-95 disabled:opacity-60"
                      >
                        {isSendingVerifyEmail ? 'Sending...' : 'Send Verification Email'}
                      </button>
                    )}
                    {isQuotaErrorMessage(formError) && (
                      <a
                        href={getFirestoreUpgradeUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold shrink-0"
                      >
                        Open Console <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {showDraftSaveOffer && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void executeSaveBook('draft')}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 text-white text-[11px] font-bold shrink-0 cursor-pointer hover:opacity-95 disabled:opacity-60"
                      >
                        Save as Draft (Pending Verification)
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Basic Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Book Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g. HSC Physics 1st Paper Guide"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Author Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formAuthor}
                    onChange={(e) => setFormAuthor(e.target.value)}
                    placeholder="e.g. Nexora Academic Team"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Write a clear summary of chapters, syllabus coverage, and features..."
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 resize-none"
                />
              </div>

              {/* Multi-Category Class/Batch Picker (Reuses CourseCategoryDivisionPicker) & Subject Library Selection */}
              <div className="space-y-4">
                <CourseCategoryDivisionPicker
                  idPrefix="ebook"
                  categories={categories}
                  selectedAssignments={formClassBatchAssignments}
                  required
                  onChange={(nextAssignments) => {
                    setFormClassBatchAssignments(nextAssignments);
                    const primary = nextAssignments.find((row) => String(row.categoryId || '').trim());
                    const nextPrimaryId = primary?.categoryId || '';
                    const nextPrimaryDiv = primary?.divisionId || '';
                    const primaryChanged =
                      nextPrimaryId !== formClassBatchId || nextPrimaryDiv !== formDivisionId;
                    setFormClassBatchId(nextPrimaryId);
                    setFormDivisionId(nextPrimaryDiv);
                    if (primaryChanged) {
                      setFormSubjectId('');
                    }
                  }}
                />

                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Subject {subjectOptions.length > 0 ? '(from Subject Library)' : '(Optional Custom Subject)'}
                  </label>
                  {subjectOptions.length > 0 || isLoadingSubjects || !formClassBatchId ? (
                    <select
                      disabled={isLoadingSubjects || !formClassBatchId}
                      value={formSubjectId}
                      onChange={(e) => setFormSubjectId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 disabled:opacity-60"
                    >
                      <option value="">
                        {isLoadingSubjects ? 'Loading Subject Library...' : 'Select Subject'}
                      </option>
                      {subjectOptions.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          {isBn && sub.nameBn ? sub.nameBn : sub.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="space-y-1.5">
                      <input
                        type="text"
                        value={formCustomSubjectName}
                        onChange={(e) => setFormCustomSubjectName(e.target.value)}
                        placeholder="e.g. Physics, Chemistry, General (optional)"
                        className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
                      />
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        No library subjects found for this Class/Batch yet. Leave blank to save under &ldquo;General&rdquo;, or type a subject name above.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* D. Google Drive Thumbnail & PDF Inputs + Live Preview & Backend Verification */}
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-heading)]">
                    <HardDrive className="w-4 h-4 text-[var(--brand-primary)]" />
                    Google Drive Files & Verification
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleValidateDriveFiles()}
                      disabled={isValidatingDrive}
                      className="px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isValidatingDrive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileCheck2 className="w-3.5 h-3.5" />
                      )}
                      Verify Public Access
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-[1fr_140px] gap-4 items-start">
                  <div className="space-y-3">
                    {/* Thumbnail Link */}
                    <div>
                      <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                        Google Drive Thumbnail Link or File ID *
                      </label>
                      <input
                        type="text"
                        value={formThumbnailLink}
                        onChange={(e) => {
                          setFormThumbnailLink(e.target.value);
                          setThumbPreviewFailed(false);
                        }}
                        placeholder="https://drive.google.com/file/d/FILE_ID/view or raw FILE_ID"
                        className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
                      />
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                        {parsedThumbLink && !parsedThumbLink.valid && (
                          <span className="text-rose-600 dark:text-rose-400">{parsedThumbLink.error}</span>
                        )}
                        {parsedThumbLink?.valid && (
                          <span className="text-[var(--text-secondary)]">
                            ID: <code className="font-mono text-[11px]">{parsedThumbLink.fileId}</code>
                          </span>
                        )}
                        {effectiveThumbVerified ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                          </span>
                        ) : (
                          driveValidation?.thumbnail &&
                          !driveValidation.thumbnail.ok && (
                            <span className="text-rose-600 dark:text-rose-400 font-medium">
                              {driveValidation.thumbnail.error}
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    {/* PDF Link */}
                    <div>
                      <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                        Google Drive PDF Link or File ID * (Anyone with the link — Viewer)
                      </label>
                      <input
                        type="text"
                        value={formPdfLink}
                        onChange={(e) => setFormPdfLink(e.target.value)}
                        placeholder="https://drive.google.com/file/d/PDF_FILE_ID/view or raw FILE_ID"
                        className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
                      />
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                        {parsedPdfLink && !parsedPdfLink.valid && (
                          <span className="text-rose-600 dark:text-rose-400">{parsedPdfLink.error}</span>
                        )}
                        {parsedPdfLink?.valid && parsedPdfLink.fileId && (
                          <>
                            <span className="text-[var(--text-secondary)]">
                              ID: <code className="font-mono text-[11px]">{parsedPdfLink.fileId}</code>
                            </span>
                            {!driveValidation?.pdf?.ok && (
                              <button
                                type="button"
                                onClick={() => void openDraftPdfPreview()}
                                className="inline-flex items-center gap-1 font-semibold text-[var(--brand-primary)] underline cursor-pointer"
                              >
                                <Eye className="w-3 h-3" /> Preview PDF
                              </button>
                            )}
                          </>
                        )}
                        {effectivePdfVerified ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> PDF Access Verified
                            {driveValidation?.pdf?.totalPages
                              ? ` • ${driveValidation.pdf.totalPages} pages`
                              : formTotalPages > 0
                              ? ` • ${formTotalPages} pages`
                              : ''}
                          </span>
                        ) : (
                          driveValidation?.pdf &&
                          !driveValidation.pdf.ok && (
                            <span className="text-rose-600 dark:text-rose-400 font-medium">
                              {driveValidation.pdf.error}
                            </span>
                          )
                        )}
                      </div>

                      {driveValidation?.pdf?.ok && (
                        <div className="mt-2 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] flex flex-wrap items-center justify-between gap-2">
                          <div className="space-x-2 text-emerald-800 dark:text-emerald-200">
                            <span className="font-semibold">{driveValidation.pdf.fileName || 'PDF'}</span>
                            <span>• {formatBytesReadable(driveValidation.pdf.fileSizeBytes)}</span>
                            <span>• Access: {driveValidation.pdf.accessMode}</span>
                            {driveValidation.pdf.totalPages && (
                              <span>• {driveValidation.pdf.totalPages} pages ({driveValidation.pdf.pageCountSource})</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void openDraftPdfPreview()}
                            className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 underline cursor-pointer"
                          >
                            <Eye className="w-3 h-3" /> Preview PDF
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Live Thumbnail Preview Box */}
                  <div className="w-full md:w-[140px] aspect-[3/4] rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] overflow-hidden flex flex-col items-center justify-center text-center p-2 shrink-0">
                    {parsedThumbLink?.valid && parsedThumbLink.thumbnailPreviewUrl && !thumbPreviewFailed ? (
                      <img
                        src={parsedThumbLink.thumbnailPreviewUrl}
                        alt="Cover preview"
                        referrerPolicy="no-referrer"
                        onError={() => setThumbPreviewFailed(true)}
                        className="w-full h-full object-cover rounded-xl"
                      />
                    ) : (
                      <div className="space-y-1 text-[var(--text-secondary)]">
                        <Upload className="w-5 h-5 mx-auto opacity-60" />
                        <span className="text-[11px] block leading-tight">
                          {thumbPreviewFailed
                            ? 'Set cover image to Anyone with the link (Viewer)'
                            : 'Cover preview appears here'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Pricing, Preview Settings & Publication Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Access Type *
                  </label>
                  <select
                    value={formAccessType}
                    onChange={(e) => {
                      const next = e.target.value as EbookAccessType;
                      setFormAccessType(next);
                      if (next === 'free') {
                        setFormPrice('0');
                        setFormRegularPrice('0');
                        setFormDiscountedPrice('');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  >
                    <option value="free">Free</option>
                    <option value="paid">Paid</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Regular Price (BDT ৳)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    disabled={formAccessType === 'free'}
                    value={formAccessType === 'free' ? '0' : formRegularPrice}
                    onChange={(e) => {
                      setFormRegularPrice(e.target.value);
                      if (!formDiscountedPrice.trim()) {
                        setFormPrice(e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Discounted Price (Optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    disabled={formAccessType === 'free'}
                    placeholder="No discount"
                    value={formAccessType === 'free' ? '' : formDiscountedPrice}
                    onChange={(e) => setFormDiscountedPrice(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)] disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Total Pages (Auto-detected)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={formTotalPages}
                    onChange={(e) => setFormTotalPages(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                    Publication Status
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as EbookStatus)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  >
                    <option value="draft">Draft</option>
                    <option value="published">
                      Published {!effectiveThumbVerified || !effectivePdfVerified ? '(Pending Verification)' : ''}
                    </option>
                    {editingBook && <option value="archived">Archived</option>}
                  </select>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-xs font-semibold text-[var(--text-heading)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formPreviewEnabled}
                    onChange={(e) => setFormPreviewEnabled(e.target.checked)}
                    className="w-4 h-4 rounded accent-[var(--brand-primary)]"
                  />
                  Enable Sample Preview for non-enrolled students
                </label>
                {formPreviewEnabled && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-[var(--text-secondary)]">Preview Page Limit:</span>
                    <input
                      type="number"
                      min={1}
                      max={formTotalPages > 0 ? formTotalPages : 500}
                      value={formPreviewPages}
                      onChange={(e) => setFormPreviewPages(e.target.value)}
                      className="w-20 px-2.5 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  Cancel
                </button>
                {formStatus !== 'published' && (
                  <button
                    type="button"
                    disabled={isSaving || isValidatingDrive}
                    onClick={() => void executeSaveBook('published')}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    {(isSaving || isValidatingDrive) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Verify &amp; Publish
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSaving || isValidatingDrive}
                  className="px-5 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                >
                  {(isSaving || isValidatingDrive) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingBook ? 'Save Changes' : formStatus === 'published' ? 'Verify & Publish' : 'Save E-Book'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* F. Book Preview Modal (Authorized Backend PDF Stream) */}
      {previewBook && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-4xl h-[90vh] rounded-3xl glass-panel border border-[var(--border-color)] shadow-2xl flex flex-col overflow-hidden bg-[var(--surface-primary)]">
            <div className="px-5 py-3.5 border-b border-[var(--border-color)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="nx-h3 text-[var(--text-heading)] truncate">
                  {previewBook.title}
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)] truncate">
                  {previewBook.author} • {previewBook.classBatchName} • {previewBook.subjectName} •{' '}
                  {formatEbookPrice(previewBook.price, previewBook.accessType, previewBook.currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={closeBookPreview}
                className="p-2 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 grid grid-cols-1 md:grid-cols-[240px_1fr] overflow-hidden">
              <div className="p-4 border-b md:border-b-0 md:border-r border-[var(--border-color)] overflow-y-auto space-y-3 bg-[var(--surface-secondary)]/20">
                <div className="aspect-[3/4] rounded-2xl overflow-hidden bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-center">
                  {previewThumbBlobUrl ||
                  buildEbookDriveThumbnailUrl(previewBook.thumbnailDriveFileId, 600) ? (
                    <img
                      src={
                        previewThumbBlobUrl ||
                        buildEbookDriveThumbnailUrl(previewBook.thumbnailDriveFileId, 600)
                      }
                      alt={previewBook.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-6 h-6 text-[var(--text-secondary)]" />
                  )}
                </div>
                <div className="space-y-1.5 text-[11px] text-[var(--text-secondary)]">
                  <div className="flex justify-between">
                    <span>Status:</span>
                    <span className="font-bold capitalize text-[var(--text-heading)]">{previewBook.status}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Pages:</span>
                    <span className="font-bold text-[var(--text-heading)]">
                      {previewBook.totalPages > 0 ? previewBook.totalPages : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Preview:</span>
                    <span className="font-bold text-[var(--text-heading)]">
                      {previewBook.previewEnabled ? `First ${previewBook.previewPages} pages` : 'Disabled'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>File Size:</span>
                    <span className="font-bold text-[var(--text-heading)]">
                      {formatBytesReadable(previewBook.pdfFileSizeBytes)}
                    </span>
                  </div>
                </div>
                {previewBook.description && (
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed border-t border-[var(--border-color)] pt-2">
                    {previewBook.description}
                  </p>
                )}
              </div>

              <div className="relative bg-slate-900 flex flex-col items-center justify-center overflow-hidden">
                {isLoadingPdfPreview ? (
                  <div className="flex flex-col items-center gap-2 text-slate-300">
                    <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                    <span className="text-xs">Loading PDF preview...</span>
                  </div>
                ) : previewPdfBlobUrl ? (
                  <iframe
                    src={`${previewPdfBlobUrl}#toolbar=1&navpanes=0`}
                    title={`Preview: ${previewBook.title}`}
                    className="w-full h-full border-0 bg-white"
                  />
                ) : previewDriveEmbedUrl ? (
                  <div className="w-full h-full flex flex-col">
                    <div className="px-3 py-1.5 bg-slate-800 border-b border-slate-700 flex items-center justify-between gap-2 text-[11px] text-slate-200 shrink-0">
                      <span>Google Drive Preview Mode</span>
                      <a
                        href={previewDriveEmbedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-sky-400 hover:underline"
                      >
                        Open in Drive <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <iframe
                      src={previewDriveEmbedUrl}
                      title={`Preview: ${previewBook.title}`}
                      allow="autoplay"
                      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                      className="w-full flex-1 border-0 bg-slate-950"
                    />
                  </div>
                ) : pdfPreviewError ? (
                  <div className="p-6 max-w-md text-center space-y-2 text-slate-200">
                    <ShieldAlert className="w-7 h-7 text-amber-400 mx-auto" />
                    <p className="text-xs font-semibold">PDF Preview Unavailable</p>
                    <p className="text-[11px] text-slate-400">{pdfPreviewError}</p>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* G1. Archive Confirmation Modal */}
      {bookToArchive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl glass-panel border border-[var(--border-color)] bg-[var(--surface-primary)] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
              <div>
                <h3 className="nx-card-title text-[var(--text-heading)]">Archive E-Book?</h3>
                <p className="text-xs text-[var(--text-secondary)] truncate max-w-[260px]">
                  {bookToArchive.title}
                </p>
              </div>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Archiving removes this book from active publishing without deleting any student purchase history (<code className="font-mono text-[11px]">userBooks</code>) or reading progress.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBookToArchive(null)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isArchiving}
                onClick={() => void handleConfirmArchive()}
                className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isArchiving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Archive Book
              </button>
            </div>
          </div>
        </div>
      )}

      {/* G2. Safe Delete Confirmation Modal */}
      {bookToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl glass-panel border border-[var(--border-color)] bg-[var(--surface-primary)] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="nx-card-title text-[var(--text-heading)]">Delete E-Book?</h3>
                <p className="text-xs text-[var(--text-secondary)] truncate max-w-[260px]">
                  {bookToDelete.title}
                </p>
              </div>
            </div>

            {deletePurchaseConflict ? (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                <div className="font-bold">
                  {deletePurchaseConflict.count} student ownership record(s) found
                </div>
                <p>{deletePurchaseConflict.message}</p>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                This removes the catalog entry and stored PDF source reference. Student purchase history and reading progress records are never deleted.
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setBookToDelete(null);
                  setDeletePurchaseConflict(null);
                }}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              {deletePurchaseConflict && bookToDelete.status !== 'archived' && (
                <button
                  type="button"
                  onClick={() => {
                    const b = bookToDelete;
                    setBookToDelete(null);
                    setDeletePurchaseConflict(null);
                    setBookToArchive(b);
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold cursor-pointer"
                >
                  Archive Instead
                </button>
              )}
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete(Boolean(deletePurchaseConflict))}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {deletePurchaseConflict ? 'Delete Catalog Only' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
