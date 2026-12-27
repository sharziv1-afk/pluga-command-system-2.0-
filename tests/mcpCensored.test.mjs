// שחר, 27.12.2026: report text must not reach Meta. These tests run the real
// /api/mcp route against a fake Supabase whose rows are full of planted names,
// medical details and ids, and read everything that comes back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve as resolvePath } from 'node:path';

const CLAUDE = 'c63b00ed-fe4f-4cff-ac90-67c3b752c649';
const CHATGPT = '76dd974f-b80e-454e-a0da-bac7efb6ce08';
const MUSE = 'ab708537-2ce3-4ddb-81fe-d37f3a75ad01';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-placeholder';

// The app's "@/x" alias and extensionless imports, for this file only.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const local = specifier.startsWith('@/')
      ? pathToFileURL(resolvePath('src', specifier.slice(2))).href
      : specifier.startsWith('.') && context.parentURL && !context.parentURL.includes('/node_modules/')
        ? new URL(specifier, context.parentURL).href
        : null;
    if (local && !existsSync(fileURLToPath(local)) && existsSync(fileURLToPath(`${local}.ts`))) {
      return nextResolve(`${local}.ts`, context);
    }
    return nextResolve(local ?? specifier, context);
  },
});

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const noon = `${today}T10:00:00.000Z`;

// Everything here that starts with סוד, or is an id, must never reach Muse.
const users = [
  { id: 'id-secret-mp', name: 'סודשם מפקד', role: 'מ"פ', unit_id: 'unit-secret-co', permission_level: 100, status: 'active', role_approval_status: 'approved' },
  ...[1, 2, 3, 4].map((n) => ({ id: `id-secret-mm${n}`, name: `סודשם ממ${n}`, role: `מ"מ ${n}`, unit_id: `unit-secret-${n}`, permission_level: 50, status: 'active', role_approval_status: 'approved' })),
];
const units = [{ id: 'unit-secret-co', name: 'פלוגה' }, ...[1, 2, 3, 4].map((n) => ({ id: `unit-secret-${n}`, name: `מחלקה ${n}` }))];
const everyField = Object.fromEntries(
  ['personnel', 'readiness', 'welfare', 'medical', 'safety', 'discipline', 'logistics', 'personal_requests', 'plan_vs_actual', 'network_and_knowledge', 'daily_lessons', 'next_actions', 'personal_note', 'notes']
    .map((key) => [key, `סודטקסט ${key} 1234567`]),
);
const row = (id, level, owner, status, content, staff_role = null) => ({ id, report_date: today, report_level: level, staff_role, owner_user_id: owner, status, content, metadata: { note: 'סודמטא' }, updated_at: noon });
const tables = {
  users,
  units,
  forum_daily_reports: [
    row('report-secret-2', 'platoon', 'id-secret-mm2', 'submitted', { ...everyField, present_count: '47', total_count: '51' }),
    // A name typed into a number field.
    row('report-secret-3', 'platoon', 'id-secret-mm3', 'in_progress', { present_count: '40 סודשם חולה', total_count: '45' }),
    row('report-secret-m', 'staff', 'id-secret-x', 'submitted', { ...everyField }, 'medic'),
  ],
  tasks: [{ id: 'task-secret', title: 'סודכותרת משימה', status: 'open', due_at: '2026-01-01T00:00:00Z', assigned_to: 'id-secret-mm2' }],
  requests: [{ id: 'request-secret', title: 'סודכותרת דרישה', status: 'open', metadata: {} }],
  events: [{ id: 'event-secret', title: 'סודכותרת מופע', starts_at: noon, status: 'planned', location: 'סודמקום' }],
  mentoring_entries: [{ id: 'mentoring-secret', next_check_at: '2026-01-01T00:00:00Z' }],
};

let calls = [];
globalThis.fetch = async (input, init = {}) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : String(input));
  const method = init.method ?? request?.method ?? 'GET';
  calls.push({ method, path: url.pathname });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/auth/v1/user') return json({ id: 'auth-secret', aud: 'authenticated', email: 'secret@example.invalid' });
  let rows = tables[url.pathname.replace('/rest/v1/', '')] ?? [];
  if (url.searchParams.has('auth_user_id')) rows = [users[0]];
  const id = url.searchParams.get('id');
  if (id?.startsWith('eq.')) rows = rows.filter((r) => r.id === id.slice(3));
  return json(rows);
};

const { POST } = await import('../src/app/api/mcp/route.ts');
const { hasFullMcpAccess } = await import('../src/lib/mcp/access.ts');

