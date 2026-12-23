import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  extractGoogleDriveFileId,
  parseGoogleDriveConfirmationHtml,
  validateGoogleDriveApkUrl,
} from '../server/appUpdate/driveResolver';
import {
  evaluateAppUpdateDecision,
  getDefaultAppUpdateFields,
  validateAppUpdateFields,
  type StoredAppUpdateDocument,
} from '../server/appUpdate/appUpdateService';
import {
  createAdminAppUpdateRouter,
  createAndroidMinVersionMiddleware,
  createPublicAppUpdateRouter,
} from '../server/routes/appUpdateRoutes';

function runDriveUrlTests() {
  const shareUrl =
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing';
  const fileId = extractGoogleDriveFileId(shareUrl);
  assert.equal(fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz123456');

  const validated = validateGoogleDriveApkUrl(shareUrl);
  assert.equal(validated.valid, true);
  assert.equal(
    validated.normalizedShareUrl,
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing'
  );
  assert.equal(
    validated.directCandidateUrl,
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456&export=download&confirm=t'
  );

  // Also test ?id=... format
  const ucUrl = 'https://drive.google.com/uc?export=download&id=9ZyXwVuTsRqPoNmLkJiHgFeDcBa098765';
  assert.equal(extractGoogleDriveFileId(ucUrl), '9ZyXwVuTsRqPoNmLkJiHgFeDcBa098765');

  // SSRF and insecure protocol rejection
  const httpResult = validateGoogleDriveApkUrl(
    'http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view'
  );
  assert.equal(httpResult.valid, false);

  const ssrfLocal = validateGoogleDriveApkUrl(
    'https://127.0.0.1/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view'
  );
  assert.equal(ssrfLocal.valid, false);

  const nonGoogle = validateGoogleDriveApkUrl(
    'https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view'
  );
  assert.equal(nonGoogle.valid, false);
}

function runDriveConfirmationHtmlTests() {
  const sampleHtml = `
    <html>
      <body>
        <form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
          <input type="hidden" name="id" value="1AbCdEfGhIjKlMnOpQrStUvWxYz123456">
          <input type="hidden" name="export" value="download">
          <input type="hidden" name="confirm" value="t">
          <input type="hidden" name="uuid" value="a1b2c3d4-e5f6-7890">
        </form>
      </body>
    </html>
  `;

  const parsed = parseGoogleDriveConfirmationHtml(sampleHtml);
  assert.ok(parsed);
  assert.equal(parsed.actionUrl, 'https://drive.usercontent.google.com/download');
  assert.equal(parsed.params.id, '1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
  assert.equal(parsed.params.confirm, 't');
  assert.equal(parsed.params.uuid, 'a1b2c3d4-e5f6-7890');

  // Non-Google action URL inside malicious HTML should be blocked
  const evilHtml = `
    <form id="download-form" action="https://attacker.example/steal" method="get">
      <input type="hidden" name="confirm" value="x">
    </form>
  `;
  assert.equal(parseGoogleDriveConfirmationHtml(evilHtml), null);
}

function runValidationAndDecisionTests() {
  const validDriveUrl =
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing';

  // Reject minSupported > latest
  const invalidMin = validateAppUpdateFields(
    {
      ...getDefaultAppUpdateFields(),
      latestVersionName: '1.0.5',
      latestVersionCode: 5,
      minSupportedVersionCode: 6,
      apkDriveUrl: validDriveUrl,
    },
    { requireDriveUrlForPublish: true }
  );
  assert.equal(invalidMin.ok, false);

  // Require Drive URL when publishing non-maintenance update
  const missingUrl = validateAppUpdateFields(
    {
      ...getDefaultAppUpdateFields(),
      latestVersionName: '1.0.5',
      latestVersionCode: 5,
      minSupportedVersionCode: 3,
      apkDriveUrl: '',
      maintenanceMode: false,
    },
    { requireDriveUrlForPublish: true }
  );
  assert.equal(missingUrl.ok, false);

  // ForceUpdate automatically clears optionalUpdate
  const normalized = validateAppUpdateFields(
    {
      ...getDefaultAppUpdateFields(),
      latestVersionName: '1.0.5',
      latestVersionCode: 5,
      minSupportedVersionCode: 3,
      apkDriveUrl: validDriveUrl,
      forceUpdate: true,
      optionalUpdate: true,
    },
    { requireDriveUrlForPublish: true }
  );
  assert.equal(normalized.ok, true);
  if (normalized.ok) {
    assert.equal(normalized.fields.forceUpdate, true);
    assert.equal(normalized.fields.optionalUpdate, false);
  }

  // Decision matrix
  const basePublished: StoredAppUpdateDocument = {
    draft: getDefaultAppUpdateFields(),
    published: {
      ...getDefaultAppUpdateFields(),
      latestVersionName: '2.0.0',
      latestVersionCode: 5,
      minSupportedVersionCode: 3,
      apkDriveUrl: validDriveUrl,
      forceUpdate: false,
      optionalUpdate: true,
      maintenanceMode: false,
    },
    isPublished: true,
    status: 'active',
    updatedAt: new Date().toISOString(),
    updatedBy: 'admin@nexora',
    publishedAt: new Date().toISOString(),
    publishedBy: 'admin@nexora',
  };

  // Installed < minSupported -> mandatory even if forceUpdate is false
  assert.equal(evaluateAppUpdateDecision(basePublished, 2, 'android').action, 'mandatory');
  // minSupported <= installed < latest & optionalUpdate=true -> optional
  assert.equal(evaluateAppUpdateDecision(basePublished, 3, 'android').action, 'optional');
  assert.equal(evaluateAppUpdateDecision(basePublished, 4, 'android').action, 'optional');
  // Installed >= latest -> none
  assert.equal(evaluateAppUpdateDecision(basePublished, 5, 'android').action, 'none');
  // Web platform -> none
  assert.equal(evaluateAppUpdateDecision(basePublished, 1, 'web').action, 'none');

  // Force update active -> mandatory for 4 (< 5)
  const forcedDoc: StoredAppUpdateDocument = {
    ...basePublished,
    published: { ...basePublished.published!, forceUpdate: true, optionalUpdate: false },
  };
  assert.equal(evaluateAppUpdateDecision(forcedDoc, 4, 'android').action, 'mandatory');

  // Maintenance mode overrides everything on Android
  const maintDoc: StoredAppUpdateDocument = {
    ...basePublished,
    status: 'maintenance',
    published: { ...basePublished.published!, maintenanceMode: true },
  };
  assert.equal(evaluateAppUpdateDecision(maintDoc, 5, 'android').action, 'maintenance');

  // Unpublished -> none
  const disabledDoc: StoredAppUpdateDocument = {
    ...basePublished,
    isPublished: false,
    status: 'disabled',
  };
  assert.equal(evaluateAppUpdateDecision(disabledDoc, 1, 'android').action, 'none');
}

async function runRouterAuthAndCheckTests() {
  const app = express();
  app.use(express.json());
  app.use('/api/app-update', createPublicAppUpdateRouter());
  app.get('/api/protected-sample', createAndroidMinVersionMiddleware(), (_req, res) => {
    res.json({ ok: true });
  });
  app.use(
    '/api/admin/app-update',
    createAdminAppUpdateRouter({
      verifyToken: async (token) => {
        if (token === 'valid-admin') {
          return {
            ok: true,
            admin: {
              uid: 'admin-1',
              email: 'raufurrahimssc2027@gmail.com',
              role: 'super_admin',
            },
          };
        }
        return { ok: false, status: 403, error: 'Forbidden: non-admin' };
      },
    })
  );

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Admin endpoint rejects missing auth -> 401
    const unauthRes = await fetch(`${baseUrl}/api/admin/app-update`);
    assert.equal(unauthRes.status, 401);

    // 2. Admin endpoint rejects invalid/non-admin token -> 403
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/app-update`, {
      headers: { Authorization: 'Bearer student-token' },
    });
    assert.equal(forbiddenRes.status, 403);

    // 3. Admin validation rejects SSRF URL -> 400
    const ssrfRes = await fetch(`${baseUrl}/api/admin/app-update`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer valid-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        latestVersionName: '1.0.2',
        latestVersionCode: 2,
        minSupportedVersionCode: 1,
        apkDriveUrl: 'https://127.0.0.1/malware.apk',
      }),
    });
    assert.equal(ssrfRes.status, 400);

    // 4. Admin publish rejects invalid version code order -> 400
    const badPublishRes = await fetch(`${baseUrl}/api/admin/app-update/publish`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        latestVersionName: '1.0.2',
        latestVersionCode: 2,
        minSupportedVersionCode: 5,
        apkDriveUrl:
          'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing',
      }),
    });
    assert.equal(badPublishRes.status, 400);

    // 5. Public read-only /check works for web & android without crashing
    const checkRes = await fetch(`${baseUrl}/api/app-update/check?platform=web&versionCode=1`);
    assert.equal(checkRes.status, 200);
    const checkJson = (await checkRes.json()) as { ok: boolean; action: string };
    assert.equal(checkJson.ok, true);
    assert.equal(checkJson.action, 'none');

    // 6. Min-version middleware passes non-Android web requests immediately
    const webSampleRes = await fetch(`${baseUrl}/api/protected-sample`);
    assert.equal(webSampleRes.status, 200);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

async function main() {
  runDriveUrlTests();
  runDriveConfirmationHtmlTests();
  runValidationAndDecisionTests();
  await runRouterAuthAndCheckTests();
  console.log('ALL_APP_UPDATE_TESTS_PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('APP_UPDATE_TEST_FAILED:', err);
  process.exit(1);
});
