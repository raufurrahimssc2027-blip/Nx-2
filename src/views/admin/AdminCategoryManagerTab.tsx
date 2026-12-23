import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import type {
  CategoryLibrary,
  CentralLibraryBundle,
  CourseCategory,
  CourseDivision,
} from '../../types';
import {
  CATEGORY_ACCENT_PRESETS,
  MAX_CATEGORY_DESCRIPTION_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_DIVISION_NAME_LENGTH,
  buildCentralLibraryId,
  buildMissingHomepageCategories,
  buildRemoveLegacyClass910Plan,
  generateStableDivisionId,
  getActiveDivisions,
  getCategoryDisplayName,
  getCoursesForCategory,
  getCoursesForDivision,
  getDeleteCategoryImpact,
  getDeleteDivisionImpact,
  getDivisionDisplayName,
  getUncategorizedCourses,
  isSafeCategoryThumbnailUrl,
  slugifyCategory,
  sortCategories,
  sortDivisions,
  validateCategoryInput,
  validateDivisionInput,
  type CategoryDeleteResolution,
  type DivisionDeleteResolution,
  type NormalizedCourseCategory,
} from '../../lib/categoryService';
import { getDirectImageUrl } from '../../lib/mediaUtils';
import {
  deleteCentralLibraryCascade,
  fetchAllCategoryLibrarySummaries,
  getLibraryDependenciesForCategory,
  getLibraryDependencyForDivision,
  type CentralLibraryDependencyInfo,
} from '../../lib/centralLibraryService';
import { CategoryLibraryDrawerModal } from '../../components/admin/CategoryLibraryDrawerModal';
import { LegacyToSsc27MigrationModal } from '../../components/admin/LegacyToSsc27MigrationModal';
import { LegacyLibraryExportModal } from '../../components/admin/LegacyLibraryExportModal';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  Code,
  Database,
  Edit2,
  Eye,
  EyeOff,
  FileJson,
  FlaskConical,
  FolderTree,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

interface AdminCategoryManagerTabProps {
  onOpenCourses?: () => void;
}

type StatusFilter = 'all' | 'active' | 'inactive';

type DeleteDialogState =
  | { kind: 'category'; category: NormalizedCourseCategory }
  | { kind: 'division'; category: NormalizedCourseCategory; division: CourseDivision };

const ICON_OPTIONS: ReadonlyArray<{
  name: string;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { name: 'BookOpen', label: 'Book', Icon: BookOpen },
  { name: 'GraduationCap', label: 'Academic', Icon: GraduationCap },
  { name: 'Layers', label: 'Batch', Icon: Layers },
  { name: 'FolderTree', label: 'Track', Icon: FolderTree },
  { name: 'FlaskConical', label: 'Science', Icon: FlaskConical },
  { name: 'Calculator', label: 'Math', Icon: Calculator },
  { name: 'Code', label: 'Tech', Icon: Code },
  { name: 'Award', label: 'Exam', Icon: Award },
];

function getCategoryIconComponent(iconName?: string): React.ComponentType<{ className?: string }> {
  const found = ICON_OPTIONS.find((item) => item.name === iconName);
  return found ? found.Icon : iconName === 'Sparkles' ? Sparkles : BookOpen;
}

interface CategoryFormState {
  name: string;
  nameBn: string;
  slug: string;
  slugTouched: boolean;
  thumbnail: string;
  description: string;
  descriptionBn: string;
  icon: string;
  color: string;
  sortOrder: number;
  isActive: boolean;
  hasDivisions: boolean;
}

interface DivisionDraftState {
  name: string;
  nameBn: string;
  sortOrder: string;
}

