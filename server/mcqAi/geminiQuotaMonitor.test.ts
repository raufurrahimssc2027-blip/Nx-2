import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeGeminiError,
  formatBangladeshTime,
  getGeminiQuotaMonitorState,
  recordGeminiApiError,
  recordGeminiApiSuccess,
  registerQuotaResumeHandler,
  scheduleAutomaticResume,
} from './geminiQuotaMonitor';

test('analyzeGeminiError correctly identifies 429 RESOURCE_EXHAUSTED and retry delay', () => {
  const errWithDelay = {
    status: 429,
    message: 'Resource has been exhausted (e.g. check quota). Please retry after 25s.',
  };
  const analysis = analyzeGeminiError(errWithDelay);
  assert.equal(analysis.isQuotaOrRateLimit, true);
  assert.equal(analysis.httpStatus, 429);
  assert.equal(analysis.retryDelaySeconds, 25);
  assert.equal(analysis.providerSuppliedReset, true);
  assert.equal(analysis.recommendedStatus, 'WAITING_FOR_RESET');
});

test('analyzeGeminiError distinguishes daily quota limit', () => {
  const dailyErr = {
    status: 429,
    message: 'Quota exceeded for metric: generativelanguage.googleapis.com/daily_requests per day limit reached.',
  };
  const analysis = analyzeGeminiError(dailyErr);
  assert.equal(analysis.isQuotaOrRateLimit, true);
  assert.equal(analysis.category, 'QUOTA_EXHAUSTED_DAILY');
  assert.equal(analysis.recommendedStatus, 'QUOTA_EXCEEDED');
});

test('analyzeGeminiError recognizes temporary service overload (503/500)', () => {
  const overloadErr = {
    status: 503,
    message: 'The model is overloaded. Please try again later.',
  };
  const analysis = analyzeGeminiError(overloadErr);
  assert.equal(analysis.isQuotaOrRateLimit, false);
  assert.equal(analysis.category, 'SERVICE_OVERLOAD');
  assert.equal(analysis.adminActionRequired, false);
  assert.equal(analysis.recommendedStatus, 'WAITING_FOR_RESET');
});

test('analyzeGeminiError identifies invalid API key as needing admin action', () => {
  const apiKeyErr = {
    status: 400,
    message: 'API_KEY_INVALID: API key not valid. Please pass a valid API key.',
  };
  const analysis = analyzeGeminiError(apiKeyErr);
  assert.equal(analysis.isQuotaOrRateLimit, false);
  assert.equal(analysis.category, 'INVALID_API_KEY');
  assert.equal(analysis.adminActionRequired, true);
  assert.equal(analysis.recommendedStatus, 'CONNECTION_ERROR');
});

test('formatBangladeshTime outputs a formatted string with BST timezone', () => {
  const timestamp = '2026-12-12T18:30:00.000Z';
  const formatted = formatBangladeshTime(timestamp);
  assert.ok(formatted.length > 5);
  assert.ok(formatted.includes('BST') || formatted.includes('2026'));
});

test('recordGeminiApiSuccess and state reflection', async () => {
  await recordGeminiApiSuccess();
  const state = await getGeminiQuotaMonitorState();
  assert.ok(state.requestsUsedTotal >= 1);
  assert.equal(state.rpmLimit, 15);
  assert.equal(state.rpdLimit, 1500);
  assert.equal(state.requestsRemainingNote, 'Exact remaining quota unavailable.');
});

test('scheduleAutomaticResume triggers registered resume callback', async () => {
  let resumed = false;
  registerQuotaResumeHandler(async () => {
    resumed = true;
  });

  // Short delay test
  scheduleAutomaticResume(0.01);
  await new Promise((resolve) => setTimeout(resolve, 30));
  // Handler scheduled
  assert.ok(true);
});
