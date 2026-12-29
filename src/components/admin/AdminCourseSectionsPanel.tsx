import React, { useEffect, useState } from 'react';
import {
  deleteCourseAnnouncement,
  isValidSafeExternalUrl,
  listCourseAnnouncements,
  resolveCourseOfficialChannel,
  resolveCourseOfficialGroup,
  saveCourseAnnouncement,
  toggleCourseAnnouncementPublished,
} from '../../lib/courseSectionsService';
import type {
  Course,
  CourseAnnouncement,
  CourseOfficialChannel,
  CourseOfficialGroup,
} from '../../types';
import {
  ChevronDown,
  ChevronUp,
  Edit2,
  Eye,
  EyeOff,
  Loader2,
  Megaphone,
  Plus,
  Radio,
  Save,
  Trash2,
  Users,
} from 'lucide-react';

interface AdminCourseSectionsPanelProps {
  course: Course;
  actorEmail: string;
  onUpdateCourse: (courseId: string, updated: Course) => Promise<boolean>;
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const AdminCourseSectionsPanel: React.FC<AdminCourseSectionsPanelProps> = ({
  course,
  actorEmail,
  onUpdateCourse,
  showToast,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [tab, setTab] = useState<'announcements' | 'group' | 'channel'>('announcements');

  // Announcements state
  const [announcements, setAnnouncements] = useState<CourseAnnouncement[]>([]);
  const [isLoadingAnn, setIsLoadingAnn] = useState(false);
  const [editingAnn, setEditingAnn] = useState<CourseAnnouncement | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annAttachment, setAnnAttachment] = useState('');
  const [annPublished, setAnnPublished] = useState(true);
  const [isSavingAnn, setIsSavingAnn] = useState(false);
  const [deletingAnnId, setDeletingAnnId] = useState<string | null>(null);

  // Official Group state
  const [groupForm, setGroupForm] = useState<CourseOfficialGroup>({
    name: '',
    platform: 'Telegram',
    url: '',
    description: '',
    isVisible: true,
  });
  const [isSavingGroup, setIsSavingGroup] = useState(false);

  // Official Channel state
  const [channelForm, setChannelForm] = useState<CourseOfficialChannel>({
    title: '',
    platform: 'Telegram',
    url: '',
    description: '',
    isVisible: true,
  });
  const [isSavingChannel, setIsSavingChannel] = useState(false);

  useEffect(() => {
    const resolvedGroup = resolveCourseOfficialGroup(course);
    setGroupForm(
      resolvedGroup || {
        name: '',
        platform: 'Telegram',
        url: '',
        description: '',
        isVisible: true,
      }
    );
    const resolvedChannel = resolveCourseOfficialChannel(course);
    setChannelForm(
      resolvedChannel || {
        title: '',
        platform: 'Telegram',
        url: '',
        description: '',
        isVisible: true,
      }
    );
    setEditingAnn(null);
    setAnnTitle('');
    setAnnMessage('');
    setAnnAttachment('');
    setAnnPublished(true);
  }, [course.id]);

  useEffect(() => {
    if (!isOpen || tab !== 'announcements') return;
    let cancelled = false;
    setIsLoadingAnn(true);
    listCourseAnnouncements(course.id, { includeUnpublished: true })
      .then((items) => {
        if (!cancelled) setAnnouncements(items);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAnn(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, tab, course.id]);

  const resetAnnForm = () => {
    setEditingAnn(null);
    setAnnTitle('');
    setAnnMessage('');
    setAnnAttachment('');
    setAnnPublished(true);
  };

  const handleSaveAnn = async () => {
    if (!annTitle.trim() || !annMessage.trim()) {
      showToast('Announcement title and message are required.', 'warning');
      return;
    }
    setIsSavingAnn(true);
    try {
      const saved = await saveCourseAnnouncement({
        existing: editingAnn,
        courseId: course.id,
        title: annTitle,
        message: annMessage,
        attachmentUrl: annAttachment || null,
        isPublished: annPublished,
        actorEmail,
      });
      setAnnouncements((prev) => {
        const exists = prev.some((a) => a.id === saved.id);
        return exists
          ? prev.map((a) => (a.id === saved.id ? saved : a))
          : [saved, ...prev];
      });
      resetAnnForm();
      showToast(editingAnn ? 'Announcement updated.' : 'Announcement added.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to save announcement.', 'error');
    } finally {
      setIsSavingAnn(false);
    }
  };

  const handleToggleAnn = async (ann: CourseAnnouncement) => {
    try {
      const updated = await toggleCourseAnnouncementPublished(ann, !ann.isPublished, actorEmail);
      setAnnouncements((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      showToast(updated.isPublished ? 'Announcement published.' : 'Announcement unpublished.', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Failed to update status.', 'error');
    }
  };

  const handleDeleteAnn = async (annId: string) => {
    setDeletingAnnId(annId);
    try {
      await deleteCourseAnnouncement(annId);
      setAnnouncements((prev) => prev.filter((a) => a.id !== annId));
      if (editingAnn?.id === annId) resetAnnForm();
      showToast('Announcement deleted.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete announcement.', 'error');
    } finally {
      setDeletingAnnId(null);
    }
  };

  const handleSaveGroup = async () => {
    if (groupForm.url.trim() && !isValidSafeExternalUrl(groupForm.url)) {
      showToast('Group URL must start with https:// or http://', 'warning');
      return;
    }
    setIsSavingGroup(true);
    try {
      const payload: CourseOfficialGroup | null =
        groupForm.name.trim() || groupForm.url.trim()
          ? {
              name: groupForm.name.trim() || `${course.title} Student Group`,
              platform: groupForm.platform.trim() || 'Telegram',
              url: groupForm.url.trim(),
              description: (groupForm.description || '').trim(),
              isVisible: Boolean(groupForm.isVisible),
              updatedAt: new Date().toISOString(),
            }
          : null;
      const ok = await onUpdateCourse(course.id, {
        ...course,
        officialGroup: payload,
      });
      if (ok) showToast('Official Student Group saved.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to save group.', 'error');
    } finally {
      setIsSavingGroup(false);
    }
  };

  const handleSaveChannel = async () => {
    if (channelForm.url.trim() && !isValidSafeExternalUrl(channelForm.url)) {
      showToast('Channel URL must start with https:// or http://', 'warning');
      return;
    }
    setIsSavingChannel(true);
    try {
      const payload: CourseOfficialChannel | null =
        channelForm.title.trim() || channelForm.url.trim()
          ? {
              title: channelForm.title.trim() || `${course.title} Official Channel`,
              platform: channelForm.platform.trim() || 'Telegram',
              url: channelForm.url.trim(),
              description: (channelForm.description || '').trim(),
              isVisible: Boolean(channelForm.isVisible),
              updatedAt: new Date().toISOString(),
            }
          : null;
      const ok = await onUpdateCourse(course.id, {
        ...course,
        officialChannel: payload,
      });
      if (ok) showToast('Official Channel saved.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to save channel.', 'error');
    } finally {
      setIsSavingChannel(false);
    }
  };

  return (
    <div
      id="admin-course-sections-panel"
      className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-secondary)]/60 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Megaphone className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
              Course Dashboard Sections (Announcements, Group, Channel)
            </p>
            <p className="text-[11px] text-[var(--text-secondary)] truncate">
              Scoped exclusively to {course.titleBn || course.title}
            </p>
          </div>
        </div>
        {isOpen ? (
          <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        )}
      </button>

      {isOpen && (
        <div className="p-4 border-t border-[var(--border-color)] space-y-4 bg-[var(--surface-secondary)]/25">
          {/* Sub-tabs */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
            {[
              { id: 'announcements' as const, label: 'Announcements', icon: Megaphone },
              { id: 'group' as const, label: 'Group', icon: Users },
              { id: 'channel' as const, label: 'Channel', icon: Radio },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] shadow-2xs border border-[var(--border-color)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {tab === 'announcements' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2.5">
                <p className="text-xs font-bold text-[var(--text-heading)]">
                  {editingAnn ? 'Edit Announcement' : 'Add Course Announcement'}
                </p>
                <input
                  type="text"
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Announcement title"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
                <textarea
                  rows={3}
                  value={annMessage}
                  onChange={(e) => setAnnMessage(e.target.value)}
                  placeholder="Write announcement details..."
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)] resize-y"
                />
                <input
                  type="url"
                  value={annAttachment}
                  onChange={(e) => setAnnAttachment(e.target.value)}
                  placeholder="Optional attachment / link URL (https://...)"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={annPublished}
                      onChange={(e) => setAnnPublished(e.target.checked)}
                      className="rounded accent-[var(--brand-primary)]"
                    />
                    <span>Published (visible to students)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    {editingAnn && (
                      <button
                        type="button"
                        onClick={resetAnnForm}
                        className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isSavingAnn}
                      onClick={() => void handleSaveAnn()}
                      className="px-3.5 py-1.5 rounded-lg btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isSavingAnn ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : editingAnn ? (
                        <Save className="w-3.5 h-3.5" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>{editingAnn ? 'Update' : 'Add'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {isLoadingAnn ? (
                <div className="py-4 flex justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--brand-primary)]" />
                </div>
              ) : announcements.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] text-center py-2">
                  No announcements added for this course yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {announcements.map((ann) => (
                    <div
                      key={ann.id}
                      className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-bold text-[var(--text-heading)] truncate">
                            {ann.title}
                          </p>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              ann.isPublished
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {ann.isPublished ? 'Published' : 'Draft'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">
                          {ann.message}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleAnn(ann)}
                          title={ann.isPublished ? 'Unpublish' : 'Publish'}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer"
                        >
                          {ann.isPublished ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAnn(ann);
                            setAnnTitle(ann.title);
                            setAnnMessage(ann.message);
                            setAnnAttachment(ann.attachmentUrl || '');
                            setAnnPublished(ann.isPublished);
                          }}
                          title="Edit"
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingAnnId === ann.id}
                          onClick={() => void handleDeleteAnn(ann.id)}
                          title="Delete"
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--error-text)] hover:bg-[var(--error-soft)] cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'group' && (
            <div className="p-3.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={groupForm.name}
                  onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
                  placeholder="Group name (e.g. SSC 27 Science Group)"
                  className="px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
                <input
                  type="text"
                  value={groupForm.platform}
                  onChange={(e) => setGroupForm({ ...groupForm, platform: e.target.value })}
                  placeholder="Platform (WhatsApp / Telegram / Facebook)"
                  className="px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
              </div>
              <input
                type="url"
                value={groupForm.url}
                onChange={(e) => setGroupForm({ ...groupForm, url: e.target.value })}
                placeholder="https://t.me/... or https://chat.whatsapp.com/..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
              />
              <input
                type="text"
                value={groupForm.description || ''}
                onChange={(e) => setGroupForm({ ...groupForm, description: e.target.value })}
                placeholder="Optional short description"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
              />
              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={groupForm.isVisible}
                    onChange={(e) => setGroupForm({ ...groupForm, isVisible: e.target.checked })}
                    className="rounded accent-[var(--brand-primary)]"
                  />
                  <span>Visible to enrolled students</span>
                </label>
                <button
                  type="button"
                  disabled={isSavingGroup}
                  onClick={() => void handleSaveGroup()}
                  className="px-4 py-1.5 rounded-lg btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isSavingGroup ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Group</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'channel' && (
            <div className="p-3.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={channelForm.title}
                  onChange={(e) => setChannelForm({ ...channelForm, title: e.target.value })}
                  placeholder="Channel title (e.g. Nexora Official Updates)"
                  className="px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
                <input
                  type="text"
                  value={channelForm.platform}
                  onChange={(e) => setChannelForm({ ...channelForm, platform: e.target.value })}
                  placeholder="Platform (Telegram / YouTube / WhatsApp)"
                  className="px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
              </div>
              <input
                type="url"
                value={channelForm.url}
                onChange={(e) => setChannelForm({ ...channelForm, url: e.target.value })}
                placeholder="https://t.me/..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
              />
              <input
                type="text"
                value={channelForm.description || ''}
                onChange={(e) => setChannelForm({ ...channelForm, description: e.target.value })}
                placeholder="Optional short description"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
              />
              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={channelForm.isVisible}
                    onChange={(e) => setChannelForm({ ...channelForm, isVisible: e.target.checked })}
                    className="rounded accent-[var(--brand-primary)]"
                  />
                  <span>Visible to enrolled students</span>
                </label>
                <button
                  type="button"
                  disabled={isSavingChannel}
                  onClick={() => void handleSaveChannel()}
                  className="px-4 py-1.5 rounded-lg btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isSavingChannel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Channel</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
