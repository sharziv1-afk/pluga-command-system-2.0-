// 24.12.2026 site check: cards wider than the phone, tracking cells missing
// past 1,000 records, and a מחלקה 2 report that was saved but never submitted.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { API_PAGE_SIZE, fetchAllRows } from '../src/lib/fetchAllRows.ts';

const read = path => readFileSync(path, 'utf8');
const forum = read('src/app/(protected)/forum/page.tsx');

test('fetchAllRows reads past the API row cap, each page once', async () => {
  const all = Array.from({ length: 2350 }, (_, id) => ({ id }));
  const calls = [];
  const page = async (from, to) => { calls.push([from, to]); return { data: all.slice(from, to + 1), error: null }; };
  const { data, error } = await fetchAllRows(page);
  assert.equal(error, null);
  assert.deepEqual(data, all);
  assert.deepEqual(calls, [[0, 999], [1000, 1999], [2000, 2999], [3000, 3999]]);
  assert.equal(API_PAGE_SIZE, 1000);
});

test('fetchAllRows never passes off a partial read as complete', async () => {
  const failure = { message: 'boom' };
  const page = async from => (from === 0 ? { data: [1, 2], error: null } : { data: null, error: failure });
  assert.deepEqual(await fetchAllRows(page, 2), { data: null, error: failure });
  assert.deepEqual(await fetchAllRows(async () => ({ data: [], error: null })), { data: [], error: null });
});

test('the tracking page and the MCP tool read every tracking record', () => {
  for (const path of ['src/app/(protected)/tracking/page.tsx', 'src/lib/mcp/tools.ts']) {
    assert.match(read(path), /fetchAllRows\(\(from, to\) => (c\.)?supabase\s*\.from\('tracking_records'\)[\s\S]{0,320}?\.order\('id', \{ ascending: true \}\)\s*\.range\(from, to\)/, path);
  }
});

test('every responsive grid has a phone column that cannot outgrow the screen', () => {
  const files = readdirSync('src', { recursive: true }).map(String).filter(name => name.endsWith('.tsx'));
  assert.ok(files.length > 20);
  for (const name of files) {
    for (const [, classes] of read(`src/${name}`).matchAll(/"([^"\n]*\bgrid\b[^"\n]*)"/g)) {
      const list = classes.split(/\s+/);
      if (!list.includes('grid') || !list.some(item => /^(sm|md|lg|xl|2xl):grid-cols/.test(item))) continue;
      assert.ok(list.some(item => item.startsWith('grid-cols')), `${name}: "${classes}" needs grid-cols-1`);
    }
  }
});

test('forum: submitting is the main action, and a saved draft says it was not submitted', () => {
  assert.match(forum, /const savedNotSubmittedMessage = awaitsSubmit\s*\? '[^']*עוד לא הוגש/);
  assert.match(forum, /options\.submit \? 'הדיווח הוגש' : savedNotSubmittedMessage/);
  assert.match(forum, /selectedReport\.status === 'submitted' \? 'הדיווח נשמר' : savedNotSubmittedMessage/);
  assert.match(forum, /<span>הדוח הזה עוד לא הוגש\.<\/span>/);
});

test('forum: a tab left open overnight moves to the new forum day, never over unsaved text', () => {
  const effect = forum.slice(forum.indexOf('const onReturn = () => {'), forum.indexOf("document.addEventListener('visibilitychange', onReturn)"));
  assert.ok(effect.length > 0);
  assert.ok(effect.indexOf('isDraftDirty(') < effect.indexOf('transitionDailyDate(today)'));
  assert.match(effect, /if \(selectedDate !== lastForumDay\.current\)/, 'a date chosen on purpose stays');
});

test('on-device storage cannot hold a save forever', () => {
  const db = read('src/lib/offline/db.ts');
  assert.equal((db.match(/new Promise</g) ?? []).length, (db.match(/withDbTimeout\(new Promise</g) ?? []).length + 1, 'only the timer itself runs without a limit');
});

test('date and time fields stay inside the form on iPhone Safari', () => {
  const css = read('src/app/globals.css');
  assert.match(css, /input:is\(\[type='date'\], \[type='datetime-local'\], \[type='time'\]\) \{[^}]*appearance: none;[^}]*min-width: 0;[^}]*max-width: 100%;/);
});

test('login: the label inside a button keeps the button color', () => {
  assert.match(read('src/app/globals.css'), /\.auth-dark-card button span \{\s*color: inherit !important;/);
});

test('phone: the number cards share one row, and the week stacks instead of scrolling sideways', () => {
  const schedule = read('src/app/(protected)/schedule/page.tsx');
  assert.match(schedule, /grid grid-cols-4 gap-3 max-sm:gap-2 sm:grid-cols-2 xl:grid-cols-4/);
  assert.match(schedule, /grid grid-cols-1 gap-3 md:min-w-\[980px\] md:grid-cols-7/);
  assert.doesNotMatch(schedule, /(?<![\w:-])min-w-\[980px\]/);
  for (const path of ['src/app/(protected)/tasks/page.tsx', 'src/app/(protected)/tracking/page.tsx', 'src/components/mentoring/MentoringPanel.tsx']) {
    assert.match(read(path), /grid grid-cols-3 gap-[34] max-sm:gap-2/, path);
  }
  const activities = read('src/components/activities/ActivitiesBank.tsx');
  assert.match(activities, /grid grid-cols-4 gap-3 max-sm:gap-2 sm:grid-cols-2 lg:grid-cols-4/);
  assert.equal((activities.match(/<MetricCard\b[^]*?\/>/g) ?? []).filter(card => /\bcompact\b/.test(card)).length, 4);
});
