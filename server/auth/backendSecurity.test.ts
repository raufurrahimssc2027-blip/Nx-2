import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  isActiveUploader,
  isAdmin,
  isSuperAdmin,
  resolveCallerAuthContext,
  uploaderCanEditCourse,
  uploaderCanManageCourseQuizzes,
  uploaderCanManageRoutines,
  type DecodedFirebaseIdentity,
  type RoleStoreAdapter,
  type VerifiedCallerContext,
} from './rolePermissions';
import { validateSlideUrl, validateVideoDurationUrl } from './urlSecurity';
import { verifyCentralMcqAdminRequest } from '../mcqAi/mcqFirestoreBridge';
import { createCentralMcqAiRouter } from '../mcqAi/aiMcqRoutes';
import { createSecureCourseAndQuizRouter } from '../routes/secureCourseQuizRoutes';
import { createNotificationRouter } from '../notifications/notificationRoutes';
import { createCorsMiddleware, resolveAllowedCorsOrigin } from './corsConfig';
import { sanitizeExternalUrl } from '../../src/lib/urlSafety';
import { parseDocumentEmbedUrl } from '../../src/lib/driveDocumentUrl';

const TEST_TOKENS: Record<string, DecodedFirebaseIdentity> = {
  'tok-superadmin': {
    uid: 'uid_super',
    email: 'raufurrahimssc2027@gmail.com',
    email_verified: true,
  },
  'tok-admin': {
    uid: 'uid_admin',
    email: 'delegated.admin@nexora.edu',
    email_verified: true,
  },
  'tok-uploader-a': {
    uid: 'uid_uploader_a',
    email: 'uploader.a@nexora.edu',
    email_verified: true,
  },
  'tok-uploader-noquiz': {
    uid: 'uid_uploader_noquiz',
    email: 'uploader.noquiz@nexora.edu',
    email_verified: true,
  },
  'tok-uploader-inactive': {
    uid: 'uid_uploader_inactive',
    email: 'uploader.inactive@nexora.edu',
    email_verified: true,
  },
  'tok-student-enrolled': {
    uid: 'uid_student_1',
    email: 'student1@nexora.edu',
    email_verified: true,
  },
  'tok-student-unenrolled': {
    uid: 'uid_student_2',
    email: 'student2@nexora.edu',
    email_verified: true,
  },
  'tok-student-expired': {
    uid: 'uid_student_3',
    email: 'student3@nexora.edu',
    email_verified: true,
  },
};

const mockRoleStore: RoleStoreAdapter = {
  async getAdminDoc(uid) {
    if (uid === 'uid_admin') {
      return {
        uid: 'uid_admin',
        email: 'delegated.admin@nexora.edu',
        active: true,
        role: 'admin',
        grantedBy: 'raufurrahimssc2027@gmail.com',
      };
    }
    return null;
  },
  async getUploaderDoc(uid) {
    if (uid === 'uid_uploader_a') {
      return {
        uid: 'uid_uploader_a',
        email: 'uploader.a@nexora.edu',
        active: true,
        role: 'uploader',
        permissions: {
          canCreateCourse: false,
          canEditCourse: true,
          canDeleteCourse: false,
          canManageCategories: false,
          canManageRoutines: false,
          canManageChapterLibrary: true,
          canManageCourseQuizzes: true,
          canPublishNotifications: true,
          courseScope: 'selected',
          allowedCourseIds: ['course_a'],
        },
      };
    }
    if (uid === 'uid_uploader_noquiz') {
      return {
        uid: 'uid_uploader_noquiz',
        email: 'uploader.noquiz@nexora.edu',
        active: true,
        role: 'uploader',
        permissions: {
          canEditCourse: true,
          canManageRoutines: true,
          canManageCourseQuizzes: false,
          allowedCourseIds: ['course_a'],
        },
      };
    }
    if (uid === 'uid_uploader_inactive') {
      return {
        uid: 'uid_uploader_inactive',
        email: 'uploader.inactive@nexora.edu',
        active: false,
        role: 'uploader',
        permissions: {
          canEditCourse: true,
          canManageCourseQuizzes: true,
          canManageRoutines: true,
          allowedCourseIds: ['course_a'],
        },
      };
    }
    return null;
  },
};

const roleDeps = {
  verifyIdToken: async (token: string) => {
    const user = TEST_TOKENS[token];
    if (!user) throw new Error('Invalid token');
    return user;
  },
  roleStore: mockRoleStore,
};

