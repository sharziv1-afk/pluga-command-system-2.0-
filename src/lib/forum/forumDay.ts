// No runtime imports: tests load this file directly with --experimental-strip-types.

/**
 * The forum is written at night, between about 23:00 and 01:00. Until
 * 10.12.2026 the page opened on the calendar date, so whoever opened it after
 * midnight landed on an empty new day and wrote their report there (the רס״פ
 * did, at 00:22). Until FORUM_DAY_ROLLOVER_HOUR the page now opens on the
 * previous day — the forum that is still being written.
 */
export const FORUM_DAY_ROLLOVER_HOUR = 6;

function jerusalemParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

function isoDate(year: number, month: number, day: number) {
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.toISOString().slice(0, 10);
}

/** The forum day (YYYY-MM-DD) the page should open on at `now`. */
export function currentForumDay(now: Date = new Date()): string {
  const { year, month, day, hour } = jerusalemParts(now);
  return isoDate(year, month, hour < FORUM_DAY_ROLLOVER_HOUR ? day - 1 : day);
}
