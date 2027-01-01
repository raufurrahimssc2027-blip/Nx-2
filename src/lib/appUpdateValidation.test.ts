import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractVersionFromApkReference,
  validateApkDownloadUrlClient,
} from './appUpdateService';
import { shouldShowUpdatePopup } from './apkManifestParser';

describe('App Update URL, Reference Version Extraction & Compatibility', () => {
  it('extracts versionName and versionCode from GitHub APK filenames and release tags', () => {
    assert.deepEqual(
      extractVersionFromApkReference(
        'https://github.com/nexora/app/releases/download/nexora-apk-code-15/Nexora-v1.0.15-code15.apk'
      ),
      { versionName: '1.0.15', versionCode: 15 }
    );

    assert.deepEqual(extractVersionFromApkReference('nexora-apk-code-22'), {
      versionName: '1.0.22',
      versionCode: 22,
    });

    assert.equal(
      extractVersionFromApkReference('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view'),
      null
    );
  });

  it('validates Google Drive, GitHub Release, and direct HTTPS APK URLs while rejecting insecure/private links', () => {
    const gh = validateApkDownloadUrlClient(
      'https://github.com/user/repo/releases/download/nexora-apk-code-16/Nexora-v1.0.16-code16.apk'
    );
    assert.equal(gh.valid, true);
    assert.equal(gh.sourceType, 'github');
    assert.equal(gh.extractedVersion?.versionCode, 16);

    const drive = validateApkDownloadUrlClient(
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view?usp=sharing'
    );
    assert.equal(drive.valid, true);
    assert.equal(drive.sourceType, 'drive');
    assert.equal(drive.fileId, '1AbCdEfGhIjKlMnOpQrSt');

    const httpUrl = validateApkDownloadUrlClient('http://github.com/user/repo/app.apk');
    assert.equal(httpUrl.valid, false);

    const localhostUrl = validateApkDownloadUrlClient('https://localhost:3000/app.apk');
    assert.equal(localhostUrl.valid, false);

    const privateIpUrl = validateApkDownloadUrlClient('https://192.168.1.50/app.apk');
    assert.equal(privateIpUrl.valid, false);

    const oversizedUrl = validateApkDownloadUrlClient(`https://github.com/${'a'.repeat(510)}.apk`);
    assert.equal(oversizedUrl.valid, false);
  });

  it('triggers update popup on older APKs and suppresses it on new/equal APKs for both GitHub and Drive URLs', () => {
    const urls = [
      'https://github.com/user/repo/releases/download/nexora-apk-code-15/Nexora-v1.0.15-code15.apk',
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view?usp=sharing',
    ];

    for (const apkUrl of urls) {
      assert.equal(
        shouldShowUpdatePopup({
          enabled: true,
          publishedVersionCode: 15,
          installedVersionCode: 10,
          packageName: 'com.nexora.education',
          apkUrl,
        }),
        true
      );
      assert.equal(
        shouldShowUpdatePopup({
          enabled: true,
          publishedVersionCode: 15,
          installedVersionCode: 15,
          packageName: 'com.nexora.education',
          apkUrl,
        }),
        false
      );
      assert.equal(
        shouldShowUpdatePopup({
          enabled: true,
          publishedVersionCode: 15,
          installedVersionCode: 16,
          packageName: 'com.nexora.education',
          apkUrl,
        }),
        false
      );
    }
  });
});
