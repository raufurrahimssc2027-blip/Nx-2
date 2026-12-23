import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { Phone, Mail, MapPin, FileText, ShieldCheck, Youtube, Facebook, Send } from 'lucide-react';
import { NexoraLogo } from '../branding/NexoraLogo';

export const HomepageFooterSection: React.FC = () => {
  const { language } = useLanguage();
  const { setActiveTab, navigateTo } = useApp();

  return (
    <footer className="pt-8 pb-12 border-t border-[var(--border-color)] space-y-8 text-[var(--text-secondary)]">
      {/* Brand & Description */}
      <div className="space-y-3">
        <div className="flex items-center">
          <NexoraLogo variant="horizontal" size="sm" showSubtitle={true} />
        </div>

        <p className="nx-secondary max-w-lg">
          {language === 'bn'
            ? 'নেক্সোরা এডুকেশন একটি আধুনিক ও সমৃদ্ধ অনলাইন লার্নিং প্ল্যাটফর্ম, যেখানে অভিজ্ঞ শিক্ষক মন্ডলীর নির্দেশনায় ৬ষ্ঠ শ্রেণি থেকে এইচএসসি পর্যন্ত শিক্ষার্থীদের সুনির্দিষ্ট ও কার্যকর প্রস্তুতি নিশ্চিত করা হয়।'
            : 'Nexora Education is a comprehensive online learning platform that provides a diverse array of courses delivered by highly qualified and skilled educators.'}
        </p>

        {/* Social Icons matching video */}
        <div className="flex items-center gap-2.5 pt-1">
          <a
            href="https://youtube.com"
            target="_blank"
            rel="noreferrer"
            className="w-8 h-8 rounded-full bg-[var(--surface-secondary)] hover:bg-rose-500/15 hover:text-rose-500 flex items-center justify-center transition-colors text-[var(--text-secondary)]"
            title="YouTube"
          >
            <Youtube className="w-4 h-4" />
          </a>
          <a
            href="https://facebook.com"
            target="_blank"
            rel="noreferrer"
            className="w-8 h-8 rounded-full bg-[var(--surface-secondary)] hover:bg-blue-500/15 hover:text-blue-500 flex items-center justify-center transition-colors text-[var(--text-secondary)]"
            title="Facebook"
          >
            <Facebook className="w-4 h-4" />
          </a>
          <a
            href="https://t.me"
            target="_blank"
            rel="noreferrer"
            className="w-8 h-8 rounded-full bg-[var(--surface-secondary)] hover:bg-sky-500/15 hover:text-sky-500 flex items-center justify-center transition-colors text-[var(--text-secondary)]"
            title="Telegram"
          >
            <Send className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Navigation Columns matching reference video */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-6 text-xs">
        {/* Study */}
        <div className="space-y-2.5">
          <span className="font-bold tracking-wider uppercase text-[10px] text-[var(--text-muted)] block">
            STUDY
          </span>
          <ul className="space-y-2">
            <li>
              <button onClick={() => setActiveTab('courses')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                Courses
              </button>
            </li>
            <li>
              <button onClick={() => setActiveTab('quiz')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                Exams
              </button>
            </li>
            <li>
              <button onClick={() => setActiveTab('learn')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                Instructors
              </button>
            </li>
            <li>
              <button onClick={() => setActiveTab('courses')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                E-Books
              </button>
            </li>
          </ul>
        </div>

        {/* Company */}
        <div className="space-y-2.5">
          <span className="font-bold tracking-wider uppercase text-[10px] text-[var(--text-muted)] block">
            COMPANY
          </span>
          <ul className="space-y-2">
            <li>
              <button onClick={() => navigateTo('about')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                About us
              </button>
            </li>
            <li>
              <a href="mailto:support@nexoraeducation.com" className="hover:text-[var(--text-heading)] transition-colors">
                Contact us
              </a>
            </li>
            <li>
              <button onClick={() => navigateTo('terms')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                Terms
              </button>
            </li>
            <li>
              <button onClick={() => navigateTo('privacy')} className="hover:text-[var(--text-heading)] transition-colors cursor-pointer">
                Privacy
              </button>
            </li>
          </ul>
        </div>

        {/* Get in touch */}
        <div className="col-span-2 sm:col-span-1 space-y-2.5">
          <span className="font-bold tracking-wider uppercase text-[10px] text-[var(--text-muted)] block">
            GET IN TOUCH
          </span>
          <ul className="space-y-2 text-[11px]">
            <li className="flex items-center gap-2">
              <Phone className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span>09617331133</span>
            </li>
            <li className="flex items-center gap-2">
              <Mail className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span className="truncate">support@nexoraeducation.com</span>
            </li>
            <li className="flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span>Mirpur DOHS, Dhaka</span>
            </li>
            <li className="flex items-center gap-2 text-[10px] text-[var(--text-muted)] pt-1">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Trade licence TRAD/DNCC/044200/2024</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Payment Security & Copyright matching reference video */}
      <div className="pt-4 border-t border-[var(--border-color)] flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-[var(--text-muted)]">
        <div className="flex items-center gap-2 flex-wrap justify-center">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
          <span>Secured by SSLCommerz</span>
          <span className="opacity-40">|</span>
          <span className="font-semibold text-pink-500">bKash</span>
          <span className="font-semibold text-orange-500">Nagad</span>
          <span className="font-semibold text-purple-500">Rocket</span>
          <span className="font-semibold text-blue-500">Cards</span>
        </div>

        <p className="text-center sm:text-right">
          © 2026 Nexora Education. All rights reserved.
        </p>
      </div>
    </footer>
  );
};