export const AdminCategoryManagerTab: React.FC<AdminCategoryManagerTabProps> = ({
  onOpenCourses,
}) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const {
    categories,
    courses,
    createCategory,
    updateCategory,
    deleteCategorySafely,
    deleteDivisionSafely,
    syncHomepageCategoriesToFirestore,
    removeLegacyClass910CategoryFromFirestore,
    showToast,
    invalidateCentralLibrary,
  } = useApp();

  const sortedCategories = useMemo(() => sortCategories(categories), [categories]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Record<string, boolean>>({});
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});
  const [busyCategoryId, setBusyCategoryId] = useState<string | null>(null);

  // Central Chapter Library state
  const [librarySummaries, setLibrarySummaries] = useState<Map<string, CategoryLibrary>>(
    () => new Map<string, CategoryLibrary>()
  );
  const [activeLibraryTarget, setActiveLibraryTarget] = useState<{
    category: CourseCategory;
    division: CourseDivision | null;
    initialTab?: 'tree' | 'import' | 'export' | 'history';
  } | null>(null);
  const [isLegacyExportOpen, setIsLegacyExportOpen] = useState(false);
  const [isSsc27MigrationOpen, setIsSsc27MigrationOpen] = useState(false);
  const [alsoDeleteLibraries, setAlsoDeleteLibraries] = useState(false);

  const refreshLibrarySummaries = useCallback(async () => {
    try {
      const map = await fetchAllCategoryLibrarySummaries();
      setLibrarySummaries(map);
    } catch {
      // Keep category management fully usable even if Firestore quota or rules block summary reads
    }
  }, []);

  useEffect(() => {
    void refreshLibrarySummaries();
  }, [refreshLibrarySummaries]);

  const handleLibraryChanged = useCallback(
    (libraryId: string, bundle: CentralLibraryBundle | null) => {
      setLibrarySummaries((prev) => {
        const next = new Map<string, CategoryLibrary>(prev);
        if (bundle?.library) {
          next.set(libraryId, bundle.library);
        } else {
          next.delete(libraryId);
        }
        return next;
      });
    },
    []
  );

  // Category Create/Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<NormalizedCourseCategory | null>(null);
  const [formState, setFormState] = useState<CategoryFormState>({
    name: '',
    nameBn: '',
    slug: '',
    slugTouched: false,
    thumbnail: '',
    description: '',
    descriptionBn: '',
    icon: 'BookOpen',
    color: CATEGORY_ACCENT_PRESETS[0].hex,
    sortOrder: 1,
    isActive: true,
    hasDivisions: false,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [isSavingCategory, setIsSavingCategory] = useState(false);

  // Per-category Add Division draft state
  const [divisionDrafts, setDivisionDrafts] = useState<Record<string, DivisionDraftState>>({});
  const [divisionErrors, setDivisionErrors] = useState<Record<string, string | null>>({});

  // Inline Edit Division state
  const [editingDivision, setEditingDivision] = useState<{
    categoryId: string;
    divisionId: string;
    name: string;
    nameBn: string;
    sortOrder: string;
    isActive: boolean;
  } | null>(null);

  // Safe Delete Confirmation Modal (shared for Category & Division)
  const [deleteDialog, setDeleteDialog] = useState<DeleteDialogState | null>(null);
  const [deleteMode, setDeleteMode] = useState<'reassign' | 'clear'>('reassign');
  const [reassignCategoryId, setReassignCategoryId] = useState<string>('');
  const [reassignDivisionId, setReassignDivisionId] = useState<string>('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // One-click Homepage Category sync & Legacy Class 9-10 cleanup
  const [isSyncingHomepage, setIsSyncingHomepage] = useState(false);
  const [dismissedHomepageBanner, setDismissedHomepageBanner] = useState(false);
  const [isLegacyCleanupModalOpen, setIsLegacyCleanupModalOpen] = useState(false);
  const [isCleaningLegacy, setIsCleaningLegacy] = useState(false);

  const courseCountsByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const cat of sortedCategories) {
      map.set(cat.id, getCoursesForCategory(courses, cat).length);
    }
    return map;
  }, [sortedCategories, courses]);

  const uncategorizedCourses = useMemo(
    () => getUncategorizedCourses(courses, sortedCategories),
    [courses, sortedCategories]
  );

  const missingHomepageCategories = useMemo(
    () => buildMissingHomepageCategories(sortedCategories),
    [sortedCategories]
  );

  const legacyClass910Plan = useMemo(
    () => buildRemoveLegacyClass910Plan(courses, sortedCategories),
    [courses, sortedCategories]
  );

  const summary = useMemo(() => {
    const activeCount = sortedCategories.filter((c) => c.isActive !== false).length;
    const withDivisionsCount = sortedCategories.filter((c) => c.hasDivisions).length;
    const linkedCoursesCount = courses.length - uncategorizedCourses.length;
    return {
      total: sortedCategories.length,
      active: activeCount,
      withDivisions: withDivisionsCount,
      linkedCourses: Math.max(0, linkedCoursesCount),
    };
  }, [sortedCategories, courses.length, uncategorizedCourses.length]);

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedCategories.filter((cat) => {
      if (statusFilter === 'active' && !cat.isActive) return false;
      if (statusFilter === 'inactive' && cat.isActive) return false;
      if (!q) return true;
      const inName =
        cat.name.toLowerCase().includes(q) ||
        cat.nameEn.toLowerCase().includes(q) ||
        cat.nameBn.toLowerCase().includes(q) ||
        cat.slug.toLowerCase().includes(q);
      if (inName) return true;
      return cat.divisions.some(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.nameBn || '').toLowerCase().includes(q) ||
          d.slug.toLowerCase().includes(q)
      );
    });
  }, [sortedCategories, searchQuery, statusFilter]);

  const openCreateModal = () => {
    const preset = CATEGORY_ACCENT_PRESETS[sortedCategories.length % CATEGORY_ACCENT_PRESETS.length];
    const maxOrder = sortedCategories.reduce((max, c) => Math.max(max, Number(c.sortOrder) || 0), 0);
    setEditingCategory(null);
    setFormState({
      name: '',
      nameBn: '',
      slug: '',
      slugTouched: false,
      thumbnail: '',
      description: '',
      descriptionBn: '',
      icon: 'BookOpen',
      color: preset.hex,
      sortOrder: maxOrder + 1,
      isActive: true,
      hasDivisions: false,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (cat: NormalizedCourseCategory) => {
    setEditingCategory(cat);
    setFormState({
      name: cat.name || cat.nameEn,
      nameBn: cat.nameBn && cat.nameBn !== cat.name ? cat.nameBn : '',
      slug: cat.slug,
      slugTouched: true,
      thumbnail: cat.thumbnail || cat.image || '',
      description: cat.description || '',
      descriptionBn: cat.descriptionBn || '',
      icon: cat.icon || 'BookOpen',
      color: cat.color || CATEGORY_ACCENT_PRESETS[0].hex,
      sortOrder: Number.isFinite(cat.sortOrder) ? cat.sortOrder : 0,
      isActive: cat.isActive !== false,
      hasDivisions: cat.hasDivisions === true,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const primaryName = formState.name.trim() || formState.nameBn.trim();
    const secondaryBn = formState.nameBn.trim() || primaryName;
    const validation = validateCategoryInput({
      name: primaryName,
      nameBn: secondaryBn,
      slug: formState.slug.trim() || undefined,
      thumbnail: formState.thumbnail.trim(),
      description: formState.description.trim(),
      descriptionBn: formState.descriptionBn.trim(),
      sortOrder: Number(formState.sortOrder),
      existingCategories: sortedCategories,
      editingCategoryId: editingCategory?.id || null,
    });

    if (!validation.ok) {
      setFormError(validation.error);
      return;
    }

    setIsSavingCategory(true);
    try {
      const payload: Partial<CourseCategory> = {
        name: primaryName,
        nameEn: primaryName,
        nameBn: secondaryBn,
        slug: validation.slug,
        thumbnail: formState.thumbnail.trim(),
        image: formState.thumbnail.trim(),
        description: formState.description.trim(),
        descriptionBn: formState.descriptionBn.trim(),
        icon: formState.icon,
        color: formState.color,
        sortOrder: Math.max(0, Math.floor(Number(formState.sortOrder) || 0)),
        displayOrder: Math.max(0, Math.floor(Number(formState.sortOrder) || 0)),
        isActive: formState.isActive,
        hasDivisions: formState.hasDivisions,
      };

      if (editingCategory) {
        if (!updateCategory) {
          setFormError('Category update action is unavailable.');
          return;
        }
        const ok = await updateCategory(editingCategory.id, {
          ...payload,
          divisions: editingCategory.divisions,
        });
        if (ok) {
          setFailedThumbs((prev) => {
            const next = { ...prev };
            delete next[editingCategory.id];
            return next;
          });
          setIsModalOpen(false);
        } else {
          setFormError(
            isBn ? 'ক্যাটাগরি সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।' : 'Could not update category. Please try again.'
          );
        }
      } else {
        if (!createCategory) {
          setFormError('Category creation action is unavailable.');
          return;
        }
        const created = await createCategory({
          ...payload,
          divisions: [], // Never auto-create default divisions
        });
        if (created) {
          setIsModalOpen(false);
          if (formState.hasDivisions) {
            setExpandedCategoryIds((prev) => ({ ...prev, [created.id]: true }));
          }
        } else {
          setFormError(
            isBn ? 'ক্যাটাগরি তৈরি করা যায়নি। আবার চেষ্টা করুন।' : 'Could not create category. Please try again.'
          );
        }
      }
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleToggleCategoryActive = async (cat: NormalizedCourseCategory) => {
    if (!updateCategory || busyCategoryId) return;
    setBusyCategoryId(cat.id);
    try {
      await updateCategory(cat.id, { isActive: !cat.isActive });
    } finally {
      setBusyCategoryId(null);
    }
  };

  const handleToggleHasDivisions = async (cat: NormalizedCourseCategory) => {
    if (!updateCategory || busyCategoryId) return;
    setBusyCategoryId(cat.id);
    try {
      await updateCategory(cat.id, { hasDivisions: !cat.hasDivisions });
    } finally {
      setBusyCategoryId(null);
    }
  };

  const getDraftForCategory = (cat: NormalizedCourseCategory): DivisionDraftState => {
    const existing = divisionDrafts[cat.id];
    if (existing) return existing;
    const nextOrder = cat.divisions.reduce((max, d) => Math.max(max, Number(d.sortOrder) || 0), 0) + 1;
    return { name: '', nameBn: '', sortOrder: String(nextOrder) };
  };

  const updateDraftForCategory = (cat: NormalizedCourseCategory, patch: Partial<DivisionDraftState>) => {
    const current = getDraftForCategory(cat);
    setDivisionDrafts((prev) => ({
      ...prev,
      [cat.id]: { ...current, ...patch },
    }));
    if (divisionErrors[cat.id]) {
      setDivisionErrors((prev) => ({ ...prev, [cat.id]: null }));
    }
  };

  const handleAddDivision = async (cat: NormalizedCourseCategory) => {
    if (!updateCategory || busyCategoryId) return;
    const draft = getDraftForCategory(cat);
    const primaryName = draft.name.trim() || draft.nameBn.trim();
    const secondaryBn = draft.nameBn.trim() || primaryName;
    const parsedOrder = draft.sortOrder.trim() === ''
      ? cat.divisions.reduce((max, d) => Math.max(max, Number(d.sortOrder) || 0), 0) + 1
      : Number(draft.sortOrder);

    const validation = validateDivisionInput({
      name: primaryName,
      nameBn: secondaryBn,
      sortOrder: parsedOrder,
      existingDivisions: cat.divisions,
    });

    if (!validation.ok) {
      setDivisionErrors((prev) => ({ ...prev, [cat.id]: validation.error }));
      return;
    }

    const newDivision: CourseDivision = {
      id: generateStableDivisionId(primaryName, cat.divisions.map((d) => d.id)),
      name: primaryName,
      nameEn: primaryName,
      nameBn: secondaryBn,
      slug: validation.slug,
      sortOrder: Math.max(0, Math.floor(parsedOrder)),
      isActive: true,
    };

    setBusyCategoryId(cat.id);
    try {
      const ok = await updateCategory(cat.id, {
        divisions: sortDivisions([...cat.divisions, newDivision]),
      });
      if (ok) {
        setDivisionDrafts((prev) => ({
          ...prev,
          [cat.id]: { name: '', nameBn: '', sortOrder: String(newDivision.sortOrder + 1) },
        }));
        setDivisionErrors((prev) => ({ ...prev, [cat.id]: null }));
      }
    } finally {
      setBusyCategoryId(null);
    }
  };

  const handleSaveDivisionEdit = async (cat: NormalizedCourseCategory) => {
    if (!editingDivision || editingDivision.categoryId !== cat.id || !updateCategory || busyCategoryId) return;
    const primaryName = editingDivision.name.trim() || editingDivision.nameBn.trim();
    const secondaryBn = editingDivision.nameBn.trim() || primaryName;
    const parsedOrder = Number(editingDivision.sortOrder || 0);

    const validation = validateDivisionInput({
      name: primaryName,
      nameBn: secondaryBn,
      sortOrder: parsedOrder,
      existingDivisions: cat.divisions,
      editingDivisionId: editingDivision.divisionId,
    });

    if (!validation.ok) {
      setDivisionErrors((prev) => ({ ...prev, [cat.id]: validation.error }));
      return;
    }

    const nextDivisions = sortDivisions(
      cat.divisions.map((div) =>
        div.id === editingDivision.divisionId
          ? {
              ...div,
              id: div.id, // Preserve stable division ID
              name: primaryName,
              nameEn: primaryName,
              nameBn: secondaryBn,
              slug: validation.slug,
              sortOrder: Math.max(0, Math.floor(parsedOrder)),
              isActive: editingDivision.isActive,
            }
          : div
      )
    );

    setBusyCategoryId(cat.id);
    try {
      const ok = await updateCategory(cat.id, { divisions: nextDivisions });
      if (ok) {
        setEditingDivision(null);
        setDivisionErrors((prev) => ({ ...prev, [cat.id]: null }));
      }
    } finally {
      setBusyCategoryId(null);
    }
  };

  const handleToggleDivisionActive = async (cat: NormalizedCourseCategory, division: CourseDivision) => {
    if (!updateCategory || busyCategoryId) return;
    const nextDivisions = cat.divisions.map((d) =>
      d.id === division.id ? { ...d, isActive: !d.isActive } : d
    );
    setBusyCategoryId(cat.id);
    try {
      await updateCategory(cat.id, { divisions: nextDivisions });
    } finally {
      setBusyCategoryId(null);
    }
  };

  const openDeleteCategoryDialog = (cat: NormalizedCourseCategory) => {
    const otherCategories = sortedCategories.filter((c) => c.id !== cat.id);
    setDeleteDialog({ kind: 'category', category: cat });
    setDeleteMode(otherCategories.length > 0 ? 'reassign' : 'clear');
    setReassignCategoryId(otherCategories[0]?.id || '');
    setReassignDivisionId('');
    setDeleteError(null);
    setAlsoDeleteLibraries(false);
  };

  const openDeleteDivisionDialog = (cat: NormalizedCourseCategory, division: CourseDivision) => {
    const otherDivisions = cat.divisions.filter((d) => d.id !== division.id);
    setDeleteDialog({ kind: 'division', category: cat, division });
    setDeleteMode(otherDivisions.length > 0 ? 'reassign' : 'clear');
    setReassignCategoryId(cat.id);
    setReassignDivisionId(otherDivisions[0]?.id || '');
    setDeleteError(null);
    setAlsoDeleteLibraries(false);
  };

  const deleteLibraryDeps = useMemo<CentralLibraryDependencyInfo[]>(() => {
    if (!deleteDialog) return [];
    if (deleteDialog.kind === 'category') {
      return getLibraryDependenciesForCategory(deleteDialog.category.id, librarySummaries);
    }
    const dep = getLibraryDependencyForDivision(
      deleteDialog.category.id,
      deleteDialog.division.id,
      librarySummaries
    );
    return dep ? [dep] : [];
  }, [deleteDialog, librarySummaries]);

  const deleteImpact = useMemo(() => {
    if (!deleteDialog) return { affectedCourses: [], requiresResolution: false };
    if (deleteDialog.kind === 'category') {
      return getDeleteCategoryImpact(courses, deleteDialog.category);
    }
    return getDeleteDivisionImpact(courses, deleteDialog.category, deleteDialog.division.id);
  }, [deleteDialog, courses]);

  const reassignTargetCategories = useMemo(() => {
    if (!deleteDialog || deleteDialog.kind !== 'category') return [];
    return sortedCategories.filter((c) => c.id !== deleteDialog.category.id);
  }, [deleteDialog, sortedCategories]);

  const reassignTargetCategory = useMemo(() => {
    if (!deleteDialog || deleteDialog.kind !== 'category') return null;
    return reassignTargetCategories.find((c) => c.id === reassignCategoryId) || null;
  }, [deleteDialog, reassignTargetCategories, reassignCategoryId]);

  const reassignTargetDivisions = useMemo(() => {
    if (!deleteDialog) return [];
    if (deleteDialog.kind === 'category') {
      return reassignTargetCategory ? getActiveDivisions(reassignTargetCategory) : [];
    }
    return deleteDialog.category.divisions.filter((d) => d.id !== deleteDialog.division.id);
  }, [deleteDialog, reassignTargetCategory]);

  const canConfirmDelete = useMemo(() => {
    if (!deleteDialog || isDeleting) return false;
    if (!deleteImpact.requiresResolution) return true;
    if (deleteMode === 'clear') return true;
    if (deleteDialog.kind === 'category') {
      return Boolean(reassignCategoryId && reassignCategoryId !== deleteDialog.category.id);
    }
    return Boolean(reassignDivisionId && reassignDivisionId !== deleteDialog.division.id);
  }, [deleteDialog, isDeleting, deleteImpact.requiresResolution, deleteMode, reassignCategoryId, reassignDivisionId]);

  const handleConfirmDelete = async () => {
    if (!deleteDialog || !canConfirmDelete) return;
    setDeleteError(null);
    setIsDeleting(true);

    try {
      if (deleteDialog.kind === 'category') {
        if (!deleteCategorySafely) {
          setDeleteError('Safe delete handler is unavailable.');
          return;
        }
        const resolution: CategoryDeleteResolution | null = deleteImpact.requiresResolution
          ? deleteMode === 'reassign'
            ? {
                mode: 'reassign',
                targetCategoryId: reassignCategoryId,
                targetDivisionId: reassignDivisionId || null,
              }
            : { mode: 'clear' }
          : null;

        const res = await deleteCategorySafely(deleteDialog.category.id, resolution);
        if (res.ok) {
          if (alsoDeleteLibraries && deleteLibraryDeps.length > 0) {
            const deletedIds: string[] = [];
            try {
              for (const dep of deleteLibraryDeps) {
                await deleteCentralLibraryCascade(dep.libraryId);
                invalidateCentralLibrary?.(dep.libraryId);
                deletedIds.push(dep.libraryId);
              }
            } catch {
              showToast?.(
                isBn
                  ? 'ক্যাটাগরি মুছে গেছে, তবে সংশ্লিষ্ট কেন্দ্রীয় লাইব্রেরি পুরোপুরি মুছা যায়নি।'
                  : 'Category deleted, but associated central library could not be fully removed.',
                'warning'
              );
            }
            if (deletedIds.length > 0) {
              setLibrarySummaries((prev) => {
                const next = new Map<string, CategoryLibrary>(prev);
                deletedIds.forEach((id) => next.delete(id));
                return next;
              });
            }
          }
          setDeleteDialog(null);
        } else {
          setDeleteError(res.error || 'Could not delete category.');
        }
      } else {
        if (!deleteDivisionSafely) {
          setDeleteError('Safe division delete handler is unavailable.');
          return;
        }
        const resolution: DivisionDeleteResolution | null = deleteImpact.requiresResolution
          ? deleteMode === 'reassign'
            ? { mode: 'reassign', targetDivisionId: reassignDivisionId }
            : { mode: 'clear' }
          : null;

        const res = await deleteDivisionSafely(
          deleteDialog.category.id,
          deleteDialog.division.id,
          resolution
        );
        if (res.ok) {
          if (alsoDeleteLibraries && deleteLibraryDeps.length > 0) {
            const deletedIds: string[] = [];
            try {
              for (const dep of deleteLibraryDeps) {
                await deleteCentralLibraryCascade(dep.libraryId);
                invalidateCentralLibrary?.(dep.libraryId);
                deletedIds.push(dep.libraryId);
              }
            } catch {
              showToast?.(
                isBn
                  ? 'বিভাগ মুছে গেছে, তবে সংশ্লিষ্ট কেন্দ্রীয় লাইব্রেরি পুরোপুরি মুছা যায়নি।'
                  : 'Division deleted, but associated central library could not be fully removed.',
                'warning'
              );
            }
            if (deletedIds.length > 0) {
              setLibrarySummaries((prev) => {
                const next = new Map<string, CategoryLibrary>(prev);
                deletedIds.forEach((id) => next.delete(id));
                return next;
              });
            }
          }
          setDeleteDialog(null);
        } else {
          setDeleteError(res.error || 'Could not delete division.');
        }
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSyncHomepageCategories = async () => {
    if (!syncHomepageCategoriesToFirestore || isSyncingHomepage) return;
    setIsSyncingHomepage(true);
    try {
      await syncHomepageCategoriesToFirestore();
    } finally {
      setIsSyncingHomepage(false);
    }
  };

  const handleConfirmLegacyCleanup = async () => {
    if (!removeLegacyClass910CategoryFromFirestore || isCleaningLegacy) return;
    setIsCleaningLegacy(true);
    try {
      const res = await removeLegacyClass910CategoryFromFirestore();
      if (res.ok) {
        setIsLegacyCleanupModalOpen(false);
      }
    } finally {
      setIsCleaningLegacy(false);
    }
  };

  const modalPreviewUrl = useMemo(() => {
    const trimmed = formState.thumbnail.trim();
    if (!trimmed || !isSafeCategoryThumbnailUrl(trimmed)) return '';
    return getDirectImageUrl(trimmed, '', 240);
  }, [formState.thumbnail]);

  return (
    <div id="admin-category-manager" className="space-y-5">
      {/* Header & Summary */}
      <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="nx-h2 text-[var(--text-heading)] flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 flex items-center justify-center shrink-0">
                <FolderTree className="w-4.5 h-4.5" />
              </span>
              <span>{isBn ? 'ক্যাটাগরি ম্যানেজমেন্ট' : 'Category Management'}</span>
            </h2>
            <p className="text-xs text-[var(--text-secondary)] max-w-2xl">
              {isBn
                ? 'এখানে তৈরি ও সক্রিয় করা প্রতিটি ক্যাটাগরি স্বয়ংক্রিয়ভাবে হোমপেজের কার্ড হিসেবে প্রদর্শিত হয়। প্রয়োজন অনুযায়ী প্রতিটি ক্যাটাগরির অধীনে আলাদা বিভাগ (Division) যুক্ত বা নিয়ন্ত্রণ করুন।'
                : 'Active categories automatically generate the Home Page category cards. Create any category and optionally enable dynamic divisions per category.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              id="btn-open-legacy-backup-export"
              type="button"
              onClick={() => setIsLegacyExportOpen(true)}
              className="px-3 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/70 hover:bg-[var(--surface-secondary)] text-[var(--text-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <FileJson className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{isBn ? 'ব্যাকআপ JSON' : 'Backup JSON'}</span>
            </button>
            <button
              id="btn-open-ssc27-migration"
              type="button"
              onClick={() => setIsSsc27MigrationOpen(true)}
              className="px-3 py-2.5 rounded-xl border border-[var(--brand-primary)]/35 bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:opacity-90 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-opacity"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isBn ? 'SSC 27 Science মাইগ্রেট' : 'Migrate → SSC 27 Science'}</span>
            </button>
            <button
              id="btn-add-category"
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-xs active:scale-[0.98] transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>{isBn ? 'নতুন ক্যাটাগরি যোগ করুন' : 'Add Category'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[var(--border-color)]">
          <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
            <p className="text-[11px] text-[var(--text-secondary)] font-medium">
              {isBn ? 'মোট ক্যাটাগরি' : 'Total Categories'}
            </p>
            <p className="text-xl font-bold font-inter tabular-nums text-[var(--text-heading)] mt-0.5">
              {summary.total}
            </p>
          </div>
          <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
            <p className="text-[11px] text-[var(--text-secondary)] font-medium">
              {isBn ? 'হোমপেজে সক্রিয়' : 'Active on Home'}
            </p>
            <p className="text-xl font-bold font-inter tabular-nums text-[var(--brand-primary)] mt-0.5">
              {summary.active}
            </p>
          </div>
          <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
            <p className="text-[11px] text-[var(--text-secondary)] font-medium">
              {isBn ? 'বিভাগ চালু আছে' : 'With Divisions'}
            </p>
            <p className="text-xl font-bold font-inter tabular-nums text-[var(--text-heading)] mt-0.5">
              {summary.withDivisions}
            </p>
          </div>
          <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
            <p className="text-[11px] text-[var(--text-secondary)] font-medium">
              {isBn ? 'যুক্ত কোর্স' : 'Linked Courses'}
            </p>
            <p className="text-xl font-bold font-inter tabular-nums text-[var(--text-heading)] mt-0.5">
              {summary.linkedCourses}
            </p>
          </div>
        </div>
      </div>

      {/* Import missing homepage categories */}
      {!dismissedHomepageBanner && missingHomepageCategories.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 text-xs">
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-[var(--text-heading)]">
              {isBn
                ? `হোমপেজের ${missingHomepageCategories.length}টি ক্যাটাগরি এখনো যুক্ত নেই`
                : `${missingHomepageCategories.length} homepage ${missingHomepageCategories.length === 1 ? 'category is' : 'categories are'} not added yet`}
            </p>
            <p className="text-[11px] text-[var(--text-secondary)] truncate">
              {missingHomepageCategories
                .map((c) => getCategoryDisplayName(c, language))
                .join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
            <button
              id="btn-sync-homepage-categories"
              type="button"
              disabled={isSyncingHomepage}
              onClick={() => void handleSyncHomepageCategories()}
              className="px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSyncingHomepage && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isBn ? 'হোমপেজ ক্যাটাগরি যোগ করুন' : 'Add Homepage Categories'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDismissedHomepageBanner(true)}
              aria-label={isBn ? 'বন্ধ করুন' : 'Dismiss'}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-primary)]/60 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Legacy Class 9-10 / নবম-দশম cleanup notice */}
      {(legacyClass910Plan.legacyCategories.length > 0 ||
        legacyClass910Plan.affectedCourses.length > 0) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs">
          <div className="flex items-start sm:items-center gap-2.5 text-rose-800 dark:text-rose-200 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              {isBn
                ? `পুরোনো 'নবম-দশম' ক্যাটাগরি পাওয়া গেছে (${legacyClass910Plan.affectedCourses.length}টি কোর্স${legacyClass910Plan.legacyCategories.length > 0 ? `, ${legacyClass910Plan.legacyCategories.length}টি ক্যাটাগরি` : ''})। কোর্স অক্ষত রেখে এটি সরিয়ে ফেলুন।`
                : `Legacy 'Class 9-10 / নবম-দশম' category found (${legacyClass910Plan.affectedCourses.length} course${legacyClass910Plan.affectedCourses.length === 1 ? '' : 's'}${legacyClass910Plan.legacyCategories.length > 0 ? `, ${legacyClass910Plan.legacyCategories.length} categor${legacyClass910Plan.legacyCategories.length === 1 ? 'y' : 'ies'}` : ''}). Remove it safely without deleting courses.`}
            </span>
          </div>
          <button
            id="btn-open-remove-legacy-910"
            type="button"
            onClick={() => setIsLegacyCleanupModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{isBn ? 'নবম-দশম সরান' : 'Remove Class 9-10'}</span>
          </button>
        </div>
      )}

      {/* Uncategorized legacy courses notice */}
      {uncategorizedCourses.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs">
          <div className="flex items-start sm:items-center gap-2.5 text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              {isBn
                ? `${uncategorizedCourses.length}টি কোর্স এখনো কোনো সক্রিয় ক্যাটাগরির সাথে যুক্ত নয়। কোর্স এডিট করে ক্যাটাগরি নির্বাচন করুন।`
                : `${uncategorizedCourses.length} course${uncategorizedCourses.length === 1 ? ' is' : 's are'} not linked to a category yet. Existing course data is preserved; edit those courses to assign a category.`}
            </span>
          </div>
          {onOpenCourses && (
            <button
              type="button"
              onClick={onOpenCourses}
              className="text-xs font-semibold text-amber-800 dark:text-amber-200 underline underline-offset-2 hover:opacity-80 shrink-0 self-start sm:self-auto cursor-pointer"
            >
              {isBn ? 'কোর্স দেখুন' : 'Open Courses'}
            </button>
          )}
        </div>
      )}

      {/* Search & Status Filter */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="input-search-categories"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isBn ? 'ক্যাটাগরি বা বিভাগ খুঁজুন...' : 'Search categories or divisions...'}
            className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="inline-flex p-1 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] self-start sm:self-auto">
          {(['all', 'active', 'inactive'] as StatusFilter[]).map((key) => {
            const active = statusFilter === key;
            const label =
              key === 'all'
                ? isBn ? 'সব' : 'All'
                : key === 'active'
                  ? isBn ? 'সক্রিয়' : 'Active'
                  : isBn ? 'লুকানো' : 'Hidden';
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Category List */}
      {filteredCategories.length === 0 ? (
        <div className="bg-[var(--surface-primary)] border border-dashed border-[var(--border-color)] rounded-3xl py-12 px-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-muted)] flex items-center justify-center mx-auto">
            <FolderTree className="w-6 h-6 opacity-70" />
          </div>
          <div className="space-y-1">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              {sortedCategories.length === 0
                ? isBn ? 'এখনো কোনো ক্যাটাগরি তৈরি করা হয়নি' : 'No categories yet'
                : isBn ? 'কোনো ক্যাটাগরি পাওয়া যায়নি' : 'No matching categories'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
              {sortedCategories.length === 0
                ? isBn
                  ? 'আপনার প্রথম ক্যাটাগরি যোগ করুন—এটি সাথে সাথে হোমপেজে এবং কোর্স ফর্মে যুক্ত হয়ে যাবে।'
                  : 'Create your first category to display it automatically on the Home Page and inside Course Adding.'
                : isBn
                  ? 'অন্য নাম লিখে খুঁজুন অথবা ফিল্টার পরিবর্তন করুন।'
                  : 'Try another search term or switch the status filter.'}
            </p>
          </div>
          {sortedCategories.length === 0 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-1 px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isBn ? 'প্রথম ক্যাটাগরি তৈরি করুন' : 'Create First Category'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredCategories.map((cat) => {
            const isExpanded = Boolean(expandedCategoryIds[cat.id]);
            const isBusy = busyCategoryId === cat.id;
            const courseCount = courseCountsByCategory.get(cat.id) || 0;
            const activeDivCount = getActiveDivisions(cat).length;
            const totalDivCount = cat.divisions.length;
            const IconComp = getCategoryIconComponent(cat.icon);
            const accentHex = cat.color || '#3b82f6';
            const thumbSrc =
              (cat.thumbnail || cat.image) && !failedThumbs[cat.id]
                ? getDirectImageUrl(cat.thumbnail || cat.image, '', 160)
                : '';
            const primaryDisplay = getCategoryDisplayName(cat, language);
            const secondaryDisplay = isBn
              ? (cat.nameEn && cat.nameEn !== primaryDisplay ? cat.nameEn : '')
              : (cat.nameBn && cat.nameBn !== primaryDisplay ? cat.nameBn : '');
            const draft = getDraftForCategory(cat);
            const divError = divisionErrors[cat.id];
            const catLibId = !cat.hasDivisions ? buildCentralLibraryId(cat.id, null) : null;
            const catLib = catLibId ? librarySummaries.get(catLibId) : undefined;

            return (
              <div
                key={cat.id}
                id={`category-row-${cat.id}`}
                className={`bg-[var(--surface-primary)] border rounded-2xl transition-colors overflow-hidden ${
                  isExpanded
                    ? 'border-[var(--brand-primary)]/45 shadow-sm'
                    : 'border-[var(--border-color)] hover:border-[var(--border-glass)]'
                } ${!cat.isActive ? 'opacity-80' : ''}`}
              >
                {/* Main Row */}
                <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                  <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                    <div
                      className="w-11 h-11 rounded-xl shrink-0 overflow-hidden flex items-center justify-center border"
                      style={{
                        backgroundColor: `${accentHex}1A`,
                        borderColor: `${accentHex}38`,
                        color: accentHex,
                      }}
                    >
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt={primaryDisplay}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedThumbs((prev) => ({ ...prev, [cat.id]: true }))
                          }
                        />
                      ) : (
                        <IconComp className="w-5 h-5" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="nx-card-title text-[var(--text-heading)] truncate">
                          {primaryDisplay}
                        </h3>
                        {secondaryDisplay && (
                          <span className="text-xs text-[var(--text-secondary)] truncate">
                            {secondaryDisplay}
                          </span>
                        )}
                        {!cat.isActive && (
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-muted)] border border-[var(--border-color)]">
                            {isBn ? 'লুকানো' : 'Hidden'}
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-[var(--text-secondary)] flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                        <span className="font-mono text-[var(--text-muted)]">/{cat.slug}</span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="font-inter tabular-nums">
                          {isBn ? `ক্রম #${cat.sortOrder}` : `Order #${cat.sortOrder}`}
                        </span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="font-inter tabular-nums">
                          {isBn
                            ? `${courseCount}টি কোর্স`
                            : `${courseCount} ${courseCount === 1 ? 'course' : 'courses'}`}
                        </span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span>
                          {cat.hasDivisions
                            ? isBn
                              ? `বিভাগ চালু (${activeDivCount}/${totalDivCount})`
                              : `Divisions on (${totalDivCount})`
                            : isBn
                              ? 'বিভাগ নেই'
                              : 'No divisions'}
                        </span>
                        {!cat.hasDivisions && catLib && (
                          <>
                            <span className="text-[var(--text-muted)]">·</span>
                            <span className="font-inter tabular-nums text-[var(--brand-primary)] font-medium">
                              {catLib.subjectCount} {isBn ? 'বিষয়' : 'sub'} · {catLib.chapterCount}{' '}
                              {isBn ? 'অধ্যায়' : 'ch'}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center flex-wrap gap-1.5 shrink-0 self-end sm:self-center">
                    {!cat.hasDivisions && (
                      <button
                        type="button"
                        id={`btn-open-category-library-${cat.id}`}
                        onClick={() =>
                          setActiveLibraryTarget({ category: cat, division: null, initialTab: 'tree' })
                        }
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:opacity-90 inline-flex items-center gap-1.5 transition-opacity cursor-pointer"
                      >
                        <Database className="w-3.5 h-3.5" />
                        <span>{isBn ? 'লাইব্রেরি' : 'Open Library'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      id={`btn-toggle-divisions-panel-${cat.id}`}
                      onClick={() =>
                        setExpandedCategoryIds((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isExpanded
                          ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border-[var(--brand-primary)]/30'
                          : 'bg-[var(--surface-secondary)]/70 text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{isBn ? 'বিভাগসমূহ' : 'Divisions'}</span>
                      {cat.hasDivisions && (
                        <span className="font-inter tabular-nums text-[11px] opacity-85">
                          ({totalDivCount})
                        </span>
                      )}
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleCategoryActive(cat)}
                      title={
                        cat.isActive
                          ? isBn ? 'হোমপেজ থেকে লুকান' : 'Hide from Home Page'
                          : isBn ? 'হোমপেজে প্রদর্শন করুন' : 'Show on Home Page'
                      }
                      className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {cat.isActive ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      id={`btn-edit-category-${cat.id}`}
                      disabled={isBusy}
                      onClick={() => openEditModal(cat)}
                      title={isBn ? 'সম্পাদনা করুন' : 'Edit category'}
                      className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:border-[var(--brand-primary)]/40 hover:bg-[var(--brand-soft)] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      id={`btn-delete-category-${cat.id}`}
                      disabled={isBusy}
                      onClick={() => openDeleteCategoryDialog(cat)}
                      title={isBn ? 'মুছে ফেলুন' : 'Delete category'}
                      className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-rose-500 hover:border-rose-500/40 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Expandable Division Management Drawer */}
                {isExpanded && (
                  <div className="px-4 pb-4 pt-3 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/35 space-y-3.5 animate-fade-in">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div>
                        <h4 className="text-xs font-bold text-[var(--text-heading)]">
                          {isBn ? 'বিভাগ (Division) নিয়ন্ত্রণ' : 'Division Settings'}
                        </h4>
                        <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          {cat.hasDivisions
                            ? isBn
                              ? 'এই ক্যাটাগরিতে কোর্স যোগ করার সময় নিচের সক্রিয় বিভাগগুলো দেখানো হবে। কোনো ডিফল্ট বিভাগ স্বয়ংক্রিয়ভাবে তৈরি হয় না।'
                              : 'Active divisions listed below appear conditionally when assigning a course to this category. No default divisions are created automatically.'
                            : isBn
                              ? 'বিভাগ বন্ধ রয়েছে। এই ক্যাটাগরির কোর্সগুলো কোনো বিভাগ ছাড়াই সরাসরি প্রদর্শিত হবে।'
                              : 'Divisions are disabled. Courses here are saved without a division and appear directly under the category.'}
                        </p>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={cat.hasDivisions}
                        disabled={isBusy}
                        id={`switch-has-divisions-${cat.id}`}
                        onClick={() => handleToggleHasDivisions(cat)}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors shrink-0 self-start sm:self-center cursor-pointer disabled:opacity-60 ${
                          cat.hasDivisions
                            ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                            : 'bg-[var(--surface-primary)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>
                          {cat.hasDivisions
                            ? isBn ? 'বিভাগ চালু' : 'Divisions Enabled'
                            : isBn ? 'বিভাগ চালু করুন' : 'Enable Divisions'}
                        </span>
                      </button>
                    </div>

                    {!cat.hasDivisions && cat.divisions.length > 0 && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                        {isBn
                          ? `আগে যুক্ত করা ${cat.divisions.length}টি বিভাগ নিরাপদে সংরক্ষিত আছে। পুনরায় চালু করলে সেগুলো আবার দেখা যাবে।`
                          : `${cat.divisions.length} previously added division${cat.divisions.length === 1 ? ' is' : 's are'} preserved while disabled. Re-enable divisions to manage them or show them on courses.`}
                      </p>
                    )}

                    {cat.hasDivisions && (
                      <div className="space-y-3">
                        {divError && (
                          <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-300">
                            {divError}
                          </div>
                        )}

                        {cat.divisions.length === 0 ? (
                          <div className="px-3.5 py-4 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--surface-primary)]/60 text-xs text-[var(--text-secondary)] text-center">
                            {isBn
                              ? 'এখনো কোনো বিভাগ যুক্ত করা হয়নি। নিচে থেকে প্রথম বিভাগ যোগ করুন।'
                              : 'No divisions added yet. Add your first division below.'}
                          </div>
                        ) : (
                          <div className="divide-y divide-[var(--border-color)] rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] overflow-hidden">
                            {sortDivisions(cat.divisions).map((div) => {
                              const isEditingThis =
                                editingDivision?.categoryId === cat.id &&
                                editingDivision?.divisionId === div.id;
                              const divCourseCount = getCoursesForDivision(courses, cat, div.id).length;

                              if (isEditingThis && editingDivision) {
                                return (
                                  <div key={div.id} className="p-3 space-y-2.5 bg-[var(--brand-soft)]/35">
                                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                      <input
                                        type="text"
                                        maxLength={MAX_DIVISION_NAME_LENGTH}
                                        value={editingDivision.name}
                                        onChange={(e) =>
                                          setEditingDivision({ ...editingDivision, name: e.target.value })
                                        }
                                        placeholder={isBn ? 'বিভাগের নাম (ইংরেজি)' : 'Division name'}
                                        className="sm:col-span-5 px-3 py-1.5 rounded-lg text-xs bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                                      />
                                      <input
                                        type="text"
                                        maxLength={MAX_DIVISION_NAME_LENGTH}
                                        value={editingDivision.nameBn}
                                        onChange={(e) =>
                                          setEditingDivision({ ...editingDivision, nameBn: e.target.value })
                                        }
                                        placeholder={isBn ? 'বাংলা নাম (ঐচ্ছিক)' : 'Bengali name (optional)'}
                                        className="sm:col-span-4 px-3 py-1.5 rounded-lg text-xs bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                                      />
                                      <input
                                        type="number"
                                        min={0}
                                        value={editingDivision.sortOrder}
                                        onChange={(e) =>
                                          setEditingDivision({ ...editingDivision, sortOrder: e.target.value })
                                        }
                                        placeholder={isBn ? 'ক্রম' : 'Order'}
                                        className="sm:col-span-3 px-3 py-1.5 rounded-lg text-xs bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] font-inter tabular-nums focus:outline-none focus:border-[var(--brand-primary)]"
                                      />
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                                        <input
                                          type="checkbox"
                                          checked={editingDivision.isActive}
                                          onChange={(e) =>
                                            setEditingDivision({
                                              ...editingDivision,
                                              isActive: e.target.checked,
                                            })
                                          }
                                          className="w-3.5 h-3.5 rounded accent-[var(--brand-primary)] cursor-pointer"
                                        />
                                        <span>{isBn ? 'সক্রিয়' : 'Active'}</span>
                                      </label>
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingDivision(null);
                                            setDivisionErrors((prev) => ({ ...prev, [cat.id]: null }));
                                          }}
                                          className="px-2.5 py-1 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                                        >
                                          {isBn ? 'বাতিল' : 'Cancel'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleSaveDivisionEdit(cat)}
                                          className="px-3 py-1 rounded-lg text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                          <span>{isBn ? 'সংরক্ষণ' : 'Save'}</span>
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              }

                              const divDisplay = getDivisionDisplayName(div, language);
                              const divSecondary = isBn
                                ? (div.nameEn && div.nameEn !== divDisplay ? div.nameEn : '')
                                : (div.nameBn && div.nameBn !== divDisplay ? div.nameBn : '');
                              const divLibId = buildCentralLibraryId(cat.id, div.id);
                              const divLib = divLibId ? librarySummaries.get(divLibId) : undefined;

                              return (
                                <div
                                  key={div.id}
                                  id={`division-row-${div.id}`}
                                  className={`px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 ${
                                    !div.isActive ? 'opacity-65' : ''
                                  }`}
                                >
                                  <div className="min-w-0 flex items-center gap-2.5">
                                    <span className="text-[11px] font-inter tabular-nums text-[var(--text-muted)] w-6 shrink-0">
                                      #{div.sortOrder}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-xs font-semibold text-[var(--text-heading)] truncate">
                                          {divDisplay}
                                        </span>
                                        {divSecondary && (
                                          <span className="text-[11px] text-[var(--text-secondary)] truncate">
                                            {divSecondary}
                                          </span>
                                        )}
                                        {!div.isActive && (
                                          <span className="text-[11px] text-[var(--text-muted)]">
                                            ({isBn ? 'লুকানো' : 'Hidden'})
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-[var(--text-muted)]">
                                        <span className="font-mono">{div.slug}</span>
                                        {' · '}
                                        <span className="font-inter tabular-nums">
                                          {isBn
                                            ? `${divCourseCount}টি কোর্স`
                                            : `${divCourseCount} ${divCourseCount === 1 ? 'course' : 'courses'}`}
                                        </span>
                                        {divLib && (
                                          <>
                                            {' · '}
                                            <span className="font-inter tabular-nums text-[var(--brand-primary)] font-medium">
                                              {divLib.subjectCount} {isBn ? 'বিষয়' : 'sub'} ·{' '}
                                              {divLib.chapterCount} {isBn ? 'অধ্যায়' : 'ch'}
                                            </span>
                                          </>
                                        )}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      id={`btn-open-division-library-${div.id}`}
                                      onClick={() =>
                                        setActiveLibraryTarget({
                                          category: cat,
                                          division: div,
                                          initialTab: 'tree',
                                        })
                                      }
                                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer mr-0.5"
                                    >
                                      <Database className="w-3 h-3" />
                                      <span>{isBn ? 'লাইব্রেরি' : 'Library'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleToggleDivisionActive(cat, div)}
                                      title={div.isActive ? 'Hide division' : 'Show division'}
                                      className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
                                    >
                                      {div.isActive ? (
                                        <Eye className="w-3.5 h-3.5" />
                                      ) : (
                                        <EyeOff className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setEditingDivision({
                                          categoryId: cat.id,
                                          divisionId: div.id,
                                          name: div.name || div.nameEn || '',
                                          nameBn: div.nameBn && div.nameBn !== div.name ? div.nameBn : '',
                                          sortOrder: String(div.sortOrder),
                                          isActive: div.isActive !== false,
                                        });
                                        setDivisionErrors((prev) => ({ ...prev, [cat.id]: null }));
                                      }}
                                      title={isBn ? 'সম্পাদনা' : 'Edit division'}
                                      className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer disabled:opacity-50"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => openDeleteDivisionDialog(cat, div)}
                                      title={isBn ? 'মুছুন' : 'Delete division'}
                                      className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Inline Add Division Form */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            maxLength={MAX_DIVISION_NAME_LENGTH}
                            value={draft.name}
                            onChange={(e) => updateDraftForCategory(cat, { name: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleAddDivision(cat);
                              }
                            }}
                            placeholder={isBn ? 'নতুন বিভাগের নাম (যেমন: Science)' : 'New division name (e.g. Science)'}
                            className="sm:col-span-5 px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)]"
                          />
                          <input
                            type="text"
                            maxLength={MAX_DIVISION_NAME_LENGTH}
                            value={draft.nameBn}
                            onChange={(e) => updateDraftForCategory(cat, { nameBn: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleAddDivision(cat);
                              }
                            }}
                            placeholder={isBn ? 'বাংলা নাম (ঐচ্ছিক)' : 'Bengali label (optional)'}
                            className="sm:col-span-4 px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)]"
                          />
                          <input
                            type="number"
                            min={0}
                            value={draft.sortOrder}
                            onChange={(e) => updateDraftForCategory(cat, { sortOrder: e.target.value })}
                            placeholder={isBn ? 'ক্রম' : 'Order'}
                            className="sm:col-span-1 px-2.5 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-inter tabular-nums text-center focus:outline-none focus:border-[var(--brand-primary)]"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            id={`btn-add-division-${cat.id}`}
                            onClick={() => void handleAddDivision(cat)}
                            className="sm:col-span-2 px-3 py-2 rounded-xl text-xs font-semibold btn-nexora-primary inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Plus className="w-3.5 h-3.5" />
                            )}
                            <span>{isBn ? 'যোগ করুন' : 'Add'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Category Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden text-left">
            <div className="flex items-center justify-between pb-3.5 border-b border-[var(--border-color)] shrink-0">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {editingCategory
                    ? isBn ? 'ক্যাটাগরি সম্পাদনা করুন' : 'Edit Category'
                    : isBn ? 'নতুন ক্যাটাগরি যোগ করুন' : 'Add New Category'}
                </h3>
                {editingCategory && (
                  <p className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">
                    ID: {editingCategory.id}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCategory} className="overflow-y-auto pt-4 space-y-4 pr-1">
              {formError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-300">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {isBn ? 'ক্যাটাগরির নাম *' : 'Category Name *'}
                  </label>
                  <input
                    id="input-category-name"
                    type="text"
                    required
                    maxLength={MAX_CATEGORY_NAME_LENGTH}
                    value={formState.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormState((prev) => ({
                        ...prev,
                        name: val,
                        slug: prev.slugTouched ? prev.slug : slugifyCategory(val, 'cat'),
                      }));
                    }}
                    placeholder={isBn ? 'যেমন: SSC 2027' : 'Enter category name'}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {isBn ? 'বাংলা নাম (ঐচ্ছিক)' : 'Bengali Label (Optional)'}
                  </label>
                  <input
                    id="input-category-name-bn"
                    type="text"
                    maxLength={MAX_CATEGORY_NAME_LENGTH}
                    value={formState.nameBn}
                    onChange={(e) => setFormState((prev) => ({ ...prev, nameBn: e.target.value }))}
                    placeholder={isBn ? 'যেমন: এসএসসি ২০২৭' : 'Optional Bengali display label'}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {isBn ? 'স্লাগ (Slug)' : 'Slug'}
                  </label>
                  <input
                    id="input-category-slug"
                    type="text"
                    maxLength={80}
                    value={formState.slug}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        slug: e.target.value,
                        slugTouched: true,
                      }))
                    }
                    placeholder="auto_generated_slug"
                    className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                  {editingCategory && (
                    <p className="text-[11px] text-[var(--text-muted)] mt-1">
                      {isBn
                        ? 'নাম পরিবর্তন করলেও স্থায়ী ID অপরিবর্তিত থাকবে এবং যুক্ত কোর্সগুলোতে নাম আপডেট হয়ে যাবে।'
                        : 'The stable ID stays unchanged; linked courses keep their connection and show the updated name.'}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {isBn ? 'সর্ট অর্ডার' : 'Sort Order'}
                  </label>
                  <input
                    id="input-category-sort-order"
                    type="number"
                    min={0}
                    max={99999}
                    value={formState.sortOrder}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        sortOrder: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-inter tabular-nums rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </div>
              </div>

              {/* Optional Thumbnail URL */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {isBn ? 'থাম্বনেইল / ইমেজ ইউআরএল (ঐচ্ছিক)' : 'Thumbnail / Image URL (Optional)'}
                </label>
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)] flex items-center justify-center overflow-hidden shrink-0">
                    {modalPreviewUrl ? (
                      <img
                        src={modalPreviewUrl}
                        alt="Preview"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-[var(--text-muted)]" />
                    )}
                  </div>
                  <input
                    id="input-category-thumbnail"
                    type="url"
                    value={formState.thumbnail}
                    onChange={(e) => setFormState((prev) => ({ ...prev, thumbnail: e.target.value }))}
                    placeholder="https://..."
                    className="flex-1 px-3 py-2 text-xs rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                  {formState.thumbnail && (
                    <button
                      type="button"
                      onClick={() => setFormState((prev) => ({ ...prev, thumbnail: '' }))}
                      className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                      title="Clear URL"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Accent Color & Icon */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                    {isBn ? 'কার্ডের রঙ' : 'Card Accent Color'}
                  </label>
                  <div className="flex items-center flex-wrap gap-2">
                    {CATEGORY_ACCENT_PRESETS.map((preset) => {
                      const selected = formState.color.toLowerCase() === preset.hex.toLowerCase();
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => setFormState((prev) => ({ ...prev, color: preset.hex }))}
                          title={preset.label}
                          aria-label={preset.label}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-transform cursor-pointer ${
                            selected ? 'scale-110 ring-2 ring-offset-2 ring-offset-[var(--surface-primary)] ring-[var(--text-heading)]' : 'hover:scale-105'
                          }`}
                          style={{ backgroundColor: preset.hex }}
                        >
                          {selected && <Check className="w-3.5 h-3.5 text-white" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                    {isBn ? 'আইকন' : 'Icon'}
                  </label>
                  <div className="flex items-center flex-wrap gap-1.5">
                    {ICON_OPTIONS.map(({ name, label, Icon }) => {
                      const selected = formState.icon === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setFormState((prev) => ({ ...prev, icon: name }))}
                          title={label}
                          aria-label={label}
                          className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border-[var(--brand-primary)]'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 cursor-pointer select-none">
                  <input
                    id="checkbox-category-active"
                    type="checkbox"
                    checked={formState.isActive}
                    onChange={(e) => setFormState((prev) => ({ ...prev, isActive: e.target.checked }))}
                    className="w-4 h-4 mt-0.5 rounded accent-[var(--brand-primary)] cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-semibold text-[var(--text-heading)] block">
                      {isBn ? 'হোমপেজে সক্রিয়' : 'Active on Home Page'}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {isBn ? 'শিক্ষার্থীদের কাছে কার্ড দেখাবে' : 'Show this card to students'}
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 cursor-pointer select-none">
                  <input
                    id="checkbox-category-has-divisions"
                    type="checkbox"
                    checked={formState.hasDivisions}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, hasDivisions: e.target.checked }))
                    }
                    className="w-4 h-4 mt-0.5 rounded accent-[var(--brand-primary)] cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-semibold text-[var(--text-heading)] block">
                      {isBn ? 'বিভাগ (Division) চালু' : 'Enable Divisions'}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {isBn ? 'পরে ম্যানুয়ালি বিভাগ যোগ করুন' : 'Add divisions manually after saving'}
                    </span>
                  </div>
                </label>
              </div>

              {/* Optional short description */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {isBn ? 'সংক্ষিপ্ত বিবরণ (ঐচ্ছিক)' : 'Short Description (Optional)'}
                </label>
                <textarea
                  rows={2}
                  maxLength={MAX_CATEGORY_DESCRIPTION_LENGTH}
                  value={formState.description}
                  onChange={(e) => setFormState((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder={isBn ? 'এই ক্যাটাগরি সম্পর্কে সংক্ষিপ্ত তথ্য...' : 'Brief description...'}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  id="btn-save-category"
                  type="submit"
                  disabled={isSavingCategory}
                  className="px-5 py-2 rounded-xl text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isSavingCategory && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingCategory
                      ? isBn ? 'পরিবর্তন সংরক্ষণ করুন' : 'Save Changes'
                      : isBn ? 'ক্যাটাগরি তৈরি করুন' : 'Create Category'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe Delete Confirmation & Resolution Modal */}
      {deleteDialog && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto text-left">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/15 text-rose-500 border border-rose-500/25 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    {deleteDialog.kind === 'category'
                      ? isBn ? 'ক্যাটাগরি মুছে ফেলবেন?' : 'Delete Category?'
                      : isBn ? 'বিভাগ মুছে ফেলবেন?' : 'Delete Division?'}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {deleteDialog.kind === 'category'
                      ? getCategoryDisplayName(deleteDialog.category, language)
                      : `${getCategoryDisplayName(deleteDialog.category, language)} · ${getDivisionDisplayName(deleteDialog.division, language)}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteDialog(null)}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteError && (
              <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-300">
                {deleteError}
              </div>
            )}

            {deleteImpact.requiresResolution ? (
              <div className="space-y-3.5">
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 space-y-2">
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                    {isBn
                      ? `এখানে ${deleteImpact.affectedCourses.length}টি কোর্স যুক্ত আছে। মুছে ফেলার আগে সেগুলোর নিরাপদ সমাধান নির্বাচন করুন:`
                      : `${deleteImpact.affectedCourses.length} course${deleteImpact.affectedCourses.length === 1 ? ' is' : 's are'} currently assigned. Choose how to handle them before deleting:`}
                  </p>
                  <ul className="text-[11px] text-amber-900/90 dark:text-amber-100/90 space-y-1 max-h-28 overflow-y-auto pl-4 list-disc">
                    {deleteImpact.affectedCourses.slice(0, 6).map((course) => (
                      <li key={course.id} className="truncate">
                        {isBn && course.titleBn ? course.titleBn : course.title}
                      </li>
                    ))}
                    {deleteImpact.affectedCourses.length > 6 && (
                      <li className="list-none font-semibold">
                        +{deleteImpact.affectedCourses.length - 6}{' '}
                        {isBn ? 'টি আরও কোর্স' : 'more courses'}
                      </li>
                    )}
                  </ul>
                </div>

                <div className="space-y-2.5">
                  {/* Option 1: Reassign */}
                  <div
                    className={`p-3 rounded-2xl border transition-colors space-y-2.5 ${
                      deleteMode === 'reassign'
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]/30'
                        : 'border-[var(--border-color)] bg-[var(--surface-secondary)]/40'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="radio"
                        name="delete-resolution-mode"
                        value="reassign"
                        checked={deleteMode === 'reassign'}
                        disabled={
                          deleteDialog.kind === 'category'
                            ? reassignTargetCategories.length === 0
                            : reassignTargetDivisions.length === 0
                        }
                        onChange={() => setDeleteMode('reassign')}
                        className="mt-0.5 accent-[var(--brand-primary)] cursor-pointer"
                      />
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-heading)] block">
                          {deleteDialog.kind === 'category'
                            ? isBn ? 'অন্য ক্যাটাগরিতে স্থানান্তর করুন' : 'Reassign to another category'
                            : isBn ? 'অন্য বিভাগে স্থানান্তর করুন' : 'Reassign to another division'}
                        </span>
                        {(deleteDialog.kind === 'category'
                          ? reassignTargetCategories.length === 0
                          : reassignTargetDivisions.length === 0) && (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {isBn ? 'কোনো বিকল্প লক্ষ্য পাওয়া যায়নি।' : 'No other target is available yet.'}
                          </span>
                        )}
                      </div>
                    </label>

                    {deleteMode === 'reassign' && deleteDialog.kind === 'category' && reassignTargetCategories.length > 0 && (
                      <div className="pl-6 space-y-2">
                        <select
                          value={reassignCategoryId}
                          onChange={(e) => {
                            setReassignCategoryId(e.target.value);
                            setReassignDivisionId('');
                          }}
                          className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                        >
                          <option value="">
                            {isBn ? '-- ক্যাটাগরি নির্বাচন করুন --' : '-- Select target category --'}
                          </option>
                          {reassignTargetCategories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {getCategoryDisplayName(c, language)}
                              {!c.isActive ? (isBn ? ' (লুকানো)' : ' (Hidden)') : ''}
                            </option>
                          ))}
                        </select>

                        {reassignTargetCategory?.hasDivisions && reassignTargetDivisions.length > 0 && (
                          <select
                            value={reassignDivisionId}
                            onChange={(e) => setReassignDivisionId(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                          >
                            <option value="">
                              {isBn ? '-- বিভাগ ছাড়াই স্থানান্তর করুন --' : '-- No division --'}
                            </option>
                            {reassignTargetDivisions.map((d) => (
                              <option key={d.id} value={d.id}>
                                {getDivisionDisplayName(d, language)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}

                    {deleteMode === 'reassign' && deleteDialog.kind === 'division' && reassignTargetDivisions.length > 0 && (
                      <div className="pl-6">
                        <select
                          value={reassignDivisionId}
                          onChange={(e) => setReassignDivisionId(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                        >
                          <option value="">
                            {isBn ? '-- বিভাগ নির্বাচন করুন --' : '-- Select target division --'}
                          </option>
                          {reassignTargetDivisions.map((d) => (
                            <option key={d.id} value={d.id}>
                              {getDivisionDisplayName(d, language)}
                              {!d.isActive ? (isBn ? ' (লুকানো)' : ' (Hidden)') : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Option 2: Clear assignment */}
                  <label
                    className={`flex items-start gap-2.5 p-3 rounded-2xl border transition-colors cursor-pointer select-none ${
                      deleteMode === 'clear'
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]/30'
                        : 'border-[var(--border-color)] bg-[var(--surface-secondary)]/40'
                    }`}
                  >
                    <input
                      type="radio"
                      name="delete-resolution-mode"
                      value="clear"
                      checked={deleteMode === 'clear'}
                      onChange={() => setDeleteMode('clear')}
                      className="mt-0.5 accent-[var(--brand-primary)] cursor-pointer"
                    />
                    <div>
                      <span className="text-xs font-semibold text-[var(--text-heading)] block">
                        {deleteDialog.kind === 'category'
                          ? isBn ? 'ক্যাটাগরি সংযোগ সরিয়ে ফেলুন' : 'Clear category assignment'
                          : isBn ? 'বিভাগ সংযোগ সরিয়ে ফেলুন' : 'Clear division assignment'}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {deleteDialog.kind === 'category'
                          ? isBn
                            ? 'কোর্সগুলো নিরাপদে সংরক্ষিত থাকবে এবং ক্যাটাগরিবিহীন হিসেবে চিহ্নিত হবে।'
                            : 'Courses stay intact and are marked uncategorized until reassigned.'
                          : isBn
                            ? 'কোর্সগুলো এই ক্যাটাগরিতেই থাকবে, তবে কোনো বিভাগ নির্ধারিত থাকবে না।'
                            : 'Courses remain in the parent category with no division assigned.'}
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {isBn
                  ? 'এখানে কোনো কোর্স যুক্ত নেই। মুছে ফেললে এটি স্থায়ীভাবে সরানো হবে।'
                  : 'No courses are currently assigned here. This action permanently removes it.'}
              </p>
            )}

            {deleteLibraryDeps.length > 0 && (
              <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300">
                  <Database className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      {isBn
                        ? `সংশ্লিষ্ট কেন্দ্রীয় চ্যাপ্টার লাইব্রেরি পাওয়া গেছে (${deleteLibraryDeps.length})`
                        : `Associated Central Chapter ${deleteLibraryDeps.length === 1 ? 'Library' : 'Libraries'} found (${deleteLibraryDeps.length})`}
                    </p>
                    <ul className="space-y-0.5 text-[11px]">
                      {deleteLibraryDeps.map((dep) => (
                        <li key={dep.libraryId} className="font-inter tabular-nums">
                          <strong>{dep.label}</strong>: {dep.subjectCount}{' '}
                          {isBn ? 'বিষয়' : 'subjects'}, {dep.chapterCount}{' '}
                          {isBn ? 'অধ্যায়' : 'chapters'}, {dep.lectureCount}{' '}
                          {isBn ? 'লেকচার' : 'lectures'}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <label className="flex items-start gap-2 text-[11px] text-[var(--text-primary)] cursor-pointer pt-1 border-t border-amber-500/20">
                  <input
                    id="chk-also-delete-central-libraries"
                    type="checkbox"
                    checked={alsoDeleteLibraries}
                    onChange={(e) => setAlsoDeleteLibraries(e.target.checked)}
                    className="mt-0.5 accent-rose-600"
                  />
                  <span>
                    {isBn
                      ? 'সংশ্লিষ্ট কেন্দ্রীয় লাইব্রেরির কন্টেন্টও (বিষয়, অধ্যায়, লেকচার) স্থায়ীভাবে মুছে ফেলুন। আনচেক রাখলে লাইব্রেরি রেকর্ডগুলো সংরক্ষিত (archived) থাকবে।'
                      : 'Also delete the associated central library content (subjects, chapters, lectures). Leave unchecked to keep library records archived.'}
                  </span>
                </label>
              </div>
            )}

            <p className="text-[11px] text-[var(--text-muted)] border-t border-[var(--border-color)] pt-3">
              {isBn
                ? 'নিরাপত্তা নিশ্চয়তা: কোনো কোর্স ডকুমেন্ট বা কন্টেন্ট কখনো মুছে ফেলা হবে না।'
                : 'Safety guarantee: existing course documents and content will never be deleted.'}
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteDialog(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                id="btn-confirm-safe-delete"
                type="button"
                disabled={!canConfirmDelete}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {deleteImpact.requiresResolution
                    ? deleteMode === 'reassign'
                      ? isBn ? 'স্থানান্তর করে মুছুন' : 'Reassign & Delete'
                      : isBn ? 'আলাদা করে মুছুন' : 'Clear & Delete'
                    : isBn ? 'মুছে ফেলুন' : 'Delete'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Legacy Class 9-10 Removal Confirmation Modal */}
      {isLegacyCleanupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-2xl bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4.5 h-4.5" />
                </span>
                <div>
                  <h3 className="nx-card-title text-[var(--text-heading)]">
                    {isBn ? "পুরোনো 'নবম-দশম' ক্যাটাগরি সরান" : "Remove Legacy 'Class 9-10' Category"}
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {isBn
                      ? 'কোনো কোর্স ডকুমেন্ট বা ক্লাস মুছে যাবে না।'
                      : 'No course documents or classes will be deleted.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isCleaningLegacy}
                onClick={() => setIsLegacyCleanupModalOpen(false)}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {legacyClass910Plan.legacyCategories.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {isBn ? 'মুছে ফেলা হবে যে ক্যাটাগরি:' : 'Category documents to remove:'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {legacyClass910Plan.legacyCategories.map((cat) => (
                    <span
                      key={cat.id}
                      className="px-2 py-0.5 rounded-lg text-[11px] font-medium bg-rose-500/10 text-rose-600 dark:text-rose-300 border border-rose-500/20"
                    >
                      {getCategoryDisplayName(cat, language)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {legacyClass910Plan.affectedCourses.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {isBn
                    ? `যে ${legacyClass910Plan.affectedCourses.length}টি কোর্স থেকে এই ক্যাটাগরি সরানো হবে:`
                    : `Courses to unlink (${legacyClass910Plan.affectedCourses.length}):`}
                </p>
                <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 divide-y divide-[var(--border-subtle)]">
                  {legacyClass910Plan.affectedCourses.map((course) => (
                    <div key={course.id} className="px-3 py-2 text-xs text-[var(--text-primary)] truncate">
                      {isBn ? course.titleBn || course.title : course.title || course.titleBn}
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {isBn
                    ? 'কোর্সে আগে থেকে SSC 27 বা অন্য হোমপেজ সেকশন যুক্ত থাকলে তা অক্ষত থাকবে।'
                    : 'Any other existing homepage assignment (such as SSC 27) on these courses will be preserved.'}
                </p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color)]">
              <button
                type="button"
                disabled={isCleaningLegacy}
                onClick={() => setIsLegacyCleanupModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                id="btn-confirm-remove-legacy-910"
                type="button"
                disabled={isCleaningLegacy}
                onClick={() => void handleConfirmLegacyCleanup()}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isCleaningLegacy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isBn ? 'নিশ্চিত করুন' : 'Confirm Remove'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Central Chapter Library Drawer Modal */}
      <CategoryLibraryDrawerModal
        isOpen={Boolean(activeLibraryTarget)}
        category={activeLibraryTarget?.category || null}
        division={activeLibraryTarget?.division || null}
        initialTab={activeLibraryTarget?.initialTab || 'tree'}
        onClose={() => setActiveLibraryTarget(null)}
        onLibraryChanged={handleLibraryChanged}
        onOpenSsc27Migration={() => {
          setActiveLibraryTarget(null);
          setIsSsc27MigrationOpen(true);
        }}
      />

      {/* Safe 1-Click Legacy → SSC 27 Science Migration Modal */}
      <LegacyToSsc27MigrationModal
        isOpen={isSsc27MigrationOpen}
        onClose={() => setIsSsc27MigrationOpen(false)}
        onMigrated={(libraryId, bundle) => handleLibraryChanged(libraryId, bundle)}
        onOpenTargetLibrary={(category, division) => {
          setExpandedCategoryIds((prev) => ({ ...prev, [category.id]: true }));
          setActiveLibraryTarget({ category, division, initialTab: 'tree' });
        }}
      />

      {/* Full Legacy Backup / Copy JSON Modal */}
      <LegacyLibraryExportModal
        isOpen={isLegacyExportOpen}
        onClose={() => setIsLegacyExportOpen(false)}
      />
    </div>
  );
};
