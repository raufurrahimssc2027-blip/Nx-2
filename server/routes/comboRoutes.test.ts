import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express, { type Express } from 'express';
import http from 'node:http';
import { createComboRouter, type ComboStoreAdapter } from './comboRoutes';
import { calculateComboPricing, validateComboInput } from '../../src/lib/comboPricing';
import type { ComboCourse, ComboEnrollment, Course, EnrollmentRequest } from '../../src/types';
import type { VerifiedCallerContext } from '../auth/rolePermissions';

function makeCourse(overrides: Partial<Course> & { id: string; title: string; price: number }): Course {
  return {
    id: overrides.id,
    title: overrides.title,
    titleBn: overrides.titleBn || overrides.title,
    description: 'Course description',
    descriptionBn: 'কোর্স বিবরণ',
    shortDescription: 'Short desc',
    shortDescriptionBn: 'সংক্ষিপ্ত বিবরণ',
    category: 'hsc_science',
    categoryLabelBn: 'এইচএসসি',
    categoryLabelEn: 'HSC',
    thumbnail: 'https://example.com/thumb.jpg',
    instructorName: 'Instructor',
    instructor: { id: 'inst_1', name: 'Instructor', title: 'Lecturer', avatarUrl: '' },
    price: overrides.price,
    discountPrice: overrides.discountPrice,
    currency: '৳',
    enrolledCount: 0,
    subjectsCount: 1,
    classesCount: 5,
    slidesCount: 2,
    isFeatured: false,
    isPopular: false,
    isRecentlyAdded: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'available',
    subjects: [],
    courseType: 'HSC',
  };
}

function createInMemoryComboStore(initialCourses: Course[]): ComboStoreAdapter & {
  courses: Map<string, Course>;
  combos: Map<string, ComboCourse>;
  comboEnrollments: Map<string, ComboEnrollment>;
  courseAccess: Map<string, Record<string, any>>;
  enrollments: Map<string, Record<string, any>>;
  sales: Map<string, Record<string, any>>;
  users: Map<string, Record<string, any>>;
  requests: Map<string, EnrollmentRequest>;
  auditLogs: Record<string, any>[];
} {
  const courses = new Map<string, Course>(initialCourses.map((c) => [c.id, c]));
  const combos = new Map<string, ComboCourse>();
  const comboEnrollments = new Map<string, ComboEnrollment>();
  const courseAccess = new Map<string, Record<string, any>>();
  const enrollments = new Map<string, Record<string, any>>();
  const sales = new Map<string, Record<string, any>>();
  const users = new Map<string, Record<string, any>>();
  const requests = new Map<string, EnrollmentRequest>();
  const auditLogs: Record<string, any>[] = [];

  return {
    courses,
    combos,
    comboEnrollments,
    courseAccess,
    enrollments,
    sales,
    users,
    requests,
    auditLogs,

    async getCourseDocs() {
      return Array.from(courses.values());
    },
    async getComboDoc(comboId) {
      return combos.get(comboId) || null;
    },
    async listComboDocs() {
      return Array.from(combos.values());
    },
    async saveComboDoc(combo) {
      combos.set(combo.id, combo);
    },
    async deleteComboDoc(comboId) {
      combos.delete(comboId);
    },
    async listComboEnrollments(studentUid) {
      const all = Array.from(comboEnrollments.values());
      return studentUid ? all.filter((e) => e.studentUid === studentUid) : all;
    },
    async getComboEnrollmentDoc(enrollmentId) {
      return comboEnrollments.get(enrollmentId) || null;
    },
    async saveComboEnrollmentDoc(enrollment) {
      comboEnrollments.set(enrollment.id, enrollment);
    },
    async getCourseAccessDoc(accessId) {
      return courseAccess.get(accessId) || null;
    },
    async saveCourseAccessDoc(accessId, payload) {
      courseAccess.set(accessId, payload);
    },
    async saveEnrollmentDualDoc(accessId, payload) {
      enrollments.set(accessId, payload);
    },
    async saveSaleDoc(saleId, payload) {
      sales.set(saleId, payload);
    },
    async getUserDoc(uid) {
      return users.get(uid) || null;
    },
    async updateUserEnrolledCourses(uid, courseIds, extraFields) {
      const prev = users.get(uid) || { uid };
      users.set(uid, { ...prev, enrolledCourseIds: courseIds, ...extraFields });
    },
    async getEnrollmentRequestDoc(requestId) {
      return requests.get(requestId) || null;
    },
    async saveEnrollmentRequestDoc(requestId, payload) {
      requests.set(requestId, payload as EnrollmentRequest);
    },
    async updateEnrollmentRequestDoc(requestId, updates) {
      const prev = requests.get(requestId);
      if (prev) {
        requests.set(requestId, { ...prev, ...updates });
      }
    },
    async writeAuditLog(payload) {
      auditLogs.push(payload);
    },
  };
}

