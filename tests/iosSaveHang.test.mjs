import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageLock } from '../src/lib/supabase/pageLock.ts';
import { withTimeout, SaveTimeoutError, SAVE_TIMEOUT_MESSAGE } from '../src/lib/withTimeout.ts';

// 06.12.2026, platoon 2 (iPhone, iOS 18.7): "שמור" stayed on "שומר..." and
// nothing reached the server — the auth lock (navigator.locks) was left held
// after the page went to the background, and every request waited on it.

test('pageLock runs callers one after another', async () => {
  const order = [];
  const slow = pageLock('a', -1, async () => { order.push('first start'); await new Promise(r => setTimeout(r, 30)); order.push('first end'); return 1; });
  const next = pageLock('a', -1, async () => { order.push('second'); return 2; });
  assert.deepEqual(await Promise.all([slow, next]), [1, 2]);
  assert.deepEqual(order, ['first start', 'first end', 'second']);
});

test('pageLock lets go of a holder that throws', async () => {
  await assert.rejects(pageLock('a', -1, async () => { throw new Error('boom'); }));
  assert.equal(await pageLock('a', -1, async () => 'after'), 'after');
});

test('withTimeout gives up on a save that never answers, and passes a quick one through', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 50), 'ok');
  await assert.rejects(withTimeout(new Promise(() => {}), 20), SaveTimeoutError);
  assert.match(SAVE_TIMEOUT_MESSAGE, /הטקסט שלך עדיין כאן/);
});

test('the browser client uses pageLock, and the forum save and submit cannot wait forever', () => {
  assert.match(readFileSync('src/lib/supabase/browser.ts', 'utf8'), /createBrowserClient\(supabaseUrl, supabaseAnonKey, \{ auth: \{ lock: pageLock \} \}\)/);
  const forum = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
  const save = forum.slice(forum.indexOf('const saveSelectedReport'), forum.indexOf('const submitSelectedReport'));
  const submit = forum.slice(forum.indexOf('const submitSelectedReport'), forum.indexOf('const carryForwardClosedReport'));
  assert.match(save, /await withTimeout\(supabase\s*\.from\('forum_daily_reports'\)\s*\.insert\(/, 'creating the day\'s report');
  assert.match(save, /writeResult = await withTimeout\(writeWithHierarchyResolution\(/, 'updating it');
  assert.match(submit, /await withTimeout\(writeWithHierarchyResolution\(/, 'submitting it');
  // The timeout message now comes from saveFailureMessage (13.12.2026), which
  // also tells an expired login apart from a real failure.
  const failure = forum.slice(forum.indexOf('const saveFailureMessage'), forum.indexOf('const actionFailureMessage'));
  assert.match(failure, /SaveTimeoutError\) \{\s*recordSaveBlocked\('timeout'\);\s*return SAVE_TIMEOUT_MESSAGE;/);
  assert.match(save, /await saveFailureMessage\(/);
  assert.match(submit, /await saveFailureMessage\(/);
});
