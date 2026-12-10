import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACTIVITY_FILE_ACCEPT,
  MAX_ACTIVITY_FILE_BYTES,
  MAX_SLIDES_BYTES,
  activityFilePath,
  activityFileProblem,
  activityFileType,
  fileSizeLabel,
  kindFromMime,
} from '../src/lib/activities/files.ts';

// מ״פ, 10.12.2026: the activities bank also holds PDF, Word and PowerPoint
// files that anyone signed in can download.

const sql = readFileSync('supabase/migrations/056_activity_files.sql', 'utf8');
const bank = readFileSync('src/components/activities/ActivitiesBank.tsx', 'utf8');
const limits = readFileSync('supabase/migrations/057_activity_file_size_limits.sql', 'utf8');
const MB = 1024 * 1024;

test('Office files are recognised by extension, whatever type the phone reports', () => {
  assert.equal(activityFileType('מערך חינוך.PDF').kind, 'pdf');
  assert.equal(activityFileType('שיעור.docx').mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(activityFileType('מצגת.pptx').kind, 'slides');
  assert.equal(activityFileType('ישן.ppt').mime, 'application/vnd.ms-powerpoint');
  assert.equal(activityFileType('טבלה.xlsx').kind, 'sheet');
  assert.equal(activityFileType('צילום.jpeg').mime, 'image/jpeg');
  assert.equal(activityFileType('script.exe'), null);
  assert.equal(activityFileType('no-extension'), null);
  assert.equal(kindFromMime('application/vnd.ms-powerpoint'), 'slides');
  for (const ext of ['.pdf', '.docx', '.pptx', '.xlsx']) assert.ok(ACTIVITY_FILE_ACCEPT.split(',').includes(ext), ext);
});

test('every type the page uploads is one the bucket accepts', () => {
  const allowed = [...sql.matchAll(/'((?:application|image)\/[^']+)'/g)].map(match => match[1]);
  for (const name of ['a.pdf', 'a.doc', 'a.docx', 'a.ppt', 'a.pptx', 'a.xls', 'a.xlsx', 'a.jpg', 'a.png']) {
    assert.ok(allowed.includes(activityFileType(name).mime), name);
  }
  assert.match(sql, /'activity-files', 'activity-files', false, 52428800,/, 'created private');
});

test('a picked file is refused with a reason: wrong type, empty, too heavy', () => {
  assert.equal(activityFileProblem({ name: 'מערך.pdf', size: 1000 }), null);
  assert.match(activityFileProblem({ name: 'a.zip', size: 1000 }), /PDF, Word, PowerPoint/);
  assert.match(activityFileProblem({ name: 'a.pdf', size: 0 }), /ריק/);
  assert.equal(activityFileProblem({ name: 'a.pdf', size: 20 * MB }), null, 'exactly 20 MB goes in');
  assert.match(activityFileProblem({ name: 'a.pdf', size: 20 * MB + 1 }), /כבד מדי .*מותר עד 20MB/);
  assert.match(activityFileProblem({ name: 'a.docx', size: 25 * MB }), /שמור אותו כ־PDF/);
});

test('a deck over 10 MB is sent back with "save it as PDF" (מ״פ, 10.12.2026)', () => {
  assert.equal(MAX_ACTIVITY_FILE_BYTES, 20 * MB);
  assert.equal(MAX_SLIDES_BYTES, 10 * MB);
  assert.equal(activityFileProblem({ name: 'מצגת.pptx', size: 10 * MB }), null);
  const heavy = activityFileProblem({ name: 'מצגת.pptx', size: 14 * MB });
  assert.match(heavy, /^המצגת "מצגת\.pptx" כבדה מדי \(14 MB, מותר עד 10MB\)/);
  assert.match(heavy, /שמור אותה כ־PDF והעלה את ה־PDF/);
  assert.match(heavy, /קובץ ← שמירה בשם ← PDF/);
  assert.match(activityFileProblem({ name: 'ישן.ppt', size: 11 * MB }), /המצגת/);
  // The database holds the same lines for anything that skips the page.
  assert.match(limits, /set file_size_limit = 20971520\s+where id = 'activity-files'/);
  assert.match(limits, /check \(size_bytes between 1 and 20971520\)/);
  assert.match(limits, /'application\/vnd\.ms-powerpoint',\s+'application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation'\s+\)\s+or size_bytes <= 10485760/);
  // The reason shows under the picker, not at the top of a scrolled form.
  assert.match(bank, /setFileProblem\(problems\.length \? \[\.\.\.new Set\(problems\)\]\.join\('\\n'\) : null\);/);
  assert.match(bank, /מצגת עד 10MB/);
});

