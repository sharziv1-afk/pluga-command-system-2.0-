import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { assignPlatoonReports } from '@/lib/forum/companyReport';
import { hasCommanderAccess } from '@/lib/permissions';
import { didRowsUpdate } from '@/lib/supabase/assertUpdated';
import { FORUM_DRAFT_FIELDS, FORUM_DRAFT_KEYS, planForumDraft, type ForumDraftField } from './forumDraft';
import {
  MCP_ORIGIN,
  asText,
  buildPlatoonSlots,
  reportStatusLabels,
  resolveDateKey,
  type AssignPlatoonReports,
  type ForumReportRow,
  type UnitLite,
} from './shape';
import { WRITE, audit, caller, clientIdOf, fail, ok, visibleUsers } from './writes';

/**
 * save_forum_report_draft (approved by שחר, 25.12.2026): fill in a platoon's
 * daily forum report. The signed-in user's own RLS decides whose report it
 * is, and migration 058 lets an OAuth token write only a platoon report that
 * is not submitted yet. It never submits, closes, deletes or empties.
 */

const text = (field: ForumDraftField) => z.string().trim().min(1).max(8000).optional().describe(FORUM_DRAFT_FIELDS[field]);
const count = (field: ForumDraftField) => z.number().int().min(0).max(999).optional().describe(FORUM_DRAFT_FIELDS[field]);

