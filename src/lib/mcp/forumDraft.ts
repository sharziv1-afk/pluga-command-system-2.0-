// What save_forum_report_draft may change in a platoon report. No imports:
// the node tests load it. Migration 058 enforces the same field list and the
// "never empty a field" rule in the database.

/** The fields of the platoon form on the site, in its order. */
export const FORUM_DRAFT_FIELDS = {
  present_count: 'נוכחים',
  total_count: 'סד״כ',
  personnel: 'כוח אדם',
  readiness: 'כוננות',
  welfare: 'ת״ש',
  medical: 'רפואה',
  safety: 'בטיחות',
  discipline: 'משמעת',
  logistics: 'לוגיסטיקה',
  personal_requests: 'בקשות אישיות',
  plan_vs_actual: 'תכנון מול ביצוע',
  network_and_knowledge: 'רשת / ניהול ריאלי / פרגון / שימור ידע',
  daily_lessons: 'לקחים יומי',
  next_actions: 'פעולות להמשך',
  personal_note: 'התייחסות אישית',
} as const;

export type ForumDraftField = keyof typeof FORUM_DRAFT_FIELDS;
export const FORUM_DRAFT_KEYS = Object.keys(FORUM_DRAFT_FIELDS) as ForumDraftField[];

export interface ForumDraftChange {
  field: ForumDraftField;
  label: string;
  before: string | null;
  after: string;
}

export interface ForumDraftPlan {
  /** The report's whole content after the change; every other key is kept. */
  content: Record<string, unknown>;
  changes: ForumDraftChange[];
  /** Fields that already hold other text and were not named in overwrite_fields. */
  conflicts: ForumDraftChange[];
  /** Platoon fields that are still empty after the change. */
  empty: ForumDraftField[];
}

const textOf = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

export function planForumDraft(
  current: Record<string, unknown>,
  incoming: Partial<Record<ForumDraftField, string | number>>,
  overwrite: readonly ForumDraftField[] = [],
): ForumDraftPlan {
  const content = { ...current };
  const changes: ForumDraftChange[] = [];
  const conflicts: ForumDraftChange[] = [];
  for (const field of FORUM_DRAFT_KEYS) {
    const after = textOf(incoming[field]);
    const before = textOf(current[field]);
    // Not given, or blank: a field is never emptied here.
    if (!after || after === before) continue;
    const change = { field, label: FORUM_DRAFT_FIELDS[field], before: before || null, after };
    if (before && !overwrite.includes(field)) {
      conflicts.push(change);
      continue;
    }
    changes.push(change);
    // The site keeps every field as text, the two counts included.
    content[field] = after;
  }
  return { content, changes, conflicts, empty: FORUM_DRAFT_KEYS.filter((field) => !textOf(content[field])) };
}
