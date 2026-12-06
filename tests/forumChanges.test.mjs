import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diffAddedWords, hasAddedText } from '../src/lib/forum/textDiff.ts';

// מ״פ, 06.12.2026: what was added to a report since the previous day's shows
// in another colour, so it is easy to see what is new each day.

const added = segments => segments.filter(s => s.added).map(s => s.text);

test('only the words that are new since the previous report are marked', () => {
  const segments = diffAddedWords('2 חיילים בגימלים. שאר המחלקה כשירה.', '2 חיילים בגימלים, אחד חזר היום. שאר המחלקה כשירה.');
  assert.deepEqual(added(segments), ['בגימלים, אחד חזר היום.']);
  assert.equal(segments.map(s => s.text).join(''), '2 חיילים בגימלים, אחד חזר היום. שאר המחלקה כשירה.', 'the text itself is unchanged');
});

test('a changed word counts as new; a deleted one is not shown', () => {
  assert.deepEqual(added(diffAddedWords('מטווח ביום ראשון', 'מטווח ביום שני')), ['שני']);
  assert.deepEqual(added(diffAddedWords('א ב ג', 'א ג')), []);
});

test('an unchanged report marks nothing; a field empty yesterday is all new', () => {
  assert.equal(hasAddedText(diffAddedWords('אותו טקסט\nבדיוק', 'אותו טקסט\nבדיוק')), false);
  assert.deepEqual(diffAddedWords('', 'שורה חדשה'), [{ text: 'שורה חדשה', added: true }]);
  assert.deepEqual(diffAddedWords('משהו', ''), []);
});

test('a new phrase is one span, spaces and line breaks included', () => {
  const segments = diffAddedWords('1. שמירה', '1. שמירה\n2. מטווח לילה');
  assert.deepEqual(added(segments), ['2. מטווח לילה']);
});

test('a very long text falls back to marking whole new lines', () => {
  const before = Array.from({ length: 1300 }, (_, i) => `מילה${i}`).join(' ');
  const after = `${before}\nשורה חדשה לגמרי`;
  const segments = diffAddedWords(before, after);
  assert.deepEqual(added(segments), ['שורה חדשה לגמרי']);
});

test('the forum marks changes in the read view, against the previous report, and can hide it', () => {
  const page = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
  assert.match(page, /const \[changesBase, setChangesBase\] = useState/);
  // Loaded for every reader of the slot, not only where carry-over may copy.
  const effect = page.slice(page.indexOf('// Previous report to mark today'), page.indexOf('const applyCarryOverNow'));
  assert.match(effect, /if \(!carryOverOwnerId \|\| !carryOverLevel \|\| !selectedReport\) return;/);
  assert.doesNotMatch(effect, /canCopyCarryOver/);
  assert.match(effect, /\.in\('status', \[\.\.\.CARRY_OVER_SOURCE_STATUSES\]\)\s*\.lt\('report_date', selectedDate\)/);
  assert.match(page, /diffAddedWords\(String\(changesBaseContent\[field\] \?\? ''\), text\)/);
  assert.match(page, /changesBase\.report\.id !== selectedReport\?\.id/, 'never compares a report with itself');
  assert.match(page, /\{showChanges \? 'הסתר סימון' : 'סמן שינויים'\}/);
  assert.equal((page.match(/readContent\[section\.key\], section\.wide, section\.key\)\)/g) ?? []).length, 2, 'squad sections pass their field');
});