async function requestApp(
  app: Express,
  method: string,
  urlPath: string,
  options: { role?: 'student' | 'admin'; uid?: string; body?: any } = {}
): Promise<{ status: number; json: any }> {
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options.role) {
      headers['x-test-role'] = options.role;
      headers['Authorization'] = `Bearer test-${options.role}-token`;
    }
    if (options.uid) {
      headers['x-test-uid'] = options.uid;
    }

    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Combo Pricing & Validation Helpers', () => {
  const sampleCourses: Course[] = [
    makeCourse({ id: 'phy', title: 'Physics Master', price: 1000 }),
    makeCourse({ id: 'chem', title: 'Chemistry Master', price: 1200, discountPrice: 900 }),
    makeCourse({ id: 'math', title: 'Higher Math', price: 1100 }),
  ];

  it('deduplicates course IDs and computes effective prices using discountPrice when present', () => {
    const pricing = calculateComboPricing(['phy', 'chem', 'phy', 'math'], sampleCourses, 1999);
    assert.deepEqual(pricing.courseIds, ['phy', 'chem', 'math']);
    assert.equal(pricing.originalTotalPrice, 1000 + 900 + 1100);
    assert.equal(pricing.sellingPrice, 1999);
    assert.equal(pricing.discountAmount, 1001);
    assert.equal(pricing.discountPercentage, 33);
  });

  it('rejects negative sellingPrice, empty courseIds, and unknown courseIds', () => {
    const negRes = validateComboInput({
      name: 'Invalid Price',
      courseIds: ['phy'],
      sellingPrice: -50,
      allCourses: sampleCourses,
    });
    assert.equal(negRes.valid, false);

    const emptyRes = validateComboInput({
      name: 'Empty Combo',
      courseIds: [],
      sellingPrice: 500,
      allCourses: sampleCourses,
    });
    assert.equal(emptyRes.valid, false);

    const unknownRes = validateComboInput({
      name: 'Ghost Course Combo',
      courseIds: ['phy', 'does_not_exist'],
      sellingPrice: 500,
      allCourses: sampleCourses,
    });
    assert.equal(unknownRes.valid, false);
  });

  it('normalizes Bengali digits and comma-formatted combo selling prices cleanly', () => {
    const bengaliRes = calculateComboPricing(['phy', 'chem', 'math'], sampleCourses, '১৯৯৯');
    assert.equal(bengaliRes.sellingPrice, 1999);
    assert.equal(bengaliRes.discountAmount, 1001);

    const commaRes = validateComboInput({
      name: 'Comma Price Combo',
      courseIds: ['phy', 'chem'],
      sellingPrice: '৳1,450',
      allCourses: sampleCourses,
    });
    assert.equal(commaRes.valid, true);
    if (commaRes.valid) {
      assert.equal(commaRes.pricing.sellingPrice, 1450);
    }
  });
});

