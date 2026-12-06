/**
 * A save that never answers must not leave the button on "שומר..." forever
 * (platoon 2, 06.12.2026). After SAVE_TIMEOUT_MS the wait is given up: the
 * caller's catch shows SAVE_TIMEOUT_MESSAGE, its finally releases the
 * button, and the typed text stays in the form so the user can press again.
 */

export const SAVE_TIMEOUT_MS = 20_000;
export const SAVE_TIMEOUT_MESSAGE = 'השמירה לא הגיעה לשרת תוך 20 שניות. הטקסט שלך עדיין כאן — לחץ שוב.';

export class SaveTimeoutError extends Error {
  constructor() {
    super('The save did not reach the server in time');
    this.name = 'SaveTimeoutError';
  }
}

export function withTimeout<T>(work: PromiseLike<T>, ms = SAVE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.resolve(work),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SaveTimeoutError()), ms); }),
  ]).finally(() => clearTimeout(timer));
}
