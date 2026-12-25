import express, { type Request, type Response, type Router } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminApp, getAdminFirestorePrepared } from '../firebaseAdmin';
import { verifyPanelAdminIdToken } from '../routes/adminPanelPasswordRoutes';
import { dispatchFcmMulticast } from './notificationDispatcher';
import { runStreakReminderSweep } from './streakSchedulerService';
import {
  isActiveUploader,
  isAdmin,
  uploaderCanManageRoutines,
  uploaderCanPublishCourseUpdateNotification,
  verifyBearerAndResolveRole,
  type VerifiedCallerContext,
} from '../auth/rolePermissions';
import { mcqFsGetDoc } from '../mcqAi/mcqFirestoreBridge';

const APPROVED_CONTENT_UPDATE_TYPES = new Set([
  'new_course',
  'new_subject',
  'new_chapter',
  'new_class',
  'new_material',
  'routine_update',
]);

export interface NotificationRouterDeps {
  verifyAdminToken?: typeof verifyPanelAdminIdToken;
  resolveCaller?: (
    req: Request
  ) => Promise<{ ok: true; context: VerifiedCallerContext } | { ok: false; status: 401; error: string }>;
  getCourseDoc?: (courseId: string, idToken: string) => Promise<Record<string, any> | null>;
  resolveCourseRecipients?: (params: {
    courseId: string;
    includeAllStudentsForNewCourse: boolean;
  }) => Promise<{ studentUids: string[]; tokens: string[]; tokenToUidMap: Record<string, string> }>;
  saveNotificationDoc?: (notifId: string, payload: Record<string, any>) => Promise<{ alreadyExists: boolean }>;
  dispatchPush?: typeof dispatchFcmMulticast;
}

function extractBearerToken(req: Request): string {
  const raw = req.header('authorization') || req.header('Authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

async function verifyCallerAuth(req: Request): Promise<{ uid: string; email: string } | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const adminApp = getAdminApp();
  if (!adminApp) return null;
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    return {
      uid: decoded.uid || '',
      email: (decoded.email || '').toLowerCase().trim(),
    };
  } catch {
    return null;
  }
}

function isSafeDocId(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0 && id.trim().length <= 128 && !id.includes('/');
}

function isNonStudentAccountData(uData: Record<string, any>): boolean {
  const role = String(uData.role || '').toLowerCase().trim();
  const adminRole = String(uData.adminRole || '').toLowerCase().trim();
  return (
    role === 'admin' ||
    role === 'super_admin' ||
    role === 'uploader' ||
    adminRole === 'admin' ||
    adminRole === 'super_admin' ||
    uData.isAdmin === true
  );
}

function collectValidFcmTokens(
  uid: string,
  uData: Record<string, any>,
  tokensSet: Set<string>,
  tokenToUidMap: Record<string, string>
) {
  if (uData.notificationsEnabled === false) return;
  if (Array.isArray(uData.fcmTokens)) {
    for (const t of uData.fcmTokens) {
      if (typeof t === 'string' && t.trim().length > 15 && !t.startsWith('device_token_')) {
        const clean = t.trim();
        tokensSet.add(clean);
        tokenToUidMap[clean] = uid;
      }
    }
  }
  if (
    typeof uData.fcmToken === 'string' &&
    uData.fcmToken.trim().length > 15 &&
    !uData.fcmToken.startsWith('device_token_')
  ) {
    const clean = uData.fcmToken.trim();
    tokensSet.add(clean);
    tokenToUidMap[clean] = uid;
  }
}

