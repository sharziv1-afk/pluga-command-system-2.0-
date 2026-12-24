// 25.12.2026: installed on an iPhone, the page was 34-96px taller than the
// screen, so scrolling to the end left the last lines behind the bottom nav
// until a second drag moved the whole page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { appViewportHeight } from '../src/lib/appViewportHeight.ts';

const read = path => readFileSync(path, 'utf8');
const height = (innerWidth, innerHeight, screenWidth, screenHeight, topInset) =>
  appViewportHeight({ innerWidth, innerHeight, screenWidth, screenHeight, topInset });

test('the shell is exactly as tall as the screen, on every measured iPhone', () => {
  assert.equal(height(402, 874, 402, 874, 62), 874, 'iOS 27.2 installed: innerHeight is the whole screen');
  assert.equal(height(430, 873, 430, 932, 59), 932, 'older iOS installed: the status bar strip is missing');
  assert.equal(height(402, 874, 402, 874, 0), 874, 'first measurement, before the insets are known');
  assert.equal(height(402, 812, 402, 874, 0), 812, 'page below the status bar');
  assert.equal(height(402, 714, 402, 874, 0), 714, 'a Safari tab');
  assert.equal(height(874, 402, 402, 874, 0), 402, 'turned sideways');
  assert.equal(height(1280, 800, 1440, 900, 0), 800, 'a computer');
});

test('the provider uses that rule and never adds the bottom inset', () => {
  const providers = read('src/app/providers.tsx');
  assert.match(providers, /const height = appViewportHeight\(\{/);
  assert.doesNotMatch(providers, /safe-area-bottom|bottomInset/);
});

test('a failed save shows the server code and is recorded', () => {
  const forum = read('src/app/(protected)/forum/page.tsx');
  const failure = forum.slice(forum.indexOf('const saveFailureMessage'), forum.indexOf('const actionFailureMessage'));
  assert.match(failure, /recordSaveBlocked\('timeout'\)/);
  assert.match(failure, /recordSaveBlocked\('server_error', serverCode, /);
  assert.match(failure, /\(קוד \$\{serverCode\}\)/);
});
