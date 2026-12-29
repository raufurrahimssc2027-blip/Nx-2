import express, { type Request, type Response, type Router } from 'express';
import {
  collection,
  getDocs,
  query,
  where,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import {
  extractBearerToken,
  isAdmin,
  resolveCallerAuthContext,
  type RoleResolutionDeps,
  type VerifiedCallerContext,
} from '../auth/rolePermissions';
import {
  mcqFsGetDoc,
  mcqFsListCollection,
  mcqFsSetDoc,
  mcqFsUpdateDoc,
} from '../mcqAi/mcqFirestoreBridge';
import { calculateComboPricing, dedupeCourseIds, normalizeComboPriceInput } from '../../src/lib/comboPricing';
import type { ComboCourse, ComboEnrollment, Course, EnrollmentRequest } from '../../src/types';

export interface ComboStoreAdapter {
  getCourseDocs(idToken?: string): Promise<Course[]>;
  getComboDoc(comboId: string, idToken?: string): Promise<ComboCourse | null>;
  listComboDocs(idToken?: string): Promise<ComboCourse[]>;
  saveComboDoc(combo: ComboCourse, idToken?: string): Promise<void>;
  deleteComboDoc(comboId: string, idToken?: string): Promise<void>;
  listComboEnrollments(studentUid?: string, idToken?: string): Promise<ComboEnrollment[]>;
  getComboEnrollmentDoc(enrollmentId: string, idToken?: string): Promise<ComboEnrollment | null>;
  saveComboEnrollmentDoc(enrollment: ComboEnrollment, idToken?: string): Promise<void>;
  getCourseAccessDoc(accessId: string, idToken?: string): Promise<Record<string, any> | null>;
  saveCourseAccessDoc(accessId: string, payload: Record<string, any>, idToken?: string): Promise<void>;
  saveEnrollmentDualDoc(accessId: string, payload: Record<string, any>, idToken?: string): Promise<void>;
  saveSaleDoc(saleId: string, payload: Record<string, any>, idToken?: string): Promise<void>;
  getUserDoc(uid: string, idToken?: string): Promise<Record<string, any> | null>;
  updateUserEnrolledCourses(uid: string, courseIds: string[], extraFields: Record<string, any>, idToken?: string): Promise<void>;
  getEnrollmentRequestDoc(requestId: string, idToken?: string): Promise<EnrollmentRequest | null>;
  saveEnrollmentRequestDoc(requestId: string, payload: Record<string, any>, idToken?: string): Promise<void>;
  updateEnrollmentRequestDoc(requestId: string, updates: Record<string, any>, idToken?: string): Promise<void>;
  writeAuditLog(payload: Record<string, any>, idToken?: string): Promise<void>;
}

export interface ComboRouterDeps {
  getClientDb?: () => Firestore;
  resolveCaller?: (
    req: Request
  ) => Promise<{ ok: true; context: VerifiedCallerContext } | { ok: false; status: 401; error: string }>;
  store?: ComboStoreAdapter;
}

function getFirestoreDatabaseSegment(): string {
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  return rawDb && rawDb !== '(default)' ? rawDb : '(default)';
}

function buildRestDocUrl(collectionName: string, docId: string): string {
  const projectId = encodeURIComponent(firebaseConfig.projectId);
  const dbSegment = encodeURIComponent(getFirestoreDatabaseSegment());
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbSegment}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
}

function isSafeDocId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id.trim());
}

