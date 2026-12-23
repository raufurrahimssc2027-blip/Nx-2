import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { ChevronDown, HelpCircle } from 'lucide-react';

interface FaqItem {
  id: string;
  questionBn: string;
  questionEn: string;
  answerBn: string;
  answerEn: string;
}

const FAQ_LIST: FaqItem[] = [
  {
    id: 'faq_1',
    questionBn: 'কোর্সে কীভাবে ভর্তি হবো এবং ক্লাস শুরু করবো?',
    questionEn: 'How do I enroll in a course and start learning?',
    answerBn: 'পছন্দের কোর্সের বিস্তারিত পেজে গিয়ে "ভর্তি হোন" বাটনে ক্লিক করে বিকাশ, নগদ বা কার্ডের মাধ্যমে পেমেন্ট সম্পন্ন করুন। পেমেন্ট নিশ্চিত হলেই স্বয়ংক্রিয়ভাবে সব ক্লাস ও অধ্যায় আনলক হয়ে যাবে।',
    answerEn: 'Navigate to your desired course, click "Enroll Now", and complete payment via bKash, Nagad, or cards. Access is unlocked immediately upon verification.',
  },
  {
    id: 'faq_2',
    questionBn: 'লাইভ ক্লাস মিস হলে কি পরবর্তীতে রেকর্ডেড ক্লাস দেখা যাবে?',
    questionEn: 'If I miss a live class, can I watch the recording later?',
    answerBn: 'হ্যাঁ, প্রতিটি লাইভ ক্লাসের পরপরই এইচডি কোয়ালিটির রেকর্ডেড ভিডিও লেকচার অধ্যায় অনুযায়ী অ্যাপে সংযুক্ত হয়ে যায়, যা যেকোনো সময় রিভিশন দেওয়া যায়।',
    answerEn: 'Yes, full high-definition recordings of every live session are automatically archived under the respective chapters for anytime revision.',
  },
  {
    id: 'faq_3',
    questionBn: 'প্র্যাকটিস শীট ও লেকচার নোটস কীভাবে ডাউনলোড করবো?',
    questionEn: 'How can I download practice sheets and lecture slides?',
    answerBn: 'প্রতিটি ক্লাসের পাশে থাকা "নোটস / স্লাইডস" ট্যাবে ক্লিক করে ইন-বিল্ট পিডিএফ ভিউয়ারের মাধ্যমে পড়তে এবং অফলাইনে সংরক্ষণের জন্য ডাউনলোড করতে পারবেন।',
    answerEn: 'Tap the "Notes / Slides" section in any class player to preview via our built-in PDF reader and download for offline review.',
  },
  {
    id: 'faq_4',
    questionBn: 'পরীক্ষা ও মডেল টেস্টের ফলাফল এবং লিডারবোর্ড কীভাবে দেখবো?',
    questionEn: 'How are exam results and leaderboard rankings calculated?',
    answerBn: 'এমসিকিউ পরীক্ষা সাবমিট করার সাথে সাথেই তাৎক্ষণিক ফলাফল ও সঠিক উত্তর দেখতে পাবেন এবং লিডারবোর্ডে সারা দেশের শিক্ষার্থীদের মধ্যে নিজের অবস্থান যাচাই করতে পারবেন।',
    answerEn: 'MCQ exams are evaluated instantly upon submission, showing full answer explanations and your updated rank on the leaderboard.',
  },
];

export const HomepageFaqSection: React.FC = () => {
  const { language } = useLanguage();
  const [openId, setOpenId] = useState<string | null>(null);

  const toggleItem = (id: string) => {
    setOpenId((prev) => (prev === id ? null : id));
  };

  return (
    <div className="space-y-3 pt-2">
      <div className="flex items-center gap-2 px-1">
        <HelpCircle className="w-4 h-4 text-[var(--brand-primary)]" />
        <h2 className="nx-h2">
          {language === 'bn' ? 'সাধারণ জিজ্ঞাসা (FAQ)' : 'Frequently Asked Questions'}
        </h2>
      </div>

      <div className="space-y-2">
        {FAQ_LIST.map((item) => {
          const isOpen = openId === item.id;
          const q = language === 'bn' ? item.questionBn : item.questionEn;
          const a = language === 'bn' ? item.answerBn : item.answerEn;

          return (
            <div
              key={item.id}
              className="rounded-2xl glass-panel overflow-hidden transition-colors"
            >
              <button
                type="button"
                onClick={() => toggleItem(item.id)}
                className="w-full p-4 text-left flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-secondary)]/50 transition-colors"
              >
                <span className="text-xs sm:text-sm font-bold text-[var(--text-heading)] leading-snug">
                  {q}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform duration-200 ${
                    isOpen ? 'rotate-180 text-[var(--brand-primary)]' : ''
                  }`}
                />
              </button>

              {isOpen && (
                <div className="px-4 pb-4 pt-1 text-xs text-[var(--text-secondary)] leading-relaxed border-t border-[var(--border-color)]/50 animate-fade-in">
                  {a}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