describe('Combo Routes Authorization, Enrollment & Course Preservation', () => {
  const sampleCourses: Course[] = [
    makeCourse({ id: 'course_phy', title: 'Physics Master Course', price: 1500 }),
    makeCourse({ id: 'course_chem', title: 'Chemistry Master Course', price: 1000 }),
    makeCourse({ id: 'course_math', title: 'Higher Mathematics Course', price: 1000 }),
  ];

  let store: ReturnType<typeof createInMemoryComboStore>;
  let app: Express;

  beforeEach(() => {
    store = createInMemoryComboStore(sampleCourses);
    store.users.set('student_1', {
      uid: 'student_1',
      name: 'Ayesha Rahman',
      email: 'ayesha@nexora.edu',
      accountNumber: 'NX-000101',
      enrolledCourseIds: ['course_phy'],
    });
    // Student already owns course_phy with custom expiry and admin grant note
    store.courseAccess.set('access_student_1_course_phy', {
      id: 'access_student_1_course_phy',
      studentUid: 'student_1',
      courseId: 'course_phy',
      status: 'active',
      accessType: 'admin_granted',
      grantedBy: 'raufurrahimssc2027@gmail.com',
      expiresAt: '2028-12-31T00:00:00.000Z',
      amountPaid: 1500,
    });

    app = express();
    app.use(express.json());
    app.use(
      '/api',
      createComboRouter({
        store,
        resolveCaller: async (req) => {
          const roleHeader = req.header('x-test-role');
          if (!roleHeader) {
            return { ok: false, status: 401, error: 'Missing auth' };
          }
          const uid = req.header('x-test-uid') || (roleHeader === 'admin' ? 'admin_1' : 'student_1');
          const context: VerifiedCallerContext = {
            uid,
            email: roleHeader === 'admin' ? 'admin@nexora.edu' : 'ayesha@nexora.edu',
            emailVerified: true,
            role: roleHeader === 'admin' ? 'admin' : 'student',
            idToken: 'test-token',
            uploader: null,
          };
          return { ok: true, context };
        },
      })
    );
  });

  it('blocks non-admin callers from admin combo creation, stats, deletion, grant, and confirmation', async () => {
    const createRes = await requestApp(app, 'POST', '/api/admin/combos', {
      role: 'student',
      body: { name: 'Rogue Combo', courseIds: ['course_phy'], sellingPrice: 1 },
    });
    assert.equal(createRes.status, 403);

    const statsRes = await requestApp(app, 'GET', '/api/admin/combos/stats', {
      role: 'student',
    });
    assert.equal(statsRes.status, 403);

    const deleteRes = await requestApp(app, 'DELETE', '/api/admin/combos/combo_1', {
      role: 'student',
    });
    assert.equal(deleteRes.status, 403);

    const grantRes = await requestApp(app, 'POST', '/api/admin/combos/grant', {
      role: 'student',
      body: { comboId: 'combo_1', studentUid: 'student_1' },
    });
    assert.equal(grantRes.status, 403);

    const confirmRes = await requestApp(app, 'POST', '/api/admin/combos/confirm-enrollment', {
      role: 'student',
      body: { requestId: 'req_1' },
    });
    assert.equal(confirmRes.status, 403);
  });

  it('allows admin to create combo, computes authoritative pricing, and hides inactive combos from public list', async () => {
    const createdActive = await requestApp(app, 'POST', '/api/admin/combos', {
      role: 'admin',
      body: {
        id: 'combo_ssc_2027',
        name: 'SSC 2027 Mega Combo',
        description: 'All science subjects combined',
        courseIds: ['course_phy', 'course_chem', 'course_math'],
        sellingPrice: 1999,
        isActive: true,
      },
    });
    assert.equal(createdActive.status, 201);
    assert.equal(createdActive.json.combo.originalTotalPrice, 3500);
    assert.equal(createdActive.json.combo.sellingPrice, 1999);
    assert.equal(createdActive.json.combo.discountAmount, 1501);
    assert.equal(createdActive.json.combo.discountPercentage, 43);

    await requestApp(app, 'POST', '/api/admin/combos', {
      role: 'admin',
      body: {
        id: 'combo_hidden_draft',
        name: 'Hidden Draft Combo',
        courseIds: ['course_phy'],
        sellingPrice: 500,
        isActive: false,
      },
    });

    const publicList = await requestApp(app, 'GET', '/api/combos?includeInactive=1', {
      role: 'student',
    });
    assert.equal(publicList.status, 200);
    assert.equal(publicList.json.combos.length, 1);
    assert.equal(publicList.json.combos[0].id, 'combo_ssc_2027');

    const adminList = await requestApp(app, 'GET', '/api/combos?includeInactive=1', {
      role: 'admin',
    });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.json.combos.length, 2);
  });

  it('prevents paid combo self-grant bypass, price tampering, and identity spoofing, and unlocks after admin confirmation while preserving existing course access', async () => {
    await requestApp(app, 'POST', '/api/admin/combos', {
      role: 'admin',
      body: {
        id: 'combo_paid',
        name: 'HSC Mega Pack',
        courseIds: ['course_phy', 'course_chem', 'course_math'],
        sellingPrice: 1999,
        isActive: true,
      },
    });

    // 1. Spoofing another studentUid fails
    const spoofRes = await requestApp(app, 'POST', '/api/combos/combo_paid/enroll', {
      role: 'student',
      uid: 'student_1',
      body: { studentUid: 'student_victim', sellingPrice: 1999 },
    });
    assert.equal(spoofRes.status, 403);

    // 2. Price tampering fails
    const tamperRes = await requestApp(app, 'POST', '/api/combos/combo_paid/enroll', {
      role: 'student',
      uid: 'student_1',
      body: { sellingPrice: 0 },
    });
    assert.equal(tamperRes.status, 400);

    // 3. Legit student enrollment request on paid combo creates PENDING request only (no active courseAccess)
    const enrollRes = await requestApp(app, 'POST', '/api/combos/combo_paid/enroll', {
      role: 'student',
      uid: 'student_1',
      body: { sellingPrice: 1999 },
    });
    assert.equal(enrollRes.status, 202);
    assert.equal(enrollRes.json.requiresAdminConfirmation, true);
    assert.equal(store.courseAccess.has('access_student_1_course_chem'), false);
    assert.equal(store.comboEnrollments.size, 0);

    // 4. Admin confirms the combo enrollment request
    const confirmRes = await requestApp(app, 'POST', '/api/admin/combos/confirm-enrollment', {
      role: 'admin',
      body: { requestId: enrollRes.json.requestId },
    });
    assert.equal(confirmRes.status, 200);
    assert.deepEqual(confirmRes.json.preservedCourseIds, ['course_phy']);
    assert.deepEqual(confirmRes.json.newlyGrantedCourseIds, ['course_chem', 'course_math']);

    // Existing course_phy record MUST be untouched (same expiry & amountPaid)
    const preservedPhy = store.courseAccess.get('access_student_1_course_phy');
    assert.equal(preservedPhy?.expiresAt, '2028-12-31T00:00:00.000Z');
    assert.equal(preservedPhy?.accessType, 'admin_granted');
    assert.equal(preservedPhy?.amountPaid, 1500);

    // Newly granted courses exist & user enrolledCourseIds has all 3
    assert.equal(store.courseAccess.get('access_student_1_course_chem')?.status, 'active');
    assert.equal(store.courseAccess.get('access_student_1_course_math')?.status, 'active');
    assert.equal(store.courseAccess.get('access_student_1_course_chem')?.grantedByUid, 'admin_1');
    assert.equal(store.courseAccess.get('access_student_1_course_chem')?.grantedByEmail, 'admin@nexora.edu');
    const comboSale = store.sales.get(`sale_combo_req_${enrollRes.json.requestId}`);
    assert.equal(comboSale?.amountPaid, 1999);
    assert.equal(comboSale?.grantedByUid, 'admin_1');
    assert.equal(comboSale?.grantedByEmail, 'admin@nexora.edu');
    assert.deepEqual(store.users.get('student_1')?.enrolledCourseIds, [
      'course_phy',
      'course_chem',
      'course_math',
    ]);
  });

  it('immediately unlocks free active combos and deleting a combo preserves individual courses', async () => {
    await requestApp(app, 'POST', '/api/admin/combos', {
      role: 'admin',
      body: {
        id: 'combo_free',
        name: 'Free Starter Bundle',
        courseIds: ['course_phy', 'course_chem'],
        sellingPrice: 0,
        isActive: true,
      },
    });

    const freeEnrollRes = await requestApp(app, 'POST', '/api/combos/combo_free/enroll', {
      role: 'student',
      uid: 'student_1',
      body: { sellingPrice: 0 },
    });
    assert.equal(freeEnrollRes.status, 200);
    assert.deepEqual(freeEnrollRes.json.preservedCourseIds, ['course_phy']);
    assert.deepEqual(freeEnrollRes.json.newlyGrantedCourseIds, ['course_chem']);
    assert.equal(store.courseAccess.get('access_student_1_course_chem')?.status, 'active');

    // Delete the combo package
    const delRes = await requestApp(app, 'DELETE', '/api/admin/combos/combo_free', {
      role: 'admin',
    });
    assert.equal(delRes.status, 200);
    assert.equal(store.combos.has('combo_free'), false);
    // Individual courses remain intact
    assert.equal(store.courses.size, 3);
    assert.equal(store.courses.has('course_phy'), true);
    assert.equal(store.courses.has('course_chem'), true);
  });
});