function sanitizeComboRecordId(rawId: unknown): string {
  if (typeof rawId === 'string' && isSafeDocId(rawId.trim())) {
    return rawId.trim();
  }
  return `combo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isCourseAccessStillActive(record: Record<string, any> | null): boolean {
  if (!record) return false;
  const status = String(record.status || '').toLowerCase().trim();
  if (status !== 'active') return false;
  const expiry = record.expiresAt || record.expiryDate;
  if (expiry) {
    const expMs = new Date(expiry).getTime();
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

function createDefaultComboStore(getClientDb?: () => Firestore): ComboStoreAdapter {
  return {
    async getCourseDocs(idToken?: string): Promise<Course[]> {
      try {
        const docs = await mcqFsListCollection('courses', idToken);
        if (docs.length > 0) {
          return docs.map((d) => ({ ...(d.data as Course), id: d.id }));
        }
      } catch {
        // Fallback to client SDK public read if needed
      }

      if (getClientDb) {
        const snap = await getDocs(collection(getClientDb(), 'courses'));
        return snap.docs.map((d) => ({ ...(d.data() as Course), id: d.id }));
      }
      return [];
    },

    async getComboDoc(comboId: string, idToken?: string): Promise<ComboCourse | null> {
      const res = await mcqFsGetDoc(`comboCourses/${comboId}`, idToken);
      if (!res.exists) return null;
      return { ...(res.data as ComboCourse), id: comboId };
    },

    async listComboDocs(idToken?: string): Promise<ComboCourse[]> {
      const docs = await mcqFsListCollection('comboCourses', idToken);
      return docs.map((d) => ({ ...(d.data as ComboCourse), id: d.id }));
    },

    async saveComboDoc(combo: ComboCourse, idToken?: string): Promise<void> {
      await mcqFsSetDoc(`comboCourses/${combo.id}`, combo, idToken);
    },

    async deleteComboDoc(comboId: string, idToken?: string): Promise<void> {
      const adminDb = getAdminFirestorePrepared();
      if (adminDb) {
        try {
          await adminDb.collection('comboCourses').doc(comboId).delete();
          return;
        } catch {
          // Fallback to caller-authenticated REST delete
        }
      }
      if (!idToken) {
        throw new Error('Missing caller auth token for deleting combo.');
      }
      const res = await fetch(buildRestDocUrl('comboCourses', comboId), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok && res.status !== 404) {
        const json: any = await res.json().catch(() => ({}));
        throw new Error(json?.error?.message || `Failed to delete combo (${res.status})`);
      }
    },

    async listComboEnrollments(studentUid?: string, idToken?: string): Promise<ComboEnrollment[]> {
      const adminDb = getAdminFirestorePrepared();
      if (adminDb) {
        try {
          const ref = studentUid
            ? adminDb.collection('comboEnrollments').where('studentUid', '==', studentUid)
            : adminDb.collection('comboEnrollments');
          const snap = await ref.get();
          return snap.docs.map((d) => ({ ...(d.data() as ComboEnrollment), id: d.id }));
        } catch {
          // Fallback to REST list below
        }
      }

      if (studentUid && getClientDb && !idToken) {
        const q = query(collection(getClientDb(), 'comboEnrollments'), where('studentUid', '==', studentUid));
        const snap = await getDocs(q);
        return snap.docs.map((d) => ({ ...(d.data() as ComboEnrollment), id: d.id }));
      }

      const docs = await mcqFsListCollection('comboEnrollments', idToken);
      const list = docs.map((d) => ({ ...(d.data as ComboEnrollment), id: d.id }));
      return studentUid ? list.filter((item) => item.studentUid === studentUid) : list;
    },

    async getComboEnrollmentDoc(enrollmentId: string, idToken?: string): Promise<ComboEnrollment | null> {
      const res = await mcqFsGetDoc(`comboEnrollments/${enrollmentId}`, idToken);
      if (!res.exists) return null;
      return { ...(res.data as ComboEnrollment), id: enrollmentId };
    },

    async saveComboEnrollmentDoc(enrollment: ComboEnrollment, idToken?: string): Promise<void> {
      await mcqFsSetDoc(`comboEnrollments/${enrollment.id}`, enrollment, idToken);
    },

    async getCourseAccessDoc(accessId: string, idToken?: string): Promise<Record<string, any> | null> {
      const res = await mcqFsGetDoc(`courseAccess/${accessId}`, idToken);
      return res.exists ? res.data : null;
    },

    async saveCourseAccessDoc(accessId: string, payload: Record<string, any>, idToken?: string): Promise<void> {
      await mcqFsSetDoc(`courseAccess/${accessId}`, payload, idToken);
    },

    async saveEnrollmentDualDoc(accessId: string, payload: Record<string, any>, idToken?: string): Promise<void> {
      await mcqFsSetDoc(`enrollments/${accessId}`, payload, idToken);
    },

    async saveSaleDoc(saleId: string, payload: Record<string, any>, idToken?: string): Promise<void> {
      await mcqFsSetDoc(`sales/${saleId}`, payload, idToken);
    },

    async getUserDoc(uid: string, idToken?: string): Promise<Record<string, any> | null> {
      const res = await mcqFsGetDoc(`users/${uid}`, idToken);
      return res.exists ? res.data : null;
    },

    async updateUserEnrolledCourses(
      uid: string,
      courseIds: string[],
      extraFields: Record<string, any>,
      idToken?: string
    ): Promise<void> {
      await mcqFsUpdateDoc(
        `users/${uid}`,
        {
          enrolledCourseIds: courseIds,
          updatedAt: new Date().toISOString(),
          ...extraFields,
        },
        idToken
      );
    },

    async getEnrollmentRequestDoc(requestId: string, idToken?: string): Promise<EnrollmentRequest | null> {
      const res = await mcqFsGetDoc(`enrollmentRequests/${requestId}`, idToken);
      if (!res.exists) return null;
      return { ...(res.data as EnrollmentRequest), id: requestId };
    },

    async saveEnrollmentRequestDoc(requestId: string, payload: Record<string, any>, idToken?: string): Promise<void> {
      await mcqFsSetDoc(`enrollmentRequests/${requestId}`, payload, idToken);
    },

    async updateEnrollmentRequestDoc(requestId: string, updates: Record<string, any>, idToken?: string): Promise<void> {
      await mcqFsUpdateDoc(`enrollmentRequests/${requestId}`, updates, idToken);
    },

    async writeAuditLog(payload: Record<string, any>, idToken?: string): Promise<void> {
      const auditId = String(payload.id || `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      await mcqFsSetDoc(`contentAuditLogs/${auditId}`, { ...payload, id: auditId }, idToken);
    },
  };
}

