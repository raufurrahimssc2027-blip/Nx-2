import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  Plus,
  Power,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import { CircularDriveAvatar } from '../../components/common/CircularDriveAvatar';
import {
  canDeleteInstructor,
  canDeletePlatform,
  getCoursesForInstructor,
  getCoursesForPlatform,
  getPlatformInstructors,
} from '../../lib/platformService';
import type { Course, PlatformInstructor, PlatformRecord } from '../../types';

export const AdminPlatformManagerTab: React.FC = () => {
  const { language } = useLanguage();
  const {
    platforms,
    instructors,
    courses,
    createPlatform,
    updatePlatform,
    togglePlatformStatus,
    deletePlatform,
    createInstructor,
    updateInstructor,
    toggleInstructorStatus,
    deleteInstructor,
    openPlatformDetails,
    openInstructorProfile,
    openCourseDetails,
  } = useApp();

  const [platformSearch, setPlatformSearch] = useState('');
  const [platformStatusFilter, setPlatformStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [detailSubTab, setDetailSubTab] = useState<'instructors' | 'courses'>('instructors');
  const [instructorSearch, setInstructorSearch] = useState('');

  // Platform Modal State
  const [isPlatformModalOpen, setIsPlatformModalOpen] = useState(false);
  const [editingPlatform, setEditingPlatform] = useState<PlatformRecord | null>(null);
  const [platformForm, setPlatformForm] = useState({
    name: '',
    thumbnailUrl: '',
    isActive: true,
  });
  const [isSavingPlatform, setIsSavingPlatform] = useState(false);

  // Instructor Modal State
  const [isInstructorModalOpen, setIsInstructorModalOpen] = useState(false);
  const [editingInstructor, setEditingInstructor] = useState<PlatformInstructor | null>(null);
  const [instructorForm, setInstructorForm] = useState({
    platformId: '',
    name: '',
    designation: '',
    photoUrl: '',
    isActive: true,
  });
  const [isSavingInstructor, setIsSavingInstructor] = useState(false);

  // Profile Preview Modal State
  const [previewInstructor, setPreviewInstructor] = useState<PlatformInstructor | null>(null);

  // Delete Confirmation / Block Modal State
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'platform'; record: PlatformRecord }
    | { kind: 'instructor'; record: PlatformInstructor }
    | null
  >(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const filteredPlatforms = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return platforms.filter((p) => {
      if (platformStatusFilter === 'active' && !p.isActive) return false;
      if (platformStatusFilter === 'inactive' && p.isActive) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [platforms, platformSearch, platformStatusFilter]);

  const activePlatform = useMemo(() => {
    if (!selectedPlatformId) return filteredPlatforms[0] || platforms[0] || null;
    return platforms.find((p) => p.id === selectedPlatformId) || filteredPlatforms[0] || platforms[0] || null;
  }, [platforms, filteredPlatforms, selectedPlatformId]);

  const platformInstructors = useMemo(() => {
    if (!activePlatform) return [];
    const list = getPlatformInstructors(instructors, activePlatform.id, { activeOnly: false });
    const q = instructorSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (i) => i.name.toLowerCase().includes(q) || i.designation.toLowerCase().includes(q)
    );
  }, [instructors, activePlatform, instructorSearch]);

  const platformCourses = useMemo(() => {
    if (!activePlatform) return [];
    return getCoursesForPlatform(courses, activePlatform.id, { publishedOnly: false });
  }, [courses, activePlatform]);

  const stats = useMemo(() => {
    const totalPlatforms = platforms.length;
    const activePlatformsCount = platforms.filter((p) => p.isActive).length;
    const totalInstructorsCount = instructors.length;
    const assignedCoursesCount = courses.filter((c) => Boolean(c.platformId)).length;
    return {
      totalPlatforms,
      activePlatformsCount,
      totalInstructorsCount,
      assignedCoursesCount,
    };
  }, [platforms, instructors, courses]);

  const openCreatePlatformModal = () => {
    setEditingPlatform(null);
    setPlatformForm({ name: '', thumbnailUrl: '', isActive: true });
    setIsPlatformModalOpen(true);
  };

  const openEditPlatformModal = (plat: PlatformRecord) => {
    setEditingPlatform(plat);
    setPlatformForm({
      name: plat.name,
      thumbnailUrl: plat.thumbnailUrl || '',
      isActive: plat.isActive,
    });
    setIsPlatformModalOpen(true);
  };

  const handleSavePlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingPlatform(true);
    try {
      if (editingPlatform) {
        const ok = await updatePlatform(editingPlatform.id, platformForm);
        if (ok) setIsPlatformModalOpen(false);
      } else {
        const created = await createPlatform(platformForm);
        if (created) {
          setSelectedPlatformId(created.id);
          setIsPlatformModalOpen(false);
        }
      }
    } finally {
      setIsSavingPlatform(false);
    }
  };

  const openCreateInstructorModal = (targetPlatformId: string) => {
    setEditingInstructor(null);
    setInstructorForm({
      platformId: targetPlatformId,
      name: '',
      designation: '',
      photoUrl: '',
      isActive: true,
    });
    setIsInstructorModalOpen(true);
  };

  const openEditInstructorModal = (inst: PlatformInstructor) => {
    setEditingInstructor(inst);
    setInstructorForm({
      platformId: inst.platformId,
      name: inst.name,
      designation: inst.designation,
      photoUrl: inst.photoUrl || '',
      isActive: inst.isActive,
    });
    setIsInstructorModalOpen(true);
  };

  const handleSaveInstructor = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingInstructor(true);
    try {
      if (editingInstructor) {
        const ok = await updateInstructor(editingInstructor.id, instructorForm);
        if (ok) setIsInstructorModalOpen(false);
      } else {
        const created = await createInstructor(instructorForm);
        if (created) setIsInstructorModalOpen(false);
      }
    } finally {
      setIsSavingInstructor(false);
    }
  };

  const deleteGuardInfo = useMemo(() => {
    if (!deleteTarget) return null;
    if (deleteTarget.kind === 'platform') {
      return canDeletePlatform(deleteTarget.record.id, instructors, courses);
    }
    return canDeleteInstructor(deleteTarget.record.id, courses);
  }, [deleteTarget, instructors, courses]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.kind === 'platform') {
        const res = await deletePlatform(deleteTarget.record.id);
        if (res.ok) {
          if (selectedPlatformId === deleteTarget.record.id) {
            setSelectedPlatformId(null);
          }
          setDeleteTarget(null);
        }
      } else {
        const res = await deleteInstructor(deleteTarget.record.id);
        if (res.ok) {
          setDeleteTarget(null);
        }
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeactivateInstead = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.kind === 'platform') {
        await togglePlatformStatus(deleteTarget.record.id, false);
      } else {
        await toggleInstructorStatus(deleteTarget.record.id, false);
      }
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const previewInstructorCourses: Course[] = useMemo(() => {
    if (!previewInstructor) return [];
    return getCoursesForInstructor(courses, previewInstructor.id, { publishedOnly: false });
  }, [courses, previewInstructor]);

  const previewInstructorPlatform = useMemo(() => {
    if (!previewInstructor) return null;
    return platforms.find((p) => p.id === previewInstructor.platformId) || null;
  }, [platforms, previewInstructor]);

  return (
    <AnimatedView animation="fadeIn" className="space-y-5">
      {/* Header */}
      <div className="glass-card rounded-2xl border border-[var(--border-color)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/20">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[var(--text-primary)]">
                {language === 'bn' ? 'প্ল্যাটফর্ম ও ইন্সট্রাক্টর ম্যানেজার' : 'Platform & Instructor Manager'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'স্বতন্ত্র প্ল্যাটফর্ম তৈরি করুন, ইন্সট্রাক্টর প্রোফাইল যুক্ত করুন এবং কোর্সের সাথে সংযুক্ত করুন'
                  : 'Create independent platforms, manage reusable instructors, and link courses cleanly'}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreatePlatformModal}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--brand-primary)] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{language === 'bn' ? 'নতুন প্ল্যাটফর্ম' : 'Create Platform'}</span>
        </button>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card rounded-2xl border border-[var(--border-color)] p-3.5">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {language === 'bn' ? 'মোট প্ল্যাটফর্ম' : 'Total Platforms'}
          </p>
          <p className="text-xl font-extrabold text-[var(--text-primary)] mt-1">{stats.totalPlatforms}</p>
        </div>
        <div className="glass-card rounded-2xl border border-[var(--border-color)] p-3.5">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {language === 'bn' ? 'সক্রিয় প্ল্যাটফর্ম' : 'Active Platforms'}
          </p>
          <p className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
            {stats.activePlatformsCount}
          </p>
        </div>
        <div className="glass-card rounded-2xl border border-[var(--border-color)] p-3.5">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {language === 'bn' ? 'মোট ইন্সট্রাক্টর' : 'Total Instructors'}
          </p>
          <p className="text-xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-1">
            {stats.totalInstructorsCount}
          </p>
        </div>
        <div className="glass-card rounded-2xl border border-[var(--border-color)] p-3.5">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {language === 'bn' ? 'প্ল্যাটফর্মযুক্ত কোর্স' : 'Linked Courses'}
          </p>
          <p className="text-xl font-extrabold text-blue-600 dark:text-blue-400 mt-1">
            {stats.assignedCoursesCount}
          </p>
        </div>
      </div>

      {/* Main Responsive Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Platforms List */}
        <section className="lg:col-span-5 glass-card rounded-2xl border border-[var(--border-color)] p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={platformSearch}
                onChange={(e) => setPlatformSearch(e.target.value)}
                placeholder={language === 'bn' ? 'প্ল্যাটফর্ম খুঁজুন...' : 'Search platforms...'}
                className="w-full pl-9 pr-3 py-2.5 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] font-semibold">
              {(['all', 'active', 'inactive'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setPlatformStatusFilter(statusKey)}
                  className={`py-1.5 rounded-lg transition-colors cursor-pointer ${
                    platformStatusFilter === statusKey
                      ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {statusKey === 'all'
                    ? language === 'bn' ? 'সব' : 'All'
                    : statusKey === 'active'
                      ? language === 'bn' ? 'সক্রিয়' : 'Active'
                      : language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'}
                </button>
              ))}
            </div>
          </div>

          {filteredPlatforms.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-color)] p-8 text-center space-y-2.5">
              <Building2 className="w-8 h-8 text-[var(--text-tertiary)] mx-auto" />
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {language === 'bn' ? 'কোনো প্ল্যাটফর্ম পাওয়া যায়নি' : 'No Platforms Found'}
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'নতুন প্ল্যাটফর্ম তৈরি করতে "নতুন প্ল্যাটফর্ম" বাটনে ক্লিক করুন।'
                  : 'Click "Create Platform" to add your first independent platform.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-0.5">
              {filteredPlatforms.map((plat) => {
                const isSelected = activePlatform?.id === plat.id;
                const instCount = instructors.filter((i) => i.platformId === plat.id).length;
                const courseCount = courses.filter((c) => c.platformId === plat.id).length;

                return (
                  <div
                    key={plat.id}
                    onClick={() => setSelectedPlatformId(plat.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedPlatformId(plat.id);
                      }
                    }}
                    className={`rounded-2xl border p-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-blue-500 bg-blue-500/8 dark:bg-blue-500/12 shadow-sm'
                        : 'border-[var(--border-color)] bg-[var(--surface-primary)]/70 hover:border-blue-500/40'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <CircularDriveAvatar
                        src={plat.thumbnailUrl}
                        name={plat.name}
                        variant="platform"
                        sizePx={280}
                        sizeClass="w-12 h-12"
                        textSizeClass="text-sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold text-[var(--text-primary)] truncate max-w-full">
                            {plat.name}
                          </h3>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              plat.isActive
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {plat.isActive
                              ? language === 'bn' ? 'সক্রিয়' : 'Active'
                              : language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                          {language === 'bn'
                            ? `${instCount} ইন্সট্রাক্টর • ${courseCount}টি কোর্স`
                            : `${instCount} instructor${instCount === 1 ? '' : 's'} • ${courseCount} course${courseCount === 1 ? '' : 's'}`}
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-1.5 mt-3 pt-2.5 border-t border-[var(--border-color)]/70"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditPlatformModal(plat)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[var(--surface-secondary)] hover:bg-blue-500/10 text-[var(--text-primary)] border border-[var(--border-color)] cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{language === 'bn' ? 'সম্পাদনা' : 'Edit'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => togglePlatformStatus(plat.id, !plat.isActive)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          plat.isActive
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25 hover:bg-amber-500/20'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25 hover:bg-emerald-500/20'
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        <span>
                          {plat.isActive
                            ? language === 'bn' ? 'নিষ্ক্রিয় করুন' : 'Deactivate'
                            : language === 'bn' ? 'সক্রিয় করুন' : 'Activate'}
                        </span>
                      </button>

                      {plat.isActive && (
                        <button
                          type="button"
                          onClick={() => openPlatformDetails(plat.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 hover:bg-indigo-500/20 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>{language === 'bn' ? 'প্রিভিউ' : 'View'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'platform', record: plat })}
                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500/20 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{language === 'bn' ? 'মুছুন' : 'Delete'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Column: Selected Platform -> Instructors & Courses */}
        <section className="lg:col-span-7 glass-card rounded-2xl border border-[var(--border-color)] p-4 sm:p-5 space-y-4">
          {!activePlatform ? (
            <div className="py-14 text-center space-y-2.5">
              <Layers className="w-9 h-9 text-[var(--text-tertiary)] mx-auto" />
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {language === 'bn' ? 'একটি প্ল্যাটফর্ম নির্বাচন করুন' : 'Select a Platform'}
              </p>
              <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
                {language === 'bn'
                  ? 'বাম দিকের তালিকা থেকে কোনো প্ল্যাটফর্ম নির্বাচন করলে তার ইন্সট্রাক্টর ও কোর্স পরিচালনা করতে পারবেন।'
                  : 'Choose a platform from the list to manage its instructors and view linked courses.'}
              </p>
            </div>
          ) : (
            <>
              {/* Active Platform Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-color)]">
                <div className="flex items-center gap-3 min-w-0">
                  <CircularDriveAvatar
                    src={activePlatform.thumbnailUrl}
                    name={activePlatform.name}
                    variant="platform"
                    sizePx={320}
                    sizeClass="w-14 h-14"
                    textSizeClass="text-base"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-extrabold text-[var(--text-primary)] truncate">
                        {activePlatform.name}
                      </h3>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          activePlatform.isActive
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {activePlatform.isActive
                          ? language === 'bn' ? 'সক্রিয়' : 'Active'
                          : language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      ID: <span className="font-mono">{activePlatform.id}</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openCreateInstructorModal(activePlatform.id)}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{language === 'bn' ? 'ইন্সট্রাক্টর যোগ করুন' : 'Add Instructor'}</span>
                </button>
              </div>

              {/* Sub-Tabs inside Platform */}
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="inline-flex p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                  <button
                    type="button"
                    onClick={() => setDetailSubTab('instructors')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      detailSubTab === 'instructors'
                        ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {language === 'bn'
                        ? `ইন্সট্রাক্টর (${instructors.filter((i) => i.platformId === activePlatform.id).length})`
                        : `Instructors (${instructors.filter((i) => i.platformId === activePlatform.id).length})`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailSubTab('courses')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      detailSubTab === 'courses'
                        ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>
                      {language === 'bn'
                        ? `কোর্সসমূহ (${platformCourses.length})`
                        : `Courses (${platformCourses.length})`}
                    </span>
                  </button>
                </div>

                {detailSubTab === 'instructors' && (
                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-[var(--text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={instructorSearch}
                      onChange={(e) => setInstructorSearch(e.target.value)}
                      placeholder={language === 'bn' ? 'ইন্সট্রাক্টর খুঁজুন...' : 'Search instructors...'}
                      className="w-full pl-8 pr-3 py-2 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                    />
                  </div>
                )}
              </div>

              {/* Sub-tab Content */}
              {detailSubTab === 'instructors' ? (
                platformInstructors.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-color)] p-8 text-center space-y-2.5">
                    <GraduationCap className="w-8 h-8 text-[var(--text-tertiary)] mx-auto" />
                    <p className="text-sm font-bold text-[var(--text-primary)]">
                      {language === 'bn' ? 'কোনো ইন্সট্রাক্টর পাওয়া যায়নি' : 'No Instructors Yet'}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {language === 'bn'
                        ? `"${activePlatform.name}" প্ল্যাটফর্মে পুনর্ব্যবহারযোগ্য ইন্সট্রাক্টর প্রোফাইল তৈরি করুন।`
                        : `Add reusable instructor profiles under "${activePlatform.name}".`}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {platformInstructors.map((inst) => {
                      const instCourses = getCoursesForInstructor(courses, inst.id, {
                        publishedOnly: false,
                      });
                      return (
                        <div
                          key={inst.id}
                          className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)]/70 p-3.5 space-y-3"
                        >
                          <div className="flex items-start gap-3">
                            <CircularDriveAvatar
                              src={inst.photoUrl}
                              name={inst.name}
                              variant="instructor"
                              sizePx={280}
                              sizeClass="w-12 h-12"
                              textSizeClass="text-sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h4 className="text-sm font-bold text-[var(--text-primary)] truncate">
                                  {inst.name}
                                </h4>
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                    inst.isActive
                                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {inst.isActive
                                    ? language === 'bn' ? 'সক্রিয়' : 'Active'
                                    : language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'}
                                </span>
                              </div>
                              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400 truncate mt-0.5">
                                {inst.designation}
                              </p>
                              <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                                {language === 'bn'
                                  ? `${instCourses.length}টি কোর্সে যুক্ত`
                                  : `Assigned to ${instCourses.length} course${instCourses.length === 1 ? '' : 's'}`}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-[var(--border-color)]/70">
                            <button
                              type="button"
                              onClick={() => setPreviewInstructor(inst)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 hover:bg-blue-500/20 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>{language === 'bn' ? 'প্রোফাইল' : 'Profile'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditInstructorModal(inst)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] hover:border-blue-500/40 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{language === 'bn' ? 'সম্পাদনা' : 'Edit'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleInstructorStatus(inst.id, !inst.isActive)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                                inst.isActive
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                                  : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                              }`}
                            >
                              <Power className="w-3 h-3" />
                              <span>
                                {inst.isActive
                                  ? language === 'bn' ? 'বন্ধ' : 'Off'
                                  : language === 'bn' ? 'চালু' : 'On'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'instructor', record: inst })}
                              className="ml-auto inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 hover:bg-red-500/20 cursor-pointer"
                              aria-label="Delete Instructor"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : platformCourses.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-color)] p-8 text-center space-y-2">
                  <BookOpen className="w-8 h-8 text-[var(--text-tertiary)] mx-auto" />
                  <p className="text-sm font-bold text-[var(--text-primary)]">
                    {language === 'bn' ? 'এই প্ল্যাটফর্মে এখনো কোনো কোর্স নেই' : 'No Linked Courses'}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'কোর্স তৈরি বা সম্পাদনার সময় এই প্ল্যাটফর্মটি নির্বাচন করুন।'
                      : 'Select this platform inside Course Management when creating or editing a course.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-0.5">
                  {platformCourses.map((course) => {
                    const assignedCount = Array.isArray(course.instructorIds)
                      ? course.instructorIds.length
                      : 0;
                    return (
                      <div
                        key={course.id}
                        className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)]/70 p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate">
                            {language === 'bn' ? course.titleBn || course.title : course.title || course.titleBn}
                          </h4>
                          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                            {language === 'bn'
                              ? `${assignedCount} জন ইন্সট্রাক্টর যুক্ত • স্ট্যাটাস: ${course.status || 'available'}`
                              : `${assignedCount} instructor${assignedCount === 1 ? '' : 's'} assigned • Status: ${course.status || 'available'}`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openCourseDetails(course.id)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 hover:bg-blue-500/20 cursor-pointer shrink-0"
                        >
                          {language === 'bn' ? 'দেখুন' : 'Open'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Create / Edit Platform Modal */}
      {isPlatformModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-color)]">
              <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                {editingPlatform
                  ? language === 'bn' ? 'প্ল্যাটফর্ম সম্পাদনা' : 'Edit Platform'
                  : language === 'bn' ? 'নতুন প্ল্যাটফর্ম তৈরি' : 'Create Platform'}
              </h3>
              <button
                type="button"
                onClick={() => setIsPlatformModalOpen(false)}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSavePlatform} className="p-5 space-y-4">
              {/* Live Circular Thumbnail Preview */}
              <div className="flex flex-col items-center gap-2 py-2">
                <CircularDriveAvatar
                  src={platformForm.thumbnailUrl}
                  name={platformForm.name || 'P'}
                  variant="platform"
                  sizePx={400}
                  sizeClass="w-20 h-20"
                  textSizeClass="text-xl"
                  ringClass="ring-4 ring-blue-500/20"
                />
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {language === 'bn' ? 'লাইভ গোলাকার থাম্বনেইল প্রিভিউ' : 'Live Circular Thumbnail Preview'}
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-heading)] mb-1.5">
                  {language === 'bn' ? 'প্ল্যাটফর্মের নাম *' : 'Platform Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={platformForm.name}
                  onChange={(e) => setPlatformForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder={language === 'bn' ? "যেমন: Redwan's Method" : "e.g. Redwan's Method"}
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-heading)] mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-blue-500" />
                    {language === 'bn' ? 'Google Drive থাম্বনেইল লিংক' : 'Google Drive Thumbnail / Logo Link'}
                  </span>
                </label>
                <input
                  type="text"
                  value={platformForm.thumbnailUrl}
                  onChange={(e) =>
                    setPlatformForm((prev) => ({ ...prev, thumbnailUrl: e.target.value }))
                  }
                  placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                  className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                />
                <p className="text-[11px] text-[var(--text-tertiary)] mt-1">
                  {language === 'bn'
                    ? 'Google Drive ছবির শেয়ার লিংক ("Anyone with the link") পেস্ট করুন — স্টোরেজ আপলোড ছাড়াই কাজ করবে।'
                    : 'Paste any Google Drive share image link or HTTPS URL (no Firebase Storage upload needed).'}
                </p>
              </div>

              <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] cursor-pointer">
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  {language === 'bn' ? 'প্ল্যাটফর্ম সক্রিয় রাখুন' : 'Active Status'}
                </span>
                <input
                  type="checkbox"
                  checked={platformForm.isActive}
                  onChange={(e) =>
                    setPlatformForm((prev) => ({ ...prev, isActive: e.target.checked }))
                  }
                  className="w-4 h-4 accent-blue-600 cursor-pointer"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsPlatformModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSavingPlatform}
                  className="min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold bg-[var(--brand-primary)] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
                >
                  {isSavingPlatform
                    ? language === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'
                    : editingPlatform
                      ? language === 'bn' ? 'আপডেট করুন' : 'Update Platform'
                      : language === 'bn' ? 'তৈরি করুন' : 'Create Platform'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Instructor Modal */}
      {isInstructorModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-color)]">
              <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                {editingInstructor
                  ? language === 'bn' ? 'ইন্সট্রাক্টর সম্পাদনা' : 'Edit Instructor'
                  : language === 'bn' ? 'নতুন ইন্সট্রাক্টর যোগ' : 'Add Instructor'}
              </h3>
              <button
                type="button"
                onClick={() => setIsInstructorModalOpen(false)}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveInstructor} className="p-5 space-y-4">
              {/* Live Circular Profile Picture Preview */}
              <div className="flex flex-col items-center gap-2 py-2">
                <CircularDriveAvatar
                  src={instructorForm.photoUrl}
                  name={instructorForm.name || 'I'}
                  variant="instructor"
                  sizePx={400}
                  sizeClass="w-20 h-20"
                  textSizeClass="text-xl"
                  ringClass="ring-4 ring-indigo-500/20"
                />
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {language === 'bn' ? 'লাইভ প্রোফাইল ছবি প্রিভিউ' : 'Live Circular Profile Preview'}
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-heading)] mb-1.5">
                  {language === 'bn' ? 'সংশ্লিষ্ট প্ল্যাটফর্ম' : 'Associated Platform'}
                </label>
                <select
                  value={instructorForm.platformId}
                  onChange={(e) =>
                    setInstructorForm((prev) => ({ ...prev, platformId: e.target.value }))
                  }
                  disabled={Boolean(editingInstructor)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)] disabled:opacity-70"
                >
                  {platforms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {!p.isActive ? `(${language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-heading)] mb-1.5">
                  {language === 'bn' ? 'ইন্সট্রাক্টরের পূর্ণ নাম *' : 'Instructor Full Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={instructorForm.name}
                  onChange={(e) =>
                    setInstructorForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder={language === 'bn' ? 'যেমন: মো. রেদওয়ান আহমেদ' : 'e.g. Md. Redwan Ahmed'}
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-heading)] mb-1.5">
                  {language === 'bn' ? 'পদবি (Designation) *' : 'Designation *'}
                </label>
                <input
                  type="text"
                  required
                  value={instructorForm.designation}
                  onChange={(e) =>
                    setInstructorForm((prev) => ({ ...prev, designation: e.target.value }))
                  }
                  placeholder={language === 'bn' ? 'যেমন: সিনিয়র পদার্থবিজ্ঞান ইন্সট্রাক্টর' : 'e.g. Senior Physics Instructor'}
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-heading)] mb-1.5">
                  {language === 'bn' ? 'প্রোফাইল ছবি (Google Drive লিংক)' : 'Profile Picture (Google Drive Link)'}
                </label>
                <input
                  type="text"
                  value={instructorForm.photoUrl}
                  onChange={(e) =>
                    setInstructorForm((prev) => ({ ...prev, photoUrl: e.target.value }))
                  }
                  placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                  className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] cursor-pointer">
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  {language === 'bn' ? 'ইন্সট্রাক্টর সক্রিয় রাখুন' : 'Active Status'}
                </span>
                <input
                  type="checkbox"
                  checked={instructorForm.isActive}
                  onChange={(e) =>
                    setInstructorForm((prev) => ({ ...prev, isActive: e.target.checked }))
                  }
                  className="w-4 h-4 accent-indigo-600 cursor-pointer"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsInstructorModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSavingInstructor}
                  className="min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 cursor-pointer"
                >
                  {isSavingInstructor
                    ? language === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'
                    : editingInstructor
                      ? language === 'bn' ? 'আপডেট করুন' : 'Update Instructor'
                      : language === 'bn' ? 'যোগ করুন' : 'Add Instructor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Instructor Profile Preview Modal */}
      {previewInstructor && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-3xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-color)]">
              <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                {language === 'bn' ? 'ইন্সট্রাক্টর প্রোফাইল' : 'Instructor Profile'}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewInstructor(null)}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              <div className="flex flex-col items-center text-center space-y-2.5">
                <CircularDriveAvatar
                  src={previewInstructor.photoUrl}
                  name={previewInstructor.name}
                  variant="instructor"
                  sizePx={480}
                  sizeClass="w-24 h-24"
                  textSizeClass="text-2xl"
                />
                <h4 className="text-lg font-extrabold text-[var(--text-primary)]">
                  {previewInstructor.name}
                </h4>
                <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  {previewInstructor.designation}
                </p>
                {previewInstructorPlatform && (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)]">
                    <CircularDriveAvatar
                      src={previewInstructorPlatform.thumbnailUrl}
                      name={previewInstructorPlatform.name}
                      variant="platform"
                      sizePx={120}
                      sizeClass="w-5 h-5"
                      textSizeClass="text-[9px]"
                    />
                    <span>{previewInstructorPlatform.name}</span>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <h5 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  {language === 'bn'
                    ? `সংশ্লিষ্ট কোর্সসমূহ (${previewInstructorCourses.length})`
                    : `Associated Courses (${previewInstructorCourses.length})`}
                </h5>

                {previewInstructorCourses.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] p-4 rounded-xl bg-[var(--surface-secondary)] text-center">
                    {language === 'bn'
                      ? 'এই ইন্সট্রাক্টরের সাথে এখনো কোনো কোর্স যুক্ত নেই।'
                      : 'No courses assigned to this instructor yet.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {previewInstructorCourses.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)]"
                      >
                        <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {language === 'bn' ? c.titleBn || c.title : c.title || c.titleBn}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewInstructor(null);
                            openCourseDetails(c.id);
                          }}
                          className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                        >
                          {language === 'bn' ? 'খুলুন' : 'Open'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {previewInstructor.isActive && (
              <div className="px-5 py-3.5 border-t border-[var(--border-color)] flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const id = previewInstructor.id;
                    setPreviewInstructor(null);
                    openInstructorProfile(id);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'শিক্ষার্থী প্রোফাইল দেখুন' : 'Open Public Profile'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Guard / Confirmation Modal */}
      {deleteTarget && deleteGuardInfo && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  deleteGuardInfo.allowed
                    ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                }`}
              >
                {deleteGuardInfo.allowed ? (
                  <Trash2 className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                  {deleteGuardInfo.allowed
                    ? language === 'bn' ? 'স্থায়ীভাবে মুছে ফেলুন?' : 'Confirm Deletion'
                    : language === 'bn' ? 'মুছে ফেলা সুরক্ষিত' : 'Deletion Prevented'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {deleteGuardInfo.allowed
                    ? language === 'bn'
                      ? `"${deleteTarget.record.name}" স্থায়ীভাবে মুছে ফেলা হবে। আপনি কি নিশ্চিত?`
                      : `Are you sure you want to permanently delete "${deleteTarget.record.name}"?`
                    : language === 'bn'
                      ? deleteGuardInfo.reasonBn
                      : deleteGuardInfo.reasonEn}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold border border-[var(--border-color)] text-[var(--text-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>

              {deleteGuardInfo.allowed ? (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleConfirmDelete}
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-60 cursor-pointer"
                >
                  {isDeleting
                    ? language === 'bn' ? 'মুছছে...' : 'Deleting...'
                    : language === 'bn' ? 'হ্যাঁ, মুছুন' : 'Yes, Delete'}
                </button>
              ) : (
                deleteTarget.record.isActive && (
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={handleDeactivateInstead}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-60 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'নিষ্ক্রিয় করুন (Deactivate)' : 'Deactivate Instead'}</span>
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </AnimatedView>
  );
};
