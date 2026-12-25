// From a decision in the forum to a filled-in task form (25.12.2026): copying
// the line by hand, moving to "משימות" and pasting it took a dozen steps.
//
// The draft only fills the form. Nothing is written until the user presses
// "צור משימה" there, and that goes through the page's own create.
//
// It is held in memory, for one move between the two pages: report text never
// goes into the address bar, the browser's history or the device's storage.
//
// Pure and import-free: the two pages and the node tests load it.

export type TaskDraft = {
  title: string;
  description: string;
  /** The report's owner, offered as the assignee when the user can assign. */
  assigneeId: string | null;
  /** Shown above the form, e.g. "מחלקה 2 · פעולות להמשך". */
  source: string;
};

export const DRAFT_TITLE_MAX = 80;
const DRAFT_LIFETIME_MS = 60_000;

let pending: { draft: TaskDraft; at: number } | null = null;

export function setTaskDraft(draft: TaskDraft, now = Date.now()) {
  pending = { draft, at: now };
}

/** Reading does not clear it: React may render a page twice before showing it. */
export function peekTaskDraft(now = Date.now()): TaskDraft | null {
  return pending && now - pending.at < DRAFT_LIFETIME_MS ? pending.draft : null;
}

export function clearTaskDraft() {
  pending = null;
}

/**
 * The decisions in a report field, one per line, without the writer's bullet
 * or number. A line that only introduces the next ones ("מחלקה 1:") is not one.
 */
export function decisionLines(text: string): string[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line
      .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
      .replace(/^\s*(?:[*•\-–]+|\[[ xX✓]?\]|\d{1,3}[.)](?=\s))\s*/, '')
      .trim())
    .filter(Boolean);
  // The company roll-up notes a platoon with no report as a line of its own.
  const written = lines.filter((line) => !line.endsWith('[לא הוגש דוח]'));
  const decisions = written.filter((line) => !line.endsWith(':'));
  return decisions.length > 0 ? decisions : written;
}

export function taskDraftFromDecision(params: {
  line: string;
  source: string;
  date: string;
  assigneeId?: string | null;
}): TaskDraft {
  const { line, source, date, assigneeId = null } = params;
  const origin = `מתוך פורום מוביל ${date} · ${source}`;
  if (line.length <= DRAFT_TITLE_MAX) return { title: line, description: origin, assigneeId, source };
  // A long decision: the title ends at a whole word, the full text goes below.
  const cut = line.slice(0, DRAFT_TITLE_MAX - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const title = `${(lastSpace > DRAFT_TITLE_MAX / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
  return { title, description: `${line}\n\n${origin}`, assigneeId, source };
}
