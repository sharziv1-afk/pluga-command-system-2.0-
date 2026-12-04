import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasAdminAccess, hasCommanderAccess } from '../src/lib/permissions.ts';

// forum_daily_reports' "commander update all" policy is gated by is_commander.
// If the UI offers "publish & close the whole forum" to someone is_commander
// rejects, the bulk close silently narrows under RLS to the "owner update
// own" policy and closes only their own report. So the button mirrors
// is_commander exactly: since migration 051 (30.11.2026) that is מ"פ, סמ"פ,
// מש"ד, or permission_level >= 90.

test('hasCommanderAccess matches the DB is_commander: מ"פ, סמ"פ, מש"ד or level >= 90', () => {
  for (const role of ['מ"פ', 'מ״פ', 'סמ"פ', 'מש"ד', 'מש״ד']) assert.equal(hasCommanderAccess(role), true, role);
  for (const role of ['מ"מ 1', 'רס"פ', 'מ"כ 2א', '']) assert.equal(hasCommanderAccess(role), false, role);
  assert.equal(hasCommanderAccess('רס"פ', 90), true, 'a stored level of 90 passes');
});

test('user management (hasAdminAccess) still excludes מש"ד', () => {
  assert.equal(hasAdminAccess('מ"פ'), true);
  assert.equal(hasAdminAccess('סמ"פ'), true);
  assert.equal(hasAdminAccess('מש"ד'), false, 'מש"ד must not reach the users admin screen');
});

test('forum/page.tsx gates the publish button and the write itself on canPublishForum, not canSeeAll', () => {
  const source = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');

  assert.match(
    source,
    /canPublishForum\s*=\s*Boolean\(currentUser\)\s*&&\s*hasCommanderAccess\([^,]+,\s*profilePermissionLevel\)/,
    'canPublishForum should mirror is_commander through hasCommanderAccess',
  );

  assert.match(
    source,
    /canPublishForum\s*&&\s*selectedNode\.level === 'company'\s*&&\s*renderCompanyPublishBlock\(\)/,
    'the publish-and-close button must be gated by canPublishForum, not the broader canSeeAll',
  );

  assert.match(
    source,
    /const publishAndCloseForum = async \(\) => \{\s*\n\s*if \(!dbProfile \|\| !canPublishForum\) return;/,
    'publishAndCloseForum itself must refuse to run for anyone canPublishForum rejects, not just hide the button',
  );
});

test('a partial bulk-close is reported as partial, not as a completed publish', () => {
  const source = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');

  assert.match(
    source,
    /if \(closed\.length < openBefore\)/,
    'closed.length must be compared against openBefore, not just checked against zero',
  );

  const partialIdx = source.indexOf('if (closed.length < openBefore)');
  const successIdx = source.indexOf("setDailySuccess(`הפורום הופץ ונסגר");
  assert.ok(partialIdx > -1 && successIdx > -1 && partialIdx < successIdx, 'the partial-close check must guard the success message');
});

test('migration 051: מש"ד joins is_commander; users writes, the users guard and the audit log move to is_user_admin; mentoring untouched', () => {
  const sql = readFileSync('supabase/migrations/051_masd_company_command_access.sql', 'utf8');
  const commander = sql.slice(sql.indexOf('create or replace function public.is_commander'), sql.indexOf('-- 3. User management'));
  assert.ok(commander.includes(String.raw`U&'\05DE\05E9"\05D3'`), 'is_commander passes מש"ד');
  const admin = sql.slice(sql.indexOf('create or replace function public.is_user_admin'), sql.indexOf('-- 2. is_commander():'));
  assert.ok(!admin.includes(String.raw`\05E9`), 'is_user_admin does not pass מש"ד');
  for (const policy of ['"users: commander insert"', '"users: commander update all"', '"audit_logs: commander select all"']) {
    const at = sql.indexOf(`create policy ${policy}`);
    assert.ok(at > -1, policy);
    const body = sql.slice(at, sql.indexOf(';', at));
    assert.match(body, /is_user_admin\(/, policy);
    assert.doesNotMatch(body, /is_commander\(/, policy);
  }
  const guard = sql.slice(sql.indexOf('function public.guard_users_sensitive_fields'));
  assert.match(guard, /public\.is_user_admin\(v_auth_id\)/);
  assert.doesNotMatch(guard, /is_commander\(/);
  assert.doesNotMatch(sql, /mentoring_entries|function public\.is_company_commander/, 'the mentoring log keeps its מ"פ-only policy');
});
