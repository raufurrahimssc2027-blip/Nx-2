import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPaperFlipEnvelopeParams } from './ebookAudio';
import { getReaderPreferences, getBookScrollRatio } from './ebookReaderPrefs';
import { buildEbookBookmarkId, sanitizeStudentEbook, filterAndSortEbooks } from './studentEbookService';

describe('Phase 03 audio envelope parameters', () => {
  it('produces distinct subtle forward and reverse paper-flip envelopes', () => {
    const next = buildPaperFlipEnvelopeParams('next');
    const prev = buildPaperFlipEnvelopeParams('prev');

    assert.ok(next.durationSec >= 0.2 && next.durationSec <= 0.45, 'forward sound should be short and crisp');
    assert.ok(prev.durationSec >= 0.2 && prev.durationSec <= 0.45, 'reverse sound should be short and crisp');
    assert.ok(next.peakGain > 0 && next.peakGain <= 0.2, 'forward sound should stay soft');
    assert.ok(prev.peakGain > 0 && prev.peakGain <= 0.2, 'reverse sound should stay soft');
    assert.notEqual(next.peakFreqHz, prev.peakFreqHz, 'forward and reverse tones should differ');
    assert.ok(next.peakFreqHz > next.startFreqHz, 'forward turn sweeps upward on lift');
    assert.ok(prev.peakFreqHz < prev.startFreqHz, 'reverse turn descends gently');
  });
});

describe('Phase 03 bookmark ID and security sanitization', () => {
  it('generates deterministic duplicate-free bookmark IDs per student, book, and page', () => {
    const id1 = buildEbookBookmarkId('uid_123', 'ebook_abc', 7);
    const id2 = buildEbookBookmarkId('uid_123', 'ebook_abc', 7.9);
    const id3 = buildEbookBookmarkId('uid_123', 'ebook_abc', 8);

    assert.equal(id1, 'ebm_uid_123_ebook_abc_7');
    assert.equal(id1, id2);
    assert.notEqual(id1, id3);
  });

  it('strips private PDF references from student-facing ebook objects', () => {
    const sanitized = sanitizeStudentEbook(
      {
        id: 'eb1',
        title: 'Physics Guide',
        author: 'Nexora',
        status: 'published',
        accessType: 'paid',
        price: 199,
        pdfDriveFileId: 'SECRET_FILE_ID_123456',
        pdfSourceUrl: 'https://drive.google.com/file/d/SECRET_FILE_ID_123456/view',
        thumbnailDriveFileId: 'THUMB_ID_1234567890',
        thumbnailSourceUrl: 'https://drive.google.com/thumbnail?id=THUMB_ID_1234567890&sz=w800',
      },
      'eb1'
    );

    assert.equal('pdfDriveFileId' in sanitized, false);
    assert.equal('pdfSourceUrl' in sanitized, false);
    assert.equal(sanitized.price, 199);
    assert.equal(sanitized.accessType, 'paid');
  });

  it('preserves valid PDF reference for free books while dropping unsafe source URLs', () => {
    const sanitized = sanitizeStudentEbook(
      {
        id: 'eb_free',
        title: 'Free Notes',
        author: 'Nexora',
        status: 'published',
        accessType: 'free',
        price: 0,
        pdfDriveFileId: 'FREE_FILE_ID_123456',
        pdfSourceUrl: 'https://evil.example.com/file.pdf',
      },
      'eb_free'
    );

    assert.equal(sanitized.pdfDriveFileId, 'FREE_FILE_ID_123456');
    assert.equal('pdfSourceUrl' in sanitized, false);
  });

  it('filters published books only and sorts accurately', () => {
    const books = [
      sanitizeStudentEbook({ id: '1', title: 'Beta', status: 'published', accessType: 'paid', price: 300, classBatchId: 'c1', subjectId: 's1', createdAt: '2026-01-01T00:00:00.000Z' }, '1'),
      sanitizeStudentEbook({ id: '2', title: 'Alpha', status: 'published', accessType: 'free', price: 0, classBatchId: 'c1', subjectId: 's2', createdAt: '2026-02-01T00:00:00.000Z' }, '2'),
      sanitizeStudentEbook({ id: '3', title: 'Hidden', status: 'draft', accessType: 'free', price: 0, classBatchId: 'c1', subjectId: 's1', createdAt: '2026-03-01T00:00:00.000Z' }, '3'),
    ];

    const res = filterAndSortEbooks(books, {
      search: '',
      classBatchId: 'c1',
      subjectId: 'all',
      accessType: 'all',
      sort: 'price_asc',
    });

    assert.deepEqual(res.map((b) => b.id), ['2', '1']);
  });
});

describe('Phase 03 reader preferences safe defaults', () => {
  it('returns safe defaults when localStorage is unavailable (SSR / Node)', () => {
    assert.deepEqual(getReaderPreferences(), { mode: 'book', soundEnabled: true });
    assert.equal(getBookScrollRatio('any_book'), 0);
  });
});
