import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// מ״פ, 05.12.2026: "שיעור" is a kind of event, everywhere an event type is chosen.

test('the database, the schedule, the dashboard and the AI connector all know "lesson"', () => {
  assert.match(readFileSync('supabase/migrations/054_event_type_lesson.sql', 'utf8'), /alter type public\.event_type_enum add value if not exists 'lesson' after 'training';/);
  const schedule = readFileSync('src/app/(protected)/schedule/page.tsx', 'utf8');
  assert.match(schedule, /const eventTypes: EventType\[\] = \['training', 'lesson', 'talk',/);
  assert.match(schedule, /lesson: 'שיעור',/);
  assert.match(schedule, /lesson: 'border-\[var\(--color-teal\)\]/, 'it has its own colour');
  assert.match(readFileSync('src/app/(protected)/dashboard/page.tsx', 'utf8'), /\{ value: 'lesson', label: 'שיעור' \}/);
  assert.match(readFileSync('src/lib/types.ts', 'utf8'), /'training' \| 'lesson' \| 'talk' \|/);
  assert.match(readFileSync('src/lib/mcp/writes.ts', 'utf8'), /export const EVENT_TYPES = \['training', 'lesson', 'talk',/);
});

test('"שיעור" is also a tracking item category, on the page and in the AI connector', () => {
  assert.match(readFileSync('src/app/(protected)/tracking/page.tsx', 'utf8'), /const itemCategories = \['כשירות', 'אימון', 'שיעור', 'שיחה',/);
  assert.match(readFileSync('src/lib/mcp/tracking.ts', 'utf8'), /TRACKING_CATEGORIES = \['כשירות', 'אימון', 'שיעור', 'שיחה',/);
});

test('"שיחה" (talk) everywhere "שיעור" is: the database, the schedule, the dashboard, tracking and the AI connector', () => {
  assert.match(readFileSync('supabase/migrations/055_event_type_talk.sql', 'utf8'), /alter type public\.event_type_enum add value if not exists 'talk' after 'lesson';/);
  const schedule = readFileSync('src/app/(protected)/schedule/page.tsx', 'utf8');
  assert.match(schedule, /talk: 'שיחה',/);
  assert.match(schedule, /talk: 'border-\[var\(--color-warning\)\]/, 'it has its own colour');
  assert.match(readFileSync('src/app/(protected)/dashboard/page.tsx', 'utf8'), /\{ value: 'talk', label: 'שיחה' \}/);
});

test('the tracking filter offers every preset category, "שיעור" included, even before an item uses it', () => {
  const page = readFileSync('src/app/(protected)/tracking/page.tsx', 'utf8');
  const memo = page.slice(page.indexOf('const availableCategories = useMemo'), page.indexOf('const visibleItems = useMemo'));
  assert.match(memo, /return \[\.\.\.itemCategories, \.\.\.extra\];/);
  assert.match(memo, /filter\(category => !itemCategories\.includes\(category\)\)/, 'values outside the preset still show, once');
});
