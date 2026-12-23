import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { CourseCategory, Course } from '../../types';
import {
  FolderTree,
  Plus,
  Edit2,
  Trash2,
  Search,
  Sparkles,
  BookOpen,
  GraduationCap,
  Code,
  Calculator,
  Award,
  Atom,
  Brain,
  Compass,
  Laptop,
  Video,
  Layers,
  Target,
  CheckCircle2,
  XCircle,
  Hash,
  ArrowUpDown,
} from 'lucide-react';

interface AdminCategoryManagerTabProps {
  onSelectCategoryForCourses?: (slug: string) => void;
}

const AVAILABLE_ICONS: { name: string; icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }> }[] = [
  { name: 'BookOpen', icon: BookOpen },
  { name: 'GraduationCap', icon: GraduationCap },
  { name: 'Code', icon: Code },
  { name: 'Calculator', icon: Calculator },
  { name: 'Sparkles', icon: Sparkles },
  { name: 'Atom', icon: Atom },
  { name: 'Brain', icon: Brain },
  { name: 'Compass', icon: Compass },
  { name: 'Laptop', icon: Laptop },
  { name: 'Video', icon: Video },
  { name: 'Layers', icon: Layers },
  { name: 'Target', icon: Target },
  { name: 'Award', icon: Award },
];

const PRESET_COLORS = [
  '#3b82f6', // Blue
  '#10b981', // Emerald
  '#8b5cf6', // Violet
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#f43f5e', // Rose
  '#6366f1', // Indigo
];