async function grantComboCoursesToStudent(params: {
  store: ComboStoreAdapter;
  combo: ComboCourse;
  allCourses: Course[];
  studentUid: string;
  studentName?: string;
  studentEmail?: string;
  studentAccountNumber?: string;
  purchasePrice: number;
  paymentReference: string;
  grantedBy: string;
  grantedByUid?: string;
  grantedByEmail?: string;
  grantedByName?: string;
  requestId?: string;
  expiresAt?: string | null;
  idToken?: string;
}): Promise<{
  enrollment: ComboEnrollment;
  newlyGrantedCourseIds: string[];
  preservedCourseIds: string[];
}> {
  const {
    store,
    combo,
    allCourses,
    studentUid,
    studentName,
    studentEmail,
    studentAccountNumber,
    purchasePrice,
    paymentReference,
    grantedBy,
    grantedByUid,
    grantedByEmail,
    grantedByName,
    requestId,
    expiresAt,
    idToken,
  } = params;

  const nowIso = new Date().toISOString();
  const enrollmentId = `combo_enroll_${studentUid}_${combo.id}`;
  const courseIds = dedupeCourseIds(combo.courseIds || []);
  const newlyGrantedCourseIds: string[] = [];
  const preservedCourseIds: string[] = [];

  for (const courseId of courseIds) {
    const matchedCourse = allCourses.find((c) => c.id === courseId);
    // Support both canonical access doc ID patterns used in the codebase
    const canonicalAccessId = `access_${studentUid}_${courseId}`;
    const legacyAccessId = `acc_${studentUid}_${courseId}`;

    const [existingCanonical, existingLegacy] = await Promise.all([
      store.getCourseAccessDoc(canonicalAccessId, idToken).catch(() => null),
      store.getCourseAccessDoc(legacyAccessId, idToken).catch(() => null),
    ]);

    const alreadyActive =
      isCourseAccessStillActive(existingCanonical) || isCourseAccessStillActive(existingLegacy);

    if (alreadyActive) {
      // Preserve student's existing individual course access, expiry, payment metadata & progress
      preservedCourseIds.push(courseId);
      continue;
    }

    const allocatedAmount =
      courseIds.length > 0 ? Math.round(purchasePrice / courseIds.length) : 0;

    const accessPayload: Record<string, any> = {
      id: canonicalAccessId,
      studentUid,
      userId: studentUid,
      studentId: studentAccountNumber || '',
      studentName: studentName || 'Student',
      studentEmail: studentEmail || '',
      courseId,
      courseTitle: matchedCourse?.title || courseId,
      courseType: matchedCourse?.courseType || 'HSC',
      status: 'active',
      accessType: purchasePrice === 0 ? 'purchase' : 'purchase',
      paymentStatus: 'paid',
      amountPaid: allocatedAmount,
      enrollmentAmount: allocatedAmount,
      comboId: combo.id,
      comboName: combo.name,
      grantedBy,
      ...(grantedByUid ? { grantedByUid } : {}),
      ...(grantedByEmail ? { grantedByEmail: grantedByEmail.toLowerCase().trim() } : {}),
      ...(grantedByName ? { grantedByName } : {}),
      grantedAt: nowIso,
      startDate: nowIso,
      expiresAt: expiresAt ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
      ...(requestId ? { requestId } : {}),
    };

    await store.saveCourseAccessDoc(canonicalAccessId, accessPayload, idToken);
    await store.saveEnrollmentDualDoc(canonicalAccessId, accessPayload, idToken).catch(() => {});
    newlyGrantedCourseIds.push(courseId);
  }

  const enrollment: ComboEnrollment = {
    id: enrollmentId,
    studentUid,
    comboId: combo.id,
    comboName: combo.name,
    purchasedCourseIds: courseIds,
    originalTotalPrice: combo.originalTotalPrice,
    purchasePrice,
    purchaseStatus: 'active',
    enrolledAt: nowIso,
    paymentReference,
    grantedBy,
  };

  await store.saveComboEnrollmentDoc(enrollment, idToken);

  // Sync user's enrolledCourseIds without dropping previously owned courses
  try {
    const userDoc = await store.getUserDoc(studentUid, idToken);
    const existingIds = Array.isArray(userDoc?.enrolledCourseIds) ? userDoc.enrolledCourseIds : [];
    const mergedIds = dedupeCourseIds([...existingIds, ...courseIds]);
    await store.updateUserEnrolledCourses(
      studentUid,
      mergedIds,
      requestId ? { pendingReferralStatus: 'confirmed' } : {},
      idToken
    );
  } catch {
    // AppContext real-time courseAccess listener will also keep enrolledCourseIds synced
  }

  return { enrollment, newlyGrantedCourseIds, preservedCourseIds };
}

