import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { NexoraLogo } from '../components/branding/NexoraLogo';
import { AnimatedView } from '../components/common/AnimatedView';
import { Send, Lock, FileText, CheckCircle2 } from 'lucide-react';

interface InfoPagesViewProps {
  pageType: 'about' | 'privacy' | 'terms';
}

export const InfoPagesView: React.FC<InfoPagesViewProps> = ({ pageType }) => {
  const { t } = useLanguage();
  const { goBack } = useApp();

  const getPageTitle = () => {
    switch (pageType) {
      case 'about':
        return t('aboutNexora');
      case 'privacy':
        return t('privacyPolicyTitle');
      case 'terms':
        return t('termsConditionsTitle');
    }
  };

  return (
    <div id={`info-page-${pageType}`} className="min-h-screen pb-28 transition-colors">
      <TopBar title={getPageTitle()} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-4 space-y-5">
        {pageType === 'about' && (
          <AnimatedView>
          <div className="p-6 sm:p-7 rounded-3xl glass-panel shadow-md space-y-5">
            <div className="flex flex-col items-center text-center pb-4 border-b border-[var(--border-color)]">
              <div className="mb-3 inline-flex flex-col items-center">
                <NexoraLogo variant="full" size="md" />
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-2.5 max-w-sm font-normal bengali-desc">
                নেক্সোরা এডুকেশন—বাংলাদেশের শিক্ষার্থীদের জন্য একটি আধুনিক, প্রফেশনাল ও বিশ্বমানের ই-লার্নিং প্ল্যাটফর্ম।
              </p>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed font-normal bengali-desc">
              <h3 className="nx-card-title text-[var(--text-heading)] app-heading">
                আমাদের লক্ষ্য ও উদ্দেশ্য
              </h3>
              <p>
                নেক্সোরা এডুকেশন শিক্ষার্থীদের জন্য গুণগত মানসম্মত শিক্ষা, লাইভ ও রেকর্ডেড ক্লাস, সমন্বিত হ্যান্ডনোট এবং ইন্টারেক্টিভ স্লাইডস সহজে পৌঁছে দিতে বদ্ধপরিকর।
              </p>

              <h3 className="nx-card-title text-[var(--text-heading)] pt-2 app-heading">
                মূল বৈশিষ্ট্যাবলী
              </h3>
              <ul className="space-y-2">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[var(--brand-primary)] flex-shrink-0" />
                  <span>হাই ডেফিনিশন ভিডিও ও আনলিস্টেড লাইভ স্ট্রিমিং সাপোর্ট</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[var(--brand-primary)] flex-shrink-0" />
                  <span>গুগল ডকস ও স্লাইডস রিডার ইন্টিগ্রেশন</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[var(--brand-primary)] flex-shrink-0" />
                  <span>ইউনিক অ্যাকাউন্ট নম্বর ও সুরক্ষিত অ্যাক্সেস নিয়ন্ত্রণ</span>
                </li>
              </ul>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-[var(--brand-primary)] block">টেলিগ্রাম সহায়তা</span>
                <span className="text-[11px] text-[var(--text-primary)] font-inter font-bold">@RaufurRahim</span>
              </div>
              <a
                href="https://t.me/RaufurRahim"
                target="_blank"
                rel="noreferrer"
                data-glow="brand"
                data-glow-level={2}
                className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer button-text glow-control"
              >
                <Send className="w-3.5 h-3.5" />
                <span>মেসেজ দিন</span>
              </a>
            </div>
          </div>
          </AnimatedView>
        )}

        {pageType === 'privacy' && (
          <AnimatedView>
          <div className="p-6 sm:p-7 rounded-3xl glass-panel shadow-md space-y-4 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed font-normal bengali-desc">
            <div className="flex items-center gap-2.5 text-[var(--text-heading)] mb-2">
              <Lock className="w-5 h-5 text-[var(--brand-primary)]" />
              <h2 className="nx-h2 app-heading">গোপনীয়তা নীতি (Privacy Policy)</h2>
            </div>

            <p>
              নেক্সোরা এডুকেশন শিক্ষার্থীদের ব্যক্তিগত তথ্যের সুরক্ষা নিশ্চিত করতে সর্বোচ্চ গুরুত্ব প্রদান করে। আপনার অ্যাকাউন্ট নম্বর, নাম ও ইমেইল সুরক্ষিত ডাটাবেসে সংরক্ষিত থাকে।
            </p>

            <h3 className="nx-card-title text-[var(--text-heading)] pt-2 app-heading">তথ্য সংগ্রহ ও ব্যবহার</h3>
            <p>
              আমরা শুধুমাত্র আপনার শিক্ষা অগ্রগতি, সম্পন্নকৃত ক্লাস এবং এনরোলমেন্ট যাচাইয়ের জন্য প্রয়োজনীয় তথ্য ব্যবহার করি। তৃতীয় কোনো পক্ষের নিকট শিক্ষার্থীদের ডেটা বাণিজ্যিক উদ্দেশ্যে বিক্রয় করা হয় না।
            </p>

            <h3 className="nx-card-title text-[var(--text-heading)] pt-2 app-heading">ভিডিও ও কন্টেন্ট সুরক্ষা</h3>
            <p>
              নেক্সোরার সমস্ত ভিডিও, লেকচার ও ডকুমেন্টস কপিরাইট সুরক্ষিত। অনুমোদনহীন রেকর্ডিং বা শেয়ারিং নিষিদ্ধ।
            </p>
          </div>
          </AnimatedView>
        )}

        {pageType === 'terms' && (
          <AnimatedView>
          <div className="p-6 sm:p-7 rounded-3xl glass-panel shadow-md space-y-4 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed font-normal bengali-desc">
            <div className="flex items-center gap-2.5 text-[var(--text-heading)] mb-2">
              <FileText className="w-5 h-5 text-[var(--brand-primary)]" />
              <h2 className="nx-h2 app-heading">ব্যবহারের শর্তাবলী (Terms & Conditions)</h2>
            </div>

            <p>
              নেক্সোরা এডুকেশন প্ল্যাটফর্ম ব্যবহারের মাধ্যমে আপনি নিম্নলিখিত নিয়ম ও শর্তাবলীর সাথে সম্মতি জ্ঞাপন করছেন।
            </p>

            <h3 className="nx-card-title text-[var(--text-heading)] pt-2 app-heading">১. অ্যাকাউন্ট ও নিরাপত্তা</h3>
            <p>
              প্রত্যেক শিক্ষার্থীর জন্য একটি একক ও অপরিবর্তনীয় অ্যাকাউন্ট নম্বর বরাদ্দ করা হয়। একটি অ্যাকাউন্টের অ্যাক্সেস একাধিক ব্যক্তির সাথে শেয়ার করা সম্পূর্ণ নিষিদ্ধ।
            </p>

            <h3 className="nx-card-title text-[var(--text-heading)] pt-2 app-heading">২. এনরোলমেন্ট ও পেমেন্ট</h3>
            <p>
              সকল কোর্সের এনরোলমেন্ট ম্যানুয়াল ভেরিফিকেশন ও অ্যাডমিন অনুমোদনের মাধ্যমে পরিচালিত হয়। পেমেন্ট সংক্রান্ত যেকোনো তথ্যের জন্য সরাসরি সাপোর্ট চ্যানেলে যোগাযোগ করুন।
            </p>
          </div>
          </AnimatedView>
        )}
      </main>
    </div>
  );
};
