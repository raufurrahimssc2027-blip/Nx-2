import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert';
import { initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import * as fs from 'fs';
import * as path from 'path';

let testEnv: RulesTestEnvironment;

describe('Nexora Firestore Security Rules Comprehensive Audit', () => {
  before(async () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');

    testEnv = await initializeTestEnvironment({
      projectId: 'nexora-2023',
      firestore: {
        rules: rules,
        host: '127.0.0.1',
        port: 8088,
      },
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  // 1. UNAUTHENTICATED ACCESS CHECKS
  describe('Unauthenticated Access Security', () => {
    it('denies unauthenticated users from reading private user profiles', async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assert.rejects(async () => {
        await unauthDb.collection('users').doc('student_123').get();
      });
    });

    it('denies unauthenticated users from writing to courses', async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assert.rejects(async () => {
        await unauthDb.collection('courses').doc('course_hacked').set({
          title: 'Hacked Course',
        });
      });
    });

    it('denies unauthenticated users from reading private admin settings', async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assert.rejects(async () => {
        await unauthDb.collection('settings').doc('adminInternalConfig').get();
      });
    });

    it('allows unauthenticated users to read public course directory and enrollment contact', async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('courses').doc('course_pub').set({
          id: 'course_pub',
          title: 'HSC Biology',
        });
        await context.firestore().collection('settings').doc('enrollmentContact').set({
          telegramUsername: 'nexora_help',
          whatsappNumber: '01700000000',
        });
      });

      const courseSnap = await unauthDb.collection('courses').doc('course_pub').get();
      assert.strictEqual(courseSnap.exists, true);

      const contactSnap = await unauthDb.collection('settings').doc('enrollmentContact').get();
      assert.strictEqual(contactSnap.exists, true);
    });
  });

  // 2. STUDENT USER PROFILE & PRIVILEGE ESCALATION
  describe('Student Profile Permissions & Role Escalation Defense', () => {
    it('allows student to read and update permitted profile fields (name, bio)', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('student_123').set({
          uid: 'student_123',
          role: 'student',
          email: 'student@nexora.com',
          name: 'Original Student',
        });
      });

      const docSnap = await studentDb.collection('users').doc('student_123').get();
      assert.strictEqual(docSnap.exists, true);

      await studentDb.collection('users').doc('student_123').update({
        name: 'Updated Student Name',
        bio: 'Aspiring doctor',
      });

      const updatedSnap = await studentDb.collection('users').doc('student_123').get();
      assert.strictEqual(updatedSnap.data()?.name, 'Updated Student Name');
    });

    it('denies student from elevating role to admin or super_admin', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('student_123').set({
          uid: 'student_123',
          role: 'student',
          email: 'student@nexora.com',
          name: 'Student',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({
          role: 'admin',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({
          adminRole: 'super_admin',
        });
      });
    });

    it('denies student from modifying enrolledCourseIds directly on their user document', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('student_123').set({
          uid: 'student_123',
          role: 'student',
          email: 'student@nexora.com',
          enrolledCourseIds: [],
        });
      });

      // Self-enrollment attempt must be rejected
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({
          enrolledCourseIds: ['course_premium_123'],
        });
      });
    });

    it('allows student to edit extended profile fields and update or remove their own photo', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('student_123').set({
          uid: 'student_123',
          role: 'student',
          email: 'student@nexora.com',
          name: 'Student',
        });
      });

      await studentDb.collection('users').doc('student_123').update({
        fullName: 'Raufur Rahim',
        displayName: 'Raufur',
        name: 'Raufur',
        nameSource: 'custom',
        phoneNumber: '01711223344',
        phone: '01711223344',
        institution: 'Dhaka College',
        academicLevel: 'HSC',
        bio: 'Preparing for HSC 2027',
        photoURL: 'https://firebasestorage.googleapis.com/v0/b/nexora-2023.firebasestorage.app/o/avatar.jpg',
        avatarUrl: 'https://firebasestorage.googleapis.com/v0/b/nexora-2023.firebasestorage.app/o/avatar.jpg',
        avatarStoragePath: 'users/student_123/profile/avatar_1.jpg',
        avatarSource: 'custom',
      });

      await studentDb.collection('users').doc('student_123').update({
        photoURL: '',
        avatarUrl: '',
        avatarStoragePath: '',
        avatarSource: 'removed',
      });

      const updatedSnap = await studentDb.collection('users').doc('student_123').get();
      assert.strictEqual(updatedSnap.data()?.institution, 'Dhaka College');
      assert.strictEqual(updatedSnap.data()?.avatarSource, 'removed');
    });

    it('denies empty names, oversized bio, foreign storage paths, and unverified email swaps on /users', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('student_123').set({
          uid: 'student_123',
          role: 'student',
          email: 'student@nexora.com',
          name: 'Student',
        });
        await context.firestore().collection('users').doc('other_student').set({
          uid: 'other_student',
          role: 'student',
          email: 'other@nexora.com',
          name: 'Other Student',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({ fullName: '' });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({ bio: 'a'.repeat(501) });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({
          avatarStoragePath: 'users/other_student/profile/hack.jpg',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').update({
          email: 'spoofed@nexora.com',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('other_student').update({
          bio: 'Tampered',
        });
      });
    });

    it('denies student from creating initial user document with forged walletBalance or enrolledCourseIds', async () => {
      const studentContext = testEnv.authenticatedContext('student_new', {
        email_verified: true,
        email: 'student_new@nexora.com',
      });
      const studentDb = studentContext.firestore();

      // Attempt to forge 5000 balance at account creation
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_new').set({
          uid: 'student_new',
          role: 'student',
          email: 'student_new@nexora.com',
          walletBalance: 5000,
        });
      });

      // Attempt to forge enrolledCourseIds at account creation
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_new').set({
          uid: 'student_new',
          role: 'student',
          email: 'student_new@nexora.com',
          enrolledCourseIds: ['course_hacked'],
        });
      });
    });

    it('allows student to set missing 6-digit rollNumber and 10-digit registrationNumber once and blocks tampering', async () => {
      const studentContext = testEnv.authenticatedContext('student_omr', {
        email_verified: true,
        email: 'student_omr@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('student_omr').set({
          uid: 'student_omr',
          name: 'OMR Student',
          email: 'student_omr@nexora.com',
          role: 'student',
        });
      });

      // Invalid lengths rejected
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_omr').update({ rollNumber: '12345' });
      });
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_omr').update({ registrationNumber: '123456789' });
      });

      // Auto-assignment when missing succeeds
      await studentDb.collection('users').doc('student_omr').update({
        rollNumber: '240819',
        registrationNumber: '1920457803',
      });

      // Tampering once assigned is rejected for student
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_omr').update({ rollNumber: '999999' });
      });
      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_omr').update({ registrationNumber: '9999999999' });
      });
    });
  });

  // 3. COURSE AND CONTENT MANAGEMENT PERMISSIONS
  describe('Course Content Management & Admin Boundaries', () => {
    it('denies student from creating, updating, or deleting courses', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await assert.rejects(async () => {
        await studentDb.collection('courses').doc('course_rogue').set({
          id: 'course_rogue',
          title: 'Rogue Course',
        });
      });
    });

    it('allows verified delegated Admin (grantedBy raufurrahimssc2027@gmail.com) to create and update course content', async () => {
      const adminContext = testEnv.authenticatedContext('admin_uid', {
        email_verified: true,
        email: 'admin@nexora.com',
      });
      const adminDb = adminContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('admins').doc('admin_uid').set({
          uid: 'admin_uid',
          email: 'admin@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
        });
      });

      await adminDb.collection('courses').doc('course_math').set({
        id: 'course_math',
        title: 'HSC Higher Mathematics',
        price: 2500,
      });

      const snap = await adminDb.collection('courses').doc('course_math').get();
      assert.strictEqual(snap.exists, true);
      assert.strictEqual(snap.data()?.title, 'HSC Higher Mathematics');
    });

    it('denies legacy /admins records without grantedBy and removed emails from admin actions', async () => {
      const removedEmails = [
        'raufurtamimrrtt@gmail.com',
        'raufurrahimking999@gmail.com',
        'raufurrahim71@gmail.com',
      ];

      for (let i = 0; i < removedEmails.length; i++) {
        const uid = `removed_admin_${i}`;
        const email = removedEmails[i];
        const ctx = testEnv.authenticatedContext(uid, {
          email_verified: true,
          email,
        });
        const db = ctx.firestore();

        // Simulate a legacy /admins doc (including legacy role: 'super_admin' without grantedBy)
        await testEnv.withSecurityRulesDisabled(async (context) => {
          await context.firestore().collection('admins').doc(uid).set({
            uid,
            email,
            role: 'super_admin',
            active: true,
          });
        });

        await assert.rejects(async () => {
          await db.collection('courses').doc(`rogue_${i}`).set({
            id: `rogue_${i}`,
            title: 'Unauthorized Course',
          });
        });

        await assert.rejects(async () => {
          await db.collection('admins').doc(`rogue_admin_${i}`).set({
            uid: `rogue_admin_${i}`,
            email: 'someone@nexora.com',
            role: 'admin',
            grantedBy: 'raufurrahimssc2027@gmail.com',
            active: true,
          });
        });
      }
    });
  });

  // 4. SUPER ADMIN VS ADMIN ROLE HIERARCHY
  describe('Super Admin vs Admin Permission Hierarchy', () => {
    it('allows sole Super Admin raufurrahimssc2027@gmail.com to create delegated admin documents in /admins/{uid}', async () => {
      const superAdminContext = testEnv.authenticatedContext('super_admin_uid', {
        email_verified: true,
        email: 'raufurrahimssc2027@gmail.com',
      });
      const superAdminDb = superAdminContext.firestore();

      await superAdminDb.collection('admins').doc('new_admin_456').set({
        uid: 'new_admin_456',
        email: 'newadmin@nexora.com',
        role: 'admin',
        grantedBy: 'raufurrahimssc2027@gmail.com',
        active: true,
      });

      const snap = await superAdminDb.collection('admins').doc('new_admin_456').get();
      assert.strictEqual(snap.exists, true);
    });

    it('denies creating another super_admin document even by Super Admin', async () => {
      const superAdminContext = testEnv.authenticatedContext('super_admin_uid', {
        email_verified: true,
        email: 'raufurrahimssc2027@gmail.com',
      });
      const superAdminDb = superAdminContext.firestore();

      await assert.rejects(async () => {
        await superAdminDb.collection('admins').doc('second_super').set({
          uid: 'second_super',
          email: 'other@nexora.com',
          role: 'super_admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
        });
      });
    });

    it('denies standard Admin from creating or modifying other admins', async () => {
      const regularAdminContext = testEnv.authenticatedContext('reg_admin_uid', {
        email_verified: true,
        email: 'regular_admin@nexora.com',
      });
      const regularAdminDb = regularAdminContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('admins').doc('reg_admin_uid').set({
          uid: 'reg_admin_uid',
          email: 'regular_admin@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
        });
      });

      await assert.rejects(async () => {
        await regularAdminDb.collection('admins').doc('another_admin').set({
          uid: 'another_admin',
          email: 'another@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
        });
      });
    });

    it('allows invited verified delegated admin to claim /admins/{uid} and then write course content', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('admins').doc('invited_admin_nexora_com').set({
          id: 'invited_admin_nexora_com',
          uid: 'invited_admin_nexora_com',
          email: 'invited.admin@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
        });
      });

      const invitedCtx = testEnv.authenticatedContext('invited_real_uid', {
        email_verified: true,
        email: 'invited.admin@nexora.com',
      });
      const invitedDb = invitedCtx.firestore();

      await invitedDb.collection('admins').doc('invited_real_uid').set({
        id: 'invited_real_uid',
        uid: 'invited_real_uid',
        email: 'invited.admin@nexora.com',
        role: 'admin',
        grantedBy: 'raufurrahimssc2027@gmail.com',
        active: true,
        inviteDocId: 'invited_admin_nexora_com',
      });

      await invitedDb.collection('courses').doc('course_by_invited_admin').set({
        id: 'course_by_invited_admin',
        title: 'Invited Admin Course',
        price: 1000,
      });

      const courseSnap = await invitedDb.collection('courses').doc('course_by_invited_admin').get();
      assert.strictEqual(courseSnap.exists, true);
    });

    it('denies uninvited student from self-claiming /admins/{uid}', async () => {
      const attackerCtx = testEnv.authenticatedContext('attacker_uid', {
        email_verified: true,
        email: 'attacker@nexora.com',
      });
      const attackerDb = attackerCtx.firestore();

      await assert.rejects(async () => {
        await attackerDb.collection('admins').doc('attacker_uid').set({
          id: 'attacker_uid',
          uid: 'attacker_uid',
          email: 'attacker@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
          inviteDocId: 'non_existent_invite',
        });
      });
    });
  });

  // 5. QUIZ ATTEMPTS & SCORE FORGERY PREVENTION
  describe('Quiz Security & Attempt Protection', () => {
    it('denies student from forging quiz score field in quiz attempt', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await assert.rejects(async () => {
        await studentDb.collection('quizAttempts').doc('attempt_forged').set({
          id: 'attempt_forged',
          attemptId: 'attempt_forged',
          studentId: 'student_123',
          courseId: 'c1',
          subjectId: 's1',
          questionIds: ['q1'],
          selectedAnswers: { q1: 1 },
          questions: [{ id: 'q1', question: 'Test?', options: ['A', 'B'], correctAnswer: 0 }],
          answeredCount: 1,
          skippedCount: 0,
          startedAt: new Date().toISOString(),
          submittedAt: new Date().toISOString(),
          timeLimitSeconds: 300,
          timeTakenSeconds: 60,
          status: 'completed',
          score: 100, // Forged score must be rejected
        });
      });
    });

    it('allows student to submit a valid quiz attempt with proper structure', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await studentDb.collection('quizAttempts').doc('attempt_valid').set({
        id: 'attempt_valid',
        attemptId: 'attempt_valid',
        studentId: 'student_123',
        courseId: 'c1',
        subjectId: 's1',
        questionIds: ['q1'],
        selectedAnswers: { q1: 1 },
        questions: [{ id: 'q1', question: 'Test?', options: ['A', 'B'], correctAnswer: 0 }],
        answeredCount: 1,
        skippedCount: 0,
        startedAt: new Date().toISOString(),
        submittedAt: new Date().toISOString(),
        timeLimitSeconds: 300,
        timeTakenSeconds: 60,
        status: 'completed',
      });

      const snap = await studentDb.collection('quizAttempts').doc('attempt_valid').get();
      assert.strictEqual(snap.exists, true);
    });

    it('denies student from modifying or deleting a submitted quiz attempt', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('quizAttempts').doc('attempt_immutable').set({
          id: 'attempt_immutable',
          attemptId: 'attempt_immutable',
          studentId: 'student_123',
          courseId: 'c1',
          subjectId: 's1',
          status: 'completed',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('quizAttempts').doc('attempt_immutable').update({
          status: 'tampered',
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('quizAttempts').doc('attempt_immutable').delete();
      });
    });

    it('denies student from reading another student quiz attempt', async () => {
      const studentAContext = testEnv.authenticatedContext('student_A', {
        email_verified: true,
        email: 'studentA@nexora.com',
      });
      const studentADb = studentAContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('quizAttempts').doc('attempt_student_B').set({
          id: 'attempt_student_B',
          attemptId: 'attempt_student_B',
          studentId: 'student_B',
          studentEmail: 'studentB@nexora.com',
          courseId: 'c1',
          subjectId: 's1',
          status: 'completed',
        });
      });

      await assert.rejects(async () => {
        await studentADb.collection('quizAttempts').doc('attempt_student_B').get();
      });
    });
  });

  // 6. REFERRAL & WALLET SECURITY
  describe('Referral System & Wallet Transaction Security', () => {
    it('allows student to claim their own referral code', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await studentDb.collection('referralCodes').doc('NX12345').set({
        code: 'NX12345',
        uid: 'student_123',
        name: 'Student Name',
        accountNumber: 'NX-999',
      });

      const snap = await studentDb.collection('referralCodes').doc('NX12345').get();
      assert.strictEqual(snap.exists, true);
      assert.strictEqual(snap.data()?.uid, 'student_123');
    });

    it('denies student from claiming a referral code with another user UID', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await assert.rejects(async () => {
        await studentDb.collection('referralCodes').doc('NX54321').set({
          code: 'NX54321',
          uid: 'victim_user', // Spoofed UID
          name: 'Student Name',
        });
      });
    });

    it('denies student from updating another user referral code', async () => {
      const attackerContext = testEnv.authenticatedContext('attacker_uid', {
        email_verified: true,
        email: 'attacker@nexora.com',
      });
      const attackerDb = attackerContext.firestore();

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('referralCodes').doc('NX11111').set({
          code: 'NX11111',
          uid: 'legit_user',
          name: 'Legit User',
          accountNumber: 'NX-001',
        });
      });

      await assert.rejects(async () => {
        await attackerDb.collection('referralCodes').doc('NX11111').update({
          accountNumber: 'HACKED-ACC',
        });
      });
    });

    it('denies students from directly creating or updating wallet transactions', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      // Student attempting to inject credit
      await assert.rejects(async () => {
        await studentDb.collection('walletTransactions').doc('fake_tx').set({
          id: 'fake_tx',
          userId: 'student_123',
          type: 'credit',
          amount: 50000,
          status: 'completed',
        });
      });
    });

    it('allows student to submit valid pending withdrawal request and denies status manipulation', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      // Valid pending withdrawal
      await studentDb.collection('withdrawals').doc('wdr_1').set({
        id: 'wdr_1',
        withdrawalId: 'wdr_1',
        userId: 'student_123',
        userName: 'Student Name',
        amount: 500,
        bkashNumber: '01712345678',
        status: 'pending',
      });

      const snap = await studentDb.collection('withdrawals').doc('wdr_1').get();
      assert.strictEqual(snap.exists, true);

      // Attempt to self-approve must fail
      await assert.rejects(async () => {
        await studentDb.collection('withdrawals').doc('wdr_1').update({
          status: 'paid',
        });
      });
    });
  });

  // 7. PER-USER NOTIFICATION READ STATES
  describe('Per-User Notification Read States Security', () => {
    it('allows student to persist read notificationState with serverTimestamp or ISO string', async () => {
      const { serverTimestamp } = await import('firebase/firestore');
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await studentDb.collection('users').doc('student_123').collection('notificationStates').doc('notif_cls_1').set({
        id: 'notif_cls_1',
        notificationId: 'notif_cls_1',
        isRead: true,
        readAt: serverTimestamp(),
      });

      await studentDb.collection('users').doc('student_123').collection('notificationStates').doc('notif_cls_2').set({
        isRead: true,
        readAt: new Date().toISOString(),
      });

      const snap1 = await studentDb.collection('users').doc('student_123').collection('notificationStates').doc('notif_cls_1').get();
      const snap2 = await studentDb.collection('users').doc('student_123').collection('notificationStates').doc('notif_cls_2').get();
      assert.strictEqual(snap1.exists, true);
      assert.strictEqual(snap1.data()?.isRead, true);
      assert.strictEqual(snap2.exists, true);
    });

    it('denies ghost fields and cross-user notificationState tampering', async () => {
      const studentContext = testEnv.authenticatedContext('student_123', {
        email_verified: true,
        email: 'student@nexora.com',
      });
      const studentDb = studentContext.firestore();

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('student_123').collection('notificationStates').doc('notif_cls_3').set({
          isRead: true,
          readAt: new Date().toISOString(),
          forgedField: true,
        });
      });

      await assert.rejects(async () => {
        await studentDb.collection('users').doc('other_student').collection('notificationStates').doc('notif_cls_1').set({
          isRead: true,
          readAt: new Date().toISOString(),
        });
      });
    });
  });

  // 8. AI CONFIGURATION & MONOTONIC DAILY USAGE LIMITS
  describe('Nexora AI Configuration & Daily Usage Security', () => {
    it('allows super admin to save valid ai_config/global and denies students or unsupported models', async () => {
      const superAdminDb = testEnv
        .authenticatedContext('super_admin_uid', {
          email_verified: true,
          email: 'raufurrahimssc2027@gmail.com',
        })
        .firestore();

      const studentDb = testEnv
        .authenticatedContext('student_123', {
          email_verified: true,
          email: 'student@nexora.com',
        })
        .firestore();

      await superAdminDb.collection('ai_config').doc('global').set({
        enabled: true,
        model: 'gemini-4-hydrogen',
        dailyLimit: 30,
        updatedAt: new Date().toISOString(),
        updatedBy: 'raufurrahimssc2027@gmail.com',
      });

      // Student can read ai_config/global
      const readSnap = await studentDb.collection('ai_config').doc('global').get();
      assert.strictEqual(readSnap.exists, true);
      assert.strictEqual(readSnap.data()?.dailyLimit, 30);

      // Student cannot modify ai_config/global
      await assert.rejects(async () => {
        await studentDb.collection('ai_config').doc('global').set({
          enabled: true,
          model: 'gemini-4-hydrogen',
          dailyLimit: 999,
          updatedAt: new Date().toISOString(),
          updatedBy: 'student@nexora.com',
        });
      });

      // Admin cannot save an unsupported or paid model into ai_config/global
      await assert.rejects(async () => {
        await superAdminDb.collection('ai_config').doc('global').set({
          enabled: true,
          model: 'gemini-4-carbon',
          dailyLimit: 30,
          updatedAt: new Date().toISOString(),
          updatedBy: 'raufurrahimssc2027@gmail.com',
        });
      });
    });

    it('enforces monotonic per-student aiUsage increments and blocks resets or cross-user tampering', async () => {
      const studentDb = testEnv
        .authenticatedContext('student_123', {
          email_verified: true,
          email: 'student@nexora.com',
        })
        .firestore();

      const docRef = studentDb.collection('aiUsage').doc('student_123_2026-11-29');

      // Initial read when absent must succeed
      const initialSnap = await docRef.get();
      assert.strictEqual(initialSnap.exists, false);

      // Must start at count 1
      await docRef.set({
        userId: 'student_123',
        studentUid: 'student_123',
        studentEmail: 'student@nexora.com',
        date: '2026-11-29',
        usageDate: '2026-11-29',
        count: 1,
        questionCount: 1,
        lastUsedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      // Incrementing by 1 succeeds
      await docRef.set({
        userId: 'student_123',
        studentUid: 'student_123',
        studentEmail: 'student@nexora.com',
        date: '2026-11-29',
        usageDate: '2026-11-29',
        count: 2,
        questionCount: 2,
        lastUsedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      // Resetting back to 0 or 1 must fail
      await assert.rejects(async () => {
        await docRef.set({
          userId: 'student_123',
          studentUid: 'student_123',
          studentEmail: 'student@nexora.com',
          date: '2026-11-29',
          usageDate: '2026-11-29',
          count: 0,
          questionCount: 0,
          lastUsedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      });

      // Deleting own aiUsage record must fail
      await assert.rejects(async () => {
        await docRef.delete();
      });
    });
  });

  describe('AI MCQ Generation Jobs Admin-Only Access Control', () => {
    const validJob = {
      id: 'job_ai_test_1',
      jobId: 'job_ai_test_1',
      sourceUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view',
      sourceType: 'google_drive_pdf',
      sourceFileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
      sourceFileName: 'Physics_Chapter_1.pdf',
      globalSubjectId: 'sub_g_physics',
      globalChapterId: 'chap_g_sub_g_physics_vector',
      targetCount: 100,
      status: 'pending',
      generatedCount: 0,
      savedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'raufurrahimssc2027@gmail.com',
    };

    it('denies unauthenticated users and students from reading or writing aiMcqGenerationJobs', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().collection('aiMcqGenerationJobs').doc('job_ai_test_1').set(validJob);
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assert.rejects(async () => {
        await unauthDb.collection('aiMcqGenerationJobs').doc('job_ai_test_1').get();
      });
      await assert.rejects(async () => {
        await unauthDb.collection('aiMcqGenerationJobs').doc('job_ai_test_2').set({
          ...validJob,
          id: 'job_ai_test_2',
          jobId: 'job_ai_test_2',
        });
      });

      const studentDb = testEnv
        .authenticatedContext('student_123', {
          email_verified: true,
          email: 'student@nexora.com',
        })
        .firestore();

      await assert.rejects(async () => {
        await studentDb.collection('aiMcqGenerationJobs').doc('job_ai_test_1').get();
      });
      await assert.rejects(async () => {
        await studentDb.collection('aiMcqGenerationJobs').doc('job_ai_test_2').set({
          ...validJob,
          id: 'job_ai_test_2',
          jobId: 'job_ai_test_2',
        });
      });
    });

    it('allows verified admin to create, read, and update valid aiMcqGenerationJobs and rejects invalid targetCount', async () => {
      const adminDb = testEnv
        .authenticatedContext('super_admin_uid', {
          email_verified: true,
          email: 'raufurrahimssc2027@gmail.com',
        })
        .firestore();

      const jobRef = adminDb.collection('aiMcqGenerationJobs').doc('job_ai_test_1');
      await jobRef.set(validJob);

      const snap = await jobRef.get();
      assert.strictEqual(snap.exists, true);
      assert.strictEqual(snap.data()?.status, 'pending');

      await jobRef.update({
        status: 'completed',
        generatedCount: 100,
        savedCount: 95,
        duplicateCount: 5,
        updatedAt: new Date().toISOString(),
      });

      // Automatic chapter-gap targetCount between 1 and 99 should be accepted
      await adminDb.collection('aiMcqGenerationJobs').doc('job_ai_auto_gap').set({
        ...validJob,
        id: 'job_ai_auto_gap',
        jobId: 'job_ai_auto_gap',
        targetCount: 25,
        triggerMode: 'auto_lecture',
        courseId: 'course_hsc_1',
        lectureId: 'lec_1',
      });

      // Out-of-bounds targetCount (>100 or <=0) must be rejected
      await assert.rejects(async () => {
        await adminDb.collection('aiMcqGenerationJobs').doc('job_ai_bad_count').set({
          ...validJob,
          id: 'job_ai_bad_count',
          jobId: 'job_ai_bad_count',
          targetCount: 150,
        });
      });

      // chapterMcqTargets & mcqAutoBackfillState allow verified admins and block students
      await adminDb.collection('chapterMcqTargets').doc('chap_g_sub_g_physics_vector').set({
        id: 'chap_g_sub_g_physics_vector',
        globalSubjectId: 'sub_g_physics',
        globalChapterId: 'chap_g_sub_g_physics_vector',
        targetCount: 100,
        totalUniqueCount: 65,
        remainingCount: 35,
        status: 'PROCESSING',
        lastUpdatedAt: new Date().toISOString(),
      });

      await assert.rejects(async () => {
        const studentDb = testEnv
          .authenticatedContext('student_123', {
            email_verified: true,
            email: 'student@nexora.com',
          })
          .firestore();
        await studentDb.collection('chapterMcqTargets').doc('chap_g_sub_g_physics_vector').get();
      });

      await assert.rejects(async () => {
        const studentDb = testEnv
          .authenticatedContext('student_123', {
            email_verified: true,
            email: 'student@nexora.com',
          })
          .firestore();
        await studentDb.collection('mcqAutoBackfillState').doc('global').get();
      });
    });
  });

  // 9. COMBO COURSES & ANTI-BYPASS ENROLLMENT SECURITY
  describe('Combo Courses & Enrollments Security', () => {
    const validPaidCombo = {
      id: 'combo_ssc_2027',
      name: 'SSC 2027 Mega Combo',
      description: 'Physics + Chemistry bundle',
      thumbnailUrl: 'https://example.com/combo.jpg',
      courseIds: ['course_phy', 'course_chem'],
      originalTotalPrice: 2500,
      sellingPrice: 1499,
      discountAmount: 1001,
      discountPercentage: 40,
      isActive: true,
      isFeatured: true,
      displayOrder: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'raufurrahimssc2027@gmail.com',
    };

    const validFreeCombo = {
      ...validPaidCombo,
      id: 'combo_free_starter',
      name: 'Free Starter Combo',
      sellingPrice: 0,
      discountAmount: 2500,
      discountPercentage: 100,
    };

    it('allows admins to manage comboCourses, allows students to read only active combos, and blocks student writes', async () => {
      const adminDb = testEnv
        .authenticatedContext('super_admin_uid', {
          email_verified: true,
          email: 'raufurrahimssc2027@gmail.com',
        })
        .firestore();

      const studentDb = testEnv
        .authenticatedContext('student_123', {
          email_verified: true,
          email: 'student@nexora.com',
        })
        .firestore();

      await adminDb.collection('comboCourses').doc('combo_ssc_2027').set(validPaidCombo);
      await adminDb.collection('comboCourses').doc('combo_draft_hidden').set({
        ...validPaidCombo,
        id: 'combo_draft_hidden',
        isActive: false,
      });

      const activeSnap = await studentDb.collection('comboCourses').doc('combo_ssc_2027').get();
      assert.strictEqual(activeSnap.exists, true);

      // Student cannot read inactive combo draft
      await assert.rejects(async () => {
        await studentDb.collection('comboCourses').doc('combo_draft_hidden').get();
      });

      // Student cannot create or modify comboCourses
      await assert.rejects(async () => {
        await studentDb.collection('comboCourses').doc('combo_hacked').set({
          ...validFreeCombo,
          id: 'combo_hacked',
        });
      });
    });

    it('blocks student self-grant on paid combos while allowing verified free active combo claims', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().collection('comboCourses').doc('combo_ssc_2027').set(validPaidCombo);
        await ctx.firestore().collection('comboCourses').doc('combo_free_starter').set(validFreeCombo);
      });

      const studentDb = testEnv
        .authenticatedContext('student_123', {
          email_verified: true,
          email: 'student@nexora.com',
        })
        .firestore();

      // Paid combo self-enrollment in comboEnrollments MUST fail
      await assert.rejects(async () => {
        await studentDb.collection('comboEnrollments').doc('combo_enroll_student_123_combo_ssc_2027').set({
          id: 'combo_enroll_student_123_combo_ssc_2027',
          studentUid: 'student_123',
          comboId: 'combo_ssc_2027',
          comboName: 'SSC 2027 Mega Combo',
          purchasedCourseIds: ['course_phy', 'course_chem'],
          originalTotalPrice: 2500,
          purchasePrice: 0, // forged price on a paid combo
          purchaseStatus: 'active',
          enrolledAt: new Date().toISOString(),
        });
      });

      // Paid combo self-grant in courseAccess MUST fail
      await assert.rejects(async () => {
        await studentDb.collection('courseAccess').doc('access_student_123_course_phy').set({
          id: 'access_student_123_course_phy',
          studentUid: 'student_123',
          courseId: 'course_phy',
          status: 'active',
          comboId: 'combo_ssc_2027',
          amountPaid: 0,
        });
      });

      // Unrelated course not in free combo MUST fail
      await assert.rejects(async () => {
        await studentDb.collection('courseAccess').doc('access_student_123_course_unrelated').set({
          id: 'access_student_123_course_unrelated',
          studentUid: 'student_123',
          courseId: 'course_unrelated',
          status: 'active',
          comboId: 'combo_free_starter',
          amountPaid: 0,
        });
      });

      // Valid free active combo claim succeeds
      await studentDb.collection('comboEnrollments').doc('combo_enroll_student_123_combo_free_starter').set({
        id: 'combo_enroll_student_123_combo_free_starter',
        studentUid: 'student_123',
        comboId: 'combo_free_starter',
        comboName: 'Free Starter Combo',
        purchasedCourseIds: ['course_phy', 'course_chem'],
        originalTotalPrice: 2500,
        purchasePrice: 0,
        purchaseStatus: 'active',
        enrolledAt: new Date().toISOString(),
      });

      await studentDb.collection('courseAccess').doc('access_student_123_course_phy').set({
        id: 'access_student_123_course_phy',
        studentUid: 'student_123',
        courseId: 'course_phy',
        status: 'active',
        comboId: 'combo_free_starter',
        amountPaid: 0,
      });

      const snap = await studentDb.collection('courseAccess').doc('access_student_123_course_phy').get();
      assert.strictEqual(snap.exists, true);
    });
  });

  // 10. STRICT ADMIN VERIFICATION & CENTRAL CHAPTER LIBRARY ACCESS CONTROL
  describe('Strict Admin Verification & Central Library Security', () => {
    const nowIso = '2026-12-18T00:00:00.000Z';
    const validLibrary = {
      id: 'clib_cat_ssc_27',
      categoryId: 'ssc_27',
      divisionId: null,
      categoryName: 'SSC 27',
      divisionName: null,
      version: 1,
      active: true,
      importStatus: 'completed',
      activeImportId: null,
      subjectCount: 1,
      chapterCount: 0,
      lectureCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      updatedBy: 'raufurrahimssc2027@gmail.com',
    };

    it('denies unverified email spoofing of super admin, inactive admins, and students with /users docs', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().collection('users').doc('student_with_doc').set({
          uid: 'student_with_doc',
          email: 'student@nexora.com',
          role: 'student',
        });
        await ctx.firestore().collection('admins').doc('inactive_admin').set({
          uid: 'inactive_admin',
          email: 'inactive@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: false,
        });
      });

      const spoofedSuperDb = testEnv
        .authenticatedContext('spoof_uid', {
          email: 'raufurrahimssc2027@gmail.com',
          email_verified: false,
        })
        .firestore();
      const spoofedOwnerDb = testEnv
        .authenticatedContext('spoof_owner_uid', {
          email: 'eduvexeducation01@gmail.com',
          email_verified: false,
        })
        .firestore();
      const studentDb = testEnv
        .authenticatedContext('student_with_doc', {
          email: 'student@nexora.com',
          email_verified: true,
        })
        .firestore();
      const inactiveAdminDb = testEnv
        .authenticatedContext('inactive_admin', {
          email: 'inactive@nexora.com',
          email_verified: true,
        })
        .firestore();

      for (const db of [spoofedSuperDb, spoofedOwnerDb, studentDb, inactiveAdminDb]) {
        await assert.rejects(async () => {
          await db.collection('courses').doc('blocked_course').set({ id: 'blocked_course', title: 'No' });
        });
        await assert.rejects(async () => {
          await db.collection('categoryLibraries').doc('clib_cat_ssc_27').set(validLibrary);
        });
      }
    });

    it('enforces admin-only central library writes, active-only student reads, and active uploader reads', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().collection('admins').doc('delegated_uid').set({
          uid: 'delegated_uid',
          email: 'delegated@nexora.com',
          role: 'admin',
          grantedBy: 'raufurrahimssc2027@gmail.com',
          active: true,
        });
        await ctx.firestore().collection('uploaders').doc('uploader_active').set({
          uid: 'uploader_active',
          role: 'uploader',
          active: true,
        });
        await ctx.firestore().collection('uploaders').doc('uploader_inactive').set({
          uid: 'uploader_inactive',
          role: 'uploader',
          active: false,
        });
        await ctx.firestore().collection('categoryLibraries').doc('clib_cat_draft').set({
          ...validLibrary,
          id: 'clib_cat_draft',
          active: false,
          importStatus: 'importing',
        });
        await ctx.firestore().collection('libraryImportHistory').doc('imp_1').set({
          id: 'imp_1',
          libraryId: 'clib_cat_ssc_27',
          categoryId: 'ssc_27',
          categoryName: 'SSC 27',
          filename: 'ssc.json',
          sourceFormat: 'canonical',
          mode: 'merge',
          status: 'completed',
          counts: { totalSubjects: 1 },
          importedBy: 'delegated@nexora.com',
          importedByUid: 'delegated_uid',
          createdAt: nowIso,
        });
      });

      const delegatedDb = testEnv
        .authenticatedContext('delegated_uid', { email: 'delegated@nexora.com', email_verified: true })
        .firestore();
      const uploaderDb = testEnv
        .authenticatedContext('uploader_active', { email: 'up@nexora.com', email_verified: true })
        .firestore();
      const inactiveUploaderDb = testEnv
        .authenticatedContext('uploader_inactive', { email: 'up2@nexora.com', email_verified: true })
        .firestore();
      const studentDb = testEnv
        .authenticatedContext('student_123', { email: 'student@nexora.com', email_verified: true })
        .firestore();

      // Delegated admin can create and update valid library metadata
      await delegatedDb.collection('categoryLibraries').doc('clib_cat_ssc_27').set(validLibrary);

      // Ghost field must be rejected even for admin
      await assert.rejects(async () => {
        await delegatedDb.collection('categoryLibraries').doc('clib_cat_ghost').set({
          ...validLibrary,
          id: 'clib_cat_ghost',
          ghost: true,
        });
      });

      // Student can read active library and check missing library, but not draft or import history
      assert.strictEqual((await studentDb.collection('categoryLibraries').doc('clib_cat_ssc_27').get()).exists, true);
      assert.strictEqual((await studentDb.collection('categoryLibraries').doc('clib_cat_missing').get()).exists, false);
      await assert.rejects(async () => {
        await studentDb.collection('categoryLibraries').doc('clib_cat_draft').get();
      });
      await assert.rejects(async () => {
        await studentDb.collection('libraryImportHistory').doc('imp_1').get();
      });

      // Active uploader can read draft library for picker workflows, cannot write library or read history
      assert.strictEqual((await uploaderDb.collection('categoryLibraries').doc('clib_cat_draft').get()).exists, true);
      await assert.rejects(async () => {
        await uploaderDb.collection('categoryLibraries').doc('clib_cat_draft').set({ ...validLibrary, id: 'clib_cat_draft' });
      });
      await assert.rejects(async () => {
        await uploaderDb.collection('libraryImportHistory').doc('imp_1').get();
      });

      // Inactive uploader cannot read draft library or create contentAuditLogs
      await assert.rejects(async () => {
        await inactiveUploaderDb.collection('categoryLibraries').doc('clib_cat_draft').get();
      });
      await assert.rejects(async () => {
        await inactiveUploaderDb.collection('contentAuditLogs').doc('log_1').set({ action: 'test' });
      });

      // Import history remains immutable on delete
      await assert.rejects(async () => {
        await delegatedDb.collection('libraryImportHistory').doc('imp_1').delete();
      });
    });

    it('secures settings/appUpdate for lightweight student get and strict admin-only validated writes', async () => {
      const validUpdateDoc = {
        versionCode: 12,
        versionName: '1.0.12',
        packageName: 'com.nexora.education',
        apkUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
        updateTitle: 'New Update Available',
        updateMessage: 'Nexora-এর নতুন ভার্সন এসেছে। নতুন ফিচার ও উন্নত অভিজ্ঞতা পেতে এখনই আপডেট করুন।',
        changelog: 'Performance improvements and bug fixes.',
        enabled: true,
        isPublished: true,
        status: 'active',
        updatedAt: nowIso,
        updatedBy: 'raufurrahimssc2027@gmail.com',
        publishedAt: nowIso,
        publishedBy: 'raufurrahimssc2027@gmail.com',
      };

      const adminDb = testEnv
        .authenticatedContext('super_admin_uid', {
          email: 'raufurrahimssc2027@gmail.com',
          email_verified: true,
        })
        .firestore();
      const studentDb = testEnv
        .authenticatedContext('student_123', {
          email: 'student@nexora.com',
          email_verified: true,
        })
        .firestore();
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      // Verified admin can publish valid update metadata
      await adminDb.collection('settings').doc('appUpdate').set(validUpdateDoc);

      // Single-doc get is allowed for students/app startup check
      const studentSnap = await studentDb.collection('settings').doc('appUpdate').get();
      assert.strictEqual(studentSnap.exists, true);
      assert.strictEqual(studentSnap.data()?.versionCode, 12);

      // Collection list on settings remains forbidden to non-admins
      await assert.rejects(async () => {
        await unauthDb.collection('settings').get();
      });
      await assert.rejects(async () => {
        await studentDb.collection('settings').get();
      });

      // Students cannot write or tamper with appUpdate
      await assert.rejects(async () => {
        await studentDb.collection('settings').doc('appUpdate').set(validUpdateDoc);
      });

      // Admin cannot write mismatched packageName, non-HTTPS URL when enabled, or arbitrary binary payload
      await assert.rejects(async () => {
        await adminDb.collection('settings').doc('appUpdate').set({
          ...validUpdateDoc,
          packageName: 'com.fake.app',
        });
      });
      await assert.rejects(async () => {
        await adminDb.collection('settings').doc('appUpdate').set({
          ...validUpdateDoc,
          apkUrl: 'http://insecure.example.com/app.apk',
        });
      });
      await assert.rejects(async () => {
        await adminDb.collection('settings').doc('appUpdate').set({
          ...validUpdateDoc,
          apkBinary: 'disallowed',
        });
      });
    });
  });
});


