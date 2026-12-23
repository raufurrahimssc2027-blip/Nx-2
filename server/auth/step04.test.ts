import assert from 'node:assert/strict';
import test from 'node:test';
import { logContentAudit } from '../../src/lib/contentAuditService';
import { resolveCallerAuthContext } from './rolePermissions';

test('Step 04: Role model precedence, uploader record separation & audit logging verification', async () => {
  // 1. Verify admin precedence over uploader
  const mockStore = {
    async getAdminDoc() {
      return { uid: 'uid_admin', active: true, role: 'admin', grantedBy: 'raufurrahimssc2027@gmail.com' };
    },
    async getUploaderDoc() {
      return { uid: 'uid_admin', active: true, role: 'uploader', permissions: { canEditCourse: true } };
    },
  };

  const resolved = await resolveCallerAuthContext('tok-admin-uploader', {
    verifyIdToken: async () => ({ uid: 'uid_admin', email: 'admin@nexora.edu', email_verified: true }),
    roleStore: mockStore,
  });

  assert.equal(resolved.ok, true);
  if (resolved.ok) {
    // Admin must take precedence over Uploader
    assert.equal(resolved.context.role, 'admin');
    assert.equal(resolved.context.uploader, null);
  }

  // 2. Verify inactive uploader rejection
  const mockStoreInactive = {
    async getAdminDoc() {
      return null;
    },
    async getUploaderDoc() {
      return { uid: 'uid_inactive', active: false, role: 'uploader', permissions: {} };
    },
  };

  const resolvedInactive = await resolveCallerAuthContext('tok-inactive', {
    verifyIdToken: async () => ({ uid: 'uid_inactive', email: 'inactive@nexora.edu', email_verified: true }),
    roleStore: mockStoreInactive,
  });

  assert.equal(resolvedInactive.ok, true);
  if (resolvedInactive.ok) {
    // Inactive uploader falls back to student role and null uploader record
    assert.equal(resolvedInactive.context.role, 'student');
  }

  // 3. Verify content audit service validation
  const studentAuditRes = await logContentAudit({
    action: 'course_create',
    resourceType: 'course',
    resourceId: 'course_123',
    summary: 'Created test course',
    actorOverride: {
      uid: 'student_uid',
      email: 'student@nexora.edu',
      role: 'student',
    },
  });

  // Students cannot create audit logs
  assert.equal(studentAuditRes.success, false);
});
