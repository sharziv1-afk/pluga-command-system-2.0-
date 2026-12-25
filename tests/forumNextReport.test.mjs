// Reading the forum on a phone, 25.12.2026: the list of reports sits above the
// open report, so after each report the reader scrolled all the way back up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const forum = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
const between = (start, end) => forum.slice(forum.indexOf(start), forum.indexOf(end, forum.indexOf(start)));

test('the previous and next report are one tap away under the open report', () => {
  const nav = between('const renderNextReportNav', 'const renderDailyTab');
  assert.match(nav, /הדוח הקודם/);
  assert.match(nav, /הדוח הבא/);
  assert.match(nav, /xl:hidden/, 'beside the report the list itself is always in view');
  assert.match(forum, /\{renderSelectedReportForm\(\)\}\s*\{renderNextReportNav\(\)\}/);
});

test('they switch reports through the same guard as the list, so unsaved text still asks first', () => {
  const nav = between('const renderNextReportNav', 'const renderDailyTab');
  assert.match(nav, /onClick=\{handleSelectDailyNode\}/);
  assert.match(nav, /disabled=\{isDailySaving\}/);
  assert.doesNotMatch(nav, /setSelectedNodeId|saveSelectedReport|submitSelectedReport/);
  const select = between('const handleSelectDailyNode', 'const handleForumTabChange');
  assert.ok(select.indexOf('requestDailyScopeTransition') < select.indexOf('setSelectedNodeId'));
  assert.match(select, /fromReportEnd[\s\S]*block: 'start'[\s\S]*block: 'nearest'/);
});

test('they follow the order on screen and skip slots with nothing to read', () => {
  const order = between('const reportsInOrder', 'const selectedReport = ');
  assert.match(order, /dailyNodeGroups\s*\.flatMap/);
  assert.match(order, /node\.level !== 'whatsapp'/);
  assert.match(order, /!node\.requiresOwnerMapping \|\| findReportForNode\(node\)/);
});
