import { describe, it } from 'node:test';
import assert from 'node:assert';
import express from 'express';
import http from 'node:http';
import {
  clampAiMcqTargetCount,
  generateContentHash,
  isValidAiMcqTargetCount,
  normalizeMcqText,
  parseAndValidateGoogleDriveSourceUrl,
  validateMcqQuestionCandidate,
} from '../../src/lib/centralMcqValidation';
import { createCentralMcqAiRouter } from './aiMcqRoutes';

describe('Central MCQ AI System Verification Suite', () => {
  describe('Google Drive & Slides URL Validation', () => {
    it('accepts valid Drive file, Google Slides, and Google Docs HTTPS links', () => {
      const driveRes = parseAndValidateGoogleDriveSourceUrl(
        'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'
      );
      assert.strictEqual(driveRes.valid, true);
      assert.strictEqual(driveRes.fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz');
      assert.strictEqual(driveRes.sourceKind, 'google_drive_file');

      const slidesRes = parseAndValidateGoogleDriveSourceUrl(
        'https://docs.google.com/presentation/d/1SlideIdExample1234567890/edit#slide=id.p1'
      );
      assert.strictEqual(slidesRes.valid, true);
      assert.strictEqual(slidesRes.fileId, '1SlideIdExample1234567890');
      assert.strictEqual(slidesRes.sourceKind, 'google_slides');

      const docsRes = parseAndValidateGoogleDriveSourceUrl(
        'https://docs.google.com/document/d/1DocIdExample1234567890/edit'
      );
      assert.strictEqual(docsRes.valid, true);
      assert.strictEqual(docsRes.fileId, '1DocIdExample1234567890');
      assert.strictEqual(docsRes.sourceKind, 'google_docs');

      const openQueryRes = parseAndValidateGoogleDriveSourceUrl(
        'https://drive.google.com/open?id=1OpenIdExample1234567890'
      );
      assert.strictEqual(openQueryRes.valid, true);
      assert.strictEqual(openQueryRes.fileId, '1OpenIdExample1234567890');
    });

    it('rejects non-HTTPS, arbitrary external URLs, and links without a File ID', () => {
      assert.strictEqual(
        parseAndValidateGoogleDriveSourceUrl('http://drive.google.com/file/d/1AbCdEfGhIjKl/view').valid,
        false
      );
      assert.strictEqual(
        parseAndValidateGoogleDriveSourceUrl('https://evil.example.com/file/d/1AbCdEfGhIjKl/view').valid,
        false
      );
      assert.strictEqual(
        parseAndValidateGoogleDriveSourceUrl('https://127.0.0.1:3000/secret.pdf').valid,
        false
      );
      assert.strictEqual(
        parseAndValidateGoogleDriveSourceUrl('https://drive.google.com/drive/my-drive').valid,
        false
      );
    });
  });

  describe('Target Count Clamping & Normalization + Deterministic Hashing', () => {
    it('clamps targetCount strictly within 50–100 range', () => {
      assert.strictEqual(clampAiMcqTargetCount(undefined), 100);
      assert.strictEqual(clampAiMcqTargetCount(10), 50);
      assert.strictEqual(clampAiMcqTargetCount(75), 75);
      assert.strictEqual(clampAiMcqTargetCount(250), 100);
      assert.strictEqual(isValidAiMcqTargetCount(50), true);
      assert.strictEqual(isValidAiMcqTargetCount(100), true);
      assert.strictEqual(isValidAiMcqTargetCount(49), false);
      assert.strictEqual(isValidAiMcqTargetCount(101), false);
    });

    it('produces deterministic SHA-256 content hashes invariant to punctuation/option ordering', async () => {
      assert.strictEqual(normalizeMcqText('  নিউটনের   গতিসূত্র   কয়টি?  '), 'নিউটনের গতিসূত্র কয়টি');

      const h1 = await generateContentHash('নিউটনের গতিসূত্র কয়টি?', ['২টি', '৩টি', '৪টি', '৫টি']);
      const h2 = await generateContentHash('  নিউটনের গতিসূত্র কয়টি  ', ['৫টি', '৪টি', '৩টি', '২টি']);

      assert.strictEqual(h1.length, 64);
      assert.match(h1, /^[0-9a-f]{64}$/);
      assert.strictEqual(h1, h2);

      const h3 = await generateContentHash('ভিন্ন প্রশ্ন?', ['ক', 'খ', 'গ', 'ঘ']);
      assert.notStrictEqual(h1, h3);
    });
  });

  describe('Shared MCQ Validation Rules', () => {
    it('accepts valid Bengali academic MCQ with 4 distinct options and explanation', () => {
      const res = validateMcqQuestionCandidate(
        {
          question: 'বলের SI একক কোনটি?',
          options: ['জুল', 'নিউটন', 'প্যাসকেল', 'ওয়াট'],
          correctAnswer: 1,
          explanation: 'SI পদ্ধতিতে বলের একক নিউটন (N), যা kg·m/s² এর সমান।',
        },
        {
          exactOptionsCount: 4,
          allowDefaultExplanation: false,
          rejectMetadataQuestions: true,
        }
      );
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.sanitized?.correctAnswer, 1);
    });

    it('rejects metadata questions, duplicate options, invalid answers, and empty explanations', () => {
      const metaReject = validateMcqQuestionCandidate(
        {
          question: 'এই স্লাইডের কত নম্বর স্লাইডে গতিসূত্র আছে?',
          options: ['১', '২', '৩', '৪'],
          correctAnswer: 0,
          explanation: 'ব্যাখ্যা',
        },
        { exactOptionsCount: 4, allowDefaultExplanation: false, rejectMetadataQuestions: true }
      );
      assert.strictEqual(metaReject.valid, false);

      const dupOptReject = validateMcqQuestionCandidate(
        {
          question: 'বেগের একক কোনটি?',
          options: ['m/s', 'm/s', 'm/s²', 'kg'],
          correctAnswer: 0,
          explanation: 'ব্যাখ্যা',
        },
        { exactOptionsCount: 4, allowDefaultExplanation: false, rejectMetadataQuestions: true }
      );
      assert.strictEqual(dupOptReject.valid, false);

      const noExpReject = validateMcqQuestionCandidate(
        {
          question: 'বেগের একক কোনটি?',
          options: ['m/s', 'km/h', 'm/s²', 'kg'],
          correctAnswer: 0,
          explanation: '   ',
        },
        { exactOptionsCount: 4, allowDefaultExplanation: false, rejectMetadataQuestions: true }
      );
      assert.strictEqual(noExpReject.valid, false);

      const badIdxReject = validateMcqQuestionCandidate(
        {
          question: 'বেগের একক কোনটি?',
          options: ['m/s', 'km/h', 'm/s²', 'kg'],
          correctAnswer: 4,
          explanation: 'সঠিক ব্যাখ্যা',
        },
        { exactOptionsCount: 4, allowDefaultExplanation: false, rejectMetadataQuestions: true }
      );
      assert.strictEqual(badIdxReject.valid, false);
    });
  });

  describe('Express Router Authentication Guard', () => {
    it('blocks unauthenticated requests to all Central MCQ AI endpoints with 401', async () => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use('/api/admin/central-mcq-ai', createCentralMcqAiRouter());

      const server = http.createServer(testApp);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

      try {
        const addr = server.address() as { port: number };
        const baseUrl = `http://127.0.0.1:${addr.port}`;

        const res1 = await fetch(`${baseUrl}/api/admin/central-mcq-ai/jobs`);
        assert.strictEqual(res1.status, 401);

        const res2 = await fetch(`${baseUrl}/api/admin/central-mcq-ai/verify-source`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view',
          }),
        });
        assert.strictEqual(res2.status, 401);

        const res3 = await fetch(`${baseUrl}/api/admin/central-mcq-ai/jobs/job_1/retry`, {
          method: 'POST',
        });
        assert.strictEqual(res3.status, 401);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
