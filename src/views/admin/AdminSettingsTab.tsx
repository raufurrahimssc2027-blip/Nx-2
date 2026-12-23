import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import { db } from '../../lib/firebase';
import { collection, getDocs, deleteDoc, doc, writeBatch } from 'firebase/firestore';
import {
  MessageSquare,
  Send,
  Save,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  Clock,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  Sparkles,
  Phone,
  EyeOff,
  Eye,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  cleanHandle,
  cleanPhoneNumber,
  buildTelegramLink,
  buildWhatsAppLink,
  DEFAULT_ENROLLMENT_CONTACTS,
} from '../../lib/enrollmentContacts';

export const AdminSettingsTab: React.FC = () => {
  const { language } = useLanguage();
  const { enrollmentContacts, updateEnrollmentContacts, currentUser, showToast } = useApp();

  const [whatsappNumberInput, setWhatsappNumberInput] = useState(
    enrollmentContacts.whatsappNumber || DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber
  );
  const [whatsappDisplayNameInput, setWhatsappDisplayNameInput] = useState(
    enrollmentContacts.whatsappDisplayName || DEFAULT_ENROLLMENT_CONTACTS.whatsappDisplayName
  );
  const [telegramUsernameInput, setTelegramUsernameInput] = useState(
    enrollmentContacts.telegramUsername || DEFAULT_ENROLLMENT_CONTACTS.telegramUsername
  );
  const [telegramDisplayNameInput, setTelegramDisplayNameInput] = useState(
    enrollmentContacts.telegramDisplayName || DEFAULT_ENROLLMENT_CONTACTS.telegramDisplayName || '@RaufurRahim'
  );

  const [isSaving, setIsSaving] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [copiedLink, setCopiedLink] = useState<'telegram' | 'whatsapp' | null>(null);

  const lastSyncedRef = useRef({
    whatsappNumber: enrollmentContacts.whatsappNumber || DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber,
    whatsappDisplayName: enrollmentContacts.whatsappDisplayName || DEFAULT_ENROLLMENT_CONTACTS.whatsappDisplayName,
    telegramUsername: enrollmentContacts.telegramUsername || DEFAULT_ENROLLMENT_CONTACTS.telegramUsername,
    telegramDisplayName: enrollmentContacts.telegramDisplayName || DEFAULT_ENROLLMENT_CONTACTS.telegramDisplayName || '@RaufurRahim',
  });

  useEffect(() => {
    const next = {
      whatsappNumber: enrollmentContacts.whatsappNumber || DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber,
      whatsappDisplayName: enrollmentContacts.whatsappDisplayName || DEFAULT_ENROLLMENT_CONTACTS.whatsappDisplayName,
      telegramUsername: enrollmentContacts.telegramUsername || DEFAULT_ENROLLMENT_CONTACTS.telegramUsername,
      telegramDisplayName: enrollmentContacts.telegramDisplayName || DEFAULT_ENROLLMENT_CONTACTS.telegramDisplayName || '@RaufurRahim',
    };
    const prev = lastSyncedRef.current;
    setWhatsappNumberInput((cur) => (cur === prev.whatsappNumber ? next.whatsappNumber : cur));
    setWhatsappDisplayNameInput((cur) => (cur === prev.whatsappDisplayName ? next.whatsappDisplayName : cur));
    setTelegramUsernameInput((cur) => (cur === prev.telegramUsername ? next.telegramUsername : cur));
    setTelegramDisplayNameInput((cur) => (cur === prev.telegramDisplayName ? next.telegramDisplayName : cur));
    lastSyncedRef.current = next;
  }, [enrollmentContacts]);

  const handleCleanupFakeUsers = async () => {
    setIsCleaning(true);
    try {
      const usersSnap = await getDocs(collection(db, 'users'));
      const batch = writeBatch(db);
      let count = 0;
      usersSnap.forEach((d) => {
        const data = d.data();
        if (
          (data.email && data.email.includes('@nexora.edu')) ||
          (data.id && data.id.startsWith('synth_std')) ||
          (data.uid && data.uid.startsWith('synth_std'))
        ) {
          batch.delete(doc(db, 'users', d.id));
          count++;
        }
      });
      if (count > 0) {
        await batch.commit();
        showToast(`${count} fake student accounts removed successfully!`, 'success');
      } else {
        showToast('No fake student accounts found in database.', 'info');
      }
    } catch (err: any) {
      console.error('Failed to clean fake users:', err);
      showToast('Error cleaning fake users', 'error');
    } finally {
      setIsCleaning(false);
    }
  };

  const cleanTelegram = cleanHandle(telegramUsernameInput);
  const cleanPhoneDigits = cleanPhoneNumber(whatsappNumberInput);

  const testMessage = `Hello Nexora Education Admin,\nI want to request enrollment for sample course.\nStudent Account ID: NX-123456\nStudent Email: student@example.com\nName: Student Demo`;
  const previewTelegramUrl = buildTelegramLink(cleanTelegram, testMessage);
  const previewWhatsAppUrl = buildWhatsAppLink(whatsappNumberInput, testMessage);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cleanPhoneDigits) {
      showToast('হোয়াটসঅ্যাপ ফোন নম্বর আবশ্যক (যেমন: +8801306556832)', 'error');
      return;
    }
    if (!whatsappDisplayNameInput.trim()) {
      showToast('হোয়াটসঅ্যাপ প্রদর্শনী নাম আবশ্যক (যেমন: Nexora Education)', 'error');
      return;
    }
    if (!cleanTelegram) {
      showToast('টেলিগ্রাম ইউজারনেম আবশ্যক', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        whatsappNumber: whatsappNumberInput.trim(),
        whatsappDisplayName: whatsappDisplayNameInput.trim(),
        telegramUsername: cleanTelegram,
        telegramDisplayName: telegramDisplayNameInput.trim() || `@${cleanTelegram}`,
      };
      const success = await updateEnrollmentContacts(payload);
      if (success) {
        lastSyncedRef.current = payload;
        showToast('এনরোলমেন্ট কন্টাক্ট ও ডিসপ্লে সেটিংস সফলভাবে সংরক্ষিত হয়েছে!', 'success');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setWhatsappNumberInput(DEFAULT_ENROLLMENT_CONTACTS.whatsappNumber);
    setWhatsappDisplayNameInput(DEFAULT_ENROLLMENT_CONTACTS.whatsappDisplayName);
    setTelegramUsernameInput(DEFAULT_ENROLLMENT_CONTACTS.telegramUsername);
    setTelegramDisplayNameInput(DEFAULT_ENROLLMENT_CONTACTS.telegramDisplayName || '@RaufurRahim');
    showToast('ডিফল্ট মানগুলো লোড করা হয়েছে। স্থায়ী করতে "সংরক্ষণ করুন" চাপুন।', 'info');
  };

  const handleCopy = (url: string, type: 'telegram' | 'whatsapp') => {
    navigator.clipboard.writeText(url);
    setCopiedLink(type);
    showToast('লিংক ক্লিপবোর্ডে কপি করা হয়েছে!', 'success');
    setTimeout(() => setCopiedLink(null), 2000);
  };

  return (
    <div id="admin-settings-tab-container" className="space-y-6">
      {/* Tab Overview Banner */}
      <AnimatedView glow="emerald" glowSecondary="teal" glowLevel={1}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-600 text-white flex items-center justify-center shadow-md flex-shrink-0">
              <MessageSquare className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="nx-h2 text-[var(--text-heading)]">
                  কোর্স এনরোলমেন্ট ও কন্টাক্ট চ্যানেল কনফিগারেশন
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-inter">
                  LIVE SYNC
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-2xl leading-relaxed">
                শিক্ষার্থীরা কোর্স এনরোল করতে আপনার হোয়াটসঅ্যাপ ও টেলিগ্রামে মেসেজ পাঠাবে। আপনার অনুরোধ অনুযায়ী হোয়াটসঅ্যাপ নম্বরটি (<span className="font-mono font-semibold text-emerald-600">+8801306556832</span>) ব্যাকএন্ডে কাজ করবে, আর শিক্ষার্থীরা কেবল প্রদর্শনী নাম (<span className="font-semibold text-[var(--text-primary)]">Nexora Education</span>) দেখতে পাবে।
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetDefaults}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center gap-1.5 transition-colors cursor-pointer flex-shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>ডিফল্ট রিসেট</span>
          </button>
        </div>
      </AnimatedView>

      {/* Database Cleanup Banner */}
      <AnimatedView staggerIndex={1}>
        <div className="p-5 sm:p-6 rounded-3xl bg-rose-500/10 border border-rose-500/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-rose-500 to-red-600 text-white flex items-center justify-center shadow-md flex-shrink-0">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="nx-h2 text-rose-700 dark:text-rose-400">
                ফেইক স্টুডেন্ট অ্যাকাউন্ট রিমুভ (Database Cleanup)
              </h2>
              <p className="text-xs text-rose-600/80 dark:text-rose-400/80 mt-0.5 max-w-2xl leading-relaxed">
                সিস্টেমে আগে জেনারেট হওয়া ফেইক স্টুডেন্ট আইডি (যেমন: NX-772920) বা ইমেইল (student.course@nexora.edu) মুছে ফেলতে এই বাটনটি ব্যবহার করুন। আসল শিক্ষার্থীদের কোনো ডেটা মুছবে না।
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCleanupFakeUsers}
            disabled={isCleaning}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-md flex items-center gap-2 transition-colors cursor-pointer flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isCleaning ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            <span>{isCleaning ? 'মুছে ফেলা হচ্ছে...' : 'ক্লিনআপ শুরু করুন'}</span>
          </button>
        </div>
      </AnimatedView>

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Form Controls */}
        <div className="lg:col-span-7 space-y-5">
          <AnimatedView>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5">
            <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>হোয়াটসঅ্যাপ ও টেলিগ্রাম সেটিংস</span>
            </h3>

            {/* WhatsApp Phone Number Field */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>হোয়াটসঅ্যাপ ফোন নম্বর (WhatsApp Number)</span>
                </label>
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono font-bold flex items-center gap-1">
                  <EyeOff className="w-3 h-3" />
                  <span>শিক্ষার্থীদের থেকে লুকানো</span>
                </span>
              </div>
              <div className="relative">
                <input
                  id="admin-settings-whatsapp-number-input"
                  type="text"
                  value={whatsappNumberInput}
                  onChange={(e) => setWhatsappNumberInput(e.target.value)}
                  placeholder="+8801306556832"
                  className="w-full px-4 py-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-all"
                />
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                বর্তমান নম্বর: <span className="font-mono font-semibold text-emerald-600">{whatsappNumberInput}</span>। শিক্ষার্থী বাটনে ক্লিক করলে স্বয়ংক্রিয়ভাবে এই নম্বরে বার্তা যাবে।
              </p>
            </div>

            {/* WhatsApp Display Name Field */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>হোয়াটসঅ্যাপ প্রদর্শনী নাম (Display Label for Students)</span>
                </label>
                <span className="text-[11px] text-[var(--brand-primary)] font-semibold flex items-center gap-1">
                  <Eye className="w-3 h-3" />
                  <span>শিক্ষার্থীরা এটি দেখবে</span>
                </span>
              </div>
              <div className="relative">
                <input
                  id="admin-settings-whatsapp-display-name-input"
                  type="text"
                  value={whatsappDisplayNameInput}
                  onChange={(e) => setWhatsappDisplayNameInput(e.target.value)}
                  placeholder="Nexora Education"
                  className="w-full px-4 py-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-all"
                />
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                এনরোলমেন্ট পেজে এবং হোয়াটসঅ্যাপ বাটনে এই নামটি প্রদর্শিত হবে (যেমন: <span className="font-semibold text-[var(--text-primary)]">Nexora Education</span>)।
              </p>
            </div>

            {/* Telegram Username Field */}
            <div className="space-y-1.5 pt-2 border-t border-[var(--border-color)]">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#229ED9] inline-block" />
                  <span>টেলিগ্রাম ইউজারনেম (Telegram Username)</span>
                </label>
                <span className="text-[11px] text-sky-600 dark:text-sky-400 font-mono font-semibold">
                  @{cleanTelegram || 'RaufurRahim'}
                </span>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-sky-600 font-bold font-mono text-sm">
                  @
                </div>
                <input
                  id="admin-settings-telegram-username-input"
                  type="text"
                  value={telegramUsernameInput}
                  onChange={(e) => setTelegramUsernameInput(e.target.value)}
                  placeholder="RaufurRahim"
                  className="w-full pl-8 pr-4 py-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition-all"
                />
              </div>
            </div>

            {/* Telegram Display Name Field */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#229ED9]" />
                <span>টেলিগ্রাম প্রদর্শনী নাম (Telegram Display Label)</span>
              </label>
              <input
                id="admin-settings-telegram-display-name-input"
                type="text"
                value={telegramDisplayNameInput}
                onChange={(e) => setTelegramDisplayNameInput(e.target.value)}
                placeholder="@RaufurRahim অথবা Nexora Education Admin"
                className="w-full px-4 py-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition-all"
              />
            </div>

            {/* Save Button */}
            <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-between gap-3">
              <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  সর্বশেষ আপডেট:{' '}
                  <span className="font-mono font-medium">
                    {enrollmentContacts.updatedAt ? new Date(enrollmentContacts.updatedAt).toLocaleTimeString('bn-BD') : 'ডিফল্ট'}
                  </span>
                </span>
              </div>

              <button
                id="save-enrollment-contacts-btn"
                type="submit"
                disabled={isSaving}
                className="px-6 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-2 shadow-md active:scale-95 transition-all cursor-pointer disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>পরিবর্তন সংরক্ষণ করুন</span>
                  </>
                )}
              </button>
            </div>
            </div>
          </AnimatedView>
        </div>

        {/* Right Column: Live Links & Instant Test */}
        <div className="lg:col-span-5 space-y-5">
          <AnimatedView staggerIndex={1}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
            <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
              <Sparkles className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>শিক্ষার্থী ভিউ ও লাইভ লিংক প্রিভিউ</span>
            </h3>

            {/* Privacy Guarantee Card */}
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-xs">
                <EyeOff className="w-4 h-4" />
                <span>নম্বর গোপনীয়তা সুরক্ষা (Number Privacy Active)</span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                এনরোলমেন্ট মডালে শিক্ষার্থীরা কখনোই <span className="font-mono font-bold text-emerald-600">{whatsappNumberInput}</span> নম্বরটি দেখতে পাবে না। তাদের স্ক্রিনে শুধু <span className="font-bold text-[var(--text-heading)]">"{whatsappDisplayNameInput}"</span> প্রদর্শিত হবে।
              </p>
            </div>

            {/* WhatsApp Card */}
            <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-[#25D366] text-white flex items-center justify-center font-bold text-xs shadow-xs">
                    WA
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-[var(--text-heading)]">
                      {whatsappDisplayNameInput || 'Nexora Education'}
                    </h4>
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono font-semibold">
                      গন্তব্য নম্বর: {whatsappNumberInput || '+8801306556832'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(previewWhatsAppUrl, 'whatsapp')}
                  className="p-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-emerald-600 hover:bg-emerald-500/10 text-xs transition-colors cursor-pointer"
                  title="লিংক কপি করুন"
                >
                  {copiedLink === 'whatsapp' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>

              {/* Student Button Preview */}
              <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-1">
                <span className="text-[11px] text-[var(--text-muted)] font-medium">শিক্ষার্থী বাটনের রূপ:</span>
                <div className="py-2 px-3 rounded-xl bg-[#25D366] text-white text-xs font-semibold flex items-center justify-center gap-2">
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>হোয়াটসঅ্যাপে পাঠান ({whatsappDisplayNameInput || 'Nexora Education'})</span>
                </div>
              </div>

              <a
                href={previewWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2 px-3 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>টেস্ট মেসেজ পাঠান (WhatsApp Web/App)</span>
              </a>
            </div>

            {/* Telegram Card */}
            <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-[#229ED9] text-white flex items-center justify-center font-bold text-xs shadow-xs">
                    <Send className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-[var(--text-heading)]">
                      {telegramDisplayNameInput || `@${cleanTelegram}`}
                    </h4>
                    <p className="text-[11px] text-sky-600 dark:text-sky-400 font-mono font-semibold">
                      @{cleanTelegram || 'RaufurRahim'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(previewTelegramUrl, 'telegram')}
                  className="p-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-sky-600 hover:bg-sky-500/10 text-xs transition-colors cursor-pointer"
                  title="লিংক কপি করুন"
                >
                  {copiedLink === 'telegram' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>

              <a
                href={previewTelegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2 px-3 rounded-xl bg-[#229ED9] hover:bg-[#1d8dc3] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>টেস্ট মেসেজ পাঠান (Telegram App)</span>
              </a>
            </div>
            </div>
          </AnimatedView>
        </div>
      </form>

    </div>
  );
};
