import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { FORUM_DAY_ROLLOVER_HOUR, currentForumDay } from '../src/lib/forum/forumDay.ts';
import {
  DRAFT_BACKUP_MAX_AGE_MS,
  clearDraftBackup,
  draftBackupKey,
  pruneDraftBackups,
  readDraftBackup,
  shouldRestoreDraftBackup,
  writeDraftBackup,
} from '../src/lib/forum/draftBackup.ts';

const forum = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
const between = (start, end) => forum.slice(forum.indexOf(start), forum.indexOf(end));

function memoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: index => [...map.keys()][index] ?? null,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    map,
  };
}

test('after midnight the forum opens on the night that is still being written', () => {
  assert.equal(FORUM_DAY_ROLLOVER_HOUR, 6);
  // December is UTC+2 in Jerusalem. 00:22 on 10.12 is still the forum of 9.12 (the רס״פ case).
  assert.equal(currentForumDay(new Date('2026-12-09T22:22:00Z')), '2026-12-09');
  assert.equal(currentForumDay(new Date('2026-12-10T03:59:00Z')), '2026-12-09'); // 05:59
  assert.equal(currentForumDay(new Date('2026-12-10T04:00:00Z')), '2026-12-10'); // 06:00
  assert.equal(currentForumDay(new Date('2026-12-10T21:30:00Z')), '2026-12-10'); // 23:30
  // Month and year boundaries.
  assert.equal(currentForumDay(new Date('2026-12-31T23:30:00Z')), '2026-12-31'); // 01:30 on 1.1
  assert.equal(currentForumDay(new Date('2027-03-01T00:30:00Z')), '2027-02-28');
  // Summer time (UTC+3): 02:00 on 15.7 is still 14.7.
  assert.equal(currentForumDay(new Date('2026-07-14T23:00:00Z')), '2026-07-14');
});

test('the forum page opens on, and returns to, the forum day', () => {
  assert.match(forum, /useState\(\(\) => currentForumDay\(\)\)/);
  assert.match(forum, /transitionDailyDate\(currentForumDay\(\)\)/);
  assert.doesNotMatch(forum, /useState\(\(\) => getJerusalemDateString\(\)\)/);
});

test('typed text is kept on the device and only comes back over the same server version', () => {
  const storage = memoryStorage();
  const fields = ['notes', 'personal_note'];
  const now = 1_000_000;
  writeDraftBackup(storage, 'scope-a', { notes: 'typed', personal_note: '' }, '2026-12-09T21:00:00Z', now);
  const backup = readDraftBackup(storage, 'scope-a', now + 1000);
  assert.deepEqual(backup.draft, { notes: 'typed', personal_note: '' });

  const server = { notes: 'saved', personal_note: '' };
  assert.equal(shouldRestoreDraftBackup(backup, '2026-12-09T21:00:00Z', server, fields), true);
  // Someone (or this user's own timed-out save) changed the report since: never restore over it.
  assert.equal(shouldRestoreDraftBackup(backup, '2026-12-09T21:05:00Z', server, fields), false);
  // Nothing new in the copy.
  assert.equal(shouldRestoreDraftBackup(backup, '2026-12-09T21:00:00Z', { notes: 'typed', personal_note: '' }, fields), false);
  assert.equal(shouldRestoreDraftBackup(null, null, server, fields), false);

  // A report that had no row yet: base null matches a still-missing row only.
  writeDraftBackup(storage, 'scope-b', { notes: 'first time', personal_note: '' }, null, now);
  const fresh = readDraftBackup(storage, 'scope-b', now);
  assert.equal(shouldRestoreDraftBackup(fresh, null, { notes: '', personal_note: '' }, fields), true);
  assert.equal(shouldRestoreDraftBackup(fresh, '2026-12-09T21:00:00Z', { notes: '', personal_note: '' }, fields), false);

  clearDraftBackup(storage, 'scope-a');
  assert.equal(readDraftBackup(storage, 'scope-a', now), null);
});

