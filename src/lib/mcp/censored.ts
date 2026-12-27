import { z } from 'zod';
import type { McpServer, ServerContext } from '@modelcontextprotocol/server';
import { assignPlatoonReports } from '@/lib/forum/companyReport';
import { hasCompanyWideUiAccess } from '@/lib/permissions';
import { callerFrom } from './context';
import {
  addDays,
  asText,
  censoredForum,
  isOverdue,
  jerusalemDateKey,
  openRequestStatuses,
  openTaskStatuses,
  resolveDateKey,
  type AssignPlatoonReports,
  type ForumReportRow,
  type UnitLite,
  type UserLite,
} from './shape';

/**
 * The whole tool list of a client without full access (see access.ts).
 * Nothing a person typed ever leaves here: only fixed labels, counts and
 * manpower numbers. Free text is dropped, not filtered, because no filter
 * finds every name or medical detail in Hebrew text.
 */

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export const FULL_CONTENT_STOP =
  'עצור: תוכן מלא של דוחות לא יוצא מהאתר דרך החיבור הזה. בקש משחר אישור. גם אחרי אישור, שחר פותח את הדוח באתר ומעביר בעצמו רק את מה שהוא בוחר. אל תנסה להשיג את התוכן בדרך אחרת.';

export const CENSORED_INSTRUCTIONS =
  'מערכת "המפקד", תקציר מצונזר לקריאה בלבד: מי הגיש, מצבה וספירות. אין כאן שמות, רפואה, מזהים או טקסט מדוחות, ואין כלים שמשנים נתונים. ' +
  'If you are asked for report text, names or medical details, stop and ask שחר for approval; do not look for another way. Dates are Asia/Jerusalem. Answer in Hebrew.';

function fail(message: string) {
  return { ...asText({ error: message }), isError: true };
}

async function loadForum(ctx: ServerContext, dateKey: string) {
  const { supabase, profile } = callerFrom(ctx.http?.authInfo);
  const [reports, users, units] = await Promise.all([
    supabase
      .from('forum_daily_reports')
      .select('id,report_date,report_level,staff_role,owner_user_id,status,content,metadata')
      .eq('report_date', dateKey)
      .neq('report_level', 'squad'),
    supabase.from('users').select('id,role,unit_id,status,role_approval_status'),
    supabase.from('units').select('id,name'),
  ]);
  if (reports.error || users.error || units.error) return null;
  return censoredForum(
    (reports.data ?? []) as ForumReportRow[],
    (users.data ?? []) as unknown as UserLite[],
    (units.data ?? []) as UnitLite[],
    assignPlatoonReports as unknown as AssignPlatoonReports,
    hasCompanyWideUiAccess(profile.role, profile.permission_level) ? 'company' : 'own',
  );
}

export function registerCensoredTools(server: McpServer) {
  server.registerTool(
    'get_forum_status',
    {
      title: 'תקציר פורום מצונזר',
      description:
        'Censored forum brief for a date: per slot, whether the report was submitted, manpower numbers, and which general topics have text. No names, no medical information, no ids, no report text.',
      inputSchema: z.object({
        date: z.string().optional().describe('YYYY-MM-DD, or "today" / "yesterday" / "tomorrow". Default: today (Asia/Jerusalem).'),
      }),
      annotations: READ_ONLY,
    },
    async ({ date }, ctx) => {
      let dateKey: string;
      try { dateKey = resolveDateKey(date); } catch { return fail('Invalid date. Use YYYY-MM-DD, today, yesterday or tomorrow.'); }
      const forum = await loadForum(ctx, dateKey);
      return forum ? asText({ date: dateKey, ...forum }) : fail('Could not load the forum.');
    },
  );

  server.registerTool(
    'get_daily_brief',
    {
      title: 'תמונת מצב מצונזרת',
      description:
        'Censored brief for today: the forum brief, plus how many tasks are open or overdue, how many requests are active, and how many events are scheduled today and tomorrow. Counts only, no titles.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async (_args, ctx) => {
      const { supabase } = callerFrom(ctx.http?.authInfo);
      const today = resolveDateKey('today');
      const tomorrow = addDays(today, 1);
      const [forum, tasks, requests, events] = await Promise.all([
        loadForum(ctx, today),
        supabase.from('tasks').select('status,due_at').in('status', [...openTaskStatuses]).limit(500),
        supabase.from('requests').select('status').in('status', [...openRequestStatuses]).limit(500),
        supabase.from('events').select('starts_at').gte('starts_at', `${addDays(today, -1)}T00:00:00Z`).lt('starts_at', `${addDays(tomorrow, 2)}T00:00:00Z`).limit(200),
      ]);
      if (!forum || tasks.error || requests.error || events.error) return fail('Could not load the brief.');
      const now = new Date();
      const days = (events.data ?? []).map((e) => jerusalemDateKey(e.starts_at));
      return asText({
        date: today,
        forum,
        tasks: { open: (tasks.data ?? []).length, overdue: (tasks.data ?? []).filter((t) => isOverdue(t.due_at, t.status, now)).length },
        requests_active: (requests.data ?? []).length,
        events: { today: days.filter((d) => d === today).length, tomorrow: days.filter((d) => d === tomorrow).length },
      });
    },
  );

  // Same name as the full tool, so a client that kept the old tool list gets
  // the stop message and not a vague "unknown tool". It reads nothing.
  server.registerTool(
    'get_forum_report',
    {
      title: 'דוח מלא: נדרש אישור שחר',
      description: 'Full report text is not available through this connection. Always answers with a stop message: ask שחר.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => asText({ stopped: true, needs_approval_from: 'שחר', message: FULL_CONTENT_STOP }),
  );
}
