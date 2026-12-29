import React, { useEffect, useMemo, useState } from 'react';
import { SscSubjectCode } from '../../types';
import {
  VERIFIED_BANGLADESH_SSC_SUBJECT_CODES,
  listSscSubjectCodes,
  saveSscSubjectCode,
  seedVerifiedBangladeshSscCodes,
  toggleSscSubjectCodeActive,
} from '../../lib/subjectCodeService';
import { AnimatedView } from '../common/AnimatedView';
import {
  BookMarked,
  CheckCircle2,
  Database,
  Edit2,
  Hash,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  X,
} from 'lucide-react';

interface AdminSscSubjectCodeManagerProps {
  actorEmail: string;
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const AdminSscSubjectCodeManager: React.FC<AdminSscSubjectCodeManagerProps> = ({
  actorEmail,
  showToast,
}) => {
  const [subjectCodes, setSubjectCodes] = useState<SscSubjectCode[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSeeding, setIsSeeding] = useState<boolean>(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'inactive' | 'optional'>('all');

  // Add/Edit Modal State
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingEntry, setEditingEntry] = useState<SscSubjectCode | null>(null);
  const [formSubjectName, setFormSubjectName] = useState<string>('');
  const [formSubjectNameBn, setFormSubjectNameBn] = useState<string>('');
  const [formSubjectCode, setFormSubjectCode] = useState<string>('');
  const [formEducationLevel, setFormEducationLevel] = useState<string>('SSC');
  const [formGroupName, setFormGroupName] = useState<string>('Compulsory');
  const [formIsOptional, setFormIsOptional] = useState<boolean>(false);
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadLibrary = async () => {
    setIsLoading(true);
    try {
      const list = await listSscSubjectCodes();
      setSubjectCodes(list);
    } catch (err: any) {
      showToast(err?.message || 'Subject code library load failed.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadLibrary();
  }, []);

  const missingVerifiedCount = useMemo(() => {
    const existingIds = new Set(subjectCodes.map((s) => s.id));
    return VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.filter((item) => !existingIds.has(item.id)).length;
  }, [subjectCodes]);

  const handleLoadVerifiedCodes = async () => {
    setIsSeeding(true);
    try {
      const existingIds = subjectCodes.map((s) => s.id);
      const res = await seedVerifiedBangladeshSscCodes(actorEmail, existingIds);
      if (res.addedCount > 0) {
        showToast(`${res.addedCount} verified Bangladesh SSC subject codes added to library.`, 'success');
        await loadLibrary();
      } else {
        showToast('All verified Bangladesh SSC subject codes are already present.', 'info');
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load verified Bangladesh SSC codes.', 'error');
    } finally {
      setIsSeeding(false);
    }
  };

  const openAddModal = () => {
    setEditingEntry(null);
    setFormSubjectName('');
    setFormSubjectNameBn('');
    setFormSubjectCode('');
    setFormEducationLevel('SSC');
    setFormGroupName('Compulsory');
    setFormIsOptional(false);
    setFormIsActive(true);
    setIsModalOpen(true);
  };

  const openEditModal = (entry: SscSubjectCode) => {
    setEditingEntry(entry);
    setFormSubjectName(entry.subjectName);
    setFormSubjectNameBn(entry.subjectNameBn || '');
    setFormSubjectCode(entry.subjectCode);
    setFormEducationLevel(entry.educationLevel || 'SSC');
    setFormGroupName(entry.groupName || 'Compulsory');
    setFormIsOptional(Boolean(entry.isOptional));
    setFormIsActive(Boolean(entry.isActive));
    setIsModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formSubjectName.trim() || !formSubjectCode.trim()) {
      showToast('Subject Name and Subject Code are required.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      await saveSscSubjectCode({
        id: editingEntry?.id,
        subjectName: formSubjectName,
        subjectNameBn: formSubjectNameBn,
        subjectCode: formSubjectCode,
        educationLevel: formEducationLevel,
        groupName: formGroupName,
        isOptional: formIsOptional,
        isActive: formIsActive,
        actorEmail,
      });
      showToast(
        editingEntry ? 'Subject code updated successfully.' : 'New subject code added to library.',
        'success'
      );
      setIsModalOpen(false);
      await loadLibrary();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save subject code.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (entry: SscSubjectCode) => {
    setTogglingId(entry.id);
    try {
      await toggleSscSubjectCodeActive(entry.id, !entry.isActive, actorEmail);
      setSubjectCodes((prev) =>
        prev.map((item) =>
          item.id === entry.id ? { ...item, isActive: !entry.isActive, updatedAt: new Date().toISOString() } : item
        )
      );
      showToast(
        `${entry.subjectName} (${entry.subjectCode}) ${!entry.isActive ? 'activated' : 'deactivated'}.`,
        'info'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to update status.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const filteredCodes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return subjectCodes.filter((item) => {
      if (filterMode === 'active' && !item.isActive) return false;
      if (filterMode === 'inactive' && item.isActive) return false;
      if (filterMode === 'optional' && !item.isOptional) return false;

      if (!q) return true;
      return (
        item.subjectCode.toLowerCase().includes(q) ||
        item.subjectName.toLowerCase().includes(q) ||
        (item.subjectNameBn && item.subjectNameBn.toLowerCase().includes(q)) ||
        (item.groupName && item.groupName.toLowerCase().includes(q))
      );
    });
  }, [subjectCodes, filterMode, searchTerm]);

  const activeCount = useMemo(() => subjectCodes.filter((s) => s.isActive).length, [subjectCodes]);
  const optionalCount = useMemo(() => subjectCodes.filter((s) => s.isOptional).length, [subjectCodes]);

  return (
    <div className="space-y-5">
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 flex items-center justify-center shrink-0">
                <BookMarked className="w-5 h-5" />
              </div>
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  Bangladesh SSC Subject Code Library
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                  Verified NCTB / BISE SSC subject codes. Selecting a Subject during OMR Exam creation automatically loads its active code from this library.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {missingVerifiedCount > 0 && (
                <button
                  onClick={handleLoadVerifiedCodes}
                  disabled={isSeeding}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSeeding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                  <span>
                    Load Verified SSC Codes ({missingVerifiedCount})
                  </span>
                </button>
              )}

              <button
                onClick={openAddModal}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Subject Code</span>
              </button>

              <button
                onClick={loadLibrary}
                disabled={isLoading}
                className="px-3 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)] font-semibold">Total Codes</div>
              <div className="text-lg font-bold text-[var(--text-heading)]">{subjectCodes.length}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)] font-semibold">Active Codes</div>
              <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{activeCount}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)] font-semibold">Optional Subjects</div>
              <div className="text-lg font-bold text-amber-600 dark:text-amber-400">{optionalCount}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
              <div className="text-[11px] text-[var(--text-secondary)] font-semibold">Verified Catalog</div>
              <div className="text-lg font-bold text-indigo-600 dark:text-indigo-400">
                {VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.length} BISE
              </div>
            </div>
          </div>
        </div>
      </AnimatedView>

      {/* Search & Filter Toolbar */}
      <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search subject name, বাংলা or code (e.g. 136)..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${subjectCodes.length})` },
              { id: 'active', label: `Active (${activeCount})` },
              { id: 'inactive', label: `Inactive (${subjectCodes.length - activeCount})` },
              { id: 'optional', label: `Optional (${optionalCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterMode(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                filterMode === tab.id
                  ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Library Grid */}
      {isLoading ? (
        <div className="p-12 text-center text-xs text-[var(--text-secondary)] space-y-2">
          <Loader2 className="w-7 h-7 animate-spin text-[var(--brand-primary)] mx-auto" />
          <div>Loading SSC Subject Code Library...</div>
        </div>
      ) : subjectCodes.length === 0 ? (
        <div className="p-10 rounded-3xl border border-dashed border-[var(--border-color)] bg-[var(--surface-primary)] text-center space-y-3">
          <Database className="w-10 h-10 text-indigo-500 mx-auto" />
          <h4 className="text-sm font-bold text-[var(--text-heading)]">
            No SSC Subject Codes Saved Yet
          </h4>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Load the {VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.length} verified Bangladesh Education Board (NCTB / BISE) SSC subject codes or add custom subject codes manually.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              onClick={handleLoadVerifiedCodes}
              disabled={isSeeding}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSeeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
              <span>Load Verified Bangladesh SSC Codes</span>
            </button>
            <button
              onClick={openAddModal}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Custom Subject Code</span>
            </button>
          </div>
        </div>
      ) : filteredCodes.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-center text-xs text-[var(--text-secondary)]">
          No subject codes match "{searchTerm}".
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredCodes.map((item) => (
            <div
              key={item.id}
              className={`p-4 rounded-2xl bg-[var(--surface-primary)] border transition-all flex flex-col justify-between gap-3 ${
                item.isActive
                  ? 'border-[var(--border-color)] hover:border-[var(--brand-primary)]/40'
                  : 'border-rose-500/25 opacity-75'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="px-2.5 py-1.5 rounded-xl bg-[var(--brand-primary)]/10 text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 font-mono font-black text-sm shrink-0 flex items-center gap-1">
                    <Hash className="w-3.5 h-3.5" />
                    <span>{item.subjectCode}</span>
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-[var(--text-heading)] leading-snug break-words">
                      {item.subjectName}
                    </h4>
                    {item.subjectNameBn && (
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5 break-words">
                        {item.subjectNameBn}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-color)]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                    {item.educationLevel}
                  </span>
                  {item.groupName && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
                      {item.groupName}
                    </span>
                  )}
                  {item.isOptional && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      Optional
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => handleToggleActive(item)}
                    disabled={togglingId === item.id}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-all ${
                      item.isActive
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20'
                    }`}
                    title="Activate or Deactivate Subject Code"
                  >
                    {togglingId === item.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : item.isActive ? (
                      <ToggleRight className="w-3.5 h-3.5" />
                    ) : (
                      <ToggleLeft className="w-3.5 h-3.5" />
                    )}
                    <span>{item.isActive ? 'Active' : 'Inactive'}</span>
                  </button>

                  <button
                    onClick={() => openEditModal(item)}
                    className="p-1.5 rounded-lg bg-[var(--surface-secondary)] hover:bg-amber-500/10 hover:text-amber-600 text-[var(--text-secondary)] border border-[var(--border-color)] cursor-pointer"
                    title="Edit Subject Code"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ADD / EDIT MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <BookMarked className="w-5 h-5 text-indigo-500" />
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {editingEntry ? 'Edit SSC Subject Code' : 'Add SSC Subject Code'}
                </h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEntry} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">
                    Subject Code <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 136"
                    value={formSubjectCode}
                    onChange={(e) => setFormSubjectCode(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">
                    Education Level <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="SSC"
                    value={formEducationLevel}
                    onChange={(e) => setFormEducationLevel(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-[var(--text-heading)]">
                  Subject Name (English) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Physics"
                  value={formSubjectName}
                  onChange={(e) => setFormSubjectName(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-[var(--text-heading)]">
                  Subject Name (বাংলা)
                </label>
                <input
                  type="text"
                  placeholder="যেমন: পদার্থবিজ্ঞান"
                  value={formSubjectNameBn}
                  onChange={(e) => setFormSubjectNameBn(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-[var(--text-heading)]">
                  Group / Category
                </label>
                <input
                  type="text"
                  placeholder="Compulsory / Science / Humanities / Business Studies"
                  value={formGroupName}
                  onChange={(e) => setFormGroupName(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <label className="p-3 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center gap-2 cursor-pointer font-semibold text-[var(--text-heading)]">
                  <input
                    type="checkbox"
                    checked={formIsOptional}
                    onChange={(e) => setFormIsOptional(e.target.checked)}
                    className="w-4 h-4 rounded text-[var(--brand-primary)]"
                  />
                  <span>Optional Subject (4th)</span>
                </label>

                <button
                  type="button"
                  onClick={() => setFormIsActive((prev) => !prev)}
                  className={`p-3 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                    formIsActive
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30'
                  }`}
                >
                  {formIsActive ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                  <span>{formIsActive ? 'Active' : 'Inactive'}</span>
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] text-white font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{editingEntry ? 'Save Changes' : 'Add Code'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
