import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEbookDrivePdfDownloadUrl,
  buildEbookDrivePdfPreviewUrl,
  buildEbookDriveSeamlessEmbedUrl,
  buildEbookDriveThumbnailUrl,
  buildEbookReadingProgressId,
  buildUserBookId,
  canPublishWithDriveVerification,
  formatEbookPrice,
  parseEbookDriveLink,
} from './ebookDriveUtils';

describe('parseEbookDriveLink', () => {
  it('extracts file ID from standard share links', () => {
    const res = parseEbookDriveLink('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing');
    assert.equal(res.valid, true);
    assert.equal(res.fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    assert.equal(res.normalizedShareUrl, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view');
  });

  it('extracts file ID from /file/u/1/d/, /open?id=, /uc?export=download&id=, and lh3.googleusercontent.com', () => {
    const u1 = parseEbookDriveLink('https://drive.google.com/file/u/1/d/1234567890abcdefGHIJ/preview');
    assert.equal(u1.valid, true);
    assert.equal(u1.fileId, '1234567890abcdefGHIJ');

    const open = parseEbookDriveLink('https://drive.google.com/open?id=0B9abcDEF123456789xyz');
    assert.equal(open.valid, true);
    assert.equal(open.fileId, '0B9abcDEF123456789xyz');

    const uc = parseEbookDriveLink('https://drive.google.com/uc?export=download&id=0B9abcDEF123456789xyz');
    assert.equal(uc.valid, true);
    assert.equal(uc.fileId, '0B9abcDEF123456789xyz');

    const lh3 = parseEbookDriveLink('https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz');
    assert.equal(lh3.valid, true);
    assert.equal(lh3.fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz');
  });

  it('rejects HTTP links, folder links, non-Google hosts, and empty inputs', () => {
    assert.equal(parseEbookDriveLink('').valid, false);
    assert.equal(parseEbookDriveLink('http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view').valid, false);
    assert.equal(parseEbookDriveLink('https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view').errorCode, 'UNSUPPORTED_HOST');
    assert.equal(parseEbookDriveLink('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt').valid, false);
    assert.equal(parseEbookDriveLink('https://169.254.169.254/latest/meta-data/').valid, false);
  });

  it('accepts direct raw Google Drive File IDs and rejects short invalid strings', () => {
    const rawOk = parseEbookDriveLink('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    assert.equal(rawOk.valid, true);
    assert.equal(rawOk.fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    assert.equal(
      rawOk.normalizedShareUrl,
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view'
    );
    assert.equal(parseEbookDriveLink('too-short').valid, false);
  });

  it('builds safe thumbnail, preview, and download URLs only for valid file IDs', () => {
    assert.equal(buildEbookDriveThumbnailUrl('bad'), '');
    assert.equal(buildEbookDrivePdfPreviewUrl('bad'), '');
    assert.equal(buildEbookDrivePdfDownloadUrl('bad'), '');
    assert.equal(
      buildEbookDriveThumbnailUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz', 900),
      'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&sz=w900'
    );
    assert.equal(buildEbookDriveSeamlessEmbedUrl('bad'), '');
    assert.equal(
      buildEbookDrivePdfPreviewUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview'
    );
    assert.equal(
      buildEbookDriveSeamlessEmbedUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview?rm=minimal'
    );
    assert.equal(
      buildEbookDrivePdfDownloadUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
      'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&export=download&confirm=t'
    );
    const parsed = parseEbookDriveLink('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    assert.equal(
      parsed.pdfPreviewUrl,
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview'
    );
    assert.equal(
      parsed.pdfDownloadUrl,
      'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456&export=download&confirm=t'
    );
  });
});

describe('canPublishWithDriveVerification', () => {
  it('blocks publishing if thumbnail or PDF is unverified', () => {
    const missingPdf = canPublishWithDriveVerification({
      thumbnailVerified: true,
      pdfVerified: false,
      thumbnailDriveFileId: '1AbCdEfGhIjKlMnOpQrSt',
      pdfDriveFileId: '2BcDeFgHiJkLmNoPqRsTu',
    });
    assert.equal(missingPdf.allowed, false);

    const missingThumb = canPublishWithDriveVerification({
      thumbnailVerified: false,
      pdfVerified: true,
      thumbnailDriveFileId: '1AbCdEfGhIjKlMnOpQrSt',
      pdfDriveFileId: '2BcDeFgHiJkLmNoPqRsTu',
    });
    assert.equal(missingThumb.allowed, false);

    const ok = canPublishWithDriveVerification({
      thumbnailVerified: true,
      pdfVerified: true,
      thumbnailDriveFileId: '1AbCdEfGhIjKlMnOpQrSt',
      pdfDriveFileId: '2BcDeFgHiJkLmNoPqRsTu',
    });
    assert.equal(ok.allowed, true);
  });
});

describe('ID and formatting helpers', () => {
  it('generates deterministic student record IDs and formats price cleanly', () => {
    assert.equal(buildUserBookId('uid123', 'book456'), 'ub_uid123_book456');
    assert.equal(buildEbookReadingProgressId('uid123', 'book456'), 'erp_uid123_book456');
    assert.equal(formatEbookPrice(0, 'free'), 'Free');
    assert.equal(formatEbookPrice(250, 'free'), 'Free');
    assert.equal(formatEbookPrice(250, 'paid'), '৳250');
  });
});
