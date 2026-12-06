/**
 * The lock Supabase auth takes around reading and refreshing the session.
 *
 * Its default is the browser's navigator.locks. On iPhone Safari (and the
 * home-screen app) that lock can be left held when the page is suspended in
 * the background, and then never released: every later request waits on it
 * forever. That is what kept the platoon 2 מ״מ's "שמור" on "שומר..." with
 * nothing reaching the server (06.12.2026, iOS 18.7) — even the minute-by-
 * minute notification polls stopped at the same moment.
 *
 * This lock only orders callers inside the page, and never waits more than
 * LOCK_WAIT_MS for the one before: a holder that never lets go can no longer
 * freeze the app. Two tabs may then refresh at once, which Supabase's
 * refresh-token reuse window allows.
 */

export const LOCK_WAIT_MS = 5_000;

let tail: Promise<void> = Promise.resolve();

export async function pageLock<R>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> {
  const previous = tail;
  let release: () => void = () => {};
  tail = new Promise<void>(resolve => { release = resolve; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    previous,
    new Promise<void>(resolve => { timer = setTimeout(resolve, LOCK_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  try {
    return await fn();
  } finally {
    release();
  }
}
