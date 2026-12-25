// 25.12.2026: in the app on the iPhone home screen, iOS blurred the top of the
// page. It only does that when the page paints under the status bar.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');

test('the page never paints under the iPhone status bar', () => {
  const layout = read('src/app/layout.tsx');
  const viewport = layout.slice(layout.indexOf('export const viewport'), layout.indexOf('export default'));
  assert.doesNotMatch(viewport.replace(/\/\/.*$/gm, ''), /viewportFit/);
});

test('the strip behind the status bar and the header are one opaque colour', () => {
  const css = read('src/app/globals.css');
  assert.match(css, /@media \(max-width: 767\.98px\) \{\s*:root\[data-theme\],\s*:root\[data-theme\] body \{\s*background: var\(--surface\);/);
  const header = read('src/components/layout/MobileHeader.tsx').match(/<header className="([^"]+)"/)[1];
  assert.match(header, /bg-\[var\(--surface\)\] /);
  assert.doesNotMatch(header, /glass|backdrop/);
});

test('the bottom bar stays clear of the home indicator', () => {
  assert.match(read('src/app/layout.tsx'), /navigator\.standalone===true\)\{d\.dataset\.installed='ios'/);
  assert.match(read('src/app/globals.css'), /:root\[data-installed="ios"\] \.safe-bottom-nav \{ padding-bottom: 1\.25rem; \}/);
});
