import test from 'node:test';
import assert from 'node:assert';
import {
  buildCourseShareUrl,
  buildComboShareUrl,
  parseCourseOrComboDeepLink,
} from './courseShareLinks';

test('buildCourseShareUrl builds correct URL', () => {
  const url = buildCourseShareUrl('course_123', 'chap_456');
  assert.strictEqual(url.includes('course=course_123'), true);
  assert.strictEqual(url.includes('chapter=chap_456'), true);
});

test('buildComboShareUrl builds correct URL', () => {
  const url = buildComboShareUrl('combo_789');
  assert.strictEqual(url.includes('combo=combo_789'), true);
});

test('parseCourseOrComboDeepLink parses query params correctly', () => {
  const parsed = parseCourseOrComboDeepLink({ search: '?course=my_course_id&chapter=ch_1' });
  assert.deepStrictEqual(parsed, {
    kind: 'course',
    courseId: 'my_course_id',
    chapterId: 'ch_1',
  });
});

test('parseCourseOrComboDeepLink parses combo query params correctly', () => {
  const parsed = parseCourseOrComboDeepLink({ search: '?combo=my_combo_id' });
  assert.deepStrictEqual(parsed, {
    kind: 'combo',
    comboId: 'my_combo_id',
  });
});
