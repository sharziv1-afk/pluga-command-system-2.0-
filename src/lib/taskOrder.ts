// The order a platoon commander sees tasks in (approved by שחר, 25.12.2026):
// what is assigned to me first, then by urgency; closed tasks last. Nothing is
// hidden, only ordered. Company command keeps the newest-first list.
//
// Pure and import-free: the tasks page and the node tests load it.

type OrderedTask = {
  status: string;
  priority: string | null;
  assigned_to: string | null;
  due_at: string | null;
};

const PRIORITY_RANK: Record<string, number> = { קריטית: 0, דחופה: 1, חשובה: 2, רגילה: 3 };
const SOON_MS = 24 * 60 * 60 * 1000;

const isClosed = (task: OrderedTask) => task.status === 'completed' || task.status === 'cancelled';
const priorityRank = (task: OrderedTask) => PRIORITY_RANK[task.priority ?? ''] ?? 3;
const dueTime = (task: OrderedTask) => {
  const time = task.due_at ? new Date(task.due_at).getTime() : NaN;
  return Number.isNaN(time) ? Infinity : time;
};

/** 0: past its due time. 1: critical, urgent, or due within a day. 2: the rest. */
function urgency(task: OrderedTask, now: number): number {
  const due = dueTime(task);
  if (due < now) return 0;
  return priorityRank(task) <= 1 || due <= now + SOON_MS ? 1 : 2;
}

export function sortMineFirst<T extends OrderedTask>(tasks: readonly T[], myId: string | null | undefined, now: number): T[] {
  const compare = (a: T, b: T) => {
    const closed = Number(isClosed(a)) - Number(isClosed(b));
    // Closed tasks keep the order they came in (newest first).
    if (closed !== 0 || isClosed(a)) return closed;
    const mine = Number(b.assigned_to === myId) - Number(a.assigned_to === myId);
    if (mine !== 0) return mine;
    const level = urgency(a, now) - urgency(b, now);
    if (level !== 0) return level;
    const [dueA, dueB] = [dueTime(a), dueTime(b)];
    if (dueA !== dueB) return dueA < dueB ? -1 : 1;
    return priorityRank(a) - priorityRank(b);
  };
  return [...tasks].sort(compare);
}
