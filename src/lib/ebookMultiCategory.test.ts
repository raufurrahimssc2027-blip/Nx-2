import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Ebook } from '../types/ebook';
import {
  ebookMatchesClassBatch,
  filterAndSortEbooks,
  getEbookClassBatchList,
  sanitizeStudentEbook,
} from './studentEbookService';

function makeBook(overrides: Partial<Ebook> = {}): Ebook {
  return {
    id: 'ebook_1',
    title: 'Physics Guide',
    author: 'Nexora Team',
    description: 'Comprehensive guide',
    thumbnailDriveFileId: 'thumb_abc123',
    thumbnailSourceUrl: 'https://drive.google.com/thumbnail?id=thumb_abc123&sz=w800',
    classBatchId: 'cat_ssc',
    classBatchName: 'SSC 2027',
    subjectId: 'sub_phy',
    subjectName: 'Physics',
    accessType: 'free',
    price: 0,
    currency: 'BDT',
    totalPages: 120,
    previewEnabled: true,
    previewPages: 10,
    status: 'published',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'admin@nexora.edu',
    ...overrides,
  };
}

describe('E-Book Multi-Category Helpers', () => {
  it('falls back cleanly to single primary category for legacy e-book documents', () => {
    const legacy = makeBook();
    assert.deepEqual(getEbookClassBatchList(legacy), [{ id: 'cat_ssc', name: 'SSC 2027' }]);
    assert.equal(ebookMatchesClassBatch(legacy, 'cat_ssc'), true);
    assert.equal(ebookMatchesClassBatch(legacy, 'cat_hsc'), false);
    assert.equal(ebookMatchesClassBatch(legacy, 'all'), true);
  });

  it('deduplicates and preserves primary-first order for multi-category e-books', () => {
    const multi = makeBook({
      classBatchId: 'cat_ssc',
      classBatchName: 'SSC 2027',
      classBatchIds: ['cat_ssc', 'cat_hsc', 'cat_ssc', 'cat_adm'],
      classBatchNames: ['SSC 2027', 'HSC 2026', 'SSC Dup', 'Admission'],
    });
    assert.deepEqual(getEbookClassBatchList(multi), [
      { id: 'cat_ssc', name: 'SSC 2027' },
      { id: 'cat_hsc', name: 'HSC 2026' },
      { id: 'cat_adm', name: 'Admission' },
    ]);
    assert.equal(ebookMatchesClassBatch(multi, 'cat_hsc'), true);
    assert.equal(ebookMatchesClassBatch(multi, 'cat_adm'), true);
    assert.equal(ebookMatchesClassBatch(multi, 'cat_other'), false);
  });

  it('matches secondary categories in filterAndSortEbooks and search queries', () => {
    const single = makeBook({ id: 'b1', classBatchId: 'cat_ssc', classBatchName: 'SSC 2027' });
    const multi = makeBook({
      id: 'b2',
      title: 'Higher Math Handbook',
      classBatchId: 'cat_ssc',
      classBatchName: 'SSC 2027',
      classBatchIds: ['cat_ssc', 'cat_hsc'],
      classBatchNames: ['SSC 2027', 'HSC 2026'],
    });

    const hscBooks = filterAndSortEbooks([single, multi], {
      search: '',
      classBatchId: 'cat_hsc',
      subjectId: 'all',
      accessType: 'all',
      sort: 'newest',
    });
    assert.deepEqual(
      hscBooks.map((b) => b.id),
      ['b2']
    );

    const searchBySecondary = filterAndSortEbooks([single, multi], {
      search: 'hsc 2026',
      classBatchId: 'all',
      subjectId: 'all',
      accessType: 'all',
      sort: 'newest',
    });
    assert.deepEqual(
      searchBySecondary.map((b) => b.id),
      ['b2']
    );
  });

  it('sanitizeStudentEbook normalizes multi-category arrays and strips private PDF fields', () => {
    const clean = sanitizeStudentEbook(
      {
        id: 'eb_multi',
        title: 'Chemistry Notes',
        author: 'Nexora',
        thumbnailDriveFileId: 'thumb_xyz999',
        classBatchId: 'cat_ssc',
        classBatchName: 'SSC',
        classBatchIds: ['cat_ssc', 'cat_hsc'],
        classBatchNames: ['SSC', 'HSC'],
        pdfDriveFileId: 'SECRET_ID',
        pdfSourceUrl: 'https://drive.google.com/secret',
        status: 'published',
      },
      'eb_multi'
    );
    assert.deepEqual(clean.classBatchIds, ['cat_ssc', 'cat_hsc']);
    assert.deepEqual(clean.classBatchNames, ['SSC', 'HSC']);
    assert.equal('pdfDriveFileId' in clean, false);
    assert.equal('pdfSourceUrl' in clean, false);
  });
});
