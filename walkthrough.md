# Security Summary

**Reviewed Files**: 28 (backend server routes, authentication/RBAC guards, CORS & Android/Capacitor config, Firestore rules, and client UI URL handlers)
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Permissive Cross-Origin Access | `server.ts` | 54 | Global middleware sent `Access-Control-Allow-Origin: *` across all authenticated API routes. | High | Fixed | Replaced wildcard CORS with a strict origin allowlist in `server/auth/corsConfig.ts` covering official Nexora domains, Cloud Run URLs, and Capacitor origins, rejecting disallowed cross-origin preflights with HTTP 403. |
| Response Header Injection | `server/routes/appUpdateRoutes.ts` | 124 | Upstream Google Drive APK filename was interpolated unsanitized into `Content-Disposition`. | Medium | Fixed | Stripped control characters, quotes, and path separators, enforced `.apk` suffix, and emitted ASCII + UTF-8 encoded filename headers. |
| Unsafe External & Embed URLs | `src/lib/driveDocumentUrl.ts`, `src/components/media/DocumentViewer.tsx`, `src/components/media/VideoPlayer.tsx`, `src/components/routine/RoutineViewerModal.tsx`, `src/views/ClassView.tsx` | 148 / 36 / 1990 / 185, 197 / 381 | Dynamic slide/video/routine URLs could open `javascript:` or unsafe `data:text/html` URIs via `window.open`, anchor `href`, or iframe `src`. | High | Fixed | Added `src/lib/urlSafety.ts` (`sanitizeExternalUrl`, `openSafeExternalUrl`) allowing only `http:`, `https:`, or validated base64 PDF/image data URIs. |
| Android APK Transport & Navigation Hardening | `capacitor.config.ts`, `android/app/src/main/AndroidManifest.xml` | 51–81 / 5–7 | Wildcard WebView navigation (`'*'`), HTTP cleartext traffic, mixed content, and device backup (`allowBackup="true"`) were enabled. | High | Fixed | Set `cleartext: false`, `allowMixedContent: false`, `android:usesCleartextTraffic="false"`, `android:allowBackup="false"`, and restricted `allowNavigation` to explicit trusted HTTPS domains. |
| Leaderboard Score Update Upper Bound | `firestore.rules` | 1723 | Student `update` rule on `/courseLeaderboardAwards` checked non-decreasing `totalPoints` but omitted the `awardedQuestionIds.size()` cap enforced on `create`. | High | Fixed | Added `request.resource.data.totalPoints <= request.resource.data.awardedQuestionIds.size()` to the `allow update` rule. |
| Notification Targeting & Rule Consistency | `server/notifications/notificationRoutes.ts`, `firestore.rules`, `src/context/AppContext.tsx` | 578–583 / 768–777 / 2065–2075 | Backend wrote `enrolled_students` + `targetStudentUids` while Firestore rules and client checked `enrolled_course` + `targetUserIds`, causing targeted updates to fail security rules and bypassing fallback empty-list checks. | Medium | Fixed | Synchronized backend, rules, and client listener on `enrolled_course`, `targetUserIds`, and guarded legacy fallback against non-empty `targetStudentUids`. |
| Stale Backend Fallback & Vulnerable Build Tool | `vite.config.ts`, `package.json` | 17 / 59 | `vite.config.ts` referenced an outdated Cloud Run preview host and `vite@6.4.3` contained a critical dev-server vulnerability. | Critical | Fixed | Updated fallback URL in `vite.config.ts` to `ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app` and upgraded `vite` to `^6.4.6`. |
| Weak Fallback Admin PIN & Iframe OAuth Cookie | `server/routes/adminPanelPasswordRoutes.ts`, `server/routes/ebookRoutes.ts` | 71 / 545, 558 | Password helper defaulted to static `'1234'` when `ADMIN_PANEL_DEFAULT_PASSWORD` was unset, and Drive OAuth cookie omitted `Partitioned`. | Medium | Fixed | Replaced static `'1234'` fallback with a random per-boot cryptographic value and added `Partitioned;` to OAuth state `Set-Cookie`. |
| Admin Attribution & RBAC Consistency | `server/routes/comboRoutes.ts`, `server/ai/nexoraAiServer.ts` | 867–901 / 243–296 | Paid combo request confirmation omitted admin attribution and sale docs; AI settings admin guard skipped bootstrapped admin and email invites. | Medium | Fixed | Recorded `confirmedByUid`, `confirmedByEmail`, `grantedByUid`, `grantedByEmail`, and idempotent paid `sales` records on combo confirmation; aligned AI admin verification with `BOOTSTRAPPED_ADMIN_EMAILS`. |
| Category Division Normalization | `src/lib/categoryService.ts` | 206–334 | String division items and omitted `hasDivisions` with populated divisions failed normalization and active division resolution. | Low | Fixed | Added string-division support and omitted `hasDivisions` auto-detection while preserving explicit `hasDivisions: false`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `.env.example`, `server/ai/nexoraAiServer.ts`, `server/firebaseAdmin.ts` | Private Gemini API keys, Firebase service account credentials, and OAuth secrets remain server-side in `process.env` and are never exposed in client bundles (`VITE_` only holds public Web client/URL config). |
| Server-Side Auth & RBAC | `server/auth/rolePermissions.ts`, `server/auth/adminAuthVerifier.ts`, `server/routes/secureCourseQuizRoutes.ts`, `server/routes/comboRoutes.ts` | Every protected route verifies Firebase ID tokens server-side, ignores spoofed body UIDs/roles, enforces active uploader course scopes, and prevents free self-enrollment price tampering. |
| SSRF Protection | `server/auth/urlSecurity.ts`, `server/appUpdate/driveResolver.ts` | Server-side media/slide/APK fetchers restrict protocols to HTTPS, validate explicit domain allowlists, block loopback/private/link-local/metadata IP ranges, and disallow redirects to internal hosts. |
| Firestore Access Rules & Indexing | `firestore.rules`, `firestore.indexes.json` | Rules enforce strict role checks, field-level update diffing, self-registration role constraints, and `npx eslint firestore.rules` reports zero errors. |
| Web & Android Release Readiness | `capacitor.config.ts`, `android/app/build.gradle`, `package.json`, `scripts/patch-plugins.js` | Native Android status/navigation bar handling, release keystore env wiring, and plugin patches compile cleanly without `metadata.json` drift or hardcoded credentials. |