export function createComboRouter(deps: ComboRouterDeps = {}): Router {
  const router = express.Router();
  const store = deps.store || createDefaultComboStore(deps.getClientDb);

  const resolveCaller =
    deps.resolveCaller ||
    ((req: Request) => {
      const token = extractBearerToken(req);
      const roleDeps: RoleResolutionDeps = {};
      if (!token) {
        return Promise.resolve({
          ok: false as const,
          status: 401 as const,
          error: 'Authentication required. Missing Firebase Bearer token.',
        });
      }
      return resolveCallerAuthContext(token, roleDeps);
    });

  // 1. List combos (public/student sees only active combos; verified admin with includeInactive=1 sees all)
  router.get('/combos', async (req: Request, res: Response) => {
    try {
      const includeInactiveRequested = req.query.includeInactive === '1' || req.query.includeInactive === 'true';
      let idToken = extractBearerToken(req) || undefined;
      let callerIsAdmin = false;

      if (includeInactiveRequested && idToken) {
        const authRes = await resolveCaller(req);
        if (authRes.ok && isAdmin(authRes.context)) {
          callerIsAdmin = true;
          idToken = authRes.context.idToken;
        }
      }

      const combos = await store.listComboDocs(idToken);
      const filtered = combos
        .filter((c) => callerIsAdmin || c.isActive === true)
        .sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0));

      return res.json({ ok: true, combos: filtered });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to fetch combo packages.' });
    }
  });

  // 2. Admin combo enrollment statistics
  router.get('/admin/combos/stats', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok && 'error' in authRes) return res.status(authRes.status).json({ ok: false, error: authRes.error });
      if (!authRes.ok) return res.status(401).json({ ok: false, error: 'Unauthorized' });
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin access required.' });
      }

      const [combos, enrollments] = await Promise.all([
        store.listComboDocs(authRes.context.idToken),
        store.listComboEnrollments(undefined, authRes.context.idToken),
      ]);

      const activeEnrollments = enrollments.filter((e) => e.purchaseStatus === 'active');
      const enrollmentsByCombo: Record<string, number> = {};
      for (const item of activeEnrollments) {
        enrollmentsByCombo[item.comboId] = (enrollmentsByCombo[item.comboId] || 0) + 1;
      }

      return res.json({
        ok: true,
        stats: {
          totalCombos: combos.length,
          activeCombos: combos.filter((c) => c.isActive).length,
          inactiveCombos: combos.filter((c) => !c.isActive).length,
          totalComboEnrollments: activeEnrollments.length,
          enrollmentsByCombo,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to load combo stats.' });
    }
  });

  // 3. Create or Update Combo Course (Admin Only, authoritative server-side pricing validation)
  const upsertComboHandler = async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok && 'error' in authRes) return res.status(authRes.status).json({ ok: false, error: authRes.error });
      if (!authRes.ok) return res.status(401).json({ ok: false, error: 'Unauthorized' });
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required to manage combo courses.' });
      }

      const body = req.body || {};
      const requestedId = req.params.comboId || body.id;
      const comboId = sanitizeComboRecordId(requestedId);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const thumbnailUrl = typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl.trim() : '';

      if (!name) {
        return res.status(400).json({ ok: false, error: 'Combo name is required.' });
      }
      if (name.length > 160) {
        return res.status(400).json({ ok: false, error: 'Combo name cannot exceed 160 characters.' });
      }
      if (description.length > 2000) {
        return res.status(400).json({ ok: false, error: 'Combo description cannot exceed 2000 characters.' });
      }

      const rawSelling = normalizeComboPriceInput(body.sellingPrice);
      if (rawSelling !== undefined && rawSelling !== null && rawSelling !== '') {
        const num = Number(rawSelling);
        if (!Number.isFinite(num) || num < 0) {
          return res.status(400).json({ ok: false, error: 'Combo selling price cannot be negative.' });
        }
      }

      const allCourses = await store.getCourseDocs(authRes.context.idToken);
      const pricing = calculateComboPricing(body.courseIds, allCourses, rawSelling);

      if (pricing.courseIds.length === 0) {
        return res.status(400).json({ ok: false, error: 'Select at least one course to include in the combo.' });
      }
      if (pricing.missingCourseIds.length > 0) {
        return res.status(400).json({
          ok: false,
          error: `Unknown course ID(s): ${pricing.missingCourseIds.join(', ')}`,
        });
      }

      const existing = await store.getComboDoc(comboId, authRes.context.idToken).catch(() => null);
      const nowIso = new Date().toISOString();

      const comboRecord: ComboCourse = {
        id: comboId,
        name,
        description,
        thumbnailUrl,
        courseIds: pricing.courseIds,
        originalTotalPrice: pricing.originalTotalPrice,
        sellingPrice: pricing.sellingPrice,
        discountAmount: pricing.discountAmount,
        discountPercentage: pricing.discountPercentage,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : (existing?.isActive ?? true),
        isFeatured: typeof body.isFeatured === 'boolean' ? body.isFeatured : (existing?.isFeatured ?? false),
        displayOrder: Number.isFinite(Number(body.displayOrder)) ? Number(body.displayOrder) : (existing?.displayOrder ?? 0),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        createdBy: existing?.createdBy || authRes.context.email || authRes.context.uid,
      };

      await store.saveComboDoc(comboRecord, authRes.context.idToken);

      await store
        .writeAuditLog(
          {
            id: `audit_combo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            actorUid: authRes.context.uid,
            actorEmail: authRes.context.email || 'admin@nexora.edu',
            actorName: authRes.context.email || 'Admin',
            actorRole: authRes.context.role,
            action: existing ? 'course_update' : 'course_create',
            resourceType: 'course',
            resourceId: comboRecord.id,
            resourceTitle: comboRecord.name,
            summary: `${existing ? 'Updated' : 'Created'} combo package "${comboRecord.name}" (৳${comboRecord.sellingPrice}, ${comboRecord.courseIds.length} courses)`,
            timestamp: nowIso,
          },
          authRes.context.idToken
        )
        .catch(() => {});

      return res.status(existing ? 200 : 201).json({ ok: true, combo: comboRecord });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to save combo course.' });
    }
  };

  router.post('/admin/combos', upsertComboHandler);
  router.put('/admin/combos/:comboId', upsertComboHandler);

  // 4. Delete Combo Course ONLY (original courses remain untouched)
  router.delete('/admin/combos/:comboId', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok && 'error' in authRes) return res.status(authRes.status).json({ ok: false, error: authRes.error });
      if (!authRes.ok) return res.status(401).json({ ok: false, error: 'Unauthorized' });
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const comboId = String(req.params.comboId || '').trim();
      if (!isSafeDocId(comboId)) {
        return res.status(400).json({ ok: false, error: 'Invalid comboId.' });
      }

      const existing = await store.getComboDoc(comboId, authRes.context.idToken).catch(() => null);
      await store.deleteComboDoc(comboId, authRes.context.idToken);

      await store
        .writeAuditLog(
          {
            id: `audit_combo_del_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            actorUid: authRes.context.uid,
            actorEmail: authRes.context.email || 'admin@nexora.edu',
            actorName: authRes.context.email || 'Admin',
            actorRole: authRes.context.role,
            action: 'course_delete',
            resourceType: 'course',
            resourceId: comboId,
            resourceTitle: existing?.name || comboId,
            summary: `Deleted combo package "${existing?.name || comboId}" (individual courses untouched)`,
            timestamp: new Date().toISOString(),
          },
          authRes.context.idToken
        )
        .catch(() => {});

      return res.json({ ok: true, deletedId: comboId });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to delete combo package.' });
    }
  });

  // 5. Enroll in Combo (Free instant unlock OR Paid pending request; never trust client prices/courseIds)
  router.post('/combos/:comboId/enroll', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok && 'error' in authRes) return res.status(authRes.status).json({ ok: false, error: authRes.error });
      if (!authRes.ok) return res.status(401).json({ ok: false, error: 'Unauthorized' });

      const caller = authRes.context;
      const comboId = String(req.params.comboId || '').trim();
      if (!isSafeDocId(comboId)) {
        return res.status(400).json({ ok: false, error: 'Invalid comboId.' });
      }

      // Reject client identity spoofing
      if (req.body?.studentUid && String(req.body.studentUid).trim() !== caller.uid) {
        return res.status(403).json({ ok: false, error: 'Cannot enroll on behalf of another student.' });
      }

      const combo = await store.getComboDoc(comboId, caller.idToken);
      if (!combo) {
        return res.status(404).json({ ok: false, error: 'Combo package not found.' });
      }

      const callerIsAdmin = isAdmin(caller);
      if (!combo.isActive && !callerIsAdmin) {
        return res.status(400).json({ ok: false, error: 'This combo package is currently inactive.' });
      }

      const allCourses = await store.getCourseDocs(caller.idToken);
      const pricing = calculateComboPricing(combo.courseIds, allCourses, combo.sellingPrice);
      if (pricing.courseIds.length === 0) {
        return res.status(400).json({ ok: false, error: 'Combo package has no valid included courses.' });
      }

      // Reject client-tampered price if provided
      if (req.body?.sellingPrice !== undefined && Number(req.body.sellingPrice) !== pricing.sellingPrice) {
        return res.status(400).json({
          ok: false,
          error: 'Price mismatch detected. Please refresh and try again.',
        });
      }

      const existingEnrollmentId = `combo_enroll_${caller.uid}_${combo.id}`;
      const existingEnrollment = await store
        .getComboEnrollmentDoc(existingEnrollmentId, caller.idToken)
        .catch(() => null);
      if (existingEnrollment && existingEnrollment.purchaseStatus === 'active') {
        return res.status(200).json({
          ok: true,
          alreadyEnrolled: true,
          enrollment: existingEnrollment,
          unlockedCourseIds: pricing.courseIds,
        });
      }

      const userDoc = await store.getUserDoc(caller.uid, caller.idToken).catch(() => null);
      const studentName = String(userDoc?.name || caller.email.split('@')[0] || 'Student');
      const studentEmail = String(userDoc?.email || caller.email || '');
      const studentAccountNumber = String(userDoc?.accountNumber || '');

      // Paid combos require admin payment confirmation for students (anti-bypass guard)
      if (pricing.sellingPrice > 0 && !callerIsAdmin) {
        const randomPart = Math.random().toString(36).slice(2, 10);
        const requestId = `req_${Date.now()}_${randomPart}`;
        const nowIso = new Date().toISOString();

        const pendingRequest: Record<string, any> = {
          id: requestId,
          token: randomPart,
          studentUid: caller.uid,
          studentName,
          studentEmail,
          studentAccountNumber,
          courseId: combo.id,
          courseTitle: combo.name,
          coursePrice: pricing.originalTotalPrice,
          currency: 'BDT',
          discountAmount: pricing.discountAmount,
          finalPayableAmount: pricing.sellingPrice,
          status: 'pending',
          isCombo: true,
          comboId: combo.id,
          comboName: combo.name,
          comboCourseIds: pricing.courseIds,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await store.saveEnrollmentRequestDoc(requestId, pendingRequest, caller.idToken);

        return res.status(202).json({
          ok: true,
          requiresAdminConfirmation: true,
          requestId,
          request: pendingRequest,
        });
      }

      // Free combo (sellingPrice === 0) or Admin test grant
      const granted = await grantComboCoursesToStudent({
        store,
        combo: { ...combo, courseIds: pricing.courseIds },
        allCourses,
        studentUid: caller.uid,
        studentName,
        studentEmail,
        studentAccountNumber,
        purchasePrice: pricing.sellingPrice,
        paymentReference: `COMBO_FREE_${Date.now()}`,
        grantedBy: callerIsAdmin ? caller.email || caller.uid : 'Combo Free Enrollment',
        ...(callerIsAdmin
          ? {
              grantedByUid: caller.uid,
              grantedByEmail: (caller.email || '').toLowerCase().trim(),
              grantedByName: caller.email || 'Admin',
            }
          : {}),
        idToken: caller.idToken,
      });

      return res.status(200).json({
        ok: true,
        alreadyEnrolled: false,
        enrollment: granted.enrollment,
        unlockedCourseIds: pricing.courseIds,
        newlyGrantedCourseIds: granted.newlyGrantedCourseIds,
        preservedCourseIds: granted.preservedCourseIds,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Combo enrollment failed.' });
    }
  });

  // 6. Admin Direct Combo Grant (Admin Only)
  router.post('/admin/combos/grant', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok && 'error' in authRes) return res.status(authRes.status).json({ ok: false, error: authRes.error });
      if (!authRes.ok) return res.status(401).json({ ok: false, error: 'Unauthorized' });
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const { comboId, studentUid, amountPaid, expiresAt } = req.body || {};
      if (!isSafeDocId(comboId) || !isSafeDocId(studentUid)) {
        return res.status(400).json({ ok: false, error: 'Valid comboId and studentUid are required.' });
      }

      const [combo, allCourses, userDoc] = await Promise.all([
        store.getComboDoc(comboId, authRes.context.idToken),
        store.getCourseDocs(authRes.context.idToken),
        store.getUserDoc(studentUid, authRes.context.idToken),
      ]);

      if (!combo) {
        return res.status(404).json({ ok: false, error: 'Combo package not found.' });
      }

      const pricing = calculateComboPricing(combo.courseIds, allCourses, combo.sellingPrice);
      const effectivePaid =
        amountPaid !== undefined && amountPaid !== null && Number.isFinite(Number(amountPaid)) && Number(amountPaid) >= 0
          ? Math.round(Number(amountPaid))
          : pricing.sellingPrice;

      const granted = await grantComboCoursesToStudent({
        store,
        combo: { ...combo, courseIds: pricing.courseIds },
        allCourses,
        studentUid,
        studentName: String(userDoc?.name || req.body?.studentName || 'Student'),
        studentEmail: String(userDoc?.email || req.body?.studentEmail || ''),
        studentAccountNumber: String(userDoc?.accountNumber || req.body?.studentAccountNumber || ''),
        purchasePrice: effectivePaid,
        paymentReference: `ADMIN_COMBO_GRANT_${Date.now()}`,
        grantedBy: authRes.context.email || authRes.context.uid,
        grantedByUid: authRes.context.uid,
        grantedByEmail: (authRes.context.email || '').toLowerCase().trim(),
        grantedByName: authRes.context.email || 'Admin',
        expiresAt: typeof expiresAt === 'string' ? expiresAt : null,
        idToken: authRes.context.idToken,
      });

      if (effectivePaid > 0) {
        const saleId = `sale_combo_${studentUid}_${combo.id}_${Date.now()}`;
        const adminEmailNorm = (authRes.context.email || '').toLowerCase().trim();
        await store
          .saveSaleDoc(
            saleId,
            {
              id: saleId,
              studentUid,
              studentId: String(userDoc?.accountNumber || ''),
              studentName: String(userDoc?.name || 'Student'),
              studentEmail: String(userDoc?.email || ''),
              courseId: combo.id,
              courseTitle: combo.name,
              isCombo: true,
              comboId: combo.id,
              comboCourseIds: pricing.courseIds,
              amountPaid: effectivePaid,
              finalPrice: effectivePaid,
              originalPrice: pricing.originalTotalPrice,
              paymentStatus: 'paid',
              date: new Date().toISOString(),
              createdAt: new Date().toISOString(),
              confirmedBy: authRes.context.email || authRes.context.uid,
              grantedBy: authRes.context.email || authRes.context.uid,
              grantedByUid: authRes.context.uid,
              grantedByEmail: adminEmailNorm,
              grantedByName: authRes.context.email || 'Admin',
            },
            authRes.context.idToken
          )
          .catch(() => {});
      }

      return res.json({
        ok: true,
        enrollment: granted.enrollment,
        newlyGrantedCourseIds: granted.newlyGrantedCourseIds,
        preservedCourseIds: granted.preservedCourseIds,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to grant combo access.' });
    }
  });

  // 7. Admin Confirm Combo Enrollment Request
  router.post('/admin/combos/confirm-enrollment', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok && 'error' in authRes) return res.status(authRes.status).json({ ok: false, error: authRes.error });
      if (!authRes.ok) return res.status(401).json({ ok: false, error: 'Unauthorized' });
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const requestId = String(req.body?.requestId || '').trim();
      if (!isSafeDocId(requestId)) {
        return res.status(400).json({ ok: false, error: 'Invalid requestId.' });
      }

      const reqDoc = await store.getEnrollmentRequestDoc(requestId, authRes.context.idToken);
      if (!reqDoc) {
        return res.status(404).json({ ok: false, error: 'Enrollment request not found.' });
      }
      if (reqDoc.status === 'confirmed') {
        return res.status(409).json({ ok: false, error: 'Enrollment request already confirmed.' });
      }
      if (reqDoc.status === 'rejected' || reqDoc.status === 'cancelled') {
        return res.status(409).json({ ok: false, error: 'Enrollment request was rejected or cancelled.' });
      }

      const targetComboId = reqDoc.comboId || reqDoc.courseId;
      const combo = await store.getComboDoc(targetComboId, authRes.context.idToken);
      if (!combo) {
        return res.status(404).json({ ok: false, error: 'Associated combo package not found.' });
      }

      const allCourses = await store.getCourseDocs(authRes.context.idToken);
      const nowIso = new Date().toISOString();

      const adminEmailNorm = (authRes.context.email || '').toLowerCase().trim();
      const adminActor = authRes.context.email || authRes.context.uid;
      const effectivePaid = Math.max(0, Math.round(Number(reqDoc.finalPayableAmount ?? combo.sellingPrice) || 0));

      await store.updateEnrollmentRequestDoc(
        requestId,
        {
          status: 'confirmed',
          confirmedAt: nowIso,
          confirmedAtIso: nowIso,
          confirmedBy: adminActor,
          confirmedByUid: authRes.context.uid,
          confirmedByEmail: adminEmailNorm,
          confirmedByName: authRes.context.email || 'Admin',
          updatedAt: nowIso,
        },
        authRes.context.idToken
      );

      const granted = await grantComboCoursesToStudent({
        store,
        combo,
        allCourses,
        studentUid: reqDoc.studentUid,
        studentName: reqDoc.studentName,
        studentEmail: reqDoc.studentEmail,
        studentAccountNumber: reqDoc.studentAccountNumber,
        purchasePrice: effectivePaid,
        paymentReference: `REQ_${requestId}`,
        grantedBy: adminActor,
        grantedByUid: authRes.context.uid,
        grantedByEmail: adminEmailNorm,
        grantedByName: authRes.context.email || 'Admin',
        requestId,
        expiresAt: typeof req.body?.expiresAt === 'string' ? req.body.expiresAt : null,
        idToken: authRes.context.idToken,
      });

      if (effectivePaid > 0) {
        const pricing = calculateComboPricing(combo.courseIds, allCourses, combo.sellingPrice);
        const saleId = `sale_combo_req_${requestId}`;
        await store
          .saveSaleDoc(
            saleId,
            {
              id: saleId,
              requestId,
              studentUid: reqDoc.studentUid,
              studentId: String(reqDoc.studentAccountNumber || ''),
              studentName: String(reqDoc.studentName || 'Student'),
              studentEmail: String(reqDoc.studentEmail || ''),
              courseId: combo.id,
              courseTitle: combo.name,
              isCombo: true,
              comboId: combo.id,
              comboCourseIds: pricing.courseIds,
              amountPaid: effectivePaid,
              finalPrice: effectivePaid,
              originalPrice: pricing.originalTotalPrice,
              paymentStatus: 'paid',
              date: nowIso,
              createdAt: nowIso,
              confirmedBy: adminActor,
              confirmedByUid: authRes.context.uid,
              confirmedByEmail: adminEmailNorm,
              grantedBy: adminActor,
              grantedByUid: authRes.context.uid,
              grantedByEmail: adminEmailNorm,
              grantedByName: authRes.context.email || 'Admin',
            },
            authRes.context.idToken
          )
          .catch(() => {});
      }

      return res.json({
        ok: true,
        enrollment: granted.enrollment,
        newlyGrantedCourseIds: granted.newlyGrantedCourseIds,
        preservedCourseIds: granted.preservedCourseIds,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to confirm combo enrollment.' });
    }
  });

  return router;
}
