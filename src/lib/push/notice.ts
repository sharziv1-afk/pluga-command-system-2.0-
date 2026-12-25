// What the first screen says about phone notifications (approved by שחר,
// 25.12.2026). Turning them on was only possible deep in the profile, and a
// phone whose registration dropped said nothing: tasks simply stopped
// arriving. The phone is asked to register again only by the user's own tap.
//
// Pure and import-free: PushNotice and the node tests load it.

/** What the user last chose on this device; kept per user, for shared phones. */
export type PushMemory = { choice: 'on' | 'off' | null; dismissedAt: number | null };

export type PushNoticeKind = 'offer' | 'lost' | 'blocked';

const DAY_MS = 24 * 60 * 60 * 1000;
/** "לא עכשיו" on the offer keeps quiet for a week; on a warning, for a day. */
export const SNOOZE_MS: Record<PushNoticeKind, number> = { offer: 7 * DAY_MS, lost: DAY_MS, blocked: 7 * DAY_MS };

export function pushNoticeFor(params: {
  permission: 'default' | 'granted' | 'denied';
  /** This device is registered for this user, in the browser and on the server. null: could not check. */
  registered: boolean | null;
  memory: PushMemory;
  now: number;
}): PushNoticeKind | null {
  const { permission, registered, memory, now } = params;
  // Turned off here on purpose, or never checked: say nothing.
  if (memory.choice === 'off' || registered === null || registered) return null;

  const wasOn = memory.choice === 'on';
  let kind: PushNoticeKind;
  if (permission === 'denied') {
    // Refused once and never on: that was an answer.
    if (!wasOn) return null;
    kind = 'blocked';
  } else {
    kind = wasOn ? 'lost' : 'offer';
  }
  if (memory.dismissedAt !== null && now - memory.dismissedAt < SNOOZE_MS[kind]) return null;
  return kind;
}

const memoryKey = (userId: string) => `pluga_push_${userId}`;

export function readPushMemory(userId: string): PushMemory {
  try {
    const raw = JSON.parse(window.localStorage.getItem(memoryKey(userId)) ?? '{}') as Partial<PushMemory> | null;
    return {
      choice: raw?.choice === 'on' || raw?.choice === 'off' ? raw.choice : null,
      dismissedAt: typeof raw?.dismissedAt === 'number' ? raw.dismissedAt : null,
    };
  } catch {
    return { choice: null, dismissedAt: null };
  }
}

export function writePushMemory(userId: string, memory: PushMemory) {
  try {
    window.localStorage.setItem(memoryKey(userId), JSON.stringify(memory));
  } catch {
    // Private mode: the notice may come back on the next visit.
  }
}

/** The profile card and the notice tell each other that this device changed. */
export const PUSH_CHANGED_EVENT = 'hamefaked:push-changed';

export function rememberPushChoice(userId: string, choice: 'on' | 'off') {
  writePushMemory(userId, { choice, dismissedAt: null });
  window.dispatchEvent(new Event(PUSH_CHANGED_EVENT));
}