async function resolveTestCaller(req: express.Request): Promise<
  | { ok: true; context: VerifiedCallerContext }
  | { ok: false; status: 401; error: string }
> {
  const raw = req.header('authorization') || '';
  const token = raw.toLowerCase().startsWith('bearer ') ? raw.slice(7).trim() : '';
  return resolveCallerAuthContext(token, roleDeps);
}

function createSampleCourses() {
  return {
    course_a: {
      id: 'course_a',
      title: 'Physics Batch',
      titleBn: 'পদার্থবিজ্ঞান ব্যাচ',
      subjects: [
        {
          id: 'sub_1',
          title: 'Physics 1st',
          classes: [{ id: 'lec_1', title: 'Vectors', durationSeconds: 100 }],
          chapters: [
            {
              id: 'ch_1',
              title: 'Vector Calculus',
              classes: [{ id: 'lec_ch_1', title: 'Dot Product', durationSeconds: 200 }],
              lectures: [{ id: 'lec_ch_1', title: 'Dot Product', durationSeconds: 200 }],
            },
          ],
        },
      ],
    },
    course_b: {
      id: 'course_b',
      title: 'Restricted Course B',
      titleBn: 'কোর্স বি',
      subjects: [
        {
          id: 'sub_b1',
          title: 'Chemistry',
          classes: [{ id: 'lec_b1', title: 'Atomic Structure', durationSeconds: 150 }],
          chapters: [],
        },
      ],
    },
  };
}

