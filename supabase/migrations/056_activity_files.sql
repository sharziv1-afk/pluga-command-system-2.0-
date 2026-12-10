-- 056_activity_files.sql
-- מ״פ, 10.12.2026: the activities bank also holds files — a PDF, a Word
-- document, a PowerPoint deck (an education lesson plan, for one) — that
-- anyone signed in can download.
--
-- Files hang on an activity: the card says what it is and how long it takes,
-- the files carry the material. An activity may now be a file alone, with no
-- written "איך מעבירים" (details becomes optional; the page asks for text or
-- at least one file). A new category, "חינוך", holds the lesson plans.
--
-- Where the bytes live: a private Storage bucket, activity-files. A file is
-- stored at "<activity id>/<random>.<ext>" — Storage keys cannot hold Hebrew,
-- so the name people see is kept in activity_files.file_name. Downloads go
-- through short-lived signed links; the bucket is never public.
--
-- Who may do what (the same as the activity itself, migration 053):
--   download / see the list — any active, approved user
--   add / remove a file — whoever added the activity, or a commander
--             (is_commander: מ״פ, סמ״פ, מש״ד)
-- An OAuth client (Claude, ChatGPT) may read the list but not add or remove.
--
-- Removing a file or an activity removes the bytes through the Storage API
-- from the page: Supabase refuses a direct delete from storage.objects.

-- 1. The activity itself: "חינוך", and details optional.
alter table public.activities drop constraint if exists activities_category_check;
alter table public.activities add constraint activities_category_check
  check (category in ('היכרות', 'גיבוש', 'צבאי', 'חינוך', 'אחר'));

alter table public.activities alter column details drop not null;
alter table public.activities drop constraint if exists activities_details_check;
alter table public.activities add constraint activities_details_check
  check (details is null or char_length(btrim(details)) between 1 and 6000);

-- 2. Who may add or remove an activity's files: its adder or a commander.
-- security definer so it reads activities.created_by the same way from the
-- table's policies and from storage.objects'. Takes the folder name as text:
-- a key whose folder is not an activity id is simply "no".
create or replace function public.can_manage_activity(p_activity_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.activities a
     where a.id::text = p_activity_id
       and (a.created_by = public.current_app_user_id()
            or public.is_commander((select auth.uid())))
  );
$$;

revoke execute on function public.can_manage_activity(text) from public, anon;
grant execute on function public.can_manage_activity(text) to authenticated;

-- 3. The files' list.
create table if not exists public.activity_files (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.activities(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null check (char_length(btrim(file_name)) between 1 and 200),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 52428800),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- The bytes sit in the activity's own folder, so the Storage policies
  -- below and this row agree on which activity a file belongs to.
  constraint activity_files_path_in_activity_folder
    check (storage_path like activity_id::text || '/%')
);

create index if not exists activity_files_activity_idx on public.activity_files (activity_id, created_at);

alter table public.activity_files enable row level security;

drop policy if exists "activity_files: active approved select" on public.activity_files;
create policy "activity_files: active approved select" on public.activity_files
  for select to authenticated
  using (public.current_app_user_id() is not null);

drop policy if exists "activity_files: insert by activity manager" on public.activity_files;
create policy "activity_files: insert by activity manager" on public.activity_files
  for insert to authenticated
  with check (created_by = public.current_app_user_id() and public.can_manage_activity(activity_id::text));

drop policy if exists "activity_files: delete by activity manager" on public.activity_files;
create policy "activity_files: delete by activity manager" on public.activity_files
  for delete to authenticated
  using (public.can_manage_activity(activity_id::text));

drop policy if exists "oauth: no insert" on public.activity_files;
create policy "oauth: no insert" on public.activity_files as restrictive
  for insert to authenticated with check (not public.is_oauth_client_request());
drop policy if exists "oauth: no delete" on public.activity_files;
create policy "oauth: no delete" on public.activity_files as restrictive
  for delete to authenticated using (not public.is_oauth_client_request());

-- No update: a file is added or removed, never rewritten.
grant select, insert, delete on public.activity_files to authenticated;
revoke all on public.activity_files from anon;

-- 4. The bucket: private, 50 MB a file, documents and pictures only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'activity-files', 'activity-files', false, 52428800,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg',
    'image/png'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "activity-files: active approved read" on storage.objects;
create policy "activity-files: active approved read" on storage.objects
  for select to authenticated
  using (bucket_id = 'activity-files' and public.current_app_user_id() is not null);

drop policy if exists "activity-files: upload by activity manager" on storage.objects;
create policy "activity-files: upload by activity manager" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'activity-files'
    and not public.is_oauth_client_request()
    and public.can_manage_activity((storage.foldername(name))[1])
  );

drop policy if exists "activity-files: remove by activity manager" on storage.objects;
create policy "activity-files: remove by activity manager" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'activity-files'
    and not public.is_oauth_client_request()
    and public.can_manage_activity((storage.foldername(name))[1])
  );