async function defaultResolveCourseRecipients(params: {
  courseId: string;
  includeAllStudentsForNewCourse: boolean;
}): Promise<{ studentUids: string[]; tokens: string[]; tokenToUidMap: Record<string, string> }> {
  const { courseId, includeAllStudentsForNewCourse } = params;
  const adminDb = getAdminFirestorePrepared();
  if (!adminDb) {
    return { studentUids: [], tokens: [], tokenToUidMap: {} };
  }

  const studentUidsSet = new Set<string>();
  const tokensSet = new Set<string>();
  const tokenToUidMap: Record<string, string> = {};

  if (includeAllStudentsForNewCourse) {
    const usersSnap = await adminDb.collection('users').get();
    usersSnap.forEach((docSnap) => {
      const uData = (docSnap.data() as Record<string, any>) || {};
      const uid = docSnap.id || String(uData.uid || '').trim();
      if (!uid || isNonStudentAccountData(uData)) return;
      studentUidsSet.add(uid);
      collectValidFcmTokens(uid, uData, tokensSet, tokenToUidMap);
    });
    return {
      studentUids: Array.from(studentUidsSet),
      tokens: Array.from(tokensSet),
      tokenToUidMap,
    };
  }

  const accessByUid = new Map<string, Array<Record<string, any>>>();
  const [caSnap, enrSnap] = await Promise.all([
    adminDb.collection('courseAccess').where('courseId', '==', courseId).get(),
    adminDb.collection('enrollments').where('courseId', '==', courseId).get(),
  ]);

  for (const snap of [caSnap, enrSnap]) {
    snap.forEach((d) => {
      const data = (d.data() as Record<string, any>) || {};
      const uid = String(data.studentUid || data.userId || '').trim();
      if (!uid) return;
      const list = accessByUid.get(uid) || [];
      list.push(data);
      accessByUid.set(uid, list);
    });
  }

  for (const [uid, records] of accessByUid.entries()) {
    records.sort((a, b) => {
      const tA = new Date(a.updatedAt || a.grantedAt || a.createdAt || 0).getTime();
      const tB = new Date(b.updatedAt || b.grantedAt || b.createdAt || 0).getTime();
      return tB - tA;
    });
    const latest = records[0];
    const expMs = latest.expiresAt ? new Date(latest.expiresAt).getTime() : NaN;
    const isExpired = !Number.isNaN(expMs) && expMs <= Date.now();
    if (latest.status === 'active' && !isExpired) {
      studentUidsSet.add(uid);
    }
  }

  for (const uid of studentUidsSet) {
    try {
      const uSnap = await adminDb.collection('users').doc(uid).get();
      if (uSnap.exists) {
        const uData = (uSnap.data() as Record<string, any>) || {};
        if (isNonStudentAccountData(uData)) {
          studentUidsSet.delete(uid);
          continue;
        }
        collectValidFcmTokens(uid, uData, tokensSet, tokenToUidMap);
      }
    } catch {
      // Ignore individual user read failures
    }
  }

  return {
    studentUids: Array.from(studentUidsSet),
    tokens: Array.from(tokensSet),
    tokenToUidMap,
  };
}

