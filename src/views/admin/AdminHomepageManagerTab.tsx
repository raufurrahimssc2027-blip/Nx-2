import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  HomepageConfiguration,
  HomepageSection,
  HomepageBanner,
  HomepageAnnouncement,
  DEFAULT_HOMEPAGE_CONFIG,
} from '../../types/homepage';
import {
  getHomepageConfiguration,
  saveHomepageConfiguration,
} from '../../services/homepageService';
import { storage, db } from '../../lib/firebase';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import {
  LayoutDashboard,
  Layers,
  Image as ImageIcon,
  Megaphone,
  Eye,
  Save,
  Send,
  Plus,
  Trash2,
  Edit2,
  MoveUp,
  MoveDown,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Sparkles,
} from 'lucide-react';

export const AdminHomepageManagerTab: React.FC = () => {
  const { language, t } = useLanguage();
  const { showToast, currentUser } = useApp();

  const [config, setConfig] = useState<HomepageConfiguration>(DEFAULT_HOMEPAGE_CONFIG);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState<boolean>(false);

  // Sub-tabs for Homepage Manager: 'sections' | 'banners' | 'announcements' | 'preview'
  const [activeSubTab, setActiveSubTab] = useState<'sections' | 'banners' | 'announcements' | 'preview'>('sections');

  // Banner modal state
  const [editingBanner, setEditingBanner] = useState<HomepageBanner | null>(null);
  const [isBannerModalOpen, setIsBannerModalOpen] = useState<boolean>(false);
  const [bannerForm, setBannerForm] = useState<{
    title: string;
    titleBn: string;
    subtitle: string;
    subtitleBn: string;
    imageUrl: string;
    linkUrl: string;
    actionText: string;
    actionTextBn: string;
    isVisible: boolean;
  }>({
    title: '',
    titleBn: '',
    subtitle: '',
    subtitleBn: '',
    imageUrl: '',
    linkUrl: '',
    actionText: '',
    actionTextBn: '',
    isVisible: true,
  });
  const [uploadingImage, setUploadingImage] = useState<boolean>(false);

  // Announcement modal state
  const [editingAnnouncement, setEditingAnnouncement] = useState<HomepageAnnouncement | null>(null);
  const [isAnnouncementModalOpen, setIsAnnouncementModalOpen] = useState<boolean>(false);
  const [announcementForm, setAnnouncementForm] = useState<{
    message: string;
    messageBn: string;
    linkUrl: string;
    linkText: string;
    linkTextBn: string;
    type: 'info' | 'warning' | 'success' | 'urgent';
    isVisible: boolean;
  }>({
    message: '',
    messageBn: '',
    linkUrl: '',
    linkText: '',
    linkTextBn: '',
    type: 'info',
    isVisible: true,
  });

  useEffect(() => {
    loadConfig();
  }, []);

  const loadConfig = async () => {
    setIsLoading(true);
    try {
      const remoteConfig = await getHomepageConfiguration();
      setConfig(remoteConfig);
    } catch (err) {
      console.error('Failed to load homepage configuration:', err);
      showToast(language === 'bn' ? 'হোমপেজ কনফিগারেশন লোড করতে ব্যর্থ হয়েছে।' : 'Failed to load homepage configuration.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async (publishingState?: 'published' | 'draft') => {
    setIsSaving(true);
    try {
      const payload: HomepageConfiguration = {
        ...config,
        publishingState: publishingState || config.publishingState,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.email || currentUser?.name || 'admin',
        version: (config.version || 1) + 1,
      };
      await saveHomepageConfiguration(payload, currentUser?.email || 'admin');
      setConfig(payload);
      showToast(
        language === 'bn'
          ? publishingState === 'published'
            ? 'হোমপেজ সফলভাবে প্রকাশিত হয়েছে!'
            : 'হোমপেজ ড্রাফট সংরক্ষিত হয়েছে!'
          : publishingState === 'published'
          ? 'Homepage published successfully!'
          : 'Homepage draft saved successfully!',
        'success'
      );
    } catch (err) {
      console.error('Failed to save homepage config:', err);
      showToast(language === 'bn' ? 'সংরক্ষণ করতে ব্যর্থ হয়েছে।' : 'Failed to save configuration.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Section handlers
  const handleToggleSection = (sectionId: string) => {
    const updated = config.sections.map((sec) =>
      sec.id === sectionId ? { ...sec, isVisible: !sec.isVisible } : sec
    );
    setConfig({ ...config, sections: updated });
  };

  const handleMoveSection = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= config.sections.length) return;
    const newSections = [...config.sections];
    const temp = newSections[index];
    newSections[index] = newSections[targetIndex];
    newSections[targetIndex] = temp;
    // Reassign displayOrder
    newSections.forEach((sec, idx) => {
      sec.displayOrder = idx + 1;
    });
    setConfig({ ...config, sections: newSections });
  };

  const handleRestoreDefaultSections = () => {
    setConfig({
      ...config,
      sections: [...DEFAULT_HOMEPAGE_CONFIG.sections],
    });
    showToast(language === 'bn' ? 'ডিফল্ট সেকশন অর্ডার পুনঃস্থাপন করা হয়েছে।' : 'Restored default section ordering.', 'info');
  };

  // Banner handlers
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    try {
      const storageRef = ref(storage, `homepage_banners/${Date.now()}_${file.name}`);
      await uploadBytes(storageRef, file);
      const downloadUrl = await getDownloadURL(storageRef);
      setBannerForm((prev) => ({ ...prev, imageUrl: downloadUrl }));
      showToast(language === 'bn' ? 'ব্যানার ছবি সফলভাবে আপলোড হয়েছে!' : 'Banner image uploaded successfully!', 'success');
    } catch (err) {
      console.error('Banner upload error:', err);
      showToast(language === 'bn' ? 'ছবি আপলোড করতে ব্যর্থ হয়েছে।' : 'Failed to upload image.', 'error');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSaveBanner = () => {
    if (!bannerForm.imageUrl) {
      showToast(language === 'bn' ? 'দয়া করে একটি ব্যানার ছবি যুক্ত করুন।' : 'Please add a banner image.', 'error');
      return;
    }
    const banners = [...config.banners];
    if (editingBanner) {
      const index = banners.findIndex((b) => b.id === editingBanner.id);
      if (index >= 0) {
        banners[index] = {
          ...editingBanner,
          ...bannerForm,
        };
      }
    } else {
      const newBanner: HomepageBanner = {
        id: `banner_${Date.now()}`,
        ...bannerForm,
        displayOrder: banners.length + 1,
      };
      banners.push(newBanner);
    }
    setConfig({ ...config, banners });
    setIsBannerModalOpen(false);
    setEditingBanner(null);
    setBannerForm({
      title: '',
      titleBn: '',
      subtitle: '',
      subtitleBn: '',
      imageUrl: '',
      linkUrl: '',
      actionText: '',
      actionTextBn: '',
      isVisible: true,
    });
  };

  const handleDeleteBanner = (bannerId: string) => {
    const banners = config.banners.filter((b) => b.id !== bannerId);
    setConfig({ ...config, banners });
    showToast(language === 'bn' ? 'ব্যানার মুছে ফেলা হয়েছে।' : 'Banner removed.', 'info');
  };

  // Announcement handlers
  const handleSaveAnnouncement = () => {
    if (!announcementForm.message) {
      showToast(language === 'bn' ? 'দয়া করে ঘোষণার বার্তা লিখুন।' : 'Please enter announcement message.', 'error');
      return;
    }
    const announcements = [...config.announcements];
    if (editingAnnouncement) {
      const index = announcements.findIndex((a) => a.id === editingAnnouncement.id);
      if (index >= 0) {
        announcements[index] = {
          ...editingAnnouncement,
          ...announcementForm,
        };
      }
    } else {
      const newAnn: HomepageAnnouncement = {
        id: `ann_${Date.now()}`,
        ...announcementForm,
        displayOrder: announcements.length + 1,
      };
      announcements.push(newAnn);
    }
    setConfig({ ...config, announcements });
    setIsAnnouncementModalOpen(false);
    setEditingAnnouncement(null);
    setAnnouncementForm({
      message: '',
      messageBn: '',
      linkUrl: '',
      linkText: '',
      linkTextBn: '',
      type: 'info',
      isVisible: true,
    });
  };

  const handleDeleteAnnouncement = (annId: string) => {
    const announcements = config.announcements.filter((a) => a.id !== annId);
    setConfig({ ...config, announcements });
    showToast(language === 'bn' ? 'ঘোষণা মুছে ফেলা হয়েছে।' : 'Announcement removed.', 'info');
  };

  const activeSectionsCount = config.sections.filter((s) => s.isVisible).length;
  const hiddenSectionsCount = config.sections.length - activeSectionsCount;

  if (isLoading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[var(--brand-primary)] border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-16">
      {/* Top Action Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-5 rounded-3xl glass-panel border border-[var(--border-color)]">
        <div>
          <h2 className="nx-h2 text-[var(--text-heading)] flex items-center gap-2">
            <LayoutDashboard className="w-5 h-5 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'হোমপেজ কন্ট্রোলার' : 'Homepage Management'}</span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            {language === 'bn'
              ? 'স্টুডেন্ট হোমপেজের সেকশন, ব্যানার এবং ঘোষণাগুলো পরিচালনা করুন।'
              : 'Control student homepage sections, banners, and announcements dynamically.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold border ${
              config.publishingState === 'published'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
            }`}
          >
            {config.publishingState === 'published' ? (language === 'bn' ? '● প্রকাশিত' : '● Published') : (language === 'bn' ? '○ ড্রাফট' : '○ Draft')}
          </span>

          <button
            onClick={() => handleSave('draft')}
            disabled={isSaving}
            className="px-3.5 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'ড্রাফট সেভ করুন' : 'Save Draft'}</span>
          </button>

          <button
            onClick={() => handleSave('published')}
            disabled={isSaving}
            className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'পাবলিশ করুন' : 'Publish Live'}</span>
          </button>
        </div>
      </div>

      {/* Overview Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)]">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            {language === 'bn' ? 'মোট সেকশন' : 'Total Sections'}
          </span>
          <p className="text-xl font-bold text-[var(--text-heading)] mt-1">{config.sections.length}</p>
        </div>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)]">
          <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            {language === 'bn' ? 'সক্রিয় সেকশন' : 'Active Sections'}
          </span>
          <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{activeSectionsCount}</p>
        </div>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)]">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            {language === 'bn' ? 'সক্রিয় ব্যানার' : 'Active Banners'}
          </span>
          <p className="text-xl font-bold text-[var(--text-heading)] mt-1">{config.banners.filter((b) => b.isVisible).length}</p>
        </div>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)]">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            {language === 'bn' ? 'সক্রিয় ঘোষণা' : 'Announcements'}
          </span>
          <p className="text-xl font-bold text-[var(--text-heading)] mt-1">{config.announcements.filter((a) => a.isVisible).length}</p>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-2 border-b border-[var(--border-color)] pb-2 overflow-x-auto no-scrollbar">
        <button
          onClick={() => setActiveSubTab('sections')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
            activeSubTab === 'sections'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] border border-[var(--border-color)]'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>{language === 'bn' ? 'সেকশন ম্যানেজার' : 'Section Manager'}</span>
        </button>

        <button
          onClick={() => setActiveSubTab('banners')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
            activeSubTab === 'banners'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] border border-[var(--border-color)]'
          }`}
        >
          <ImageIcon className="w-4 h-4" />
          <span>{language === 'bn' ? 'ব্যানার ম্যানেজার' : 'Banner Manager'}</span>
        </button>

        <button
          onClick={() => setActiveSubTab('announcements')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
            activeSubTab === 'announcements'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] border border-[var(--border-color)]'
          }`}
        >
          <Megaphone className="w-4 h-4" />
          <span>{language === 'bn' ? 'ঘোষণা ম্যানেজার' : 'Announcements'}</span>
        </button>

        <button
          onClick={() => setActiveSubTab('preview')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
            activeSubTab === 'preview'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] border border-[var(--border-color)]'
          }`}
        >
          <Eye className="w-4 h-4" />
          <span>{language === 'bn' ? 'হোমপেজ প্রিভিউ' : 'Live Preview'}</span>
        </button>
      </div>

      {/* Tab 1: Section Manager */}
      {activeSubTab === 'sections' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              {language === 'bn' ? 'হোমপেজ সেকশন অর্ডার ও দৃশ্যমানতা' : 'Section Visibility & Ordering'}
            </h3>
            <button
              onClick={handleRestoreDefaultSections}
              className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 transition-all cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{language === 'bn' ? 'ডিফল্ট রিসেট' : 'Restore Defaults'}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {config.sections.map((section, idx) => (
              <div
                key={`${section.id}_${idx}`}
                className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center justify-between gap-3 shadow-xs hover:border-[var(--brand-primary)]/40 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-6 h-6 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] text-xs font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[var(--text-heading)] truncate">
                      {language === 'bn' ? section.titleBn || section.title : section.title}
                    </h4>
                    <span className="text-[11px] font-mono text-[var(--text-muted)] uppercase tracking-wider">
                      {section.type}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleMoveSection(idx, 'up')}
                    disabled={idx === 0}
                    className="p-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer"
                    title="Move Up"
                  >
                    <MoveUp className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleMoveSection(idx, 'down')}
                    disabled={idx === config.sections.length - 1}
                    className="p-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer"
                    title="Move Down"
                  >
                    <MoveDown className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => handleToggleSection(section.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      section.isVisible
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                        : 'bg-slate-500/15 text-slate-500 border border-slate-500/30'
                    }`}
                  >
                    {section.isVisible ? (language === 'bn' ? 'সক্রিয়' : 'Visible') : (language === 'bn' ? 'লুকানো' : 'Hidden')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 2: Banner Manager */}
      {activeSubTab === 'banners' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              {language === 'bn' ? 'হোমপেজ ব্যানারসমূহ' : 'Homepage Banners'}
            </h3>
            <button
              onClick={() => {
                setEditingBanner(null);
                setBannerForm({
                  title: '',
                  titleBn: '',
                  subtitle: '',
                  subtitleBn: '',
                  imageUrl: '',
                  linkUrl: '',
                  actionText: '',
                  actionTextBn: '',
                  isVisible: true,
                });
                setIsBannerModalOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>{language === 'bn' ? 'নতুন ব্যানার যোগ করুন' : 'Add Banner'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {config.banners.map((banner) => (
              <div
                key={banner.id}
                className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden flex flex-col justify-between shadow-xs"
              >
                <div className="relative aspect-[16/9] bg-slate-900 overflow-hidden">
                  <img src={banner.imageUrl} alt={banner.title} className="w-full h-full object-cover" />
                  <div className="absolute top-3 right-3">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                        banner.isVisible
                          ? 'bg-emerald-500 text-white shadow-sm'
                          : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {banner.isVisible ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>

                <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <h4 className="text-sm font-bold text-[var(--text-heading)] line-clamp-1">{banner.title}</h4>
                    {banner.subtitle && <p className="text-xs text-[var(--text-secondary)] line-clamp-1 mt-0.5">{banner.subtitle}</p>}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[var(--border-color)]">
                    <span className="text-[11px] text-[var(--text-muted)]">Order: {banner.displayOrder}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setEditingBanner(banner);
                          setBannerForm({
                            title: banner.title,
                            titleBn: banner.titleBn || '',
                            subtitle: banner.subtitle || '',
                            subtitleBn: banner.subtitleBn || '',
                            imageUrl: banner.imageUrl,
                            linkUrl: banner.linkUrl || '',
                            actionText: banner.actionText || '',
                            actionTextBn: banner.actionTextBn || '',
                            isVisible: banner.isVisible,
                          });
                          setIsBannerModalOpen(true);
                        }}
                        className="p-1.5 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteBanner(banner.id)}
                        className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {config.banners.length === 0 && (
              <div className="col-span-full py-12 text-center text-xs text-[var(--text-secondary)]">
                {language === 'bn' ? 'কোনো ব্যানার যোগ করা হয়নি।' : 'No banners added yet.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Announcement Manager */}
      {activeSubTab === 'announcements' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              {language === 'bn' ? 'হোমপেজ ঘোষণা বার' : 'Homepage Announcements'}
            </h3>
            <button
              onClick={() => {
                setEditingAnnouncement(null);
                setAnnouncementForm({
                  message: '',
                  messageBn: '',
                  linkUrl: '',
                  linkText: '',
                  linkTextBn: '',
                  type: 'info',
                  isVisible: true,
                });
                setIsAnnouncementModalOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>{language === 'bn' ? 'নতুন ঘোষণা যোগ করুন' : 'Add Announcement'}</span>
            </button>
          </div>

          <div className="space-y-3">
            {config.announcements.map((ann) => (
              <div
                key={ann.id}
                className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-3 h-3 rounded-full shrink-0 ${
                      ann.type === 'urgent'
                        ? 'bg-rose-500'
                        : ann.type === 'warning'
                        ? 'bg-amber-500'
                        : ann.type === 'success'
                        ? 'bg-emerald-500'
                        : 'bg-blue-500'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[var(--text-heading)] truncate">{ann.message}</p>
                    {ann.linkText && <span className="text-[11px] text-[var(--brand-primary)]">Link: {ann.linkText}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      ann.isVisible ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-slate-500'
                    }`}
                  >
                    {ann.isVisible ? 'Active' : 'Hidden'}
                  </span>
                  <button
                    onClick={() => {
                      setEditingAnnouncement(ann);
                      setAnnouncementForm({
                        message: ann.message,
                        messageBn: ann.messageBn || '',
                        linkUrl: ann.linkUrl || '',
                        linkText: ann.linkText || '',
                        linkTextBn: ann.linkTextBn || '',
                        type: ann.type,
                        isVisible: ann.isVisible,
                      });
                      setIsAnnouncementModalOpen(true);
                    }}
                    className="p-1.5 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDeleteAnnouncement(ann.id)}
                    className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {config.announcements.length === 0 && (
              <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
                {language === 'bn' ? 'কোনো ঘোষণা যোগ করা হয়নি।' : 'No announcements added yet.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Live Preview */}
      {activeSubTab === 'preview' && (
        <div className="p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-6">
          <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-4">
            <div>
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {language === 'bn' ? 'হোমপেজ লাইভ প্রিভিউ মোড' : 'Homepage Live Preview'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {language === 'bn'
                  ? 'আপনার বর্তমান কনফিগারেশন অনুযায়ী স্টুডেন্ট হোমপেজ যেভাবে প্রদর্শিত হবে।'
                  : 'Previewing active section order and banners exactly as students will experience them.'}
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-500 border border-amber-500/30">
              {language === 'bn' ? 'প্রিভিউ মোড' : 'Preview Mode'}
            </span>
          </div>

          <div className="space-y-4 max-w-md mx-auto bg-[var(--bg-main)] p-4 rounded-3xl border border-[var(--border-color)] shadow-2xl">
            {config.sections
              .filter((s) => s.isVisible)
              .sort((a, b) => a.displayOrder - b.displayOrder)
              .map((sec, idx) => (
                <div key={`${sec.id}_${idx}`} className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-1 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)]">
                      {language === 'bn' ? sec.titleBn || sec.title : sec.title}
                    </span>
                    <span className="text-[11px] font-mono uppercase text-[var(--brand-primary)]">
                      {sec.type}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {sec.type === 'announcement' && `${config.announcements.filter((a) => a.isVisible).length} active announcements`}
                    {sec.type === 'hero_banner' && `${config.banners.filter((b) => b.isVisible).length} active banners`}
                    {sec.type !== 'announcement' && sec.type !== 'hero_banner' && 'Dynamic live content widget'}
                  </p>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Banner Modal */}
      {isBannerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-lg p-6 rounded-3xl glass-modal border border-[var(--border-color)] space-y-4 shadow-2xl">
            <h3 className="nx-h3 text-[var(--text-heading)]">
              {editingBanner ? (language === 'bn' ? 'ব্যানার সম্পাদনা করুন' : 'Edit Banner') : (language === 'bn' ? 'নতুন ব্যানার যোগ করুন' : 'Add New Banner')}
            </h3>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">Title (English)</label>
                <input
                  type="text"
                  value={bannerForm.title}
                  onChange={(e) => setBannerForm({ ...bannerForm, title: e.target.value })}
                  placeholder="e.g. HSC 2026 Batch Enrollment Open"
                  className="w-full px-3.5 py-2.5 rounded-xl input-nexora text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">শিরোনাম (বাংলা)</label>
                <input
                  type="text"
                  value={bannerForm.titleBn}
                  onChange={(e) => setBannerForm({ ...bannerForm, titleBn: e.target.value })}
                  placeholder="যেমন: এইচএসসি ২০২৬ ব্যাচ ভর্তি চলছে"
                  className="w-full px-3.5 py-2.5 rounded-xl input-nexora text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">Banner Image</label>
                <div className="flex items-center gap-3">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="text-xs text-[var(--text-secondary)] file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[var(--brand-primary)] file:text-white hover:file:opacity-90 cursor-pointer"
                  />
                  {uploadingImage && <span className="text-xs text-[var(--brand-primary)] animate-pulse">Uploading...</span>}
                </div>
                {bannerForm.imageUrl && (
                  <div className="mt-2 aspect-[16/9] w-full max-w-xs rounded-xl overflow-hidden border border-[var(--border-color)]">
                    <img src={bannerForm.imageUrl} alt="Preview" className="w-full h-full object-cover" />
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="bannerVisible"
                  checked={bannerForm.isVisible}
                  onChange={(e) => setBannerForm({ ...bannerForm, isVisible: e.target.checked })}
                  className="rounded border-[var(--border-color)] text-[var(--brand-primary)] focus:ring-0"
                />
                <label htmlFor="bannerVisible" className="text-xs font-semibold text-[var(--text-primary)] cursor-pointer">
                  {language === 'bn' ? 'ব্যানার সক্রিয় রাখুন' : 'Active Banner'}
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
              <button
                onClick={() => setIsBannerModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                onClick={handleSaveBanner}
                className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold cursor-pointer"
              >
                {language === 'bn' ? 'সংরক্ষণ করুন' : 'Save Banner'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Announcement Modal */}
      {isAnnouncementModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md p-6 rounded-3xl glass-modal border border-[var(--border-color)] space-y-4 shadow-2xl">
            <h3 className="nx-h3 text-[var(--text-heading)]">
              {editingAnnouncement ? (language === 'bn' ? 'ঘোষণা সম্পাদনা' : 'Edit Announcement') : (language === 'bn' ? 'নতুন ঘোষণা' : 'Add Announcement')}
            </h3>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">Message (English)</label>
                <input
                  type="text"
                  value={announcementForm.message}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, message: e.target.value })}
                  placeholder="e.g. Special live Q&A session tonight at 8 PM."
                  className="w-full px-3.5 py-2.5 rounded-xl input-nexora text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">বার্তা (বাংলা)</label>
                <input
                  type="text"
                  value={announcementForm.messageBn}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, messageBn: e.target.value })}
                  placeholder="যেমন: আজ রাত ৮টায় বিশেষ লাইভ সেশন।"
                  className="w-full px-3.5 py-2.5 rounded-xl input-nexora text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">Type</label>
                <select
                  value={announcementForm.type}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, type: e.target.value as any })}
                  className="w-full px-3.5 py-2.5 rounded-xl input-nexora text-xs"
                >
                  <option value="info">Info</option>
                  <option value="success">Success</option>
                  <option value="warning">Warning</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="annVisible"
                  checked={announcementForm.isVisible}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, isVisible: e.target.checked })}
                  className="rounded border-[var(--border-color)] text-[var(--brand-primary)] focus:ring-0"
                />
                <label htmlFor="annVisible" className="text-xs font-semibold text-[var(--text-primary)] cursor-pointer">
                  {language === 'bn' ? 'ঘোষণা সক্রিয় রাখুন' : 'Active Announcement'}
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
              <button
                onClick={() => setIsAnnouncementModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                onClick={handleSaveAnnouncement}
                className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold cursor-pointer"
              >
                {language === 'bn' ? 'সংরক্ষণ করুন' : 'Save Announcement'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
