import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import {
  STREAK_QUOTA_COOLDOWN_MS,
  getStreakSchedulerQuotaStatus,
  isFirestoreQuotaError,
  resetStreakSchedulerStateForTests,
  runStreakReminderSweep,
} from './streakSchedulerService';

describe('StreakScheduler Quota Resilience & Caching', () => {
  beforeEach(() => {
    resetStreakSchedulerStateForTests();
  });

  it('detects Firestore RESOURCE_EXHAUSTED quota errors accurately', () => {
    assert.strictEqual(isFirestoreQuotaError({ code: 8, message: '8 RESOURCE_EXHAUSTED: Quota exceeded.' }), true);
    assert.strictEqual(isFirestoreQuotaError(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.')), true);
    assert.strictEqual(isFirestoreQuotaError({ code: 'RESOURCE_EXHAUSTED' }), true);
    assert.strictEqual(isFirestoreQuotaError(new Error('Permission denied')), false);
    assert.strictEqual(isFirestoreQuotaError(null), false);
  });

  it('activates cooldown on quota error without console.error and skips subsequent sweeps during cooldown', async () => {
    let usersQueryCalls = 0;
    const errorLogs: unknown[][] = [];
    const warnLogs: unknown[][] = [];
    const origError = console.error;
    const origWarn = console.warn;
    console.error = (...args: unknown[]) => errorLogs.push(args);
    console.warn = (...args: unknown[]) => warnLogs.push(args);

    try {
      const mockDb: any = {
        collection: () => ({
          where: () => ({
            limit: () => ({
              get: async () => {
                usersQueryCalls++;
                const err: any = new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.');
                err.code = 8;
                throw err;
              },
            }),
          }),
        }),
      };

      const t0 = 1_770_000_000_000;
      const res1 = await runStreakReminderSweep(undefined, { adminDb: mockDb, nowMs: t0 });
      assert.strictEqual(res1.quotaExceeded, true);
      assert.strictEqual(res1.skippedDueToCooldown, undefined);
      assert.strictEqual(usersQueryCalls, 1);
      assert.strictEqual(errorLogs.length, 0, 'Must not log console.error on quota exhaustion');
      assert.strictEqual(warnLogs.length, 1, 'Should emit single console.warn on cooldown activation');

      const status = getStreakSchedulerQuotaStatus(t0 + 1000);
      assert.strictEqual(status.inCooldown, true);

      // Second call 5 minutes later should short-circuit with 0 Firestore calls
      const res2 = await runStreakReminderSweep(undefined, {
        adminDb: mockDb,
        nowMs: t0 + 5 * 60 * 1000,
      });
      assert.strictEqual(res2.quotaExceeded, true);
      assert.strictEqual(res2.skippedDueToCooldown, true);
      assert.strictEqual(usersQueryCalls, 1);
      assert.strictEqual(warnLogs.length, 1, 'Must not spam warnings while in cooldown');

      // After cooldown expires, sweep attempts Firestore again
      const res3 = await runStreakReminderSweep(undefined, {
        adminDb: mockDb,
        nowMs: t0 + STREAK_QUOTA_COOLDOWN_MS + 1000,
      });
      assert.strictEqual(res3.quotaExceeded, true);
      assert.strictEqual(usersQueryCalls, 2);
      assert.strictEqual(errorLogs.length, 0);
    } finally {
      console.error = origError;
      console.warn = origWarn;
    }
  });

  it('batches document lookups with getAll and caches resolved students for the rest of the day', async () => {
    let getAllCalls = 0;

    const studentDocs = [
      {
        id: 'stu_completed',
        data: () => ({
          role: 'student',
          timezone: 'Asia/Dhaka',
          streakReminderTime: '00:00',
          dailyGoalHours: 0.5,
        }),
      },
      {
        id: 'stu_already_sent',
        data: () => ({
          role: 'student',
          timezone: 'Asia/Dhaka',
          streakReminderTime: '00:00',
        }),
      },
    ];

    const mockDb: any = {
      collection: (name: string) => {
        if (name === 'users') {
          return {
            where: () => ({
              limit: () => ({
                get: async () => ({ docs: studentDocs }),
              }),
            }),
          };
        }
        return {
          doc: (id: string) => ({ __col: name, id }),
        };
      },
      getAll: async (...refs: Array<{ __col: string; id: string }>) => {
        getAllCalls++;
        return refs.map((ref) => {
          if (ref.__col === 'streakNotificationLogs') {
            return {
              exists: ref.id.startsWith('stu_already_sent_'),
              data: () => ({ status: 'sent' }),
            };
          }
          if (ref.__col === 'userDailyActivity') {
            return {
              exists: ref.id.startsWith('stu_completed_'),
              data: () => ({ totalSeconds: 3600 }),
            };
          }
          return { exists: false, data: () => ({}) };
        });
      },
    };

    const nowMs = Date.now();
    const first = await runStreakReminderSweep(undefined, { adminDb: mockDb, nowMs });
    assert.strictEqual(first.evaluatedUsersCount, 2);
    assert.strictEqual(first.alreadySentTodayCount, 1);
    assert.strictEqual(first.alreadyCompletedCount, 1);
    assert.strictEqual(first.remindersSentCount, 0);
    assert.strictEqual(getAllCalls, 2); // 1 batch for logs + 1 batch for activity

    // Second sweep on same day uses in-memory daily cache -> 0 getAll calls
    const second = await runStreakReminderSweep(undefined, {
      adminDb: mockDb,
      nowMs: nowMs + 30 * 60 * 1000,
    });
    assert.strictEqual(second.alreadySentTodayCount, 1);
    assert.strictEqual(second.alreadyCompletedCount, 1);
    assert.strictEqual(getAllCalls, 2);
  });
});