export const AdminCategoryManagerTab: React.FC<AdminCategoryManagerTabProps> = ({
  onSelectCategoryForCourses,
}) => {
  const { language, t } = useLanguage();
  const { categories, courses, createCategory, updateCategory, deleteCategory, showToast } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CourseCategory | null>(null);
  const [categoryToDelete, setCategoryToDelete] = useState<CourseCategory | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Form State
  const [formState, setFormState] = useState<{
    id: string;
    slug: string;
    nameEn: string;
    nameBn: string;
    description: string;
    descriptionBn: string;
    icon: string;
    color: string;
    displayOrder: number;
  }>({
    id: '',
    slug: '',
    nameEn: '',
    nameBn: '',
    description: '',
    descriptionBn: '',
    icon: 'BookOpen',
    color: '#3b82f6',
    displayOrder: categories.length + 1,
  });

  const resetForm = () => {
    setFormState({
      id: '',
      slug: '',
      nameEn: '',
      nameBn: '',
      description: '',
      descriptionBn: '',
      icon: 'BookOpen',
      color: '#3b82f6',
      displayOrder: categories.length + 1,
    });
    setEditingCategory(null);
  };

  const openCreateModal = () => {
    resetForm();
    setIsCreateModalOpen(true);
  };

  const openEditModal = (cat: CourseCategory) => {
    setEditingCategory(cat);
    setFormState({
      id: cat.id,
      slug: cat.slug || cat.id,
      nameEn: cat.nameEn || '',
      nameBn: cat.nameBn || '',
      description: cat.description || '',
      descriptionBn: cat.descriptionBn || '',
      icon: cat.icon || 'BookOpen',
      color: cat.color || '#3b82f6',
      displayOrder: cat.displayOrder ?? 0,
    });
    setIsCreateModalOpen(true);
  };

  const handleSlugAutoGenerate = (englishName: string) => {
    if (!editingCategory) {
      const generatedSlug = englishName
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '_')
        .replace(/^-+|-+$/g, '');
      setFormState((prev) => ({
        ...prev,
        nameEn: englishName,
        slug: generatedSlug,
        id: generatedSlug,
      }));
    } else {
      setFormState((prev) => ({ ...prev, nameEn: englishName }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.nameBn.trim() && !formState.nameEn.trim()) {
      showToast('ক্যাটাগরির নাম প্রদান করুন (Category name is required)', 'error');
      return;
    }

    setIsSaving(true);
    try {
      if (editingCategory) {
        if (updateCategory) {
          const success = await updateCategory(editingCategory.id, {
            nameEn: formState.nameEn.trim(),
            nameBn: formState.nameBn.trim() || formState.nameEn.trim(),
            slug: formState.slug.trim() || editingCategory.slug,
            description: formState.description.trim(),
            descriptionBn: formState.descriptionBn.trim(),
            icon: formState.icon,
            color: formState.color,
            displayOrder: Number(formState.displayOrder) || 0,
          });
          if (success) {
            setIsCreateModalOpen(false);
            resetForm();
          }
        }
      } else {
        if (createCategory) {
          const safeSlug =
            formState.slug.trim() ||
            formState.nameEn
              .toLowerCase()
              .trim()
              .replace(/[^\w\s-]/g, '')
              .replace(/[\s_-]+/g, '_') ||
            `cat_${Date.now()}`;

          const result = await createCategory({
            id: safeSlug,
            slug: safeSlug,
            nameEn: formState.nameEn.trim() || formState.nameBn.trim(),
            nameBn: formState.nameBn.trim() || formState.nameEn.trim(),
            description: formState.description.trim(),
            descriptionBn: formState.descriptionBn.trim(),
            icon: formState.icon,
            color: formState.color,
            displayOrder: Number(formState.displayOrder) || categories.length + 1,
          });
          if (result) {
            setIsCreateModalOpen(false);
            resetForm();
          }
        }
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!categoryToDelete) return;
    setIsDeleting(true);
    try {
      if (deleteCategory) {
        await deleteCategory(categoryToDelete.id);
      }
      setCategoryToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  // Helper to render icon
  const renderCategoryIcon = (iconName?: string, color?: string, className = 'w-5 h-5') => {
    const matched = AVAILABLE_ICONS.find((i) => i.name === iconName);
    const IconComponent = matched ? matched.icon : BookOpen;
    return <IconComponent className={className} style={{ color: color || 'var(--brand-primary)' }} />;
  };

  // Filtered categories
  const filteredCategories = categories.filter((cat) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      cat.nameEn?.toLowerCase().includes(q) ||
      cat.nameBn?.toLowerCase().includes(q) ||
      cat.slug?.toLowerCase().includes(q) ||
      cat.description?.toLowerCase().includes(q)
    );
  });

  // Calculate course usage per category
  const getCoursesForCategory = (cat: CourseCategory): Course[] => {
    return courses.filter(
      (c) =>
        c.category === cat.slug ||
        c.category === cat.id ||
        c.categoryLabelBn === cat.nameBn ||
        c.categoryLabelEn === cat.nameEn
    );
  };

  return (
    <div id="admin-category-manager-section" className="space-y-6 text-left">
      {/* Top Header Card */}
      <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-md flex-shrink-0">
            <FolderTree className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-heading)]">
                {t('categoryManagerTitle')}
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 font-inter">
                {categories.length} {language === 'bn' ? 'টি ক্যাটাগরি' : 'Categories'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {t('categoryManagerSubtitle')}
            </p>
          </div>
        </div>

        <button
          id="btn-admin-add-category"
          onClick={openCreateModal}
          className="px-4 py-2.5 rounded-xl btn-nexora-primary text-xs font-bold flex items-center gap-2 shadow-md hover:shadow-lg transition-all cursor-pointer button-text self-stretch sm:self-auto justify-center"
        >
          <Plus className="w-4 h-4" />
          <span>{t('addNewCategoryBtn')}</span>
        </button>
      </div>

      {/* Search and Filters Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-md">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            id="input-search-categories"
            type="text"
            placeholder={t('searchCategoriesPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-2xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
          />
        </div>

        <div className="text-xs text-[var(--text-secondary)] font-medium flex items-center gap-1.5 self-end sm:self-auto">
          <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <span>
            {language === 'bn' ? 'সাজানো হয়েছে:' : 'Sorted by:'}{' '}
            <strong className="text-[var(--text-heading)]">
              {language === 'bn' ? 'প্রদর্শন ক্রম (Order)' : 'Display Order'}
            </strong>
          </span>
        </div>
      </div>

      {/* Category Grid */}
      {filteredCategories.length === 0 ? (
        <div className="p-12 text-center rounded-3xl glass-panel border border-[var(--border-color)] space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
            <FolderTree className="w-7 h-7" />
          </div>
          <h3 className="text-sm font-bold text-[var(--text-heading)]">{t('noCategoriesFound')}</h3>
          <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
            {t('noCategoriesFoundDesc')}
          </p>
          <button
            onClick={openCreateModal}
            className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer mt-2"
          >
            <Plus className="w-4 h-4" />
            <span>{t('addNewCategoryBtn')}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCategories.map((cat, index) => {
            const mappedCourses = getCoursesForCategory(cat);
            return (
              <div
                key={cat.id || cat.slug || index}
                className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 transition-all duration-200 flex flex-col justify-between space-y-4 shadow-sm group hover:shadow-md"
              >
                {/* Card Header */}
                <div>
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-11 h-11 rounded-2xl flex items-center justify-center shadow-xs border"
                        style={{
                          backgroundColor: `${cat.color || '#3b82f6'}15`,
                          borderColor: `${cat.color || '#3b82f6'}30`,
                        }}
                      >
                        {renderCategoryIcon(cat.icon, cat.color, 'w-5 h-5')}
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-[var(--text-heading)] line-clamp-1">
                          {language === 'bn' ? cat.nameBn : cat.nameEn}
                        </h3>
                        <p className="text-[11px] text-[var(--text-muted)] font-medium line-clamp-1">
                          {language === 'bn' ? cat.nameEn : cat.nameBn}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => openEditModal(cat)}
                        title={t('editCategoryBtn')}
                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setCategoryToDelete(cat)}
                        title={t('deleteCategoryBtn')}
                        className="p-1.5 text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-xl transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Badges: Slug & Display Order */}
                  <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-mono bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                      <Hash className="w-3 h-3 text-[var(--text-muted)]" />
                      {cat.slug || cat.id}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                      Order: {cat.displayOrder ?? 0}
                    </span>
                  </div>

                  {/* Description */}
                  {(cat.descriptionBn || cat.description) && (
                    <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed mb-3">
                      {language === 'bn'
                        ? cat.descriptionBn || cat.description
                        : cat.description || cat.descriptionBn}
                    </p>
                  )}
                </div>

                {/* Card Footer: Mapped Courses Count */}
                <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <BookOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>
                      {t('coursesUsingCategory')}{' '}
                      <strong className="text-[var(--text-heading)] font-inter">{mappedCourses.length}</strong>
                    </span>
                  </div>

                  {mappedCourses.length > 0 && onSelectCategoryForCourses && (
                    <button
                      onClick={() => onSelectCategoryForCourses(cat.slug || cat.id)}
                      className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                    >
                      {language === 'bn' ? 'কোর্সসমূহ দেখুন →' : 'View Courses →'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL: CREATE / EDIT CATEGORY MODAL */}
      {/* ==================================================== */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <FolderTree className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">
                  {editingCategory ? t('editCategoryModalTitle') : t('createCategoryModalTitle')}
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsCreateModalOpen(false);
                  resetForm();
                }}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 text-left">
              {/* Category Name Bn and En */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {t('categoryNameBnLabel')} *
                  </label>
                  <input
                    id="input-category-name-bn"
                    type="text"
                    required
                    placeholder="যেমন: এইচএসসি বিজ্ঞান"
                    value={formState.nameBn}
                    onChange={(e) => setFormState({ ...formState, nameBn: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {t('categoryNameEnLabel')} *
                  </label>
                  <input
                    id="input-category-name-en"
                    type="text"
                    required
                    placeholder="e.g. HSC Science"
                    value={formState.nameEn}
                    onChange={(e) => handleSlugAutoGenerate(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                  />
                </div>
              </div>

              {/* Slug / ID and Display Order */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {t('categorySlugLabel')} *
                  </label>
                  <input
                    id="input-category-slug"
                    type="text"
                    required
                    disabled={Boolean(editingCategory)}
                    placeholder="e.g. hsc_science"
                    value={formState.slug}
                    onChange={(e) => setFormState({ ...formState, slug: e.target.value, id: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-mono disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {t('categoryDisplayOrderLabel')}
                  </label>
                  <input
                    id="input-category-display-order"
                    type="number"
                    value={formState.displayOrder}
                    onChange={(e) => setFormState({ ...formState, displayOrder: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-inter"
                  />
                </div>
              </div>

              {/* Descriptions */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('categoryDescriptionBnLabel')}
                </label>
                <textarea
                  id="input-category-desc-bn"
                  rows={2}
                  placeholder="ক্যাটাগরির সংক্ষিপ্ত বিবরণ (বাংলা)..."
                  value={formState.descriptionBn}
                  onChange={(e) => setFormState({ ...formState, descriptionBn: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden resize-none placeholder:text-[var(--text-disabled)]"
                />
              </div>

              {/* Icon Selector */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('categoryIconLabel')}
                </label>
                <div className="grid grid-cols-6 sm:grid-cols-7 gap-2 p-2 bg-[var(--surface-secondary)]/50 rounded-2xl border border-[var(--border-color)] max-h-32 overflow-y-auto">
                  {AVAILABLE_ICONS.map(({ name, icon: IconComponent }) => {
                    const isSelected = formState.icon === name;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setFormState({ ...formState, icon: name })}
                        className={`p-2.5 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--brand-primary)] text-white shadow-sm ring-2 ring-[var(--brand-primary)]/40'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-primary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <IconComponent className="w-4 h-4" />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color Selector */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('categoryColorLabel')}
                </label>
                <div className="flex items-center gap-2.5 flex-wrap">
                  {PRESET_COLORS.map((c) => {
                    const isSelected = formState.color === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setFormState({ ...formState, color: c })}
                        style={{ backgroundColor: c }}
                        className={`w-7 h-7 rounded-xl transition-all cursor-pointer flex items-center justify-center ${
                          isSelected ? 'ring-3 ring-[var(--text-heading)] scale-110 shadow-md' : 'opacity-80 hover:opacity-100'
                        }`}
                      >
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Card Preview */}
              <div className="p-3.5 bg-[var(--surface-secondary)]/40 rounded-2xl border border-[var(--border-color)] space-y-1.5">
                <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  {language === 'bn' ? 'লাইভ প্রিভিউ' : 'Live Preview'}
                </span>
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center border"
                    style={{
                      backgroundColor: `${formState.color || '#3b82f6'}15`,
                      borderColor: `${formState.color || '#3b82f6'}30`,
                    }}
                  >
                    {renderCategoryIcon(formState.icon, formState.color, 'w-4 h-4')}
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-[var(--text-heading)]">
                      {formState.nameBn || formState.nameEn || 'ক্যাটাগরি নাম'}
                    </h4>
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">
                      #{formState.slug || 'slug'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsCreateModalOpen(false);
                    resetForm();
                  }}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-category"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? t('savingBtn') : editingCategory ? t('saveChangesBtn') : t('publishCourseBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DELETE CONFIRMATION MODAL */}
      {/* ==================================================== */}
      {categoryToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 border border-rose-500/20 mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[var(--text-heading)]">
              {t('deleteCategoryDialogTitle')}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              "{language === 'bn' ? categoryToDelete.nameBn : categoryToDelete.nameEn}" {t('deleteCategoryDialogDesc')}
            </p>

            {getCoursesForCategory(categoryToDelete).length > 0 && (
              <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-left text-xs text-amber-700 dark:text-amber-300">
                ⚠️{' '}
                {language === 'bn'
                  ? `বর্তমানে ${getCoursesForCategory(categoryToDelete).length}টি কোর্স এই ক্যাটাগরির সাথে যুক্ত আছে।`
                  : `${getCoursesForCategory(categoryToDelete).length} courses are currently linked with this category.`}
              </div>
            )}

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCategoryToDelete(null)}
                className="px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                id="btn-confirm-delete-category"
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2.5 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? t('deletingBtn') : t('deleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
