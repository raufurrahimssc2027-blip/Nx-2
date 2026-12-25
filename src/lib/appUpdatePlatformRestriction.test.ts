import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  evaluateAppUpdateDecision,
  type StoredAppUpdateDocument,
} from '../../server/appUpdate/appUpdateService';
import { createPublicAppUpdateRouter } from '../../server/routes/appUpdateRoutes';

function buildPublishedDoc(options: {
  latestVersionCode: number;
  forceUpdate: boolean;
}): StoredAppUpdateDocument {
  const fields = {
    latestVersionName: `1.0.${options.latestVersionCode}`,
    latestVersionCode: options.latestVersionCode,
    minSupportedVersionCode: 1,
    apkDriveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view',
    tutorialVideoUrl: 'https://youtu.be/dQw4w9WgXcQ',
    updateTitle: 'নতুন আপডেট এসেছে!',
    updateDescription: 'Nexora-এর নতুন ভার্সন প্রকাশিত হয়েছে।',
    forceUpdate: options.forceUpdate,
    optionalUpdate: !options.forceUpdate,
    maintenanceMode: false,
    maintenanceMessage: '',
  };

  return {
    isPublished: true,
    status: 'active',
    draft: fields,
    published: fields,
    updatedAt: '2026-12-24T00:00:00.000Z',
    updatedBy: 'admin',
    publishedAt: '2026-12-24T00:00:00.000Z',
    publishedBy: 'admin',
  };
}

describe('Nexora Android-Only APK Update System', () => {
  it('follows the exact platform, version, and Force Update decision matrix', () => {
    const optionalDoc = buildPublishedDoc({ latestVersionCode: 12, forceUpdate: false });
    const forceDoc = buildPublishedDoc({ latestVersionCode: 12, forceUpdate: true });

    // Android APK | Older | OFF -> Dismissible popup
    assert.equal(evaluateAppUpdateDecision(optionalDoc, 11, 'android').action, 'optional');

    // Android APK | Older | ON -> Update required
    assert.equal(evaluateAppUpdateDecision(forceDoc, 11, 'android').action, 'mandatory');

    // Android APK | Equal or newer | Either -> Normal access
    assert.equal(evaluateAppUpdateDecision(optionalDoc, 12, 'android').action, 'none');
    assert.equal(evaluateAppUpdateDecision(forceDoc, 12, 'android').action, 'none');
    assert.equal(evaluateAppUpdateDecision(optionalDoc, 13, 'android').action, 'none');
    assert.equal(evaluateAppUpdateDecision(forceDoc, 13, 'android').action, 'none');

    // Web / iOS / empty platform (covers Android Chrome, Desktop, Web PWA) -> Normal access, no update payload
    for (const nonAndroid of ['web', 'ios', '']) {
      const res = evaluateAppUpdateDecision(forceDoc, 1, nonAndroid);
      assert.equal(res.action, 'none');
      assert.equal(res.status, 'disabled');
      assert.equal(res.isPublished, false);
      assert.equal(res.update, null);
    }
  });

  it('short-circuits GET /api/app-update/check with zero update payload for non-android requests', async () => {
    const app = express();
    app.use('/api/app-update', createPublicAppUpdateRouter());
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      for (const qs of ['', '?platform=web', '?platform=ios']) {
        const res = await fetch(`${base}/api/app-update/check${qs}`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(body.ok, true);
        assert.equal(body.action, 'none');
        assert.equal(body.status, 'disabled');
        assert.equal(body.isPublished, false);
        assert.equal(body.update, null);
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('enforces Capacitor-only platform guards before any fetch, cache read, listener, or modal render', () => {
    const root = process.cwd();
    const updateServiceSrc = fs.readFileSync(path.join(root, 'src/lib/appUpdateService.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const capacitorSrc = fs.readFileSync(path.join(root, 'src/lib/capacitor.ts'), 'utf8');
    const mandatorySrc = fs.readFileSync(
      path.join(root, 'src/components/update/MandatoryUpdateScreen.tsx'),
      'utf8'
    );
    const optionalSrc = fs.readFileSync(
      path.join(root, 'src/components/update/OptionalUpdateDialog.tsx'),
      'utf8'
    );
    const adminMainSrc = fs.readFileSync(
      path.join(root, 'src/views/admin/AdminAppUpdateTab.tsx'),
      'utf8'
    );
    const adminWebSrc = fs.readFileSync(
      path.join(root, 'nexora-admin-web/src/views/admin/AdminAppUpdateTab.tsx'),
      'utf8'
    );

    // Authoritative Capacitor check (no UA/viewport/touch/URL heuristics)
    assert.match(
      capacitorSrc,
      /export const isNativeAndroid = \(\) => \{\s*return Capacitor\.isNativePlatform\(\) && Capacitor\.getPlatform\(\) === 'android';/
    );
    assert.match(
      updateServiceSrc,
      /export function isNativeAndroidApk\(\): boolean \{\s*return Capacitor\.isNativePlatform\(\) && Capacitor\.getPlatform\(\) === 'android';/
    );
    assert.doesNotMatch(updateServiceSrc, /forceEvenOnWeb/);
    assert.doesNotMatch(updateServiceSrc, /navigator\.userAgent|matchMedia|ontouchstart|window\.location/);
    assert.doesNotMatch(updateServiceSrc, /onSnapshot\(|setInterval\(/);

    // checkForAppUpdate & recheckInstalledVersionAgainstUpdate exit synchronously before cache or Firestore
    const checkStart = updateServiceSrc.indexOf('export async function checkForAppUpdate');
    const checkHeader = updateServiceSrc.slice(checkStart, checkStart + 300);
    assert.match(checkHeader, /if \(!isNativeAndroidApk\(\)\)/);

    const recheckStart = updateServiceSrc.indexOf('export async function recheckInstalledVersionAgainstUpdate');
    const recheckHeader = updateServiceSrc.slice(recheckStart, recheckStart + 200);
    assert.match(recheckHeader, /if \(!isNativeAndroidApk\(\)\) return null;/);

    // App.tsx gates update check, resume listener, and both popup conditions
    assert.match(appSrc, /if \(!isNativeAndroid\(\) \|\| isFirebasePausedForReading\(\)\) return;/);
    assert.match(appSrc, /const isMandatoryOrMaintenance =\s*isNativeAndroidApk &&/);
    assert.match(appSrc, /const showOptionalDialog =\s*isNativeAndroidApk &&/);

    // Defense-in-depth in update modal components (preview still allowed for web Admin Panel)
    assert.match(mandatorySrc, /if \(!isPreview && !isNativeAndroidApk\(\)\) \{\s*return null;/);
    assert.match(optionalSrc, /if \(!isPreview && !isNativeAndroidApk\(\)\) \{\s*return null;/);

    // Admin Panel remains available on web and Android without an isNativeAndroid block
    assert.doesNotMatch(adminMainSrc, /isNativeAndroid/);
    assert.doesNotMatch(adminWebSrc, /isNativeAndroid/);
  });
});