async function startTestApp() {
  const courses = createSampleCourses() as Record<string, any>;
  const savedNotifications = new Map<string, any>();
  const dispatchedPushes: any[] = [];

  const app = express();
  app.use(express.json());
  app.use(createCorsMiddleware());

  app.use(
    '/api/admin/central-mcq-ai',
    createCentralMcqAiRouter({
      verifyAdmin: (req) => verifyCentralMcqAdminRequest(req, roleDeps),
      listJobs: async () => [{ id: 'job_1', status: 'completed' }] as any,
      getQuotaState: async () => ({ selectedModel: 'gemini-3.1-flash-lite' }) as any,
    })
  );

  app.use(
    '/api',
    createSecureCourseAndQuizRouter({
      getClientDb: () => ({} as any),
      resolveCaller: resolveTestCaller,
      getCourseDoc: async (courseId) => {
        const c = courses[courseId];
        return c ? { exists: true, data: c } : { exists: false, data: null };
      },
      updateCourseSubjects: async (courseId, subjects, updatedAt) => {
        if (courses[courseId]) {
          courses[courseId].subjects = subjects;
          courses[courseId].updatedAt = updatedAt;
        }
      },
      queryStudentCourseAccessDocs: async ({ uid, courseId }) => {
        if (uid === 'uid_student_1' && courseId === 'course_a') {
          return [{ studentUid: 'uid_student_1', courseId: 'course_a', status: 'active' }];
        }
        if (uid === 'uid_student_3' && courseId === 'course_a') {
          return [
            {
              studentUid: 'uid_student_3',
              courseId: 'course_a',
              status: 'active',
              expiresAt: '2020-01-01T00:00:00.000Z',
            },
          ];
        }
        return [];
      },
      queryQuizQuestions: async ({ courseId, lectureId }) => {
        if (courseId === 'course_a' && lectureId === 'lec_1') {
          return [
            {
              id: 'q_1',
              data: {
                id: 'q_1',
                courseId: 'course_a',
                subjectId: 'sub_1',
                lectureId: 'lec_1',
                question: 'ভেক্টর রাশির কী থাকে?',
                options: ['মান', 'দিক', 'মান ও দিক উভয়ই', 'কোনোটিই নয়'],
                correctAnswer: 2,
                explanation: 'ভেক্টর রাশির মান ও দিক উভয়ই আছে।',
              },
            },
          ];
        }
        return [];
      },
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('youtube.com/watch')) {
          return new globalThis.Response('<html>"lengthSeconds":"345"</html>', { status: 200 });
        }
        return new globalThis.Response('{}', { status: 404 });
      }) as typeof fetch,
      fetchSlideContentFn: async () => ({
        buffer: Buffer.from('%PDF-1.4 fake slide content for hash'),
        mimeType: 'application/pdf',
        base64: Buffer.from('%PDF-1.4 fake slide content for hash').toString('base64'),
      }),
      generateSlideQuestionsFn: async () => [
        {
          question: 'নিউটনের দ্বিতীয় সূত্র অনুযায়ী বল সমান কী?',
          options: ['ভর × ত্বরণ', 'ভর + বেগ', 'কাজ / সময়', 'ক্ষমতা × সময়'],
          correctAnswer: 0,
          explanation: 'F = ma অনুযায়ী বল হলো ভর ও ত্বরণের গুণফল।',
        },
      ],
    })
  );

  app.use(
    '/api/notifications',
    createNotificationRouter({
      verifyAdminToken: async (token) => {
        const ctxRes = await resolveCallerAuthContext(token, roleDeps);
        if (!ctxRes.ok) return { ok: false, status: 401, error: 'Invalid token' };
        if (!isAdmin(ctxRes.context)) return { ok: false, status: 403, error: 'Admin required' };
        return {
          ok: true,
          admin: {
            uid: ctxRes.context.uid,
            email: ctxRes.context.email,
            role: ctxRes.context.adminRole!,
          },
        };
      },
      resolveCaller: resolveTestCaller,
      getCourseDoc: async (courseId) => courses[courseId] || null,
      resolveCourseRecipients: async ({ courseId }) => ({
        studentUids: courseId === 'course_a' ? ['uid_student_1', 'uid_student_9'] : [],
        tokens: ['fcm_valid_token_student_1_long', 'fcm_valid_token_student_9_long'],
        tokenToUidMap: {
          fcm_valid_token_student_1_long: 'uid_student_1',
          fcm_valid_token_student_9_long: 'uid_student_9',
        },
      }),
      saveNotificationDoc: async (notifId, payload) => {
        if (savedNotifications.has(notifId)) return { alreadyExists: true };
        savedNotifications.set(notifId, payload);
        return { alreadyExists: false };
      },
      dispatchPush: async (payload) => {
        dispatchedPushes.push(payload);
        return {
          success: true,
          deliveredCount: payload.tokens.length,
          failureCount: 0,
          tokensTargeted: payload.tokens.length,
          prunedTokensCount: 0,
          unregisteredTokens: [],
          adminSdkAvailable: true,
        };
      },
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    courses,
    savedNotifications,
    dispatchedPushes,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function apiReq(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: any } = {}
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as any;
  return { status: res.status, json };
}

test('Permission helpers: Admin precedence, inactive Uploader rejection, and course scope enforcement', async () => {
  const superAdmin = await resolveCallerAuthContext('tok-superadmin', roleDeps);
  assert.equal(superAdmin.ok, true);
  if (superAdmin.ok) {
    assert.equal(isSuperAdmin(superAdmin.context), true);
    assert.equal(isAdmin(superAdmin.context), true);
    assert.equal(isActiveUploader(superAdmin.context), false);
  }

  const uploaderA = await resolveCallerAuthContext('tok-uploader-a', roleDeps);
  assert.equal(uploaderA.ok, true);
  if (uploaderA.ok) {
    assert.equal(isAdmin(uploaderA.context), false);
    assert.equal(isSuperAdmin(uploaderA.context), false);
    assert.equal(isActiveUploader(uploaderA.context), true);
    assert.equal(uploaderCanEditCourse(uploaderA.context, 'course_a'), true);
    assert.equal(uploaderCanEditCourse(uploaderA.context, 'course_b'), false);
    assert.equal(uploaderCanManageCourseQuizzes(uploaderA.context, 'course_a'), true);
    assert.equal(uploaderCanManageCourseQuizzes(uploaderA.context, 'course_b'), false);
    assert.equal(uploaderCanManageRoutines(uploaderA.context), false);
  }

  const inactive = await resolveCallerAuthContext('tok-uploader-inactive', roleDeps);
  assert.equal(inactive.ok, true);
  if (inactive.ok) {
    assert.equal(isActiveUploader(inactive.context), false);
    assert.equal(uploaderCanEditCourse(inactive.context, 'course_a'), false);
    assert.equal(uploaderCanManageCourseQuizzes(inactive.context, 'course_a'), false);
    assert.equal(uploaderCanManageRoutines(inactive.context), false);
  }
});

test('1-10: Backend API security matrix across Unauthenticated, Student, Uploader, Inactive Uploader, and Admin', async () => {
  const srv = await startTestApp();
  try {
    // 1. Unauthenticated requests rejected (401)
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/central-mcq-ai/jobs')).status, 401);
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/lectures/update-duration', {
        method: 'POST',
        body: { courseId: 'course_a', lectureId: 'lec_1', durationSeconds: 120 },
      })).status,
      401
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/video-duration?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ')).status,
      401
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/quiz/generate-from-slide', {
        method: 'POST',
        body: { courseId: 'course_a', subjectId: 'sub_1', lectureId: 'lec_1', slideUrl: 'https://example.com/a.pdf' },
      })).status,
      401
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/content-update', {
        method: 'POST',
        body: { type: 'new_class', courseId: 'course_a', subjectId: 'sub_1', lectureId: 'lec_1' },
      })).status,
      401
    );

    // 2. Student and Uploader cannot access Admin MCQ endpoints (403)
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/admin/central-mcq-ai/jobs', { token: 'tok-student-enrolled' })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/admin/central-mcq-ai/quota-status', { token: 'tok-uploader-a' })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/admin/central-mcq-ai/backfill/ensure', {
        method: 'POST',
        token: 'tok-student-enrolled',
        body: { userRole: 'super_admin', email: 'raufurrahimssc2027@gmail.com' },
      })).status,
      403
    );

    // 3. Student cannot modify course duration (403)
    const studentDurRes = await apiReq(srv.baseUrl, '/api/lectures/update-duration', {
      method: 'POST',
      token: 'tok-student-enrolled',
      body: { courseId: 'course_a', lectureId: 'lec_1', durationSeconds: 500, userRole: 'admin' },
    });
    assert.equal(studentDurRes.status, 403);
    assert.equal(srv.courses.course_a.subjects[0].classes[0].durationSeconds, 100);

    // 4. Unauthorized Uploader cannot edit restricted course or quiz without permission (403)
    const restrictedCourseRes = await apiReq(srv.baseUrl, '/api/lectures/update-duration', {
      method: 'POST',
      token: 'tok-uploader-a',
      body: { courseId: 'course_b', lectureId: 'lec_b1', durationSeconds: 500 },
    });
    assert.equal(restrictedCourseRes.status, 403);

    const uploaderNoQuizRes = await apiReq(srv.baseUrl, '/api/admin/generate-quiz', {
      method: 'POST',
      token: 'tok-uploader-noquiz',
      body: {
        courseId: 'course_a',
        subjectId: 'sub_1',
        lectureId: 'lec_1',
        slideUrl: 'https://drive.google.com/file/d/abc12345/view',
      },
    });
    assert.equal(uploaderNoQuizRes.status, 403);

    // 5. Authorized Uploader can perform permitted actions
    const uploaderDurOk = await apiReq(srv.baseUrl, '/api/lectures/update-duration', {
      method: 'POST',
      token: 'tok-uploader-a',
      body: { courseId: 'course_a', lectureId: 'lec_1', durationSeconds: 420 },
    });
    assert.equal(uploaderDurOk.status, 200);
    assert.equal(uploaderDurOk.json.success, true);
    assert.equal(srv.courses.course_a.subjects[0].classes[0].durationSeconds, 420);

    const uploaderQuizOk = await apiReq(srv.baseUrl, '/api/admin/generate-quiz', {
      method: 'POST',
      token: 'tok-uploader-a',
      body: {
        courseId: 'course_a',
        subjectId: 'sub_1',
        lectureId: 'lec_1',
        slideUrl: 'https://drive.google.com/file/d/abc12345/view',
      },
    });
    assert.equal(uploaderQuizOk.status, 200);
    assert.equal(uploaderQuizOk.json.success, true);

    const uploaderNotifOk = await apiReq(srv.baseUrl, '/api/notifications/content-update', {
      method: 'POST',
      token: 'tok-uploader-a',
      body: {
        type: 'new_class',
        courseId: 'course_a',
        subjectId: 'sub_1',
        lectureId: 'lec_1',
      },
    });
    assert.equal(uploaderNotifOk.status, 200);
    assert.equal(uploaderNotifOk.json.ok, true);
    assert.equal(uploaderNotifOk.json.recipientCount, 2);
    // Ensure student PII/UIDs/tokens are NOT returned to Uploader
    assert.equal('studentUids' in uploaderNotifOk.json, false);
    assert.equal('tokens' in uploaderNotifOk.json, false);
    const savedNotif = srv.savedNotifications.get(uploaderNotifOk.json.notificationId);
    assert.equal(savedNotif?.targetAudience, 'enrolled_course');
    assert.deepEqual(savedNotif?.targetUserIds, ['uid_student_1', 'uid_student_9']);
    assert.deepEqual(savedNotif?.targetStudentUids, ['uid_student_1', 'uid_student_9']);

    // 6. Inactive Uploader is rejected (403)
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/lectures/update-duration', {
        method: 'POST',
        token: 'tok-uploader-inactive',
        body: { courseId: 'course_a', lectureId: 'lec_1', durationSeconds: 300 },
      })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/content-update', {
        method: 'POST',
        token: 'tok-uploader-inactive',
        body: { type: 'new_class', courseId: 'course_a', subjectId: 'sub_1', lectureId: 'lec_1' },
      })).status,
      403
    );

    // 7. Admin retains existing permissions
    const adminMcqRes = await apiReq(srv.baseUrl, '/api/admin/central-mcq-ai/jobs', { token: 'tok-admin' });
    assert.equal(adminMcqRes.status, 200);
    assert.equal(adminMcqRes.json.ok, true);

    const superQuotaRes = await apiReq(srv.baseUrl, '/api/admin/central-mcq-ai/quota-status', {
      token: 'tok-superadmin',
    });
    assert.equal(superQuotaRes.status, 200);

    const adminSendPushRes = await apiReq(srv.baseUrl, '/api/notifications/send-push', {
      method: 'POST',
      token: 'tok-admin',
      body: { title: 'Notice', body: 'Admin push', tokens: ['valid_fcm_token_string_12345'] },
    });
    assert.equal(adminSendPushRes.status, 200);

    // 8. Student quiz generation & video-duration still work; unenrolled/expired rejected
    const studentDurationRes = await apiReq(
      srv.baseUrl,
      '/api/video-duration?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      { token: 'tok-student-enrolled' }
    );
    assert.equal(studentDurationRes.status, 200);
    assert.equal(studentDurationRes.json.durationSeconds, 345);

    const studentSlideQuiz = await apiReq(srv.baseUrl, '/api/quiz/generate-from-slide', {
      method: 'POST',
      token: 'tok-student-enrolled',
      body: {
        courseId: 'course_a',
        subjectId: 'sub_1',
        lectureId: 'lec_1',
        slideUrl: 'https://drive.google.com/file/d/abc12345/view',
      },
    });
    assert.equal(studentSlideQuiz.status, 200);
    assert.equal(studentSlideQuiz.json.success, true);

    const studentGetQuestions = await apiReq(srv.baseUrl, '/api/quiz/get-questions', {
      method: 'POST',
      token: 'tok-student-enrolled',
      body: { courseId: 'course_a', subjectId: 'sub_1', lectureId: 'lec_1' },
    });
    assert.equal(studentGetQuestions.status, 200);
    assert.equal(studentGetQuestions.json.questions.length, 1);

    assert.equal(
      (await apiReq(srv.baseUrl, '/api/student/generate-quiz', {
        method: 'POST',
        token: 'tok-student-unenrolled',
        body: {
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          slideUrl: 'https://drive.google.com/file/d/abc12345/view',
        },
      })).status,
      403
    );

    assert.equal(
      (await apiReq(srv.baseUrl, '/api/quiz/generate-on-demand', {
        method: 'POST',
        token: 'tok-student-expired',
        body: {
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          slideUrl: 'https://drive.google.com/file/d/abc12345/view',
        },
      })).status,
      403
    );

    // 9. Request-body UID/email/role spoofing is rejected (403)
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/quiz/generate-from-slide', {
        method: 'POST',
        token: 'tok-student-unenrolled',
        body: {
          studentUid: 'uid_student_1',
          userEmail: 'raufurrahimssc2027@gmail.com',
          userRole: 'admin',
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          slideUrl: 'https://drive.google.com/file/d/abc12345/view',
        },
      })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/quiz/get-questions', {
        method: 'POST',
        token: 'tok-student-unenrolled',
        body: {
          studentUid: 'uid_student_1',
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
        },
      })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/admin/generate-quiz', {
        method: 'POST',
        token: 'tok-student-enrolled',
        body: {
          userRole: 'admin',
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          slideUrl: 'https://drive.google.com/file/d/abc12345/view',
        },
      })).status,
      403
    );

    // 10. Notification endpoint cannot send arbitrary notifications
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/send-push', {
        method: 'POST',
        token: 'tok-uploader-a',
        body: { title: 'Hi', body: 'Uploader push attempt' },
      })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/content-update', {
        method: 'POST',
        token: 'tok-uploader-a',
        body: {
          type: 'new_class',
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          title: 'Arbitrary Custom Title',
          body: 'Spam promo',
        },
      })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/content-update', {
        method: 'POST',
        token: 'tok-uploader-a',
        body: {
          type: 'new_class',
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          targetStudentUids: ['uid_victim'],
        },
      })).status,
      403
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/content-update', {
        method: 'POST',
        token: 'tok-uploader-a',
        body: {
          type: 'system_broadcast',
          courseId: 'course_a',
        },
      })).status,
      400
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/notifications/content-update', {
        method: 'POST',
        token: 'tok-uploader-a',
        body: {
          type: 'new_class',
          courseId: 'course_b',
        },
      })).status,
      403
    );

    // SSRF checks on video-duration and slide URLs
    assert.equal(
      (await apiReq(
        srv.baseUrl,
        '/api/video-duration?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/?vimeo.com'),
        { token: 'tok-student-enrolled' }
      )).status,
      400
    );
    assert.equal(
      (await apiReq(srv.baseUrl, '/api/quiz/generate-from-slide', {
        method: 'POST',
        token: 'tok-student-enrolled',
        body: {
          courseId: 'course_a',
          subjectId: 'sub_1',
          lectureId: 'lec_1',
          slideUrl: 'http://127.0.0.1:8080/internal-slide.pdf',
        },
      })).status,
      400
    );
  } finally {
    await srv.close();
  }
});

