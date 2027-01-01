import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { AnimatedView } from '../common/AnimatedView';
import { LiveSectionDemoShowcase } from './LiveSectionDemoShowcase';
import {
  OmrShowcasePreview,
  PracticeSheetShowcasePreview,
  QuizShowcasePreview,
} from './FeatureShowcasePreviews';

interface LearningFeaturesSectionProps {
  showLive?: boolean;
  showPractice?: boolean;
  showQuiz?: boolean;
}

export const LearningFeaturesSection: React.FC<LearningFeaturesSectionProps> = React.memo(({
  showLive = true,
  showPractice = true,
  showQuiz = true,
}) => {
  const { language } = useLanguage();
  const { setActiveTab } = useApp();

  if (!showLive && !showPractice && !showQuiz) {
    return null;
  }

  return (
    <div className="space-y-6 pt-2">
      {/* 08. Section Header:
          প্রস্তুতি হোক সেরাদের সাথে
          এবং যাচাই করো নিজেকে
      */}
      <div className="text-center px-2 space-y-1">
        <h2 className="nx-h2 glow-heading">
          {language === 'bn' ? (
            <>
              প্রস্তুতি হোক সেরাদের সাথে <br />
              এবং যাচাই করো নিজেকে
            </>
          ) : (
            'Prepare with the Best and Assess Yourself'
          )}
        </h2>
        <p className="nx-secondary">
          {language === 'bn'
            ? 'লাইভ ক্লাস, প্র্যাকটিস শীট এবং মডেল টেস্টে সম্পূর্ণ প্রস্তুতি'
            : 'Live classes, practice sheets, and structured model exams'}
        </p>
      </div>

      <div className="space-y-4">
        {/* 09. LEARN IN LIVE — Automatic Silent Demo Lecture Showcase */}
        {showLive && (
          <AnimatedView yOffset={16} glow="brand" glowSecondary="brand" glowIntensity="subtle">
            <LiveSectionDemoShowcase />
          </AnimatedView>
        )}

        {/* 10. PRACTICE SHEET — Exact 1:1 Reference Animated Preview */}
        {showPractice && (
          <AnimatedView yOffset={16} glow="brand" glowIntensity="subtle">
            <div
              onClick={() => setActiveTab('courses')}
              className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden p-5 shadow-sm hover:border-[var(--brand-primary)]/40 transition-colors cursor-pointer group space-y-4"
            >
              <PracticeSheetShowcasePreview />

              <div className="space-y-1">
                <h3 className="nx-h3 group-hover:text-[var(--brand-primary)] transition-colors">
                  {language === 'bn' ? 'পরীক্ষার প্রস্তুতি, প্র্যাকটিস শীটে' : 'Exam Preparation with Practice Sheets'}
                </h3>
                <p className="nx-body text-[var(--text-secondary)]">
                  {language === 'bn'
                    ? 'পরীক্ষায় আসার উপযোগী প্রশ্নে সাজানো প্র্যাকটিস শিটে প্রস্তুতি হোক আরও গোছানো।'
                    : 'Master concepts with curated practice worksheets designed specifically for upcoming board and school exams.'}
                </p>
              </div>
            </div>
          </AnimatedView>
        )}

        {/* 11. QUIZ SECTION — Exact 1:1 Reference Tilted Quiz Preview */}
        {showQuiz && (
          <AnimatedView yOffset={16} glow="brand" glowIntensity="subtle">
            <div
              onClick={() => setActiveTab('quiz')}
              className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden p-5 shadow-sm hover:border-[var(--brand-primary)]/40 transition-colors cursor-pointer group space-y-4"
            >
              <QuizShowcasePreview />

              <div className="space-y-1">
                <h3 className="nx-h3 group-hover:text-[var(--brand-primary)] transition-colors">
                  {language === 'bn' ? 'নিয়মিত পরীক্ষায় যাচাই করো নিজেকে' : 'Assess Yourself in Regular Exams'}
                </h3>
                <p className="nx-body text-[var(--text-secondary)]">
                  {language === 'bn'
                    ? 'নিয়মিত পরীক্ষায় বুঝে নাও কতটা শিখেছ, কোথায় আরও অনুশীলন দরকার।'
                    : 'Participate in chapter-wise and model test evaluations with instant auto-grading and leaderboard ranking.'}
                </p>
              </div>
            </div>
          </AnimatedView>
        )}

        {/* 12. OMR SCAN & INSTANT RESULT — 3D Animated Showcase */}
        {showQuiz && (
          <AnimatedView yOffset={16} glow="brand" glowIntensity="subtle">
            <div
              onClick={() => setActiveTab('learn')}
              className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden p-5 shadow-sm hover:border-[var(--brand-primary)]/40 transition-colors cursor-pointer group space-y-4"
            >
              <OmrShowcasePreview />

              <div className="space-y-1">
                <h3 className="nx-h3 group-hover:text-[var(--brand-primary)] transition-colors">
                  {language === 'bn'
                    ? 'OMR স্ক্যান ও তাৎক্ষণিক ফলাফল'
                    : 'OMR Sheet Scan & Instant Result'}
                </h3>
                <p className="nx-body text-[var(--text-secondary)]">
                  {language === 'bn'
                    ? 'কাগজের OMR শিট পূরণ করে ছবি তুললেই স্বয়ংক্রিয়ভাবে সঠিক, ভুল ও নেগেটিভ মার্কসহ নিখুঁত ফলাফল পেয়ে যাও।'
                    : 'Fill your paper OMR sheet, snap a photo, and get instant auto-graded accuracy with negative marking.'}
                </p>
              </div>
            </div>
          </AnimatedView>
        )}
      </div>
    </div>
  );
});
