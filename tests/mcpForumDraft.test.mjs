// שחר, 25.12.2026: fill in a platoon's forum report through MCP. A draft only:
// no submit, no delete, no silent overwrite. Migration 058 holds the same line.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { FORUM_DRAFT_KEYS, planForumDraft } from '../src/lib/mcp/forumDraft.ts';
import { reportFieldLabels } from '../src/lib/mcp/shape.ts';

const tool = readFileSync('src/lib/mcp/forumWrites.ts', 'utf8');
const m058 = readFileSync('supabase/migrations/058_mcp_forum_report_draft.sql', 'utf8');
const page = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');

test('an empty report is filled, and what was not given stays as it was', () => {
  const current = { medical: '', notes: 'x', company_report_manually_edited: false };
  const plan = planForumDraft(current, { medical: ' אין חולים ', present_count: 31 });
  assert.deepEqual(plan.content, { medical: 'אין חולים', notes: 'x', company_report_manually_edited: false, present_count: '31' });
  assert.deepEqual(plan.changes.map(change => [change.field, change.before]), [['present_count', null], ['medical', null]]);
  assert.deepEqual(plan.conflicts, []);
  assert.ok(plan.empty.includes('safety') && !plan.empty.includes('medical'));
  assert.equal(current.medical, '', 'the loaded report is not mutated');
});

test('existing text is replaced only when that field is named', () => {
  const current = { safety: 'ישן', medical: 'קיים' };
  const refused = planForumDraft(current, { safety: 'חדש', medical: 'אחר' }, ['safety']);
  assert.deepEqual(refused.conflicts.map(change => [change.field, change.before, change.after]), [['medical', 'קיים', 'אחר']]);
  assert.equal(refused.content.medical, 'קיים');
  const agreed = planForumDraft(current, { safety: 'חדש' }, ['safety']);
  assert.deepEqual([agreed.conflicts.length, agreed.content.safety, agreed.changes[0].before], [0, 'חדש', 'ישן']);
});

test('nothing is emptied, and the same text is no change', () => {
  const plan = planForumDraft({ safety: 'א', total_count: 40 }, { safety: '  ', total_count: 40 }, ['safety']);
  assert.deepEqual([plan.changes, plan.conflicts, plan.content], [[], [], { safety: 'א', total_count: 40 }]);
});

test('zero present is a real number, not a missing one', () => {
  assert.equal(planForumDraft({}, { present_count: 0 }).content.present_count, '0');
});

test('one field list: the tool, the database, the site form and get_forum_report', () => {
  const sql = m058.match(/v_fields text\[\] := array\[([\s\S]*?)\]/)[1];
  assert.deepEqual([...sql.matchAll(/'(\w+)'/g)].map(match => match[1]), FORUM_DRAFT_KEYS);
  const readable = reportFieldLabels.map(([key]) => key);
  for (const key of FORUM_DRAFT_KEYS) {
    assert.match(tool, new RegExp(`\\n        ${key}: (text|count)\\('${key}'\\)`));
    assert.match(page, new RegExp(`\\n    ${key}: '',`));
    assert.ok(readable.includes(key), key);
  }
});

test('the tool never submits, closes or deletes, and saves only onto the version it read', () => {
  assert.doesNotMatch(tool, /\.delete\(|\.upsert\(|\.rpc\(|status: '(submitted|closed)'/);
  assert.equal((tool.match(/\.(insert|update)\(/g) ?? []).length, 2);
  assert.match(tool, /\.eq\('updated_at', report\.updated_at \?\? ''\)\s*\.in\('status', \['draft', 'in_progress'\]\)\s*\.select\('id'\)/);
  assert.match(tool, /if \(!didRowsUpdate\(data\)\) return fail/);
  // Refusals come before the first write.
  const firstWrite = tool.indexOf('.insert({');
  for (const guard of ['hasCommanderAccess(c.profile.role', "report.status !== 'draft'", 'if (plan.conflicts.length)']) {
    assert.ok(tool.indexOf(guard) > 0 && tool.indexOf(guard) < firstWrite, guard);
  }
  assert.match(tool, /await audit\(c, ctx, \{[\s\S]*previousValue: report \? \{ status: report\.status, content: before \} : null/);
});

test('the endpoint registers the tool', () => {
  assert.match(readFileSync('src/app/api/mcp/route.ts', 'utf8'), /registerForumWriteTools\(server\);/);
});

test('migration 058 opens only an open platoon report, and lifts the old block last', () => {
  const sql = m058.replace(/^\s*--.*$/gm, '');
  assert.equal((sql.match(/as restrictive for (insert|update) to authenticated/g) ?? []).length, 2);
  assert.doesNotMatch(sql, /for delete|"oauth: no delete"|as permissive|security definer|delete from|update public\./i);
  assert.match(sql, /report_level = 'platoon'\s+and status = 'in_progress'\s+and coalesce\(metadata ->> 'created_via', ''\) = 'mcp'/);
  assert.equal((sql.match(/report_level = 'platoon' and status in \('draft', 'in_progress'\)/g) ?? []).length, 2);
  assert.match(sql, /An OAuth client may not empty a report field/);
  const lifted = sql.indexOf('drop policy if exists "oauth: no insert"');
  assert.ok(lifted > sql.indexOf('create trigger forum_daily_reports_guard_oauth'));
});
