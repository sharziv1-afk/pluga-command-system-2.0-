-- 051_masd_company_command_access.sql
-- מ״פ, 30.11.2026: the מש״ד (the company commander's assistant, in charge of
-- training) needs almost everything the מ״פ has: add tracking items, weeks
-- and soldiers, and see and run the whole company's tasks, requests,
-- schedule, forum and gaps. Two things stay out: the mentoring log, and
-- managing users.
--
-- The app's screens already treat מש״ד as company-wide
-- (hasCompanyWideUiAccess), but the database didn't: is_commander() passed
-- only מ״פ, סמ״פ or permission_level >= 90, and מש״ד is 85. So the screens
-- offered him actions the database then refused.
--
-- 1. is_user_admin() keeps the old is_commander() rule (מ״פ, סמ״פ,
--    level >= 90). The users write policies, the users trigger guard and the
--    audit log read now use it, so user management does not widen.
-- 2. is_commander() also passes an active, approved מש״ד. Every policy that
--    calls it widens to him, and is_tracking_commander() calls it, so the
--    tracking items, weeks and soldiers follow.
-- 3. The mentoring log is untouched: is_company_commander(), מ״פ only.

-- 1. The old rule under a new name, for user management.
create or replace function public.is_user_admin(auth_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role       text;
  v_status     text;
  v_approval   text;
  v_level      integer;
  v_normalized text;
begin
  select role, status, role_approval_status, permission_level
    into v_role, v_status, v_approval, v_level
    from public.users
   where auth_user_id = auth_id
   limit 1;

  if not found then
    return false;
  end if;

  if v_status <> 'active' or v_approval <> 'approved' then
    return false;
  end if;

  v_normalized := replace(v_role, chr(1524), '"');

  return v_normalized in (U&'\05DE"\05E4', U&'\05E1\05DE"\05E4') or v_level >= 90;
end;
$$;

revoke execute on function public.is_user_admin(uuid) from public;
revoke execute on function public.is_user_admin(uuid) from anon;
grant execute on function public.is_user_admin(uuid) to authenticated;

-- 2. is_commander(): the same, plus מש״ד.
create or replace function public.is_commander(auth_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role       text;
  v_status     text;
  v_approval   text;
  v_level      integer;
  v_normalized text;
begin
  select role, status, role_approval_status, permission_level
    into v_role, v_status, v_approval, v_level
    from public.users
   where auth_user_id = auth_id
   limit 1;

  if not found then
    return false;
  end if;

  if v_status <> 'active' or v_approval <> 'approved' then
    return false;
  end if;

  -- Gershayim, geresh and the curly quotes all become ", and spaces go, so
  -- מש״ד, מש"ד and "מש" ד" are the same role.
  v_normalized := replace(
    btrim(translate(coalesce(v_role, ''),
      chr(1524) || chr(1523) || chr(39) || chr(34) || chr(180) || chr(8220) || chr(8221),
      '"""""""')),
    ' ', '');

  return v_normalized in (U&'\05DE"\05E4', U&'\05E1\05DE"\05E4', U&'\05DE\05E9"\05D3')
    or v_level >= 90;
end;
$$;

-- 3. User management stays with מ״פ / סמ״פ / level >= 90.
drop policy if exists "users: commander insert" on public.users;
create policy "users: commander insert" on public.users
  for insert to authenticated
  with check (public.is_user_admin((select auth.uid())) and auth_user_id is null);

drop policy if exists "users: commander update all" on public.users;
create policy "users: commander update all" on public.users
  for update to authenticated
  using (public.is_user_admin((select auth.uid())))
  with check (public.is_user_admin((select auth.uid())));

drop policy if exists "audit_logs: commander select all" on public.audit_logs;
create policy "audit_logs: commander select all" on public.audit_logs
  for select to authenticated
  using (public.is_user_admin((select auth.uid())));

-- The trigger guard on users: same body, is_user_admin() in place of
-- is_commander(), so a מש״ד cannot change anyone's role, unit or level.
create or replace function public.guard_users_sensitive_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_id uuid := auth.uid();
begin
  if v_auth_id is null or public.is_user_admin(v_auth_id) then
    return new;
  end if;

  if new.auth_user_id is distinct from v_auth_id then
    raise exception 'users auth_user_id must match the authenticated user';
  end if;

  if tg_op = 'INSERT' then
    if new.permission_level <> 0
       or new.role_approval_status <> 'pending'
       or new.status <> 'pending' then
      raise exception 'new profiles require pending approval defaults';
    end if;
    return new;
  end if;

  if old.auth_user_id is null and new.auth_user_id = v_auth_id then
    if new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.unit_id is distinct from old.unit_id
       or new.commanded_unit_id is distinct from old.commanded_unit_id
       or new.permission_level is distinct from old.permission_level
       or new.role_approval_status is distinct from old.role_approval_status
       or new.status is distinct from old.status then
      raise exception 'users sensitive fields are managed by the approval flow';
    end if;
    return new;
  end if;

  if old.auth_user_id is distinct from v_auth_id
     or new.email is distinct from old.email
     or new.role is distinct from old.role
     or new.unit_id is distinct from old.unit_id
     or new.commanded_unit_id is distinct from old.commanded_unit_id
     or new.permission_level is distinct from old.permission_level
     or new.role_approval_status is distinct from old.role_approval_status
     or new.status is distinct from old.status then
    raise exception 'users sensitive fields are managed by the approval flow';
  end if;

  return new;
end;
$$;
