import type { SupabaseClient } from '@supabase/supabase-js';

export type AuditActionType =
  | 'request_created'
  | 'request_status_changed'
  | 'request_assigned'
  | 'request_comment_added'
  | 'request_deleted'
  | 'request_updated'
  | 'gap_created'
  | 'gap_status_changed'
  | 'gap_converted_to_request'
  | 'user_invited'
  | 'user_updated'
  | 'user_blocked'
  | 'user_unblocked'
  | 'task_created'
  | 'task_updated'
  | 'task_status_changed'
  | 'task_deleted'
  | 'event_created'
  | 'event_status_changed'
  | 'event_deleted'
  | 'event_updated'
  | 'forum_post_created'
  | 'forum_post_updated'
  | 'forum_daily_summary_created'
  | 'forum_daily_summary_updated'
  | 'forum_daily_summary_closed'
  | 'forum_daily_report_created'
  | 'forum_daily_report_updated'
  | 'forum_daily_report_submitted'
  | 'forum_daily_report_closed'
  | 'forum_daily_report_reopened'
  | 'forum_daily_report_reset'
  | 'forum_daily_report_deleted'
  | 'forum_daily_report_carried_forward'
  | 'forum_daily_report_save_blocked'
  | 'forum_company_report_generated'
  | 'forum_company_report_saved'
  | 'forum_daily_forum_published'
  | 'tracking_soldier_created'
  | 'tracking_soldier_updated'
  | 'tracking_item_created'
  | 'tracking_item_updated'
  | 'tracking_record_updated'
  | 'tracking_week_created'
  | 'tracking_week_updated'
  | 'tracking_exported'
  | 'mentoring_entry_created'
  | 'mentoring_entry_updated'
  | 'mentoring_entry_converted_to_task'
  | 'mentoring_entry_deleted'
  | 'activity_created'
  | 'activity_updated'
  | 'activity_deleted'
  | 'activity_file_added'
  | 'activity_file_removed';

export interface CreateAuditLogParams {
  userId: string;
  userName: string;
  userRole: string;
  actionType: AuditActionType;
  entityType:
    | 'request'
    | 'gap'
    | 'user'
    | 'task'
    | 'event'
    | 'forum_post'
    | 'forum_daily_summary'
    | 'forum_daily_report'
    | 'tracking_soldier'
    | 'tracking_item'
    | 'tracking_record'
    | 'tracking_week'
    | 'tracking_export'
    | 'mentoring_entry'
    | 'activity';
  entityId: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
}

export async function createAuditLog(
  supabase: SupabaseClient,
  params: CreateAuditLogParams,
): Promise<void> {
  try {
    const { error } = await supabase.from('audit_logs').insert({
      user_id: params.userId,
      user_name: params.userName,
      user_role: params.userRole,
      action_type: params.actionType,
      entity_type: params.entityType,
      entity_id: params.entityId,
      previous_value: params.previousValue ?? null,
      new_value: params.newValue ?? null,
    });

    if (error) console.warn('[audit] insert failed');
  } catch {
    // Error messages can contain rejected row data or request credentials.
    // Keep the failure observable without echoing any server-supplied content.
    console.warn('[audit] insert failed');
  }
}