test('the bytes go in the activity\'s folder under a random name; the Hebrew name stays in the list', () => {
  assert.equal(activityFilePath('act-1', 'מערך חינוך.docx', 'r-1'), 'act-1/r-1.docx');
  assert.equal(activityFilePath('act-1', 'noext', 'r-1'), 'act-1/r-1');
  assert.match(sql, /check \(storage_path like activity_id::text \|\| '\/%'\)/);
  assert.match(bank, /file_name: file\.name\.slice\(0, 200\)/);
  assert.equal(fileSizeLabel(512), '1 KB');
  assert.equal(fileSizeLabel(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(fileSizeLabel(30 * 1024 * 1024), '30 MB');
});

test('anyone signed in downloads; only the adder or a commander adds or removes', () => {
  assert.match(sql, /"activity-files: active approved read" on storage\.objects\s+for select to authenticated\s+using \(bucket_id = 'activity-files' and public\.current_app_user_id\(\) is not null\)/);
  for (const name of ['upload by activity manager', 'remove by activity manager']) {
    assert.match(sql, new RegExp(`"activity-files: ${name}"[\\s\\S]*?public\\.can_manage_activity\\(\\(storage\\.foldername\\(name\\)\\)\\[1\\]\\)`), name);
  }
  assert.match(sql, /a\.created_by = public\.current_app_user_id\(\)\s+or public\.is_commander\(\(select auth\.uid\(\)\)\)/);
  assert.match(sql, /"activity_files: insert by activity manager"[\s\S]*?with check \(created_by = public\.current_app_user_id\(\) and public\.can_manage_activity\(activity_id::text\)\)/);
  assert.match(sql, /grant select, insert, delete on public\.activity_files to authenticated;/, 'no update: a file is added or removed');
  assert.doesNotMatch(sql, /public = true|, true, 52428800/, 'the bucket is never public');
});

test('downloads use a short signed link that keeps the original name', () => {
  assert.match(bank, /\.createSignedUrl\(file\.storage_path, 60, \{ download: file\.file_name \}\)/);
});

test('an activity may be a file alone; it still needs text or a file', () => {
  assert.match(sql, /alter column details drop not null/);
  assert.match(sql, /check \(details is null or char_length\(btrim\(details\)\) between 1 and 6000\)/);
  assert.match(sql, /'היכרות', 'גיבוש', 'צבאי', 'חינוך', 'אחר'/);
  assert.match(bank, /ACTIVITY_CATEGORIES = \['היכרות', 'גיבוש', 'צבאי', 'חינוך', 'אחר'\]/);
  assert.match(bank, /if \(!details && keptFiles\.length \+ newFiles\.length === 0\)/);
});

test('removing an activity removes its files from Storage first, while it still exists', () => {
  const del = bank.slice(bank.indexOf('const confirmDelete = async'), bank.indexOf('const counts = useMemo'));
  assert.ok(del.indexOf('.remove(paths)') > 0 && del.indexOf('.remove(paths)') < del.indexOf(".from('activities')"), 'files before the row');
  assert.match(bank, /await storage\.remove\(\[path\]\);/, 'a file whose list row failed is not left behind');
});
