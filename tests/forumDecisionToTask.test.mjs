// 25.12.2026: from a decision in the forum to a filled-in task form, in two or
// three taps — without writing anything until the user creates the task.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  DRAFT_TITLE_MAX,
  clearTaskDraft,
  decisionLines,
  peekTaskDraft,
  setTaskDraft,
  taskDraftFromDecision,
} from '../src/lib/taskDraft.ts';

const forum = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
const tasks = readFileSync('src/app/(protected)/tasks/page.tsx', 'utf8');
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));

test('each line is a decision, without its bullet or number', () => {
  assert.deepEqual(decisionLines('1. לבדוק ציוד\r\n2) להזמין הסעה\n• תדריך\n- סיור\n\n* \u2060מסדר'), ['לבדוק ציוד', 'להזמין הסעה', 'תדריך', 'סיור', 'מסדר']);
  assert.deepEqual(decisionLines('3 חיילים לאימון'), ['3 חיילים לאימון'], 'a number that is part of the text stays');
  assert.deepEqual(decisionLines('08.30 יציאה'), ['08.30 יציאה'], 'an hour is not a list number');
  assert.deepEqual(decisionLines('  \n '), []);
});

test('headings and "no report" notes are not decisions', () => {
  assert.deepEqual(decisionLines('מחלקה 1:\nלבדוק ציוד'), ['לבדוק ציוד']);
  assert.deepEqual(decisionLines('מחלקה 1 — לבדוק ציוד\nמחלקה 2 — [לא הוגש דוח]'), ['מחלקה 1 — לבדוק ציוד']);
  assert.deepEqual(decisionLines('להביא:'), ['להביא:'], 'the only line is kept');
});

test('the draft says where it came from, and a long decision keeps its full text', () => {
  const from = { source: 'מחלקה 2 · פעולות להמשך', date: '25 בדצמבר' };
  assert.deepEqual(taskDraftFromDecision({ line: 'לבדוק ציוד', assigneeId: 'u1', ...from }), {
    title: 'לבדוק ציוד',
    description: 'מתוך פורום מוביל 25 בדצמבר · מחלקה 2 · פעולות להמשך',
    assigneeId: 'u1',
    source: from.source,
  });
  const line = 'מילה '.repeat(40).trim();
  const long = taskDraftFromDecision({ line, ...from });
  assert.ok(long.title.length <= DRAFT_TITLE_MAX && long.title.endsWith('מילה…'), long.title);
  assert.ok(long.description.startsWith(`${line}\n\n`));
  assert.equal(long.assigneeId, null);
});

test('the draft lasts one move between the pages', () => {
  const draft = taskDraftFromDecision({ line: 'א', source: 'ב', date: 'ג' });
  setTaskDraft(draft, 1_000);
  assert.equal(peekTaskDraft(2_000), draft);
  assert.equal(peekTaskDraft(2_000), draft, 'reading it twice is fine');
  assert.equal(peekTaskDraft(61_001), null, 'a forgotten draft does not come up later');
  clearTaskDraft();
  assert.equal(peekTaskDraft(2_000), null);
  assert.match(tasks, /useEffect\(\(\) => \{\s*clearTaskDraft\(\);\s*if \(forumDraft\) formRef\.current\?\.scrollIntoView/);
});

test('the forum only fills the form: no write, and no report text in the address or on the device', () => {
  const flow = between(forum, 'const openTaskFromDecision', 'const renderReadSection');
  assert.ok(flow.length > 0);
  assert.match(flow, /router\.push\('\/tasks'\)/);
  assert.doesNotMatch(flow, /supabase|\.insert\(|\.update\(|localStorage|sessionStorage|saveSelectedReport|submitSelectedReport/);
  const lib = readFileSync('src/lib/taskDraft.ts', 'utf8');
  assert.doesNotMatch(lib, /localStorage|sessionStorage|supabase|fetch\(/);
  assert.match(forum, /field && decisionFields\.has\(field\) && renderDecisionToTask\(field, label, text\)/);
});

test('the suggested assignee is set only when the list offers them', () => {
  assert.match(tasks, /if \(suggested && assignableUsersResult\.data\?\.some\(user => user\.id === suggested\)\)/);
  assert.match(tasks, /current === 'none' \? suggested : current/);
  assert.match(forum, /assigneeId: ownerId === dbProfile\?\.id \? null : ownerId/);
});

test('creating the task is still the page\'s own create, as before', () => {
  const create = between(tasks, 'const handleCreateTask', '// The assignee may change status only');
  assert.doesNotMatch(create, /forumDraft|draftSource/);
  assert.equal((tasks.match(/\.from\('tasks'\)\.insert\(/g) ?? []).length, 1);
});
