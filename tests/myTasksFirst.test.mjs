// שחר, 25.12.2026: a platoon commander sees his own tasks first, by urgency,
// and closes one with a single tap that can be undone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { sortMineFirst } from '../src/lib/taskOrder.ts';

const page = readFileSync('src/app/(protected)/tasks/page.tsx', 'utf8');
const NOW = Date.parse('2026-12-25T08:00:00Z');
const inHours = hours => new Date(NOW + hours * 3_600_000).toISOString();
const task = (id, over = {}) => ({ id, status: 'open', priority: 'רגילה', assigned_to: 'me', due_at: null, ...over });
const order = tasks => sortMineFirst(tasks, 'me', NOW).map(item => item.id);

test('mine first, even when someone else has a more urgent one', () => {
  assert.deepEqual(order([
    task('other-late', { assigned_to: 'x', due_at: inHours(-5) }),
    task('nobody', { assigned_to: null }),
    task('mine'),
  ]), ['mine', 'other-late', 'nobody']);
});

test('by urgency: overdue, then urgent or due within a day, then the rest by due time', () => {
  assert.deepEqual(order([
    task('no-date'),
    task('next-week', { due_at: inHours(150) }),
    task('critical', { priority: 'קריטית' }),
    task('today', { due_at: inHours(3) }),
    task('late', { due_at: inHours(-1) }),
    task('later', { due_at: inHours(-30), status: 'blocked' }),
    task('important', { priority: 'חשובה' }),
  ]), ['later', 'late', 'today', 'critical', 'next-week', 'important', 'no-date']);
});

test('closed tasks go last in the order they came, and nothing is dropped or changed', () => {
  const tasks = [
    task('done-new', { status: 'completed', due_at: inHours(-90) }),
    task('cancelled', { status: 'cancelled', priority: 'קריטית' }),
    task('open-other', { assigned_to: 'x' }),
  ];
  const before = tasks.map(item => item.id);
  assert.deepEqual(order(tasks), ['open-other', 'done-new', 'cancelled']);
  assert.deepEqual(tasks.map(item => item.id), before);
  assert.equal(order([task('bad-date', { due_at: 'x' }), task('soon', { due_at: inHours(200) })])[0], 'soon');
  assert.deepEqual(order([task('no-priority', { priority: null }), task('urgent', { priority: 'דחופה' })]), ['urgent', 'no-priority']);
});

test('company command keeps the list it had', () => {
  assert.match(page, /return canSeeAll \? shown : sortMineFirst\(shown, dbProfile\?\.id, loadedAt\);/);
});

test('"בוצע" is only on an open task of mine that I may update', () => {
  assert.match(page, /const canMarkDone = task\.assigned_to === dbProfile\?\.id && canUpdate && taskStatus !== 'completed' && taskStatus !== 'cancelled';/);
  assert.match(page, /\{canMarkDone && \(\s*<GlossyButton[\s\S]{0,200}handleMarkDone\(task\)/);
});

test('done and undo go through the page\'s own status update, and undo restores the previous status', () => {
  const flow = page.slice(page.indexOf('const handleMarkDone'), page.indexOf('const handleDeleteTask'));
  assert.match(flow, /const previous = task\.status as TaskStatus;/);
  assert.match(flow, /handleStatusChange\(task, 'completed', true\)/);
  assert.match(flow, /handleStatusChange\(task, doneNotice\.previous, true\)/);
  assert.match(flow, /task\.status !== 'completed'/);
  assert.doesNotMatch(flow, /supabase|\.update\(/);
  // A save that failed says so where the tap was, and never offers an undo.
  assert.match(flow, /saved \? \{ state: 'done'[^}]*\} : \{ state: 'failed' \}/);
});