function buildContentUpdateNotificationCopy(params: {
  updateType: string;
  courseData: Record<string, any>;
  subjectId?: string;
  chapterId?: string;
  lectureId?: string;
  materialTitle?: string;
}): {
  ok: boolean;
  error?: string;
  title: string;
  body: string;
  action: string;
  channelId: string;
  entityId: string;
} {
  const { updateType, courseData, subjectId, chapterId, lectureId, materialTitle } = params;
  const courseTitle = String(courseData.titleBn || courseData.title || 'কোর্স').trim();
  const subjects = Array.isArray(courseData.subjects) ? courseData.subjects : [];

  let subjectTitle = '';
  let targetSubject: any = null;
  if (subjectId) {
    targetSubject = subjects.find((s: any) => s?.id === subjectId);
    if (!targetSubject) {
      return {
        ok: false,
        error: 'Referenced subject does not exist in this course.',
        title: '',
        body: '',
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: '',
      };
    }
    subjectTitle = String(targetSubject.titleBn || targetSubject.title || '').trim();
  }

  let chapterTitle = '';
  let targetChapter: any = null;
  if (chapterId && targetSubject) {
    const chapters = Array.isArray(targetSubject.chapters) ? targetSubject.chapters : [];
    targetChapter = chapters.find((c: any) => c?.id === chapterId);
    if (!targetChapter) {
      return {
        ok: false,
        error: 'Referenced chapter does not exist in this subject.',
        title: '',
        body: '',
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: '',
      };
    }
    chapterTitle = String(targetChapter.titleBn || targetChapter.title || '').trim();
  }

  let lectureTitle = '';
  let targetLecture: any = null;
  if (lectureId && targetSubject) {
    const pool = targetChapter
      ? targetChapter.lectures || targetChapter.classes || []
      : targetSubject.classes || [];
    targetLecture = Array.isArray(pool) ? pool.find((l: any) => l?.id === lectureId) : null;
    if (!targetLecture && !targetChapter && Array.isArray(targetSubject.chapters)) {
      for (const ch of targetSubject.chapters) {
        const chPool = ch?.lectures || ch?.classes || [];
        const matched = Array.isArray(chPool) ? chPool.find((l: any) => l?.id === lectureId) : null;
        if (matched) {
          targetLecture = matched;
          break;
        }
      }
    }
    if (!targetLecture) {
      return {
        ok: false,
        error: 'Referenced lecture does not exist in this course.',
        title: '',
        body: '',
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: '',
      };
    }
    lectureTitle = String(targetLecture.titleBn || targetLecture.title || '').trim();
  }

  switch (updateType) {
    case 'new_course':
      return {
        ok: true,
        title: 'নতুন কোর্স যুক্ত হয়েছে',
        body: `${courseTitle} কোর্সটি এখন এভেইলেবল! এখনই যুক্ত হন।`,
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: String(courseData.id || 'course'),
      };
    case 'new_subject':
      return {
        ok: true,
        title: 'নতুন বিষয় যুক্ত হয়েছে',
        body: `${courseTitle} কোর্সে নতুন বিষয় "${subjectTitle || 'নতুন বিষয়'}" যুক্ত হয়েছে।`,
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: subjectId || 'subject',
      };
    case 'new_chapter':
      return {
        ok: true,
        title: 'নতুন অধ্যায় যুক্ত হয়েছে',
        body: `${courseTitle} কোর্সে "${chapterTitle || 'নতুন অধ্যায়'}" অধ্যায়টি যুক্ত হয়েছে।`,
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: chapterId || 'chapter',
      };
    case 'new_class':
      return {
        ok: true,
        title: 'নতুন ক্লাস আপলোড হয়েছে',
        body: `${courseTitle} কোর্সে "${lectureTitle || 'নতুন ক্লাস'}" ক্লাসটি যুক্ত হয়েছে।`,
        action: 'open_class',
        channelId: 'nexora_classes',
        entityId: lectureId || 'class',
      };
    case 'new_material': {
      const cleanMaterialTitle = String(materialTitle || lectureTitle || 'নতুন স্টাডি ম্যাটেরিয়াল')
        .trim()
        .slice(0, 120);
      return {
        ok: true,
        title: 'নতুন লেকচার রিসোর্স যুক্ত হয়েছে',
        body: `${courseTitle} কোর্সে "${cleanMaterialTitle}" যুক্ত হয়েছে।`,
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: `${lectureId || chapterId || subjectId || 'material'}_${cleanMaterialTitle.slice(0, 24)}`,
      };
    }
    case 'routine_update':
      return {
        ok: true,
        title: 'কোর্স রুটিন আপডেট হয়েছে',
        body: `${courseTitle} কোর্সের ক্লাস রুটিন আপডেট করা হয়েছে।`,
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: `routine_${Date.now()}`,
      };
    default:
      return {
        ok: false,
        error: 'Unsupported content update notification type.',
        title: '',
        body: '',
        action: 'open_course',
        channelId: 'nexora_classes',
        entityId: '',
      };
  }
}

