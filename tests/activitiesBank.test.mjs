import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { genieKeyframes, reverseGenieKeyframes } from '../src/lib/ui/genie.ts';
import { navigationItems, activeModulePaths } from '../src/data/navigation.ts';

// מ״פ, 04.12.2026: the help page became a bank of short activities, the
// requests page was removed, and windows open and close like the Mac genie.

const bank = readFileSync('src/components/activities/ActivitiesBank.tsx', 'utf8');
const sql = readFileSync('supabase/migrations/053_activities_bank.sql', 'utf8');
const dialog = readFileSync('src/components/ui/CommandDialog.tsx', 'utf8');
const config = readFileSync('next.config.ts', 'utf8');

test('navigation: the activities bank replaces help, and requests is gone', () => {
  const paths = navigationItems.map(item => item.path);
  assert.ok(paths.includes('/activities'));
  assert.ok(!paths.includes('/help') && !paths.includes('/requests'));
  assert.ok(activeModulePaths.includes('/activities'));
  assert.ok(!existsSync('src/app/(protected)/requests/page.tsx'));
  assert.ok(!existsSync('src/app/(protected)/help/page.tsx'));
  assert.match(config, /\{ source: '\/help', destination: '\/activities', permanent: false \}/);
  assert.match(config, /\{ source: '\/requests', destination: '\/dashboard', permanent: false \}/);
});

test('anyone reads and adds as themselves; only the adder or a commander edits or removes', () => {
  assert.match(sql, /"activities: active approved select"[\s\S]*?using \(public\.current_app_user_id\(\) is not null\)/);
  assert.match(sql, /"activities: insert own"[\s\S]*?with check \(created_by = public\.current_app_user_id\(\)\)/);
  for (const name of ['update own or commander', 'delete own or commander']) {
    assert.match(sql, new RegExp(`"activities: ${name}"[\\s\\S]*?using \\(created_by = public\\.current_app_user_id\\(\\) or public\\.is_commander\\(\\(select auth\\.uid\\(\\)\\)\\)\\)`), name);
  }
  assert.match(sql, /new\.created_by_name := \(select u\.name from public\.users u where u\.id = new\.created_by\);/, 'the adder\'s name is stamped, not taken from the client');
  assert.match(sql, /new\.created_by_name := old\.created_by_name;/);
  assert.match(bank, /\.insert\(\{ \.\.\.fields, created_by: currentUser\.id \}\)/);
  const fields = bank.slice(bank.indexOf('const fields = {'), bank.indexOf('setIsSaving(true);'));
  assert.doesNotMatch(fields, /created_by/, 'the page never sends the name, or the adder, through the edited fields');
});

test('the page checks that an edit or a delete really happened', () => {
  assert.match(bank, /\.update\(fields\)\s*\.eq\('id', editing\.id\)\s*\.select\('id'\);/);
  assert.match(bank, /\.delete\(\)\s*\.eq\('id', pendingDelete\.id\)\s*\.select\('id'\);/);
  assert.equal((bank.match(/didRowsUpdate\(rows\)/g) ?? []).length, 3, 'edit, delete, and removing a file');
});

test('three activities to start with: a get-to-know, Kim\'s game and an equipment check', () => {
  for (const title of ['החפץ שלי — שיחת היכרות', 'משחק קים — ציוד צבאי', 'שפצור ציוד בזוגות']) assert.ok(sql.includes(`'${title}'`), title);
  assert.match(sql, /where not exists \(select 1 from public\.activities a where a\.title = v\.title\)/, 'running it twice adds nothing');
});

test('genie: the window starts as the tapped point and ends as the full window', () => {
  const rect = { left: 100, top: 200, width: 400, height: 300 };
  const point = { x: 150, y: 600 };
  const frames = genieKeyframes(rect, point);
  assert.equal(frames.length, 3);
  assert.equal(frames[0].clipPath, 'polygon(50px 400px, 50px 400px, 50px 400px, 50px 400px)', 'all four corners on the point');
  assert.equal(frames[2].transform, 'none');
  assert.equal(frames[2].clipPath, 'polygon(-48px -48px, 448px -48px, 448px 348px, -48px 348px)', 'the whole window, with room for its shadow');
  // Tapped below the window: the bottom (near) edge is still narrower than the top midway.
  const mid = frames[1].clipPath.match(/-?[\d.]+px/g).map(parseFloat);
  const farWidth = mid[2] - mid[0];
  const nearWidth = mid[4] - mid[6];
  assert.ok(nearWidth < farWidth, 'a funnel: pinched at the point, open at the far edge');
  const back = reverseGenieKeyframes(rect, point);
  assert.deepEqual(back.map(frame => frame.offset), [0, 0.45, 1]);
  assert.equal(back[2].clipPath, frames[0].clipPath, 'closing ends in the point it opened from');
});

test('every window uses it, and falls back without a tap or with reduced motion', () => {
  assert.match(dialog, /document\.addEventListener\(\s*'pointerdown'/);
  assert.match(dialog, /const canAnimate = Boolean\(recent\) && typeof dialog\.animate === 'function' && !prefersReducedMotion\(\);/);
  assert.match(dialog, /reverseGenieKeyframes\(dialog\.getBoundingClientRect\(\), origin\)/);
  assert.match(dialog, /window\.setTimeout\(finish, GENIE_CLOSE_MS \+ 80\);/, 'a paused animation still closes the window');
  assert.match(dialog, /const view = !open && isClosing \? lastShown : \{ title, description, children, footer \};/, 'it closes still showing its content');
});

test('the description is laid out: "label:" sections, numbered steps, bullets', async () => {
  const { parseActivityDetails } = await import('../src/lib/activities/details.ts');
  const blocks = parseActivityDetails('מטרה: היכרות ראשונה.\n\nמהלך:\n1. יושבים במעגל.\n2. כל חייל מספר.\n\nדגשים:\n• לשמור על שעון.\n* מותר פאס.\nשורה חופשית');
  assert.deepEqual(blocks, [
    { kind: 'heading', text: 'מטרה' },
    { kind: 'paragraph', text: 'היכרות ראשונה.' },
    { kind: 'heading', text: 'מהלך' },
    { kind: 'steps', items: ['יושבים במעגל.', 'כל חייל מספר.'] },
    { kind: 'heading', text: 'דגשים' },
    { kind: 'bullets', items: ['לשמור על שעון.', 'מותר פאס.'] },
    { kind: 'paragraph', text: 'שורה חופשית' },
  ]);
  assert.deepEqual(parseActivityDetails('סתם טקסט בלי מבנה'), [{ kind: 'paragraph', text: 'סתם טקסט בלי מבנה' }], 'free text is never dropped');
});

test('the page is built from the site\'s own parts, not its own styling', () => {
  for (const part of ['<MetricCard', '<GlassCard', '<GlossyButton', 'tactical-glass-card', 'bg-[var(--tactical-glass)]']) assert.ok(bank.includes(part), part);
  assert.match(bank, /role="radiogroup" aria-label="סוג"/, 'the type is picked from four tiles, not a dropdown');
});
