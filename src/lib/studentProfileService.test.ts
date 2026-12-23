import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PROFILE_IMAGE_BYTES,
  MAX_RAW_PICKER_IMAGE_BYTES,
  PROFILE_FIELD_LIMITS,
  resolveImageContentType,
  validateProfileFormInput,
  validateProfileImageFile,
} from './studentProfileService';

describe('studentProfileService validation & image helpers', () => {
  it('validates and sanitizes valid student profile input', () => {
    const res = validateProfileFormInput(
      {
        fullName: '  Raufur Rahim  ',
        displayName: '  Raufur ',
        phoneNumber: ' +880 1711-223344 ',
        institution: ' Dhaka College ',
        academicLevel: ' HSC ',
        bio: ' Focused on Science & Math ',
      },
      'en'
    );

    assert.equal(res.valid, true);
    assert.deepEqual(res.errors, {});
    assert.deepEqual(res.sanitized, {
      fullName: 'Raufur Rahim',
      displayName: 'Raufur',
      phoneNumber: '+880 1711-223344',
      institution: 'Dhaka College',
      academicLevel: 'HSC',
      bio: 'Focused on Science & Math',
    });
  });

  it('rejects blank required names, malformed phones, and oversized fields', () => {
    const res = validateProfileFormInput(
      {
        fullName: '   ',
        displayName: '',
        phoneNumber: 'abc12',
        institution: 'X'.repeat(PROFILE_FIELD_LIMITS.institution + 1),
        academicLevel: 'Y'.repeat(PROFILE_FIELD_LIMITS.academicLevel + 1),
        bio: 'Z'.repeat(PROFILE_FIELD_LIMITS.bio + 1),
      },
      'en'
    );

    assert.equal(res.valid, false);
    assert.ok(res.errors.fullName);
    assert.ok(res.errors.displayName);
    assert.ok(res.errors.phoneNumber);
    assert.ok(res.errors.institution);
    assert.ok(res.errors.academicLevel);
    assert.ok(res.errors.bio);
  });

  it('resolves image MIME types reliably including Android gallery extension fallbacks', () => {
    assert.equal(resolveImageContentType({ type: 'image/jpg', name: 'pic.jpg' }), 'image/jpeg');
    assert.equal(resolveImageContentType({ type: '', name: 'IMG_2026.WEBP' }), 'image/webp');
    assert.equal(resolveImageContentType({ type: '', name: 'photo.png' }), 'image/png');
    assert.equal(resolveImageContentType({ type: 'application/pdf', name: 'notes.pdf' }), null);
  });

  it('enforces format and size validation for profile pictures', () => {
    const validPng = validateProfileImageFile(
      { type: 'image/png', name: 'avatar.png', size: 1024 * 500 },
      'en'
    );
    assert.equal(validPng.valid, true);
    assert.equal(validPng.contentType, 'image/png');

    const badMime = validateProfileImageFile(
      { type: 'application/pdf', name: 'doc.pdf', size: 1024 },
      'en'
    );
    assert.equal(badMime.valid, false);

    const oversizedGif = validateProfileImageFile(
      { type: 'image/gif', name: 'anim.gif', size: MAX_PROFILE_IMAGE_BYTES + 10 },
      'en'
    );
    assert.equal(oversizedGif.valid, false);

    const hugeFile = validateProfileImageFile(
      { type: 'image/jpeg', name: 'huge.jpg', size: MAX_RAW_PICKER_IMAGE_BYTES + 1 },
      'en'
    );
    assert.equal(hugeFile.valid, false);
  });
});
