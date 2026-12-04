import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// מ״פ, 30.11.2026: a saved mentoring conversation can be corrected or added
// to. The same form opens filled in; saving updates that row, never adds one.

const panel = readFileSync('src/components/mentoring/MentoringPanel.tsx', 'utf8');

test('every log entry has an edit button that opens the form filled in', () => {
  assert.match(panel, /onClick=\{\(\) => openEditEntry\(entry\)\}/);
  const open = panel.slice(panel.indexOf('const openEditEntry'), panel.indexOf('const entriesByMentee'));
  for (const call of ['setOccurredOn(entry.occurred_on)', "setObservation(entry.observation ?? '')", 'setFocus(entry.focus)', 'setAgreedAction(entry.agreed_action)', "setNextCheckAt(entry.next_check_at ?? '')", 'setEditingEntry(entry)', 'setIsFormOpen(true)']) {
    assert.ok(open.includes(call), call);
  }
});

test('saving an edit updates that row, checks a row came back, and never inserts', () => {
  const save = panel.slice(panel.indexOf('const handleSaveEntry'), panel.indexOf('const convertToTask'));
  const edit = save.slice(save.indexOf('if (editingEntry) {'), save.indexOf("const { data: created"));
  assert.match(edit, /\.update\(changes\)\s*\.eq\('id', editingEntry\.id\)\s*\.select\('id'\)/);
  assert.match(edit, /didRowsUpdate\(updatedRows\)/, 'an update RLS refuses must not look like a success');
  assert.doesNotMatch(edit, /\.insert\(/);
  assert.match(edit, /actionType: 'mentoring_entry_updated'/);
  assert.match(edit, /return;\s*\}\s*$/, 'the edit path returns before the insert');
});

test('closing or cancelling the form drops the edit, so the next "רישום שיחה" starts empty', () => {
  const reset = panel.slice(panel.indexOf('const resetForm'), panel.indexOf('const openFormFor'));
  assert.ok(reset.includes('setEditingEntry(null)'));
  assert.match(panel, /onClose=\{\(\) => \{ setIsFormOpen\(false\); resetForm\(\); \}\}/);
  assert.match(panel, /\{editingEntry \? 'שמירת שינויים' : 'שמירת שיחה'\}/);
});