test('URL validator blocks loopback, metadata, RFC1918, credentials, and non-HTTP schemes', () => {
  assert.equal(validateVideoDurationUrl('http://127.0.0.1/watch?v=dQw4w9WgXcQ').ok, false);
  assert.equal(validateVideoDurationUrl('http://[::1]/vimeo.com').ok, false);
  assert.equal(validateVideoDurationUrl('https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ').ok, false);
  assert.equal(validateVideoDurationUrl('https://youtu.be/dQw4w9WgXcQ').ok, true);
  assert.equal(validateSlideUrl('file:///etc/passwd').ok, false);
  assert.equal(validateSlideUrl('http://10.0.0.5/slide.pdf').ok, false);
  assert.equal(validateSlideUrl('https://drive.google.com/file/d/abc123/view').ok, true);
});

test('CORS allowlist permits trusted Nexora/Capacitor origins and rejects arbitrary cross-origin preflights', async () => {
  assert.equal(
    resolveAllowedCorsOrigin('https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app'),
    'https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app'
  );
  assert.equal(resolveAllowedCorsOrigin('https://localhost'), 'https://localhost');
  assert.equal(resolveAllowedCorsOrigin('capacitor://localhost'), 'capacitor://localhost');
  assert.equal(resolveAllowedCorsOrigin('https://evil-phishing.example.com'), null);

  const srv = await startTestApp();
  try {
    const evilPreflight = await fetch(`${srv.baseUrl}/api/admin/central-mcq-ai/jobs`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil-phishing.example.com' },
    });
    assert.equal(evilPreflight.status, 403);
    assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

    const validPreflight = await fetch(`${srv.baseUrl}/api/admin/central-mcq-ai/jobs`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://localhost' },
    });
    assert.equal(validPreflight.status, 204);
    assert.equal(validPreflight.headers.get('access-control-allow-origin'), 'https://localhost');
  } finally {
    await srv.close();
  }
});

test('Client external and document URL sanitizers block javascript: and unsafe data: payloads', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(document.cookie)'), '');
  assert.equal(sanitizeExternalUrl('JaVaScRiPt:alert(1)'), '');
  assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(
    sanitizeExternalUrl('data:application/pdf;base64,JVBERi0xLjQ=', { allowDataDocumentOrImage: true }),
    'data:application/pdf;base64,JVBERi0xLjQ='
  );
  assert.equal(sanitizeExternalUrl('https://drive.google.com/file/d/abc123/view'), 'https://drive.google.com/file/d/abc123/view');
  assert.equal(parseDocumentEmbedUrl('javascript:alert(1)').embedUrl, '');
  assert.equal(
    parseDocumentEmbedUrl('https://drive.google.com/file/d/abc123456789/view').embedUrl,
    'https://drive.google.com/file/d/abc123456789/preview'
  );
});