---

## PoC Verification

### 1. Wildcard Cross-Origin Access Blocked by Strict CORS Allowlist
#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive Cross-Origin Resource Sharing (`Access-Control-Allow-Origin: *`) |
| Impact | High |
| Affected File | `server.ts:51-52`, `server/auth/corsConfig.ts:75-100` |
| Test Scenario | `OPTIONS /api/admin/central-mcq-ai/jobs` with header `Origin: https://evil-phishing.example.com` vs `Origin: https://localhost` |

#### How It Was Fixed
Replaced the wildcard `Access-Control-Allow-Origin: *` middleware in `server.ts` with `createCorsMiddleware()` in `server/auth/corsConfig.ts`, which validates incoming `Origin` headers against an explicit allowlist of production Cloud Run URLs, `nexora.education` domains, environment-configured app URLs, and Capacitor WebView origins (`https://localhost`, `capacitor://localhost`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Browser preflight `OPTIONS /api/admin/central-mcq-ai/jobs` arrives with `Origin: https://evil-phishing.example.com`. | Request enters `createCorsMiddleware()` (`server/auth/corsConfig.ts:77`). |
| 2 | `resolveAllowedCorsOrigin(rawOrigin)` checks `EXPLICIT_TRUSTED_ORIGINS`, project regexes, and env origins (`server/auth/corsConfig.ts:51-69`). | Returns `null` because origin is untrusted. |
| 3 | Middleware checks `if (!allowedOrigin)` (`server/auth/corsConfig.ts:82-87`) and rejects `OPTIONS` preflight without setting `Access-Control-Allow-Origin`. | **Blocked (HTTP 403, verified by automated test)** |

---

### 2. Unsafe `javascript:` URI Launchers Blocked Client-Side
#### Summary
| Field | Value |
|---|---|
| Issue Type | Untrusted URL Navigation & Embed URI Injection |
| Impact | High |
| Affected File | `src/lib/urlSafety.ts:6-37`, `src/lib/driveDocumentUrl.ts:141-155`, `src/components/media/DocumentViewer.tsx:33-37` |
| Test Scenario | Passing `javascript:alert(document.cookie)` or `data:text/html,<script>alert(1)</script>` into `parseDocumentEmbedUrl()`, `sanitizeExternalUrl()`, or `openSafeExternalUrl()` |

#### How It Was Fixed
Created `sanitizeExternalUrl()` and `openSafeExternalUrl()` in `src/lib/urlSafety.ts` and routed document fallback embeds, routine downloads, video external launches, and external resource links through protocol validation (`http:` / `https:`, plus strictly matched base64 `application/pdf` or raster `image/*` only where explicitly permitted).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Untrusted link `javascript:alert(document.cookie)` reaches `parseDocumentEmbedUrl()` (`src/lib/driveDocumentUrl.ts:27`) or `openSafeExternalUrl()` (`src/components/media/DocumentViewer.tsx:35`). | Input does not match Google Drive/Docs/Slides patterns. |
| 2 | Input passes through `sanitizeExternalUrl(fallbackEmbed, ...)` (`src/lib/urlSafety.ts:21-26`), parsing the URL protocol. | `parsed.protocol` is `'javascript:'`, failing the `https:`/`http:` check. |
| 3 | `sanitizeExternalUrl` returns `''`, so `embedUrl` is `''` and `window.open` is skipped (`src/lib/urlSafety.ts:34`). | **Blocked Safely (verified by automated test)** |

---

### 3. APK Download Response Header Injection Prevented
#### Summary
| Field | Value |
|---|---|
| Issue Type | HTTP Response Header / Filename Injection |
| Impact | Medium |
| Affected File | `server/routes/appUpdateRoutes.ts:119-137` |
| Test Scenario | Upstream Google Drive `Content-Disposition` supplies `filename="evil.apk\"\r\nX-Injected: true"` |

#### How It Was Fixed
Sanitized `upstream.fileName` by stripping CR/LF, quotes, control bytes, and filesystem path separators, enforcing a `.apk` extension and emitting both ASCII and RFC 5987 UTF-8 filename parameters.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `openGoogleDriveApkStream()` resolves upstream headers (`server/routes/appUpdateRoutes.ts:110`). | Malicious upstream filename enters `/download` handler. |
| 2 | Regex `.replace(/[\r\n"\\/:*?<>|\x00-\x1f\x7f]/g, '_')` neutralizes CR/LF and quotes (`server/routes/appUpdateRoutes.ts:121-129`). | No header-breaking or quote-escaping characters remain. |
| 3 | `res.setHeader('Content-Disposition', ...)` emits single safe `attachment` header (`server/routes/appUpdateRoutes.ts:133-136`). | **Header Injection Prevented** |

---

### 4. Leaderboard Point Inflation Blocked on Updates
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Firestore Security Rule Integrity Bound on Update |
| Impact | High |
| Affected File | `firestore.rules:1718-1729` |
| Test Scenario | Signed-in student attempts `update` on `/courseLeaderboardAwards/{courseId}_{uid}` setting `totalPoints: 50000` with `awardedQuestionIds: ['q1']` |

#### How It Was Fixed
Added `request.resource.data.totalPoints <= request.resource.data.awardedQuestionIds.size()` to the `allow update` condition on `/courseLeaderboardAwards`, matching the existing invariant enforced on `create`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Student sends Firestore `updateDoc` raising `totalPoints` above credited question count. | Evaluated by `match /courseLeaderboardAwards/{awardId}` (`firestore.rules:1718`). |
| 2 | Rule evaluates `request.resource.data.totalPoints <= request.resource.data.awardedQuestionIds.size()` (`firestore.rules:1723`). | `50000 <= 1` evaluates to `false`. |
| 3 | Firestore denies the mutation before storage write. | **Blocked by Rules** |
