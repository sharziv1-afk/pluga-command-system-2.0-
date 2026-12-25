/** Away for less than this, the page is never reloaded by itself. */
export const AUTO_RELOAD_AFTER_MS = 5 * 60_000;

/**
 * What to do when the app comes back to the screen. An app on the iPhone home
 * screen is not reloaded when it is reopened: it goes on running the build it
 * started with, for days, so a fix that is live does not reach the phone.
 *
 * Reload only when nothing can be lost: no typing since the page loaded, and
 * away long enough that no save is still on its way. Otherwise ask.
 */
export function appUpdateAction(state: {
  running: string | null | undefined;
  live: string | null | undefined;
  typed: boolean;
  awayMs: number;
}): 'none' | 'reload' | 'ask' {
  const { running, live, typed, awayMs } = state;
  if (!running || !live || running === live) return 'none';
  return !typed && awayMs >= AUTO_RELOAD_AFTER_MS ? 'reload' : 'ask';
}
