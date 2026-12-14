// מחלקה 2, 14.12.2026: on an iPhone "שמור" did nothing for 20 minutes — no
// save request left the phone while the rest of the page kept working. A save
// stopped by a check showed its reason only at the top of the page (a long
// scroll above the buttons), one check stopped without a word, and nothing
// recorded which check fired. These tests keep all three from coming back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const forum = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
const audit = readFileSync('src/lib/audit.ts', 'utf8');
const between = (start, end) => forum.slice(forum.indexOf(start), forum.indexOf(end));

test('save and submit run the same checks, and none of them stops silently', () => {
  const check = between('const checkDailySaveAllowed', 'const saveSelectedReport');
  assert.ok(check.length > 0);
  const stops = check.split('return false;').slice(0, -1);
  assert.equal(stops.length, 3, 'profile, save in flight, draft scope');
  for (const stop of stops) {
    const tail = stop.slice(stop.lastIndexOf('{'));
    assert.match(tail, /setDailyError\(|blockDailySave\(/, 'every stop says why');
  }
  assert.doesNotMatch(forum, /if \(!dbProfile \|\| dailySaveInFlight\.current\) return;/);

  const save = between('const saveSelectedReport', 'const submitSelectedReport');
  const submit = between('const submitSelectedReport', 'const carryForwardClosedReport');
  for (const flow of [save, submit]) {
    assert.match(flow.slice(0, 200), /if \(!checkDailySaveAllowed\(\)/);
  }
  assert.match(save, /blockDailySave\('no_owner_mapping'/);
});

test('a blocked save is recorded in the audit log with its reason', () => {
  assert.match(audit, /\| 'forum_daily_report_save_blocked'/);
  const block = between('const blockDailySave', 'const checkDailySaveAllowed');
  assert.match(block, /setDailyError\(message\)/);
  assert.match(block, /actionType: 'forum_daily_report_save_blocked'/);
  assert.match(block, /reason,/);
  assert.match(block, /hydrated_scope: hydratedDailyDraftScope\.current/);
  assert.match(block, /selected_scope: selectedDailyDraftScope/);
  const check = between('const checkDailySaveAllowed', 'const saveSelectedReport');
  assert.match(check, /blockDailySave\('save_in_flight'/);
  assert.match(check, /selectedNode \? 'scope_mismatch' : 'node_unavailable'/);
});

test('the outcome of שמור / הגש shows next to the buttons and scrolls into view', () => {
  const feedback = forum.indexOf('ref={reportActionFeedbackRef}');
  const actions = forum.indexOf('onClick={() => void submitSelectedReport()}');
  assert.ok(feedback > 0 && feedback < actions, 'the message sits right above the action buttons');
  assert.match(forum.slice(feedback, actions), /\{dailyError \?\? dailySuccess\}/);

  assert.match(between('const checkDailySaveAllowed', 'const saveSelectedReport'), /dailyFeedbackRequested\.current = true;/);
  const effect = between('// After שמור / הגש, bring the outcome', 'const handleCreatePost');
  assert.match(effect, /if \(!dailyFeedbackRequested\.current \|\| \(!dailyError && !dailySuccess\)\) return;/, 'never on page load');
  assert.match(effect, /reportActionFeedbackRef\.current\?\.scrollIntoView\(/);
  assert.match(effect, /\[dailyError, dailySuccess\]/);
});
