// 25.12.2026 site check: faint text in light mode, a slow tracking page, a
// floating button over a platoon's status, and a "הכל" tab that was not all.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PARALLEL_PAGES, fetchAllRows } from '../src/lib/fetchAllRows.ts';

const read = path => readFileSync(path, 'utf8');
const css = read('src/app/globals.css');
const forum = read('src/app/(protected)/forum/page.tsx');
const schedule = read('src/app/(protected)/schedule/page.tsx');

const luminance = hex => [1, 3, 5]
  .map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
  .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test('secondary text in light mode reads at 4.5 to 1 on every surface it sits on', () => {
  const muted = css.match(/--text-muted-accessible: (#[0-9a-f]{6});/)[1];
  assert.match(css, /--command-subtle: var\(--text-muted-accessible\);/);
  // White card, page, gray panel, green note, darker green note.
  for (const surface of ['#ffffff', '#f5f7f4', '#eef0f5', '#dfe8e1', '#d5e2d8']) {
    assert.ok(contrast(muted, surface) >= 4.5, `${muted} on ${surface}`);
  }
  assert.doesNotMatch(css, /color: #98a2b3/i);
});

test('pages are asked for together, and kept in order', async () => {
  const all = Array.from({ length: 11 }, (_, id) => id);
  let running = 0;
  let most = 0;
  const page = async (from, to) => {
    running += 1;
    most = Math.max(most, running);
    // The first page of a batch answers last.
    await new Promise(resolve => setTimeout(resolve, from % 8 === 0 ? 20 : 1));
    running -= 1;
    return { data: all.slice(from, to + 1), error: null };
  };
  assert.deepEqual(await fetchAllRows(page, 2), { data: all, error: null });
  assert.equal(most, PARALLEL_PAGES);
});

test('a full batch is followed by another one', async () => {
  const all = Array.from({ length: PARALLEL_PAGES * 2 }, (_, id) => id);
  const starts = [];
  const page = async (from, to) => { starts.push(from); return { data: all.slice(from, to + 1), error: null }; };
  assert.deepEqual((await fetchAllRows(page, 2)).data, all);
  assert.equal(starts.length, PARALLEL_PAGES * 2);
});

test('the floating role-list toggle steps aside while the list is under it', () => {
  assert.match(forum, /<aside ref=\{watchRoleList\}/);
  assert.match(forum, /min-h-11 min-w-11[^`]*\$\{isToggleOverList \? 'invisible' : ''\}`\}/);
});

test('the schedule tab that hides past events is not called "הכל"', () => {
  assert.match(schedule, /\{ id: 'all', label: 'הקרובים' \}/);
  assert.doesNotMatch(schedule, /label: 'הכל'|כל המופעים/);
  assert.match(schedule, /מופעים שעברו נמצאים ב״השבוע״/);
});

test('the dashboard section links are full-size targets on phones', () => {
  assert.match(read('src/app/(protected)/dashboard/page.tsx'), /<Link href=\{actionHref\} className="touch-target inline-flex/);
});
