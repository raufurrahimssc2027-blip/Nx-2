import React, { useState, useEffect } from 'react';
import { Subject, Course } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import {
  XCircle,
  GripVertical,
  ArrowUp,
  ArrowDown,
  Save,
  RotateCcw,
  Layers,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  BookOpen
} from 'lucide-react';

interface AdminSubjectReorderModalProps {
  isOpen: boolean;
  onClose: () => void;
  course: Course;
  onSave: (reorderedSubjects: Subject[]) => Promise<void>;
  isSaving: boolean;
}

export const AdminSubjectReorderModal: React.FC<AdminSubjectReorderModalProps> = ({
  isOpen,
  onClose,
  course,
  onSave,
  isSaving,
}) => {
  const { language, t } = useLanguage();
  const [items, setItems] = useState<Subject[]>([]);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [hasChanges, setHasChanges] = useState<boolean>(false);

  // Initialize ordered list from course.subjects
  useEffect(() => {
    if (course && Array.isArray(course.subjects)) {
      const initialSorted = [...course.subjects].sort((a, b) => {
        const orderA = typeof a.sortOrder === 'number' && !isNaN(a.sortOrder)
          ? a.sortOrder
          : (typeof a.order === 'number' && !isNaN(a.order) ? a.order : 9999);
        const orderB = typeof b.sortOrder === 'number' && !isNaN(b.sortOrder)
          ? b.sortOrder
          : (typeof b.order === 'number' && !isNaN(b.order) ? b.order : 9999);
        return orderA - orderB;
      });
      setItems(initialSorted);
      setHasChanges(false);
    }
  }, [course, isOpen]);

  if (!isOpen) return null;

  const handleMoveUp = (index: number) => {
    if (index <= 0) return;
    const newItems = [...items];
    const temp = newItems[index];
    newItems[index] = newItems[index - 1];
    newItems[index - 1] = temp;
    setItems(newItems);
    setHasChanges(true);
  };

  const handleMoveDown = (index: number) => {
    if (index >= items.length - 1) return;
    const newItems = [...items];
    const temp = newItems[index];
    newItems[index] = newItems[index + 1];
    newItems[index + 1] = temp;
    setItems(newItems);
    setHasChanges(true);
  };

  // Drag & Drop handlers
  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', index.toString());
    } catch {
      // ignore
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>, targetIndex: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === targetIndex) {
      setDraggedIndex(null);
      setDragOverIndex(null);
      return;
    }

    const updated = [...items];
    const [removed] = updated.splice(draggedIndex, 1);
    updated.splice(targetIndex, 0, removed);

    setItems(updated);
    setHasChanges(true);
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleReset = () => {
    if (course && Array.isArray(course.subjects)) {
      const initialSorted = [...course.subjects].sort((a, b) => {
        const orderA = typeof a.sortOrder === 'number' && !isNaN(a.sortOrder)
          ? a.sortOrder
          : (typeof a.order === 'number' && !isNaN(a.order) ? a.order : 9999);
        const orderB = typeof b.sortOrder === 'number' && !isNaN(b.sortOrder)
          ? b.sortOrder
          : (typeof b.order === 'number' && !isNaN(b.order) ? b.order : 9999);
        return orderA - orderB;
      });
      setItems(initialSorted);
      setHasChanges(false);
    }
  };

  const handleSave = async () => {
    const updatedSubjects = items.map((sub, idx) => ({
      ...sub,
      order: idx + 1,
      sortOrder: idx + 1,
    }));
    await onSave(updatedSubjects);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none">
      <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain text-left transition-all">
        
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center border border-[var(--brand-primary)]/20 shadow-2xs">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'বিষয়সমূহের ক্রম সাজান' : 'Reorder Course Subjects'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] truncate max-w-xs sm:max-w-md">
                {course.titleBn || course.title}
              </p>
            </div>
          </div>
          <button
            id="btn-close-reorder-subjects-modal"
            type="button"
            onClick={onClose}
            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
          >
            <XCircle className="w-5 h-5" />
          </button>
        </div>

        {/* Info Box */}
        <div className="p-3.5 rounded-2xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/20 text-xs text-[var(--text-primary)] space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-[var(--brand-primary)]">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{language === 'bn' ? 'স্মার্ট সাবজেক্ট অর্ডারিং' : 'Smart Subject Ordering'}</span>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
            {language === 'bn'
              ? 'আইটেম ধরে টেনে (Drag & Drop) অথবা উপরে/নিচে তীর বোতামে ক্লিক করে নতুন ক্রম নির্ধারণ করুন। সংরক্ষণ করার সাথে সাথে কোর্স, লার্ন এবং কুইজ সেকশনে এই একই ক্রম প্রদর্শিত হবে।'
              : 'Drag & drop or click Move Up / Move Down to change display order. Saving will automatically sync across Courses, Learn, and Quiz.'}
          </p>
        </div>

        {/* Empty State */}
        {items.length === 0 ? (
          <div className="p-8 text-center border-2 border-dashed border-[var(--border-color)] rounded-2xl">
            <BookOpen className="w-8 h-8 text-[var(--text-disabled)] mx-auto mb-2" />
            <p className="text-xs text-[var(--text-secondary)]">
              {language === 'bn' ? 'এই কোর্সে কোনো বিষয় যুক্ত নেই' : 'No subjects in this course'}
            </p>
          </div>
        ) : (
          /* Reorderable List */
          <div className="space-y-2 max-h-[50dvh] overflow-y-auto overscroll-contain pr-1">
            {items.map((subject, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === items.length - 1;
              const isDragging = draggedIndex === idx;
              const isOver = dragOverIndex === idx && draggedIndex !== idx;
              const title = subject.titleBn || subject.title || '';
              const chaptersCount = subject.chapters?.length || 0;
              const lecturesCount = subject.classes?.length || subject.classesCount || 0;

              return (
                <div
                  key={subject.id}
                  id={`reorder-subject-row-${subject.id}`}
                  draggable
                  onDragStart={(e) => handleDragStart(e, idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDragEnd={handleDragEnd}
                  onDrop={(e) => handleDrop(e, idx)}
                  data-glow={isOver ? 'brand' : undefined}
                  data-glow-level={isOver ? '1' : undefined}
                  data-glow-selected={isOver ? 'true' : undefined}
                  className={`flex items-center justify-between p-3 rounded-2xl border transition-all select-none ${
                    isDragging
                      ? 'opacity-40 border-dashed border-[var(--brand-primary)] bg-[var(--brand-soft)]/20 scale-[0.98]'
                      : isOver
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]/30 adaptive-glow-edge'
                      : 'border-[var(--border-color)] bg-[var(--surface-secondary)]/60 hover:bg-[var(--surface-secondary)] hover:border-[var(--brand-primary)]/30'
                  }`}
                >
                  {/* Left: Drag Handle & Number Badge & Title */}
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    <div
                      className="cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 rounded-lg hover:bg-[var(--surface-primary)] transition-colors"
                      title={language === 'bn' ? 'টেনে তুলুন বা নামান' : 'Drag to reorder'}
                    >
                      <GripVertical className="w-4 h-4" />
                    </div>

                    <div className="w-7 h-7 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-center shrink-0 shadow-2xs font-inter text-xs font-extrabold text-[var(--brand-primary)]">
                      {idx + 1}
                    </div>

                    <div className="min-w-0">
                      <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
                        {title}
                      </h4>
                      <div className="flex items-center gap-2 text-[10px] text-[var(--text-secondary)]">
                        <span>
                          {chaptersCount} {language === 'bn' ? 'অধ্যায়' : 'Chapters'}
                        </span>
                        <span>•</span>
                        <span>
                          {lecturesCount} {language === 'bn' ? 'ক্লাস' : 'Lectures'}
                        </span>
                        <span className="font-mono text-[9px] px-1.5 py-0.2 rounded-md bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-muted)]">
                          sortOrder: {idx + 1}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Move Up / Move Down Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      id={`btn-reorder-up-${subject.id}`}
                      type="button"
                      onClick={() => handleMoveUp(idx)}
                      disabled={isFirst || isSaving}
                      className="p-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-[var(--text-primary)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand-primary)] hover:border-[var(--brand-primary)]/30 transition-all disabled:opacity-30 disabled:pointer-events-none cursor-pointer shadow-2xs active:scale-95"
                      title={language === 'bn' ? 'উপরে নিন' : 'Move Up'}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>

                    <button
                      id={`btn-reorder-down-${subject.id}`}
                      type="button"
                      onClick={() => handleMoveDown(idx)}
                      disabled={isLast || isSaving}
                      className="p-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-[var(--text-primary)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand-primary)] hover:border-[var(--brand-primary)]/30 transition-all disabled:opacity-30 disabled:pointer-events-none cursor-pointer shadow-2xs active:scale-95"
                      title={language === 'bn' ? 'নিচে নিন' : 'Move Down'}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-3 border-t border-[var(--border-color)] gap-2 flex-wrap">
          <button
            id="btn-reorder-reset"
            type="button"
            onClick={handleReset}
            disabled={!hasChanges || isSaving}
            className="px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-40 disabled:pointer-events-none"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'পূর্বের অবস্থায় রিসেট' : 'Reset'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              id="btn-reorder-cancel"
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-3.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer disabled:opacity-50"
            >
              {language === 'bn' ? 'বাতিল' : 'Cancel'}
            </button>

            <button
              id="btn-reorder-save"
              type="button"
              onClick={handleSave}
              disabled={isSaving || (!hasChanges && items.length > 0 && items.every((s, i) => s.sortOrder === i + 1))}
              className="px-4 py-1.5 text-xs font-semibold btn-nexora-primary rounded-xl shadow-sm inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-all active:scale-95"
            >
              {isSaving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>{language === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'}</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'নতুন ক্রম সংরক্ষণ করুন' : 'Save Order'}</span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
