import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// מ״פ, 30.11.2026: a מ״מ can open a tracking week, as they can add an item
// (049): add one as themselves, edit only their own.

const sql = readFileSync('supabase/migrations/052_platoon_commanders_add_weeks.sql', 'utf8');
const page = readFileSync('src/app/(protected)/tracking/page.tsx', 'utf8');

test('a מ״מ may add a week only as themselves, and edit only the weeks they created', () => {
  for (const name of ['"tracking_weeks: platoon commander insert"', '"tracking_weeks: platoon commander update own"']) {
    const at = sql.indexOf(`create policy ${name}`);
    assert.ok(at > -1, name);
    const body = sql.slice(at, sql.indexOf(';', at));
    assert.match(body, /public\.is_platoon_commander\(\(select auth\.uid\(\)\)\)\s+and created_by = public\.current_app_user_id\(\)/, name);
  }
  assert.doesNotMatch(sql, /for delete|"tracking_weeks: commander/, 'no delete, and the commander policies stay as they are');
});

test('the page stamps a new week with its creator, so the policy can tell whose it is', () => {
  assert.match(page, /\.from\('tracking_weeks'\)\s*\.insert\(\{ \.\.\.fields, sort_order: nextSortOrder, created_by: currentUserId \}\)/);
  const handler = page.slice(page.indexOf('const handleSubmitWeek'), page.indexOf("const nextSortOrder = weeks.reduce"));
  assert.match(handler, /if \(!didRowsUpdate\(updatedRows\)\) \{\s*setErrorMessage\('לא ניתן לעדכן את השבוע — אין לך הרשאה לכך\.'\);/, 'editing someone else\'s week says so instead of looking saved');
});
