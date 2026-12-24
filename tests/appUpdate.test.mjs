// 25.12.2026, מחלקה 2: the app on an iPhone home screen kept running the build
// it was opened with, so fixes to the forum did not reach the phone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { appUpdateAction, AUTO_RELOAD_AFTER_MS } from '../src/lib/appUpdate.ts';

const read = path => readFileSync(path, 'utf8');
const away = AUTO_RELOAD_AFTER_MS;

test('an old build is replaced on return, and typed text is never thrown away', () => {
  assert.equal(appUpdateAction({ running: 'a', live: 'b', typed: false, awayMs: away }), 'reload');
  assert.equal(appUpdateAction({ running: 'a', live: 'b', typed: true, awayMs: away * 100 }), 'ask');
  assert.equal(appUpdateAction({ running: 'a', live: 'b', typed: false, awayMs: 1000 }), 'ask', 'a save may still be on its way');
});

test('nothing happens on the live build or when a version is unknown', () => {
  for (const [running, live] of [['a', 'a'], ['', 'b'], [undefined, 'b'], ['a', null]]) {
    assert.equal(appUpdateAction({ running, live, typed: false, awayMs: away }), 'none');
  }
});

test('the version is built in, served uncached, and checked on every signed-in page', () => {
  assert.match(read('next.config.ts'), /APP_VERSION: process\.env\.VERCEL_GIT_COMMIT_SHA/);
  assert.match(read('src/app/api/version/route.ts'), /'Cache-Control': 'no-store'/);
  assert.match(read('src/app/(protected)/layout.tsx'), /<AppUpdateNotice \/>/);
  assert.match(read('public/sw.js'), /startsWith\('\/api\/'\)[^\n]*return;/, 'the service worker never answers it from cache');
});