export function createNotificationRouter(deps: NotificationRouterDeps = {}): Router {
  const router = express.Router();
  const verifyAdminFn = deps.verifyAdminToken || verifyPanelAdminIdToken;
  const resolveCallerFn = deps.resolveCaller || ((req: Request) => verifyBearerAndResolveRole(req));
  const dispatchPushFn = deps.dispatchPush || dispatchFcmMulticast;
  const resolveRecipientsFn = deps.resolveCourseRecipients || defaultResolveCourseRecipients;

  // POST /api/notifications/send-push (Strictly Admin-only authenticated push dispatch)
  router.post('/send-push', async (req: Request, res: Response) => {
    try {
      const idToken = extractBearerToken(req);
      if (!idToken) {
        return res.status(401).json({
          ok: false,
          error: 'Authentication token required to send push notifications.',
        });
      }

      const adminCheck = await verifyAdminFn(idToken);
      if (!adminCheck.ok) {
        const errRes = adminCheck as { ok: false; status: number; error: string };
        return res.status(errRes.status || 403).json({
          ok: false,
          error: errRes.error || 'Admin privileges required to dispatch notifications.',
        });
      }

      const {
        notificationId,
        title,
        body,
        channelId = 'nexora_classes',
        targetStudentUids,
        tokens,
        data,
      } = req.body || {};

      if (!title || !body) {
        return res.status(400).json({
          ok: false,
          error: 'Notification title and body are required.',
        });
      }

      const adminDb = getAdminFirestorePrepared();
      const combinedTokens = new Set<string>(Array.isArray(tokens) ? tokens : []);
      const tokenToUidMap: Record<string, string> = {};

      if (Array.isArray(targetStudentUids) && targetStudentUids.length > 0 && adminDb) {
        for (const uid of targetStudentUids) {
          if (typeof uid !== 'string' || !uid.trim()) continue;
          try {
            const userSnap = await adminDb.collection('users').doc(uid.trim()).get();
            if (userSnap.exists) {
              const uData = userSnap.data() || {};
              if (uData.notificationsEnabled === false) continue;
              if (channelId === 'nexora_streak' && uData.streakNotifEnabled === false) continue;
              collectValidFcmTokens(uid.trim(), uData, combinedTokens, tokenToUidMap);
            }
          } catch {
            // Ignore individual read error
          }
        }
      }

      const validTokens = Array.from(combinedTokens);
      const dispatchResult = await dispatchPushFn({
        notificationId: notificationId || `notif_${Date.now()}`,
        title,
        body,
        channelId,
        tokens: validTokens,
        tokenToUidMap,
        data,
      });

      return res.status(200).json({
        ok: true,
        success: dispatchResult.success,
        notificationId,
        deliveredCount: dispatchResult.deliveredCount,
        failureCount: dispatchResult.failureCount,
        targetTokensCount: validTokens.length,
        prunedTokensCount: dispatchResult.prunedTokensCount,
        adminSdkAvailable: dispatchResult.adminSdkAvailable,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error('[Notification API] Error in /send-push:', err);
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to dispatch push notification.',
      });
    }
  });

  // POST /api/notifications/content-update (Admin or course-permitted Uploader ONLY)
  // Resolves recipients & FCM tokens strictly server-side; never exposes users or courseAccess.
  router.post('/content-update', async (req: Request, res: Response) => {
    try {
      const callerAuth = await resolveCallerFn(req);
      if (!callerAuth.ok) {
        return res.status(401).json({
          ok: false,
          error: 'Authentication required to publish content update notifications.',
        });
      }

      const ctx = callerAuth.context;
      const bodyObj = req.body && typeof req.body === 'object' ? req.body : {};

      // Reject arbitrary recipient lists, tokens, or custom broadcast copy
      if (
        bodyObj.targetStudentUids !== undefined ||
        bodyObj.recipientUids !== undefined ||
        bodyObj.tokens !== undefined ||
        bodyObj.targetAudience !== undefined ||
        typeof bodyObj.title === 'string' ||
        typeof bodyObj.body === 'string' ||
        typeof bodyObj.message === 'string'
      ) {
        return res.status(403).json({
          ok: false,
          error: 'Arbitrary notification titles, messages, or custom target recipients are not permitted on content-update.',
        });
      }

      const updateType = String(bodyObj.updateType || bodyObj.type || '').trim();
      const courseId = String(bodyObj.courseId || '').trim();
      const subjectId = typeof bodyObj.subjectId === 'string' ? bodyObj.subjectId.trim() : undefined;
      const chapterId = typeof bodyObj.chapterId === 'string' ? bodyObj.chapterId.trim() : undefined;
      const lectureId = typeof bodyObj.lectureId === 'string' ? bodyObj.lectureId.trim() : undefined;
      const materialTitle = typeof bodyObj.materialTitle === 'string' ? bodyObj.materialTitle.trim() : undefined;

      if (!APPROVED_CONTENT_UPDATE_TYPES.has(updateType)) {
        return res.status(400).json({
          ok: false,
          error: 'Invalid or unapproved content update notification type.',
        });
      }

      if (!isSafeDocId(courseId)) {
        return res.status(400).json({
          ok: false,
          error: 'Valid courseId is required.',
        });
      }

      const callerIsAdmin = isAdmin(ctx);
      const callerIsUploader = isActiveUploader(ctx);

      if (!callerIsAdmin && !callerIsUploader) {
        return res.status(403).json({
          ok: false,
          error: 'Only Admin or active Uploader accounts can send content update notifications.',
        });
      }

      if (!callerIsAdmin && callerIsUploader) {
        if (updateType === 'new_course' && ctx.uploader?.permissions?.canCreateCourse !== true) {
          return res.status(403).json({
            ok: false,
            error: 'Uploader lacks canCreateCourse permission for new course notifications.',
          });
        }
        if (updateType === 'routine_update' && !uploaderCanManageRoutines(ctx)) {
          return res.status(403).json({
            ok: false,
            error: 'Uploader lacks routine management permission.',
          });
        }
        if (!uploaderCanPublishCourseUpdateNotification(ctx, courseId)) {
          return res.status(403).json({
            ok: false,
            error: 'Uploader does not have permission to send notifications for this course.',
          });
        }
      }

      // Verify course exists and hierarchy matches
      const courseData = deps.getCourseDoc
        ? await deps.getCourseDoc(courseId, ctx.idToken)
        : await mcqFsGetDoc(`courses/${courseId}`, ctx.idToken).then((r) => (r.exists ? { ...r.data, id: courseId } : null));

      if (!courseData) {
        return res.status(404).json({
          ok: false,
          error: 'Target course does not exist.',
        });
      }

      const copyResult = buildContentUpdateNotificationCopy({
        updateType,
        courseData: { ...courseData, id: courseId },
        subjectId,
        chapterId,
        lectureId,
        materialTitle,
      });

      if (!copyResult.ok) {
        return res.status(400).json({
          ok: false,
          error: copyResult.error || 'Invalid content hierarchy reference.',
        });
      }

      const rawCustomId = typeof bodyObj.notificationId === 'string' ? bodyObj.notificationId.trim() : '';
      const notifId = isSafeDocId(rawCustomId)
        ? rawCustomId
        : `notif_${updateType}_${courseId}_${copyResult.entityId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`;

      const isNewCourseBroadcast = updateType === 'new_course';
      const resolved = await resolveRecipientsFn({
        courseId,
        includeAllStudentsForNewCourse: isNewCourseBroadcast,
      });

      const nowMs = Date.now();
      const notifDoc: Record<string, any> = {
        id: notifId,
        type: updateType,
        title: copyResult.title,
        titleBn: copyResult.title,
        message: copyResult.body,
        messageBn: copyResult.body,
        createdAtMs: nowMs,
        targetAudience: isNewCourseBroadcast ? 'all_students' : 'enrolled_course',
        targetCourseId: courseId,
        ...(subjectId ? { targetSubjectId: subjectId } : {}),
        ...(chapterId ? { targetChapterId: chapterId } : {}),
        ...(lectureId ? { targetLectureId: lectureId } : {}),
        ...(isNewCourseBroadcast
          ? {}
          : {
              targetUserIds: resolved.studentUids,
              targetStudentUids: resolved.studentUids,
            }),
        action: copyResult.action,
        triggeredByUid: ctx.uid,
        triggeredByRole: ctx.role,
        updatedAt: new Date(nowMs).toISOString(),
      };

      if (deps.saveNotificationDoc) {
        const saveRes = await deps.saveNotificationDoc(notifId, notifDoc);
        if (saveRes.alreadyExists) {
          return res.status(200).json({
            ok: true,
            success: true,
            deduplicated: true,
            notificationId: notifId,
            recipientCount: 0,
            deliveredCount: 0,
          });
        }
      } else {
        const adminDb = getAdminFirestorePrepared();
        if (adminDb) {
          const notifRef = adminDb.collection('notifications').doc(notifId);
          const existingSnap = await notifRef.get();
          if (existingSnap.exists) {
            return res.status(200).json({
              ok: true,
              success: true,
              deduplicated: true,
              notificationId: notifId,
              recipientCount: 0,
              deliveredCount: 0,
            });
          }
          await notifRef.set({
            ...notifDoc,
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      }

      const dispatchResult = await dispatchPushFn({
        notificationId: notifId,
        title: copyResult.title,
        body: copyResult.body,
        channelId: copyResult.channelId,
        tokens: resolved.tokens,
        tokenToUidMap: resolved.tokenToUidMap,
        data: {
          courseId,
          ...(subjectId ? { subjectId } : {}),
          ...(chapterId ? { chapterId } : {}),
          ...(lectureId ? { lectureId } : {}),
          action: copyResult.action,
        },
      });

      // Strictly return summary counts — never student UIDs, emails, or tokens
      return res.status(200).json({
        ok: true,
        success: dispatchResult.success,
        notificationId: notifId,
        recipientCount: resolved.studentUids.length,
        deliveredCount: dispatchResult.deliveredCount,
        failureCount: dispatchResult.failureCount,
        prunedTokensCount: dispatchResult.prunedTokensCount,
        adminSdkAvailable: dispatchResult.adminSdkAvailable,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error('[Notification API] Error in /content-update:', err);
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to dispatch content update notification.',
      });
    }
  });

  // POST /api/notifications/register-token (Secure authenticated token association)
  router.post('/register-token', async (req: Request, res: Response) => {
    try {
      const caller = await verifyCallerAuth(req);
      if (!caller || !caller.uid) {
        return res.status(401).json({
          ok: false,
          error: 'Authentication required to register device push token.',
        });
      }

      const {
        token,
        timezone,
        notificationsEnabled,
        streakNotifEnabled,
        streakReminderTime,
      } = req.body || {};

      if (!token || typeof token !== 'string' || token.trim().length < 15 || token.startsWith('device_token_')) {
        return res.status(400).json({
          ok: false,
          error: 'Valid FCM device token required.',
        });
      }

      const cleanToken = token.trim();
      const adminDb = getAdminFirestorePrepared();

      if (adminDb) {
        const userRef = adminDb.collection('users').doc(caller.uid);
        const patch: Record<string, any> = {
          fcmTokens: FieldValue.arrayUnion(cleanToken),
          fcmToken: cleanToken,
          lastNotificationTokenUpdate: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        if (typeof timezone === 'string' && timezone.trim().length > 0) {
          patch.timezone = timezone.trim();
        }
        if (typeof notificationsEnabled === 'boolean') {
          patch.notificationsEnabled = notificationsEnabled;
        }
        if (typeof streakNotifEnabled === 'boolean') {
          patch.streakNotifEnabled = streakNotifEnabled;
        }
        if (typeof streakReminderTime === 'string' && streakReminderTime.trim().length > 0) {
          patch.streakReminderTime = streakReminderTime.trim();
        }

        await userRef.set(patch, { merge: true });
      }

      return res.status(200).json({
        ok: true,
        uid: caller.uid,
        registered: true,
      });
    } catch (err: any) {
      console.error('[Notification API] Error in /register-token:', err);
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to register token.',
      });
    }
  });

  // POST /api/notifications/unregister-token (Account switch and logout cleanup)
  router.post('/unregister-token', async (req: Request, res: Response) => {
    try {
      const caller = await verifyCallerAuth(req);
      if (!caller || !caller.uid) {
        return res.status(401).json({
          ok: false,
          error: 'Authentication required to unregister device push token.',
        });
      }

      const { token } = req.body || {};
      if (!token || typeof token !== 'string') {
        return res.status(400).json({
          ok: false,
          error: 'Token string required.',
        });
      }

      const cleanToken = token.trim();
      const adminDb = getAdminFirestorePrepared();

      if (adminDb) {
        const userRef = adminDb.collection('users').doc(caller.uid);
        await userRef.update({
          fcmTokens: FieldValue.arrayRemove(cleanToken),
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }

      return res.status(200).json({
        ok: true,
        uid: caller.uid,
        unregistered: true,
      });
    } catch (err: any) {
      console.error('[Notification API] Error in /unregister-token:', err);
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to unregister token.',
      });
    }
  });

  // POST /api/notifications/streak-check (Cron / Admin streak reminder runner)
  router.post('/streak-check', async (req: Request, res: Response) => {
    try {
      const cronSecretHeader = req.header('x-cron-secret') || '';
      const configuredSecret = (process.env.NOTIFICATION_CRON_SECRET || process.env.SERVER_WRITE_SECRET || '').trim();

      let authorized = false;
      if (configuredSecret && cronSecretHeader && cronSecretHeader === configuredSecret) {
        authorized = true;
      }

      if (!authorized) {
        const idToken = extractBearerToken(req);
        if (idToken) {
          const adminCheck = await verifyAdminFn(idToken);
          if (adminCheck.ok) {
            authorized = true;
          }
        }
      }

      if (!authorized) {
        return res.status(403).json({
          ok: false,
          error: 'Unauthorized: valid cron secret or admin authentication required.',
        });
      }

      const targetUid = typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : undefined;
      const sweepResult = await runStreakReminderSweep(targetUid);

      if (sweepResult.quotaExceeded) {
        return res.status(429).json({
          ok: false,
          error: sweepResult.errors[0] || 'Firestore daily quota exceeded.',
          sweep: sweepResult,
          timestamp: new Date().toISOString(),
        });
      }

      return res.status(200).json({
        ok: true,
        sweep: sweepResult,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error('[Notification API] Error in /streak-check:', err);
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to run streak reminder sweep.',
      });
    }
  });

  return router;
}
