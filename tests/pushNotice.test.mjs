// שחר, 25.12.2026: offer phone notifications on the first screen, and warn when
// this device stopped getting them. No migration: it uses what 038 set up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { SNOOZE_MS, pushNoticeFor } from '../src/lib/push/notice.ts';

const read = path => readFileSync(path, 'utf8');
const NOW = 1_800_000_000_000;
const notice = (over = {}) => pushNoticeFor({
  permission: 'default',
  registered: false,
  memory: { choice: null, dismissedAt: null },
  now: NOW,
  ...over,
});
const on = { choice: 'on', dismissedAt: null };

test('a device that never had notifications gets the offer', () => {
  assert.equal(notice(), 'offer');
  assert.equal(notice({ permission: 'granted' }), 'offer', 'allowed in the phone but not registered');
});

test('a device that was on and is not registered any more gets the warning', () => {
  assert.equal(notice({ permission: 'granted', memory: on }), 'lost');
  assert.equal(notice({ permission: 'default', memory: on }), 'lost');
  assert.equal(notice({ permission: 'denied', memory: on }), 'blocked');
});

test('silence when it works, when it could not be checked, and when the user said no', () => {
  assert.equal(notice({ permission: 'granted', registered: true, memory: on }), null);
  assert.equal(notice({ permission: 'granted', registered: null, memory: on }), null, 'no network is not a lost device');
  assert.equal(notice({ memory: { choice: 'off', dismissedAt: null } }), null, 'turned off in the profile');
  assert.equal(notice({ permission: 'denied' }), null, 'refused and never on');
});

test('"לא עכשיו" keeps quiet for a while, a warning for less', () => {
  const at = (choice, ms) => ({ choice, dismissedAt: NOW - ms });
  assert.equal(notice({ memory: at(null, SNOOZE_MS.offer - 1) }), null);
  assert.equal(notice({ memory: at(null, SNOOZE_MS.offer) }), 'offer');
  assert.equal(notice({ permission: 'granted', memory: at('on', SNOOZE_MS.lost - 1) }), null);
  assert.equal(notice({ permission: 'granted', memory: at('on', SNOOZE_MS.lost) }), 'lost');
  assert.ok(SNOOZE_MS.lost < SNOOZE_MS.offer);
});

test('the notice stands above the page and asks for permission only from a tap', () => {
  assert.match(read('src/app/(protected)/layout.tsx'), /<PushNotice \/>\s*<NotificationActionBar \/>/);
  const component = read('src/components/layout/PushNotice.tsx');
  assert.equal((component.match(/enablePush\(\)/g) ?? []).length, 1);
  assert.match(component, /const turnOn = async[\s\S]*?enablePush\(\)/);
  assert.match(component, /onClick=\{\(\) => void turnOn\(\)\}/);
  assert.doesNotMatch(component, /requestPermission|\.insert\(|\.update\(|\.delete\(/);
});

test('a failed check is "unknown", and a dropped address is replaced, not registered again', () => {
  const client = read('src/lib/push/client.ts');
  assert.match(client, /return error \? null : data\.length > 0;\s*\} catch \{\s*return null;/);
  assert.match(client, /if \(subscription && \(await isDeviceRegistered\(\)\) === false\) \{\s*await subscription\.unsubscribe\(\);\s*subscription = null;/);
});

test('the profile card remembers the choice for the first screen', () => {
  const card = read('src/components/profile/NotificationSettingsCard.tsx');
  assert.match(card, /result === 'enabled' && currentUser\) rememberPushChoice\(currentUser\.id, 'on'\)/);
  assert.match(card, /if \(ok && currentUser\) rememberPushChoice\(currentUser\.id, 'off'\)/);
});