export function registerForumWriteTools(server: McpServer) {
  server.registerTool(
    'save_forum_report_draft',
    {
      title: 'שמירת טיוטת דוח פורום מחלקתי',
      description:
        'Create or update the draft of one platoon\'s daily leading-forum report (סיכום מ״מ), by date and platoon. ' +
        'Pass only the fields to write, in the user\'s own words; fields you leave out are not touched. ' +
        'An empty field is filled. A field that already holds other text is not replaced unless it is named in overwrite_fields: ' +
        'without that nothing at all is saved, and the current and proposed texts are returned to show the user. ' +
        'Text is replaced, not appended. It never submits, closes, deletes or empties: the report stays "בטיפול" until someone presses "הגש" on the site. ' +
        'A submitted or closed report is refused. A platoon commander can write only their own report; מ״פ, סמ״פ and מש״ד any platoon\'s. ' +
        'Changes real data: call get_forum_report first, show the user the date, the platoon and the exact text of each field, and get their confirmation before calling.',
      inputSchema: z.object({
        date: z.string().describe('YYYY-MM-DD, or "today" / "yesterday" / "tomorrow" (Asia/Jerusalem)'),
        platoon: z.number().int().min(1).max(4).describe('Platoon number 1-4'),
        present_count: count('present_count'),
        total_count: count('total_count'),
        personnel: text('personnel'),
        readiness: text('readiness'),
        welfare: text('welfare'),
        medical: text('medical'),
        safety: text('safety'),
        discipline: text('discipline'),
        logistics: text('logistics'),
        personal_requests: text('personal_requests'),
        plan_vs_actual: text('plan_vs_actual'),
        network_and_knowledge: text('network_and_knowledge'),
        daily_lessons: text('daily_lessons'),
        next_actions: text('next_actions'),
        personal_note: text('personal_note'),
        overwrite_fields: z
          .array(z.enum(FORUM_DRAFT_KEYS as [ForumDraftField, ...ForumDraftField[]]))
          .optional()
          .describe('Fields whose existing text the user agreed to replace'),
      }),
      annotations: WRITE,
    },
    async ({ date, platoon, overwrite_fields, ...fields }, ctx) => {
      const c = caller(ctx);
      let dateKey: string;
      try { dateKey = resolveDateKey(date); } catch (e) { return fail((e as Error).message); }
      if (!FORUM_DRAFT_KEYS.some((key) => fields[key] !== undefined)) return fail('Pass at least one report field to write.');

      const [users, { data: unitRows, error: unitsError }, { data: reportRows, error: reportsError }] = await Promise.all([
        visibleUsers(c),
        c.supabase.from('units').select('id,name'),
        c.supabase
          .from('forum_daily_reports')
          .select('id,report_date,report_level,staff_role,owner_user_id,status,content,summary_text,metadata,updated_at')
          .eq('report_date', dateKey)
          .eq('report_level', 'platoon'),
      ]);
      if (unitsError || reportsError) return fail('Could not load the forum reports. Nothing was saved.');

      const slots = buildPlatoonSlots(users, (unitRows ?? []) as UnitLite[]);
      const slot = slots[platoon - 1];
      const owner = users.find((u) => u.id === slot.ownerUserId);
      if (!owner) return fail(`No active מ״מ ${platoon} is assigned to ${slot.label}, or you cannot see them. Nothing was saved.`);
      if (owner.id !== c.profile.id && !hasCommanderAccess(c.profile.role, c.profile.permission_level)) {
        return fail(`You may write only your own platoon's report, not ${slot.label}. Nothing was saved.`);
      }

      const { byNumber } = (assignPlatoonReports as unknown as AssignPlatoonReports)((reportRows ?? []) as ForumReportRow[], slots);
      const report = byNumber.get(platoon) as (ForumReportRow & { summary_text: string | null }) | undefined;
      if (report && report.status !== 'draft' && report.status !== 'in_progress') {
        return fail(`The report of ${slot.label} for ${dateKey} is already "${reportStatusLabels[report.status]}" and is not changed here. A commander can return it for editing on the site. Nothing was saved.`);
      }

      const plan = planForumDraft(report?.content ?? {}, fields, overwrite_fields);
      if (plan.conflicts.length) {
        const carriedFrom = report?.metadata?.carried_forward_from_date;
        return {
          ...asText({
            ok: false,
            error: 'Nothing was saved: these fields already hold other text. Show the user both texts, and call again with the agreed ones in overwrite_fields.',
            ...(typeof carriedFrom === 'string' ? { note: `This draft was opened with the text of the ${carriedFrom} report.` } : {}),
            conflicts: plan.conflicts,
          }),
          isError: true,
        };
      }
      const base = { date: dateKey, platoon: slot.label, owner: owner.name };
      if (!plan.changes.length && report) return ok({ unchanged: true, report_id: report.id, ...base, status: reportStatusLabels[report.status] });

      const summary = typeof plan.content.personal_note === 'string' ? plan.content.personal_note.trim() : '';
      const before = Object.fromEntries(plan.changes.map((change) => [change.field, change.before]));
      const after = Object.fromEntries(plan.changes.map((change) => [change.field, change.after]));
      let reportId: string;

      if (!report) {
        // The same columns and metadata as the site's own first save.
        const { data, error } = await c.supabase
          .from('forum_daily_reports')
          .insert({
            report_date: dateKey,
            company_unit_id: owner.unit_id,
            platoon_unit_id: owner.unit_id,
            squad_unit_id: null,
            report_level: 'platoon',
            staff_role: null,
            parent_report_id: null,
            created_by: c.profile.id,
            owner_user_id: owner.id,
            status: 'in_progress',
            content: plan.content,
            summary_text: summary || null,
            whatsapp_text: null,
            metadata: {
              node_id: `platoon_${platoon}-summary`,
              node_label: `${slot.label} · סיכום מ״מ`,
              ui_gated_scope: true,
              created_for_by_commander: owner.id !== c.profile.id,
              created_for_user_name: owner.name,
              created_for_user_role: owner.role,
              created_via: MCP_ORIGIN,
              mcp_client_id: clientIdOf(ctx),
            },
          })
          .select('id')
          .single();
        if (error?.code === '23505') return fail('A report for this platoon and date was created a moment ago. Nothing was saved; read it with get_forum_report and call again.');
        if (error || !data) return fail('The report was not created — you may not have permission for this.');
        reportId = data.id;
      } else {
        reportId = report.id;
        // Only onto the version that was read, so nobody's newer edit is lost.
        const { data, error } = await c.supabase
          .from('forum_daily_reports')
          .update({ content: plan.content, status: 'in_progress', summary_text: summary || report.summary_text })
          .eq('id', report.id)
          .eq('updated_at', report.updated_at ?? '')
          .in('status', ['draft', 'in_progress'])
          .select('id');
        if (error) return fail('The report was not saved — you may not have permission for this.');
        if (!didRowsUpdate(data)) return fail('Nothing was saved: the report changed since it was read, or you may not edit it. Read it with get_forum_report and call again.');
      }

      await audit(c, ctx, {
        actionType: report ? 'forum_daily_report_updated' : 'forum_daily_report_created',
        entityType: 'forum_daily_report',
        entityId: reportId,
        previousValue: report ? { status: report.status, content: before } : null,
        newValue: { report_date: dateKey, platoon: slot.label, status: 'in_progress', content: after },
      });
      const [present, total] = [Number(plan.content.present_count), Number(plan.content.total_count)];
      return ok({
        [report ? 'updated' : 'created']: 'forum_report_draft',
        report_id: reportId,
        ...base,
        status: reportStatusLabels.in_progress,
        changes: plan.changes,
        still_empty: plan.empty.map((field) => FORUM_DRAFT_FIELDS[field]),
        ...(plan.content.total_count && present > total ? { warning: 'נוכחים גדול מסד״כ. כדאי לבדוק את המספרים.' } : {}),
        next: 'The report is not submitted. Open it on the site (/forum), check it and press "הגש".',
      });
    },
  );
}
