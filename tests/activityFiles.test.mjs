import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ACTIVITY_FILE_ACCEPT,
  MAX_ACTIVITY_FILE_BYTES,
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
  assert.match(sql, /'activity-files', 'activity-files', false, 52428800,/, 'private, 50 MB');
  assert.equal(MAX_ACTIVITY_FILE_BYTES, 52428800);
});

test('a picked file is refused with a reason: wrong type, empty, over 50 MB', () => {
  assert.equal(activityFileProblem({ name: 'מערך.pdf', size: 1000 }), null);
  assert.match(activityFileProblem({ name: 'a.zip', size: 1000 }), /PDF, Word, PowerPoint/);
  assert.match(activityFileProblem({ name: 'a.pdf', size: 0 }), /ריק/);
  assert.match(activityFileProblem({ name: 'a.pptx', size: MAX_ACTIVITY_FILE_BYTES + 1 }), /50MB/);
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
