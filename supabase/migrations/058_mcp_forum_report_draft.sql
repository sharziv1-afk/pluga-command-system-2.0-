-- 058_mcp_forum_report_draft.sql
--
-- Lets the MCP connector fill in a platoon's daily forum report (approved by
-- שחר, 25.12.2026; src/lib/mcp/forumWrites.ts). SANDBOX first, then LIVE.
-- Idempotent. Needs 035. No row is changed.
--
-- 035 blocks every OAuth write to forum_daily_reports. This opens one thing:
-- an OAuth token may insert or update a PLATOON report that is not submitted
-- yet. The existing PERMISSIVE policies still decide whose report it is: the
-- owner's own, or any platoon's for a commander.
--
-- Still blocked for an OAuth token: delete ("oauth: no delete" is untouched),
-- submit, close, reopen, staff / company / squad reports, and any change to
-- the owner, date, units or metadata. A field that holds text cannot be
-- emptied. Nothing changes for the website (no client_id in its token).
--
-- To undo: recreate 035's "oauth: no insert" and "oauth: no update" on this
-- table, and drop the two policies below. Reports stay as they are.

begin;
set local lock_timeout = '5s';

drop policy if exists "oauth: insert open platoon report" on public.forum_daily_reports;
create policy "oauth: insert open platoon report" on public.forum_daily_reports
  as restrictive for insert to authenticated
  with check (
    not public.is_oauth_client_request()
    or (
      report_level = 'platoon'
      and status = 'in_progress'
      and coalesce(metadata ->> 'created_via', '') = 'mcp'
    )
  );

drop policy if exists "oauth: update open platoon report" on public.forum_daily_reports;
create policy "oauth: update open platoon report" on public.forum_daily_reports
  as restrictive for update to authenticated
  using (
    not public.is_oauth_client_request()
    or (report_level = 'platoon' and status in ('draft', 'in_progress'))
  )
  with check (
    not public.is_oauth_client_request()
    or (report_level = 'platoon' and status in ('draft', 'in_progress'))
  );

create or replace function public.guard_oauth_forum_report()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  -- The platoon form's own fields (FORUM_DRAFT_FIELDS in forumDraft.ts).
  v_fields text[] := array[
    'present_count', 'total_count', 'personnel', 'readiness', 'welfare',
    'medical', 'safety', 'discipline', 'logistics', 'personal_requests',
    'plan_vs_actual', 'network_and_knowledge', 'daily_lessons',
    'next_actions', 'personal_note'
  ];
  v_ignored text[] := array['content', 'summary_text', 'status', 'updated_at', 'updated_by'];
begin
  if not public.is_oauth_client_request() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if (new.content - v_fields) <> '{}'::jsonb then
      raise exception 'An OAuth client may only write the platoon report fields'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if (to_jsonb(new) - v_ignored) is distinct from (to_jsonb(old) - v_ignored)
     or (new.content - v_fields) is distinct from (old.content - v_fields) then
    raise exception 'An OAuth client may only write the platoon report fields'
      using errcode = '42501';
  end if;

  if exists (
    select 1
      from unnest(v_fields) as f(key)
     where coalesce(old.content ->> f.key, '') ~ '\S'
       and coalesce(new.content ->> f.key, '') !~ '\S'
  ) then
    raise exception 'An OAuth client may not empty a report field'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke execute on function public.guard_oauth_forum_report() from public, anon, authenticated;

drop trigger if exists forum_daily_reports_guard_oauth on public.forum_daily_reports;
create trigger forum_daily_reports_guard_oauth
  before insert or update on public.forum_daily_reports
  for each row execute function public.guard_oauth_forum_report();

-- Last: 035's block is lifted only once the rules above are in place.
drop policy if exists "oauth: no insert" on public.forum_daily_reports;
drop policy if exists "oauth: no update" on public.forum_daily_reports;

commit;
