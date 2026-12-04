-- 052_platoon_commanders_add_weeks.sql
-- מ״פ, 30.11.2026: the platoon commanders (מ״מ) need to open a new tracking
-- week, as the מש״ד can since 051. They can already add tracking items and
-- edit the ones they created (049); weeks were still commanders only.
--
-- Same shape as 049's items: a מ״מ may add a week, with created_by set to
-- themselves, and edit only the weeks they created. Weeks are shared by the
-- whole company, so a week a מ״מ opens is seen by everyone, as an item is.
-- Commanders keep their policies unchanged.

drop policy if exists "tracking_weeks: platoon commander insert" on public.tracking_weeks;
create policy "tracking_weeks: platoon commander insert" on public.tracking_weeks
  for insert to authenticated
  with check (
    public.is_platoon_commander((select auth.uid()))
    and created_by = public.current_app_user_id()
  );

drop policy if exists "tracking_weeks: platoon commander update own" on public.tracking_weeks;
create policy "tracking_weeks: platoon commander update own" on public.tracking_weeks
  for update to authenticated
  using (
    public.is_platoon_commander((select auth.uid()))
    and created_by = public.current_app_user_id()
  )
  with check (
    public.is_platoon_commander((select auth.uid()))
    and created_by = public.current_app_user_id()
  );
