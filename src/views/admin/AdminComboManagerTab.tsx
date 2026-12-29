import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import type { ComboCourse, ComboEnrollment, Course } from '../../types';
import {
  subscribeAllCombos,
  subscribeAllComboEnrollments,
  saveComboCourseViaApi,
  deleteComboCourseViaApi,
} from '../../lib/comboService';
import {
  calculateComboPricing,
  getCourseEffectiveUnitPrice,
  normalizeComboPriceInput,
} from '../../lib/comboPricing';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../../lib/mediaUtils';
import {
  Layers,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Edit3,
  Trash2,
  Copy,
  Eye,
  Check,
  X,
  Sparkles,
  Users,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';

interface AdminComboManagerTabProps {
  courses: Course[];
  onOpenComboDetails?: (combo: ComboCourse) => void;
}

export const AdminComboManagerTab: React.FC<AdminComboManagerTabProps> = ({
  courses,
  onOpenComboDetails,
}) => {
  const { language } = useLanguage();
  const { showToast } = useApp();

  const [combos, setCombos] = useState<ComboCourse[]>([]);
  const [comboEnrollments, setComboEnrollments] = useState<ComboEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');

  // Create/Edit Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCombo, setEditingCombo] = useState<ComboCourse | null>(null);
  const [comboPendingDelete, setComboPendingDelete] = useState<ComboCourse | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Form State
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formThumbnail, setFormThumbnail] = useState('');
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);
  const [courseSearchQuery, setCourseSearchQuery] = useState('');
  const [formSellingPrice, setFormSellingPrice] = useState<string>('');
  const [formIsFree, setFormIsFree] = useState<boolean>(false);
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [formIsFeatured, setFormIsFeatured] = useState<boolean>(false);
  const [formDisplayOrder, setFormDisplayOrder] = useState<number>(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setLoading(true);
    const unsubCombos = subscribeAllCombos((list) => {
      setCombos(list);
      setLoading(false);
    });
    const unsubEnrollments = subscribeAllComboEnrollments((list) => {
      setComboEnrollments(list);
    });
    return () => {
      unsubCombos();
      unsubEnrollments();
    };
  }, []);

  const enrollmentsByComboId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of comboEnrollments) {
      if (e.purchaseStatus === 'active' && e.comboId) {
        map[e.comboId] = (map[e.comboId] || 0) + 1;
      }
    }
    return map;
  }, [comboEnrollments]);

  const totalComboEnrollments = useMemo(
    () => comboEnrollments.filter((e) => e.purchaseStatus === 'active').length,
    [comboEnrollments]
  );

  const normalizedEnteredSellingPrice = useMemo(
    () => normalizeComboPriceInput(formSellingPrice),
    [formSellingPrice]
  );

  const hasEnteredValidSellingPrice = useMemo(() => {
    if (formIsFree) return true;
    if (
      normalizedEnteredSellingPrice === undefined ||
      normalizedEnteredSellingPrice === null ||
      normalizedEnteredSellingPrice === ''
    ) {
      return false;
    }
    const num = Number(normalizedEnteredSellingPrice);
    return Number.isFinite(num) && num >= 0;
  }, [formIsFree, normalizedEnteredSellingPrice]);

  const livePricing = useMemo(
    () =>
      calculateComboPricing(
        selectedCourseIds,
        courses,
        formIsFree ? 0 : normalizedEnteredSellingPrice
      ),
    [selectedCourseIds, courses, formIsFree, normalizedEnteredSellingPrice]
  );

  const filteredCourseChoices = useMemo(() => {
    const q = courseSearchQuery.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.titleBn || '').toLowerCase().includes(q) ||
        (c.categoryLabelEn || '').toLowerCase().includes(q) ||
        (c.categoryLabelBn || '').toLowerCase().includes(q)
    );
  }, [courses, courseSearchQuery]);

  const selectedCourseObjects = useMemo(
    () =>
      selectedCourseIds
        .map((id) => courses.find((c) => c.id === id))
        .filter(Boolean) as Course[],
    [selectedCourseIds, courses]
  );

  const handleOpenCreateModal = () => {
    setEditingCombo(null);
    setFormName('');
    setFormDesc('');
    setFormThumbnail('');
    setSelectedCourseIds([]);
    setCourseSearchQuery('');
    setFormSellingPrice('');
    setFormIsFree(false);
    setFormIsActive(true);
    setFormIsFeatured(false);
    setFormDisplayOrder(combos.length + 1);
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (combo: ComboCourse) => {
    setEditingCombo(combo);
    setFormName(combo.name);
    setFormDesc(combo.description || '');
    setFormThumbnail(combo.thumbnailUrl || '');
    setSelectedCourseIds(combo.courseIds || []);
    setCourseSearchQuery('');
    const currentSelling = Number(combo.sellingPrice ?? 0);
    setFormIsFree(currentSelling === 0);
    setFormSellingPrice(String(currentSelling));
    setFormIsActive(combo.isActive);
    setFormIsFeatured(combo.isFeatured);
    setFormDisplayOrder(combo.displayOrder || 0);
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleDuplicateCombo = (combo: ComboCourse) => {
    setEditingCombo(null);
    setFormName(`${combo.name} (Copy)`);
    setFormDesc(combo.description || '');
    setFormThumbnail(combo.thumbnailUrl || '');
    setSelectedCourseIds(combo.courseIds || []);
    setCourseSearchQuery('');
    const currentSelling = Number(combo.sellingPrice ?? 0);
    setFormIsFree(currentSelling === 0);
    setFormSellingPrice(String(currentSelling));
    setFormIsActive(false);
    setFormIsFeatured(false);
    setFormDisplayOrder((combo.displayOrder || 0) + 1);
    setFormError(null);
    setIsModalOpen(true);
  };

  const toggleCourseSelection = (courseId: string) => {
    setSelectedCourseIds((prev) =>
      prev.includes(courseId) ? prev.filter((id) => id !== courseId) : [...prev, courseId]
    );
    setFormError(null);
  };

  const moveSelectedCourse = (idx: number, direction: -1 | 1) => {
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= selectedCourseIds.length) return;
    setSelectedCourseIds((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(nextIdx, 0, item);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formName.trim()) {
      const msg = language === 'bn' ? 'কম্বোর নাম আবশ্যক।' : 'Combo name is required.';
      setFormError(msg);
      return;
    }
    if (selectedCourseIds.length === 0) {
      const msg =
        language === 'bn'
          ? 'কম্বোতে কমপক্ষে ১টি কোর্স অন্তর্ভুক্ত করুন।'
          : 'Please select at least one course for this combo.';
      setFormError(msg);
      return;
    }
    let finalSellingPrice = 0;
    if (!formIsFree) {
      if (
        normalizedEnteredSellingPrice === undefined ||
        normalizedEnteredSellingPrice === null ||
        normalizedEnteredSellingPrice === ''
      ) {
        const msg =
          language === 'bn'
            ? 'কম্বোর বিক্রয় মূল্য লিখুন (ফ্রি করতে চাইলে "ফ্রি কম্বো (৳0)" চালু করুন)।'
            : 'Please enter a combo selling price (or enable Free Combo for ৳0).';
        setFormError(msg);
        showToast(msg, 'error');
        return;
      }
      const parsedSelling = Number(normalizedEnteredSellingPrice);
      if (!Number.isFinite(parsedSelling) || parsedSelling < 0) {
        const msg =
          language === 'bn'
            ? 'কম্বো বিক্রয় মূল্য ০ বা তার বেশি একটি সঠিক সংখ্যা হতে হবে।'
            : 'Combo selling price must be a valid non-negative number.';
        setFormError(msg);
        showToast(msg, 'error');
        return;
      }
      finalSellingPrice = Math.round(parsedSelling);
    }

    setIsSubmitting(true);
    const result = await saveComboCourseViaApi(
      {
        id: editingCombo ? editingCombo.id : undefined,
        name: formName.trim(),
        description: formDesc.trim(),
        thumbnailUrl: formThumbnail.trim(),
        courseIds: selectedCourseIds,
        sellingPrice: finalSellingPrice,
        isActive: formIsActive,
        isFeatured: formIsFeatured,
        displayOrder: Number(formDisplayOrder) || 0,
      },
      courses
    );
    setIsSubmitting(false);

    if (result.success) {
      showToast(
        editingCombo
          ? language === 'bn'
            ? 'কম্বো প্যাকেজ আপডেট করা হয়েছে।'
            : 'Combo package updated.'
          : language === 'bn'
          ? 'নতুন কম্বো প্যাকেজ তৈরি করা হয়েছে।'
          : 'Combo package created.',
        'success'
      );
      setIsModalOpen(false);
    } else {
      setFormError(result.error || 'Failed to save combo.');
      showToast(result.error || 'Failed to save combo.', 'error');
    }
  };

  const confirmDeleteCombo = async () => {
    if (!comboPendingDelete) return;
    setIsDeleting(true);
    const res = await deleteComboCourseViaApi(comboPendingDelete.id, comboPendingDelete.name);
    setIsDeleting(false);

    if (res.success) {
      showToast(
        language === 'bn'
          ? 'কম্বো প্যাকেজ মুছে ফেলা হয়েছে। মূল কোর্সগুলো অক্ষত রয়েছে।'
          : 'Combo deleted. All original courses remain untouched.',
        'success'
      );
      setComboPendingDelete(null);
    } else {
      showToast(res.error || 'Failed to delete combo', 'error');
    }
  };

  const handleToggleActive = async (combo: ComboCourse) => {
    const res = await saveComboCourseViaApi({ ...combo, isActive: !combo.isActive }, courses);
    if (res.success) {
      showToast(
        `Combo "${combo.name}" ${!combo.isActive ? 'activated' : 'deactivated'}`,
        'success'
      );
    } else {
      showToast(res.error || 'Failed to update status', 'error');
    }
  };

  const filteredCombos = combos.filter((c) => {
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch =
      !q ||
      c.name.toLowerCase().includes(q) ||
      (c.description || '').toLowerCase().includes(q) ||
      (c.courseIds || []).some((id) => {
        const matched = courses.find((crs) => crs.id === id);
        return matched && (matched.title.toLowerCase().includes(q) || (matched.titleBn || '').toLowerCase().includes(q));
      });
    if (filterStatus === 'active') return matchesSearch && c.isActive;
    if (filterStatus === 'inactive') return matchesSearch && !c.isActive;
    return matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* 4 Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--surface-primary)] p-5 rounded-2xl border border-[var(--border-color)] shadow-xs flex items-center justify-between card-ambient-glow">
          <div>
            <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
              {language === 'bn' ? 'মোট কম্বো' : 'Total Combos'}
            </p>
            <h3 className="text-2xl font-bold text-[var(--text-heading)] mt-1 font-inter">
              {combos.length}
            </h3>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--surface-primary)] p-5 rounded-2xl border border-[var(--border-color)] shadow-xs flex items-center justify-between card-ambient-glow">
          <div>
            <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
              {language === 'bn' ? 'সক্রিয় কম্বো' : 'Active Combos'}
            </p>
            <h3 className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 font-inter">
              {combos.filter((c) => c.isActive).length}
            </h3>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--surface-primary)] p-5 rounded-2xl border border-[var(--border-color)] shadow-xs flex items-center justify-between card-ambient-glow">
          <div>
            <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
              {language === 'bn' ? 'নিষ্ক্রিয় কম্বো' : 'Inactive Combos'}
            </p>
            <h3 className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 font-inter">
              {combos.filter((c) => !c.isActive).length}
            </h3>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--surface-primary)] p-5 rounded-2xl border border-[var(--border-color)] shadow-xs flex items-center justify-between card-ambient-glow">
          <div>
            <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
              {language === 'bn' ? 'কম্বো এনরোলমেন্ট' : 'Combo Enrollments'}
            </p>
            <h3 className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-1 font-inter">
              {totalComboEnrollments}
            </h3>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Actions & Filters Bar */}
      <div className="bg-[var(--surface-primary)] p-4 rounded-2xl shadow-xs border border-[var(--border-color)] flex flex-col md:flex-row items-center justify-between gap-4 card-ambient-glow">
        <div className="relative w-full md:w-80">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
          <input
            type="text"
            placeholder={language === 'bn' ? 'কম্বো বা অন্তর্ভুক্ত কোর্স খুঁজুন...' : 'Search combos or courses...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-[var(--surface-secondary)] border border-[var(--border-color)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 text-[var(--text-primary)]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-between md:justify-end">
          <div className="flex items-center gap-1.5">
            {(['all', 'active', 'inactive'] as const).map((statusKey) => (
              <button
                key={statusKey}
                type="button"
                onClick={() => setFilterStatus(statusKey)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  filterStatus === statusKey
                    ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                    : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {statusKey === 'all' ? 'All' : statusKey === 'active' ? 'Active' : 'Inactive'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="px-4 py-2.5 btn-nexora-primary text-xs font-semibold rounded-xl flex items-center gap-2 transition shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{language === 'bn' ? 'নতুন কম্বো তৈরি করুন' : 'Create New Combo'}</span>
          </button>
        </div>
      </div>

      {/* Combos Table */}
      <div className="bg-[var(--surface-primary)] rounded-2xl shadow-xs border border-[var(--border-color)] overflow-hidden card-ambient-glow">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[var(--surface-secondary)]/70 border-b border-[var(--border-color)] text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                <th className="py-3.5 px-5">Combo Package</th>
                <th className="py-3.5 px-5">Included Courses</th>
                <th className="py-3.5 px-5">Pricing & Discount</th>
                <th className="py-3.5 px-5">Enrollments</th>
                <th className="py-3.5 px-5">Status</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[var(--text-muted)]">
                    Loading combo packages...
                  </td>
                </tr>
              ) : filteredCombos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[var(--text-muted)]">
                    No combo packages match your filter.
                  </td>
                </tr>
              ) : (
                filteredCombos.map((combo) => {
                  const thumbSrc = getDirectImageUrl(combo.thumbnailUrl, DEFAULT_COURSE_THUMBNAIL);
                  const includedTitles = (combo.courseIds || [])
                    .map((id) => courses.find((c) => c.id === id)?.title)
                    .filter(Boolean) as string[];
                  const comboEnrollCount = enrollmentsByComboId[combo.id] || 0;

                  return (
                    <tr
                      key={combo.id}
                      className="hover:bg-[var(--surface-secondary)]/40 transition-colors"
                    >
                      <td className="py-4 px-5">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          <img
                            src={thumbSrc}
                            alt={combo.name}
                            className="w-14 h-14 rounded-xl object-cover border border-[var(--border-color)] bg-[var(--surface-secondary)] shrink-0"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                            }}
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-[var(--text-heading)] flex items-center gap-1.5 flex-wrap">
                              <span className="truncate">{combo.name}</span>
                              {combo.isFeatured && (
                                <span className="px-2 py-0.5 bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[11px] font-semibold rounded-full inline-flex items-center gap-0.5">
                                  <Sparkles className="w-2.5 h-2.5" />
                                  Featured
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] line-clamp-1 mt-0.5">
                              {combo.description || 'Multi-course bundle package'}
                            </p>
                            <span className="text-[11px] text-[var(--text-muted)] font-mono">
                              Order #{combo.displayOrder ?? 0}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-5 min-w-[200px]">
                        <span className="px-2.5 py-1 bg-[var(--brand-soft)] text-[var(--brand-primary)] rounded-lg text-xs font-semibold inline-block">
                          {combo.courseIds?.length || 0} Courses Included
                        </span>
                        {includedTitles.length > 0 && (
                          <p className="text-[11px] text-[var(--text-secondary)] mt-1 line-clamp-2">
                            {includedTitles.slice(0, 3).join(', ')}
                            {includedTitles.length > 3 ? ` +${includedTitles.length - 3} more` : ''}
                          </p>
                        )}
                      </td>

                      <td className="py-4 px-5 whitespace-nowrap">
                        <div className="font-bold text-[var(--text-heading)] font-inter">
                          ৳{combo.sellingPrice.toLocaleString()}
                        </div>
                        {combo.originalTotalPrice > combo.sellingPrice && (
                          <div className="text-xs text-[var(--text-muted)] line-through font-inter">
                            ৳{combo.originalTotalPrice.toLocaleString()}
                          </div>
                        )}
                        <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded inline-block mt-0.5">
                          Save {combo.discountPercentage}% (৳{combo.discountAmount.toLocaleString()})
                        </span>
                      </td>

                      <td className="py-4 px-5 whitespace-nowrap">
                        <span className="px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-heading)] text-xs font-semibold font-inter border border-[var(--border-color)]">
                          {comboEnrollCount} Students
                        </span>
                      </td>

                      <td className="py-4 px-5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(combo)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                            combo.isActive
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {combo.isActive ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          {combo.isActive ? 'Active' : 'Inactive'}
                        </button>
                      </td>

                      <td className="py-4 px-5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {onOpenComboDetails && (
                            <button
                              type="button"
                              onClick={() => onOpenComboDetails(combo)}
                              className="p-2 hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] rounded-lg transition cursor-pointer"
                              title="Preview Combo"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDuplicateCombo(combo)}
                            className="p-2 hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] rounded-lg transition cursor-pointer"
                            title="Duplicate Combo"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(combo)}
                            className="p-2 hover:bg-[var(--brand-soft)] text-[var(--brand-primary)] rounded-lg transition cursor-pointer"
                            title="Edit Combo"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setComboPendingDelete(combo)}
                            className="p-2 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-lg transition cursor-pointer"
                            title="Delete Combo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Combo Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] rounded-3xl w-full max-w-2xl max-h-[90dvh] overflow-y-auto overscroll-contain shadow-2xl border border-[var(--border-color)] p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-4">
              <div>
                <h3 className="text-lg font-bold text-[var(--text-heading)]">
                  {editingCombo ? 'Edit Combo Package' : 'Create New Mega Combo Course'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  References existing courses directly without duplicating lectures or files.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 hover:bg-[var(--surface-secondary)] rounded-lg text-[var(--text-muted)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400 font-medium">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1">
                    Combo Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. SSC 2027 Mega Combo"
                    className="w-full px-3.5 py-2.5 bg-[var(--surface-secondary)] border border-[var(--border-color)] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-primary)]/40 text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    value={formDisplayOrder}
                    onChange={(e) => setFormDisplayOrder(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 bg-[var(--surface-secondary)] border border-[var(--border-color)] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-primary)]/40 text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1">
                    Cover Image / Google Drive URL
                  </label>
                  <input
                    type="text"
                    value={formThumbnail}
                    onChange={(e) => setFormThumbnail(e.target.value)}
                    placeholder="https://... or Google Drive share link"
                    className="w-full px-3.5 py-2.5 bg-[var(--surface-secondary)] border border-[var(--border-color)] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-primary)]/40 text-[var(--text-primary)]"
                  />
                </div>
                <div className="flex items-center gap-3 p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                  <img
                    src={getDirectImageUrl(formThumbnail, DEFAULT_COURSE_THUMBNAIL)}
                    alt="Preview"
                    className="w-12 h-12 rounded-lg object-cover shrink-0"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                    }}
                  />
                  <span className="text-[11px] text-[var(--text-secondary)]">Cover Preview</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Describe what students gain in this combo bundle..."
                  className="w-full px-3.5 py-2.5 bg-[var(--surface-secondary)] border border-[var(--border-color)] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-primary)]/40 text-[var(--text-primary)]"
                />
              </div>

              {/* Selected Included Courses (Ordered) */}
              {selectedCourseObjects.length > 0 && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
                    Included Courses Order ({selectedCourseObjects.length})
                  </label>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto p-2.5 rounded-2xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/20">
                    {selectedCourseObjects.map((course, idx) => (
                      <div
                        key={course.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 h-5 rounded-md bg-[var(--brand-soft)] text-[var(--brand-primary)] font-bold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="font-semibold text-[var(--text-heading)] truncate">
                            {course.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveSelectedCourse(idx, -1)}
                            className="p-1 rounded hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === selectedCourseObjects.length - 1}
                            onClick={() => moveSelectedCourse(idx, 1)}
                            className="p-1 rounded hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCourseSelection(course.id)}
                            className="p-1 rounded text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                            title="Remove"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Course Library Selector */}
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
                    Course Library ({selectedCourseIds.length} selected) *
                  </label>
                  <input
                    type="text"
                    value={courseSearchQuery}
                    onChange={(e) => setCourseSearchQuery(e.target.value)}
                    placeholder="Filter course list..."
                    className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] sm:w-56"
                  />
                </div>
                <div className="max-h-52 overflow-y-auto space-y-2 border border-[var(--border-color)] rounded-2xl p-3 bg-[var(--surface-secondary)]/30">
                  {filteredCourseChoices.map((course) => {
                    const isSelected = selectedCourseIds.includes(course.id);
                    const unitPrice = getCourseEffectiveUnitPrice(course);
                    const thumb = getDirectImageUrl(course.thumbnail, DEFAULT_COURSE_THUMBNAIL);

                    return (
                      <div
                        key={course.id}
                        onClick={() => toggleCourseSelection(course.id)}
                        className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                          isSelected
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]'
                            : 'bg-[var(--surface-primary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/40'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={thumb}
                            alt={course.title}
                            className="w-10 h-10 rounded-lg object-cover shrink-0 bg-[var(--surface-secondary)]"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                            }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate">
                              {course.title}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] font-inter">
                              ৳{unitPrice.toLocaleString()} • {course.subjects?.length || 0} Subjects
                            </div>
                          </div>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                              : 'border-[var(--border-color)]'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Combo Pricing Input & Live Summary */}
              <div className="bg-[var(--brand-soft)]/60 border border-[var(--brand-primary)]/25 rounded-2xl p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-[var(--brand-primary)] uppercase tracking-wider">
                      {language === 'bn' ? 'কম্বো মূল্য নির্ধারণ (Combo Pricing)' : 'Combo Pricing & Discount'}
                    </h4>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      {language === 'bn'
                        ? `${selectedCourseIds.length}টি কোর্স নির্বাচিত • অফার মূল্য দিন`
                        : `${selectedCourseIds.length} course(s) selected • Set your bundle selling price`}
                    </p>
                  </div>

                  <label
                    htmlFor="combo-is-free-checkbox"
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] cursor-pointer select-none"
                  >
                    <input
                      id="combo-is-free-checkbox"
                      type="checkbox"
                      checked={formIsFree}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setFormIsFree(checked);
                        setFormError(null);
                        if (checked) {
                          setFormSellingPrice('0');
                        } else if (formSellingPrice.trim() === '0') {
                          setFormSellingPrice('');
                        }
                      }}
                      className="w-4 h-4 rounded accent-emerald-600 cursor-pointer"
                    />
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      {language === 'bn' ? 'ফ্রি কম্বো (৳0)' : 'Free Combo (৳0)'}
                    </span>
                  </label>
                </div>

                {!formIsFree ? (
                  <div className="space-y-2.5">
                    <div>
                      <label
                        htmlFor="combo-selling-price-input"
                        className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5"
                      >
                        {language === 'bn'
                          ? 'কম্বো বিক্রয় মূল্য / অফার প্রাইস (৳) *'
                          : 'Combo Selling Price (৳) *'}
                      </label>
                      <div className="relative flex items-center">
                        <span className="absolute left-3.5 text-sm font-bold text-[var(--brand-primary)] font-inter pointer-events-none select-none">
                          ৳
                        </span>
                        <input
                          id="combo-selling-price-input"
                          type="text"
                          inputMode="decimal"
                          value={formSellingPrice}
                          onChange={(e) => {
                            setFormSellingPrice(e.target.value);
                            setFormError(null);
                          }}
                          placeholder={
                            livePricing.originalTotalPrice > 0
                              ? String(Math.round(livePricing.originalTotalPrice * 0.8))
                              : language === 'bn'
                                ? 'যেমন: 1999'
                                : 'e.g. 1999'
                          }
                          className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-[var(--surface-primary)] border-2 border-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none text-base font-bold text-[var(--text-heading)] placeholder:text-[var(--text-muted)] placeholder:font-normal font-inter tabular-nums"
                        />
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                        {language === 'bn'
                          ? 'ইংরেজি বা বাংলা সংখ্যায় লিখুন (যেমন: 1999 বা ১৯৯৯)।'
                          : 'Enter the exact amount students will pay for this bundle.'}
                      </p>
                    </div>

                    {livePricing.originalTotalPrice > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-[var(--text-muted)] mr-1">
                          {language === 'bn' ? 'দ্রুত ছাড়:' : 'Quick Discount:'}
                        </span>
                        {[10, 20, 30, 50].map((pct) => {
                          const discountedVal = Math.round(
                            livePricing.originalTotalPrice * (1 - pct / 100)
                          );
                          return (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                setFormSellingPrice(String(discountedVal));
                                setFormError(null);
                              }}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--surface-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 transition cursor-pointer font-inter"
                            >
                              {pct}% Off (৳{discountedVal.toLocaleString()})
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    {language === 'bn'
                      ? 'এই কম্বো প্যাকেজটি ফ্রি (৳0) হিসেবে সংরক্ষিত হবে।'
                      : 'This combo package will be saved as Free (৳0).'}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-center pt-1">
                  <div className="bg-[var(--surface-primary)] p-2.5 rounded-xl border border-[var(--border-color)]">
                    <div className="text-[11px] text-[var(--text-muted)] uppercase">
                      {language === 'bn' ? 'আসল মোট মূল্য' : 'Original Total'}
                    </div>
                    <div className="text-base font-bold text-[var(--text-heading)] font-inter tabular-nums">
                      ৳{livePricing.originalTotalPrice.toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-[var(--surface-primary)] p-2.5 rounded-xl border border-[var(--border-color)]">
                    <div className="text-[11px] text-[var(--text-muted)] uppercase">
                      {language === 'bn' ? 'কম্বো মূল্য' : 'Combo Price'}
                    </div>
                    <div className="text-base font-bold text-[var(--brand-primary)] font-inter tabular-nums">
                      {formIsFree
                        ? '৳0 (Free)'
                        : hasEnteredValidSellingPrice
                          ? `৳${livePricing.sellingPrice.toLocaleString()}`
                          : '—'}
                    </div>
                  </div>
                  <div className="bg-[var(--surface-primary)] p-2.5 rounded-xl border border-[var(--border-color)]">
                    <div className="text-[11px] text-[var(--text-muted)] uppercase">
                      {language === 'bn' ? 'মোট ছাড়' : 'Discount'}
                    </div>
                    <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 font-inter tabular-nums">
                      {hasEnteredValidSellingPrice
                        ? `৳${livePricing.discountAmount.toLocaleString()} (${livePricing.discountPercentage}%)`
                        : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer p-3 rounded-xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)]">
                  <input
                    type="checkbox"
                    checked={formIsActive}
                    onChange={(e) => setFormIsActive(e.target.checked)}
                    className="w-4 h-4 accent-[var(--brand-primary)] rounded"
                  />
                  <span>Active (Visible to Students)</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer p-3 rounded-xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)]">
                  <input
                    type="checkbox"
                    checked={formIsFeatured}
                    onChange={(e) => setFormIsFeatured(e.target.checked)}
                    className="w-4 h-4 accent-[var(--brand-primary)] rounded"
                  />
                  <span>Featured Combo</span>
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 btn-nexora-secondary rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 btn-nexora-primary rounded-xl text-xs font-semibold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? 'Saving...' : 'Save Combo Package'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-App Delete Confirmation Modal */}
      {comboPendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] p-6 shadow-2xl space-y-4">
            <h3 className="nx-h3 text-[var(--text-heading)]">Delete Combo Package?</h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Delete <span className="font-semibold text-[var(--text-heading)]">"{comboPendingDelete.name}"</span>? All{' '}
              {comboPendingDelete.courseIds.length} included individual courses and their lectures, PDFs, and MCQs will remain untouched.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setComboPendingDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteCombo}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Delete Combo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
