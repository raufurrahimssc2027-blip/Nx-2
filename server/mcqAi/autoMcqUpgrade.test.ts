import { describe, it } from 'node:test';
import assert from 'node:assert';
import express from 'express';
import http from 'node:http';
import type { Course, CourseMcqLink, McqChapter, McqSubject } from '../../src/types';
import {
  CHAPTER_MCQ_TARGET,
  clampAutoMcqChapterGapTarget,
  generateContentHash,
  isValidAutoMcqTargetCount,
  isVideoOrUnsupportedSlideUrl,
  parseAndValidateLectureSlideSourceUrl,
} from '../../src/lib/centralMcqValidation';
import {
  extractEligibleLectureSlideLinks,
  scanCoursesForEligibleSlides,
  stripChapterNumberPrefix,
} from '../../src/lib/autoMcqDiscovery';
import {
  computeChapterStatsFromBankDocs,
  withChapterWriteLock,
} from './aiMcqJobQueue';
import { determineChapterTargetStatus } from './autoMcqOrchestrator';
import { PASS_BATCH_SIZE } from './geminiMcqGenerator';
import { createCentralMcqAiRouter } from './aiMcqRoutes';

describe('Central MCQ Step 04 Upgrade — Fully Automatic + 100 MCQ/Chapter Suite', () => {
  describe('Eligible Slide Extraction & Video/Unsafe Filtering', () => {
    it('extracts Drive, Google Slides/Docs, Firebase Storage PDFs, and image URLs while filtering video/local links', () => {
      assert.strictEqual(isVideoOrUnsupportedSlideUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
      assert.strictEqual(isVideoOrUnsupportedSlideUrl('https://youtu.be/dQw4w9WgXcQ'), true);
      assert.strictEqual(isVideoOrUnsupportedSlideUrl('https://t.me/nexora_channel/123'), true);
      assert.strictEqual(isVideoOrUnsupportedSlideUrl('https://cdn.example.com/video.mp4'), true);
      assert.strictEqual(isVideoOrUnsupportedSlideUrl('https://127.0.0.1/internal.pdf'), true);

      const storageRes = parseAndValidateLectureSlideSourceUrl(
        'https://firebasestorage.googleapis.com/v0/b/nexora-2023.firebasestorage.app/o/slides%2Fvector.pdf?alt=media',
        { allowDirectPdfOrStorageUrl: true }
      );
      assert.strictEqual(storageRes.valid, true);
      assert.strictEqual(storageRes.sourceKind, 'direct_document_url');

      const lecture: any = {
        id: 'lec_1',
        title: 'ভেক্টর লেকচার ১',
        videoUrl: 'https://www.youtube.com/watch?v=abc12345678',
        slide: {
          title: 'Slide 1',
          url: 'https://drive.google.com/file/d/1DriveSlideOne1234567/view?usp=sharing',
        },
        slides: [
          {
            title: 'Slide 2',
            url: 'https://docs.google.com/presentation/d/1GoogleSlidesDeck12345/edit',
          },
          // Duplicate of primary slide should deduplicate automatically
          {
            title: 'Slide 1 Duplicate',
            url: 'https://drive.google.com/open?id=1DriveSlideOne1234567',
          },
        ],
        pdfFiles: [
          {
            name: 'Vector_Notes.pdf',
            url: 'https://firebasestorage.googleapis.com/v0/b/nexora-2023.firebasestorage.app/o/notes%2Fvec.pdf?alt=media',
          },
        ],
        sources: [
          { type: 'youtube', url: 'https://www.youtube.com/watch?v=ignoredVideo' },
          { type: 'telegram', url: 'https://t.me/ignoredChannel/99' },
          { type: 'doc', name: 'Practice Sheet', url: 'https://docs.google.com/document/d/1GoogleDocSheet12345/edit' },
        ],
      };

      const extracted = extractEligibleLectureSlideLinks(lecture);
      assert.strictEqual(extracted.length, 4);
      assert.strictEqual(extracted.some((s) => s.sourceUrl.includes('youtube.com')), false);
      assert.strictEqual(extracted.some((s) => s.sourceUrl.includes('t.me')), false);
    });
  });

  describe('Shared Global Chapter Mapping Across Multiple Courses', () => {
    it('strips chapter number prefixes and maps equivalent chapters across two courses to a single shared Global Chapter pool', () => {
      assert.strictEqual(stripChapterNumberPrefix('Chapter 1: ভেক্টর'), 'ভেক্টর');
      assert.strictEqual(stripChapterNumberPrefix('অধ্যায় ১ - ভেক্টর'), 'ভেক্টর');

      const existingSubjects: McqSubject[] = [
        { id: 'sub_g_পদার্থবিজ্ঞান', name: 'পদার্থবিজ্ঞান', normalizedName: 'পদার্থবিজ্ঞান' },
      ];
      const existingChapters: McqChapter[] = [
        {
          id: 'chap_g_sub_g_পদার্থবিজ্ঞান_ভেক্টর',
          subjectId: 'sub_g_পদার্থবিজ্ঞান',
          name: 'ভেক্টর',
          normalizedName: 'ভেক্টর',
        },
      ];
      const existingLinks: CourseMcqLink[] = [];

      const courses: any[] = [
        {
          id: 'course_hsc_26',
          title: 'HSC 2026 Physics',
          subjects: [
            {
              id: 'c1_sub_1',
              title: 'পদার্থবিজ্ঞান',
              chapters: [
                {
                  id: 'c1_chap_1',
                  title: 'অধ্যায় ১ - ভেক্টর',
                  lectures: [
                    {
                      id: 'c1_lec_1',
                      title: 'Vector L1',
                      slideUrl: 'https://drive.google.com/file/d/1CourseOneSlideA12345/view',
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          id: 'course_hsc_27',
          title: 'HSC 2027 Physics',
          subjects: [
            {
              id: 'c2_sub_9',
              title: 'পদার্থবিজ্ঞান',
              chapters: [
                {
                  id: 'c2_chap_9',
                  title: 'Chapter 1: ভেক্টর',
                  lectures: [
                    {
                      id: 'c2_lec_1',
                      title: 'Vector L1 Course 2',
                      slideUrl: 'https://drive.google.com/file/d/1CourseTwoSlideB12345/view',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ];

      const summary = scanCoursesForEligibleSlides({
        courses: courses as Course[],
        existingSubjects,
        existingChapters,
        existingLinks,
      });

      assert.strictEqual(summary.totalCourses, 2);
      assert.strictEqual(summary.eligibleSlidesFound, 2);
      assert.strictEqual(summary.newSubjectsToCreate.length, 0);
      assert.strictEqual(summary.newChaptersToCreate.length, 0);
      assert.strictEqual(summary.newLinksToCreate.length, 2);
      assert.strictEqual(summary.chaptersById.size, 1);

      const inv = summary.chaptersById.get('chap_g_sub_g_পদার্থবিজ্ঞান_ভেক্টর');
      assert.ok(inv);
      assert.strictEqual(inv.slides.length, 2);
    });
  });

  describe('Shared 100 MCQ Target Accounting, Batch Sizing & Mutex Serialization', () => {
    it('combines JSON + AI unique MCQs accurately and ignores inactive/duplicate rows', async () => {
      assert.strictEqual(CHAPTER_MCQ_TARGET, 100);
      assert.ok(PASS_BATCH_SIZE >= 10 && PASS_BATCH_SIZE <= 20);
      assert.strictEqual(clampAutoMcqChapterGapTarget(0), 1);
      assert.strictEqual(clampAutoMcqChapterGapTarget(30), 30);
      assert.strictEqual(clampAutoMcqChapterGapTarget(150), 100);
      assert.strictEqual(isValidAutoMcqTargetCount(1), true);
      assert.strictEqual(isValidAutoMcqTargetCount(100), true);
      assert.strictEqual(isValidAutoMcqTargetCount(0), false);
      assert.strictEqual(isValidAutoMcqTargetCount(101), false);

      const chapterId = 'chap_g_physics_vector';
      const docs: Array<{ id: string; data: Record<string, any> }> = [];

      // 70 unique JSON MCQs
      for (let i = 1; i <= 70; i++) {
        const q = `জটিল প্রশ্ন নং ${i}?`;
        const opts = ['ক', 'খ', 'গ', 'ঘ'];
        const hash = await generateContentHash(q, opts);
        docs.push({
          id: `json_${i}`,
          data: {
            globalChapterId: chapterId,
            question: q,
            options: opts,
            contentHash: hash,
            source: 'json_import',
            status: 'active',
          },
        });
      }

      // 1 duplicate of JSON MCQ #1 (must NOT count twice!)
      const dupHash = await generateContentHash('জটিল প্রশ্ন নং 1?', ['ক', 'খ', 'গ', 'ঘ']);
      docs.push({
        id: 'dup_of_json_1',
        data: {
          globalChapterId: chapterId,
          question: 'জটিল প্রশ্ন নং 1?',
          options: ['ক', 'খ', 'গ', 'ঘ'],
          contentHash: dupHash,
          source: 'ai_gemini_flash',
          status: 'active',
        },
      });

      // 1 inactive MCQ (must NOT count toward active 100!)
      docs.push({
        id: 'inactive_1',
        data: {
          globalChapterId: chapterId,
          question: 'নিষ্ক্রিয় প্রশ্ন?',
          options: ['১', '২', '৩', '৪'],
          contentHash: await generateContentHash('নিষ্ক্রিয় প্রশ্ন?', ['১', '২', '৩', '৪']),
          source: 'json_import',
          status: 'inactive',
        },
      });

      // 30 unique AI MCQs
      for (let i = 1; i <= 30; i++) {
        const q = `AI স্লাইড প্রশ্ন ${i}?`;
        const opts = ['অপশন ১', 'অপশন ২', 'অপশন ৩', 'অপশন ৪'];
        docs.push({
          id: `ai_${i}`,
          data: {
            globalChapterId: chapterId,
            question: q,
            options: opts,
            contentHash: await generateContentHash(q, opts),
            source: 'ai_gemini_gemini-flash-latest',
            status: 'active',
          },
        });
      }

      const stats = await computeChapterStatsFromBankDocs(docs, chapterId);
      assert.strictEqual(stats.jsonCount, 70);
      assert.strictEqual(stats.aiCount, 30);
      assert.strictEqual(stats.totalUniqueCount, 100);
      assert.strictEqual(stats.remainingCount, 0);
    });

    it('serializes concurrent batch commits per chapter so total never exceeds 100', async () => {
      const chapterId = 'chap_concurrent_test';
      let savedCount = 85; // Already has 85 MCQs, only 15 remaining allowed

      const commitBatch = async (batchSize: number) => {
        return withChapterWriteLock(chapterId, async () => {
          const remaining = Math.max(0, CHAPTER_MCQ_TARGET - savedCount);
          const toCommit = Math.min(batchSize, remaining);
          await new Promise((r) => setTimeout(r, 10));
          savedCount += toCommit;
          return toCommit;
        });
      };

      const [c1, c2, c3] = await Promise.all([
        commitBatch(10),
        commitBatch(10),
        commitBatch(10),
      ]);

      assert.strictEqual(c1 + c2 + c3, 15);
      assert.strictEqual(savedCount, 100);
    });
  });

  describe('Chapter Status Transitions (Insufficient Content, Resume, Target Reached)', () => {
    it('returns exact expected statuses across lifecycle transitions', () => {
      assert.strictEqual(
        determineChapterTargetStatus({
          totalUniqueCount: 100,
          hasActiveJob: false,
          discoveredSlidesCount: 2,
          processedSlidesCount: 1,
          unprocessedSlidesCount: 1,
          failedSlidesCount: 0,
        }),
        'TARGET_REACHED'
      );

      // Slide exhausted at 48/100 -> INSUFFICIENT_SOURCE_CONTENT
      assert.strictEqual(
        determineChapterTargetStatus({
          totalUniqueCount: 48,
          hasActiveJob: false,
          discoveredSlidesCount: 1,
          processedSlidesCount: 1,
          unprocessedSlidesCount: 0,
          failedSlidesCount: 0,
        }),
        'INSUFFICIENT_SOURCE_CONTENT'
      );

      // New slide uploaded while < 100 starts PROCESSING immediately
      assert.strictEqual(
        determineChapterTargetStatus({
          totalUniqueCount: 48,
          hasActiveJob: true,
          discoveredSlidesCount: 2,
          processedSlidesCount: 1,
          unprocessedSlidesCount: 0,
          failedSlidesCount: 0,
        }),
        'PROCESSING'
      );

      // JSON-only chapter with 65 MCQs and 0 slides -> WAITING_FOR_NEW_SLIDES
      assert.strictEqual(
        determineChapterTargetStatus({
          totalUniqueCount: 65,
          hasActiveJob: false,
          discoveredSlidesCount: 0,
          processedSlidesCount: 0,
          unprocessedSlidesCount: 0,
          failedSlidesCount: 0,
        }),
        'WAITING_FOR_NEW_SLIDES'
      );

      // Failed slide -> FAILED
      assert.strictEqual(
        determineChapterTargetStatus({
          totalUniqueCount: 12,
          hasActiveJob: false,
          discoveredSlidesCount: 1,
          processedSlidesCount: 0,
          unprocessedSlidesCount: 0,
          failedSlidesCount: 1,
        }),
        'FAILED'
      );
    });
  });

  describe('Express Router Auth Guard on All New Automation Endpoints', () => {
    it('blocks unauthenticated requests to /sync-course, /backfill/ensure, /recalculate-targets, and /dashboard with 401', async () => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use('/api/admin/central-mcq-ai', createCentralMcqAiRouter());

      const server = http.createServer(testApp);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

      try {
        const addr = server.address() as { port: number };
        const baseUrl = `http://127.0.0.1:${addr.port}`;

        const syncRes = await fetch(`${baseUrl}/api/admin/central-mcq-ai/sync-course`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ courseId: 'c1' }),
        });
        assert.strictEqual(syncRes.status, 401);

        const backfillRes = await fetch(`${baseUrl}/api/admin/central-mcq-ai/backfill/ensure`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: false }),
        });
        assert.strictEqual(backfillRes.status, 401);

        const recalcRes = await fetch(`${baseUrl}/api/admin/central-mcq-ai/recalculate-targets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.strictEqual(recalcRes.status, 401);

        const dashRes = await fetch(`${baseUrl}/api/admin/central-mcq-ai/dashboard`);
        assert.strictEqual(dashRes.status, 401);

        const retryFailedRes = await fetch(`${baseUrl}/api/admin/central-mcq-ai/jobs/retry-failed`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.strictEqual(retryFailedRes.status, 401);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