const token = (clientId) => {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ exp: Math.floor(Date.now() / 1000) + 600, ...(clientId ? { client_id: clientId } : {}) })}.x`;
};

async function rpc(clientId, method, params = {}) {
  const response = await POST(new Request('https://example.invalid/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token(clientId)}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  const text = await response.text();
  const line = text.split('\n').find((l) => l.startsWith('data:'));
  return { text, body: JSON.parse(line ? line.slice(5) : text) };
}
const call = (clientId, name, args = {}) => rpc(clientId, 'tools/call', { name, arguments: args });
const payload = (result) => JSON.parse(result.body.result.content[0].text);
const LEAK = /סוד|secret|1234567|רפואה|חולה/;

test('only Claude and ChatGPT are on the full list; anything unknown is censored', () => {
  assert.equal(hasFullMcpAccess(CLAUDE), true);
  assert.equal(hasFullMcpAccess(CHATGPT), true);
  for (const id of [MUSE, 'a-new-client', 'supabase-session', '', null, undefined]) assert.equal(hasFullMcpAccess(id), false, String(id));
});

test('Muse sees three read-only tools, and so does an unknown client', async () => {
  for (const id of [MUSE, 'a-new-client', null]) {
    const { body } = await rpc(id, 'tools/list');
    assert.deepEqual(body.result.tools.map((t) => t.name).sort(), ['get_daily_brief', 'get_forum_report', 'get_forum_status']);
    assert.ok(body.result.tools.every((t) => t.annotations.readOnlyHint === true));
  }
});

test('Claude keeps all 26 tools and the full report, so the planted text is really there to leak', async () => {
  const { body } = await rpc(CLAUDE, 'tools/list');
  assert.equal(body.result.tools.length, 26);
  const full = await call(CLAUDE, 'get_forum_report', { platoon: 2 });
  assert.match(full.text, /סודטקסט medical/);
  assert.match(full.text, /סודשם ממ2/);
});

test('Muse gets the forum brief: status and numbers, and no planted text', async () => {
  const result = await call(MUSE, 'get_forum_status');
  assert.doesNotMatch(result.text.replace('בלי שמות, רפואה, מזהים', ''), LEAK);
  const brief = payload(result);
  assert.deepEqual(brief.submitted, { platoons: '1/4', staff: '1/4' });
  assert.deepEqual(brief.slots[1], {
    slot: 'מחלקה 2', status: 'הוגש', present: 47, total: 51,
    topics_with_text: ['כוננות', 'בטיחות', 'לוגיסטיקה', 'תכנון מול ביצוע', 'לקחים', 'פעולות להמשך'],
  });
  assert.deepEqual([brief.slots[2].status, brief.slots[2].present, brief.slots[2].total], ['בטיפול', null, 45], 'a name typed into a number field is dropped');
  assert.equal(brief.slots[0].status, 'לא הוגש דוח');
});

test('Muse gets counts in the daily brief, never titles, and mentoring is not even read', async () => {
  calls = [];
  const result = await call(MUSE, 'get_daily_brief');
  assert.doesNotMatch(result.text.replace('בלי שמות, רפואה, מזהים', ''), LEAK);
  const brief = payload(result);
  assert.deepEqual(brief.tasks, { open: 1, overdue: 1 });
  assert.equal(brief.requests_active, 1);
  assert.deepEqual(brief.events, { today: 1, tomorrow: 0 });
  assert.ok(!calls.some((c) => c.path.includes('mentoring')));
});

test('asking for the full report stops for שחר and reads no report', async () => {
  calls = [];
  const result = await call(MUSE, 'get_forum_report', { platoon: 2 });
  assert.equal(payload(result).stopped, true);
  assert.match(result.text, /בקש משחר אישור/);
  assert.doesNotMatch(result.text, LEAK);
  assert.ok(!calls.some((c) => c.path.includes('forum_daily_reports')));
});

test('Muse cannot reach a tool from its old list, and nothing is written', async () => {
  calls = [];
  for (const name of ['create_task', 'save_forum_report_draft', 'delete_event', 'get_tracking', 'list_mentoring', 'list_people', 'whoami']) {
    const { text, body } = await call(MUSE, name, { title: 'x' });
    assert.ok(body.error || body.result?.isError, name);
    assert.doesNotMatch(text, LEAK);
  }
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('no page of the site uses the connector code, so saving and submitting cannot change with it', () => {
  const importers = readdirSync('src', { recursive: true })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('lib/mcp/') && /['"]@\/lib\/mcp\//.test(readFileSync(`src/${f}`, 'utf8')));
  assert.deepEqual(importers, ['app/api/mcp/route.ts']);
});