test('old or broken copies are dropped, and a full storage never breaks the form', () => {
  const storage = memoryStorage();
  const now = 10 * DRAFT_BACKUP_MAX_AGE_MS;
  writeDraftBackup(storage, 'old', { notes: 'x' }, null, now - DRAFT_BACKUP_MAX_AGE_MS - 1);
  writeDraftBackup(storage, 'new', { notes: 'y' }, null, now);
  storage.setItem(draftBackupKey('broken'), '{not json');
  storage.setItem('unrelated', 'keep');
  assert.equal(readDraftBackup(storage, 'old', now), null);
  pruneDraftBackups(storage, now);
  assert.deepEqual([...storage.map.keys()].sort(), [draftBackupKey('new'), 'unrelated'].sort());

  const full = { ...memoryStorage(), setItem() { throw new Error('QuotaExceededError'); } };
  assert.doesNotThrow(() => writeDraftBackup(full, 'scope', { notes: 'z' }, null));
});

test('the page writes, restores and clears the copy', () => {
  assert.match(forum, /writeDraftBackup\(window\.localStorage, scope,/);
  assert.match(forum, /clearDraftBackup\(window\.localStorage, scope\)/);
  assert.match(forum, /shouldRestoreDraftBackup\(backup, selectedReport\?\.updated_at \?\? null,/);
  assert.match(forum, /pruneDraftBackups\(window\.localStorage\)/);
  // Both wait for the day's reports, so a report still loading is not mistaken for a missing one.
  const effects = between('// Unsaved text kept on this device', '// Carry-over source read:');
  assert.equal((effects.match(/isDailyLoading \|\| loadedDailyScope\.current === null/g) ?? []).length, 2);
  // Text the user agreed to drop does not come back.
  assert.match(between('const requestDailyScopeTransition', 'const transitionDailyDate'), /clearDraftBackup\(window\.localStorage, currentDraftScope\)/);
});

test('an expired login is named as such instead of "check permissions"', () => {
  const failure = between('const saveFailureMessage', 'const actionFailureMessage');
  assert.match(failure, /supabase\.auth\.getSession\(\)/);
  assert.match(failure, /if \(!data\.session\) return 'החיבור שלך לאתר פג/);
  const save = between('const saveSelectedReport', 'const submitSelectedReport');
  assert.doesNotMatch(save, /בדוק הרשאות/);
});

test('saving into a report that already exists loads it instead of failing again and again', () => {
  const save = between('const saveSelectedReport', 'const submitSelectedReport');
  assert.match(save, /createError\?\.code === '23505'\) \{[\s\S]*?await loadDailyReports\(selectedDate\);[\s\S]*?לחץ שוב שמור/);
});

test('no forum action can leave the page stuck on a request that never answers', () => {
  for (const [start, end] of [
    ['const createOrOpenOwnReport', 'const saveSelectedReport'],
    ['const closeSelectedReport', 'const reopenSelectedReport'],
    ['const reopenSelectedReport', 'const returnSelectedReport'],
    ['const returnSelectedReport', 'const deleteSelectedReport'],
    ['const confirmDeleteSelectedReport', 'const updateDraft'],
    ['const publishAndCloseForum', 'const renderPostsTab'],
  ]) {
    const flow = between(start, end);
    assert.ok(flow.length > 0, start);
    assert.match(flow, /await withTimeout\(supabase/, start);
    assert.match(flow, /catch \(\w+\) \{[\s\S]*?setIsDailySaving\(false\);/, start);
  }
  const company = between('const persistCompanyReportContent', 'const applyCompanyAggregation');
  assert.match(company, /await withTimeout\(writeWithHierarchyResolution\(/);
  assert.match(company, /await withTimeout\(supabase/);
  assert.match(between('const loadDailyReports', 'const loadOwnerOptions'), /await withTimeout\(supabase/);
});

test('submitting an untouched copy of the previous report asks first (מחלקה 2)', () => {
  const submit = between('const submitSelectedReport', 'const carryForwardClosedReport');
  const guard = submit.slice(0, submit.indexOf('dailySaveInFlight.current = true'));
  assert.match(guard, /pendingCarryOver\s*&& !isDraftDirty\(/);
  assert.match(guard, /window\.confirm\(`הדוח זהה לגמרי לדוח של/);
  // 25.12.2026: cancelling said nothing, which looked like a dead button.
  assert.match(guard, /\) \{[\s\S]*?blockDailySave\('identical_cancelled', 'הדוח לא הוגש\.[\s\S]*?return;/);
});

test('a deleted report opens empty instead of refilled from the previous one', () => {
  const remove = between('const confirmDeleteSelectedReport', 'const updateDraft');
  assert.match(remove, /setDismissedCarryOverScopes\(current => new Set\(current\)\.add\(deletedScope\)\)/);
});
