import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync('src/app/(protected)/dashboard/page.tsx', 'utf8');

/**
 * The bugs this guards (live QA, 25.10.2026, as מ״פ): the brief said
 * "1 מופעים היום" while the card below said 9. The brief counts only events
 * that have not ended, which the wording did not say.
 */

test('the brief says the event count is what remains today, with a singular form', () => {
  assert.match(dashboard, /function countPhrase\(count: number, one: string, many: string\) \{\s*return count === 1 \? one : `\$\{count\} \$\{many\}`;\s*\}/);
  assert.match(dashboard, /countPhrase\(remainingTodayEvents, 'מופע אחד נותר היום', 'מופעים נותרו היום'\)/);
  assert.match(dashboard, /countPhrase\(remainingTodayEvents, 'מופע אחד שנותר היום', 'מופעים שנותרו היום'\)/);
  assert.doesNotMatch(dashboard, /\} מופעים היום`/, 'no bare "N מופעים היום" phrase may remain in the brief');
  assert.doesNotMatch(dashboard, /activeTodayEvents/);
});

test('the other brief counts read correctly for one item', () => {
  assert.match(dashboard, /countPhrase\(overdueTasks, 'משימה אחת באיחור', 'משימות באיחור'\)/);
  assert.match(dashboard, /countPhrase\(blockedTasks, 'משימה אחת תקועה', 'משימות תקועות'\)/);
  assert.match(dashboard, /countPhrase\(attentionItems\.length, 'פריט אחד דורש', 'פריטים דורשים'\)/);
});

// מ״פ, 04.12.2026: the requests page is gone from the site; the dashboard
// neither loads requests nor offers to open one.
test('the dashboard no longer loads, counts or opens requests', () => {
  assert.doesNotMatch(dashboard, /\.from\('requests'\)/);
  assert.doesNotMatch(dashboard, /'\/requests'/);
  assert.doesNotMatch(dashboard, /דרישות פעילות|פתיחת דרישה|דרישות קשורות/);
  assert.match(dashboard, /type QuickCreateType = 'task' \| 'event';/);
});
