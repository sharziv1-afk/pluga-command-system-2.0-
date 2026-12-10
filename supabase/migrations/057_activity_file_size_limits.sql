-- 057_activity_file_size_limits.sql
-- מ״פ, 10.12.2026: the free Supabase plan holds 1 GB of files and 5 GB of
-- downloads a month for the whole site — a heavy deck downloaded by every
-- commander eats that fast, and going over restricts the whole project, not
-- only the files. So:
--   any file  — at most 20 MB (was 50)
--   a PowerPoint deck — at most 10 MB. The page tells whoever picks a heavier
--             one to save it as PDF, which is usually several times lighter.
-- The page checks first (src/lib/activities/files.ts); the bucket and the
-- list's constraints hold the line for anything that skips the page.

update storage.buckets
   set file_size_limit = 20971520
 where id = 'activity-files';

alter table public.activity_files drop constraint if exists activity_files_size_bytes_check;
alter table public.activity_files add constraint activity_files_size_bytes_check
  check (size_bytes between 1 and 20971520);

alter table public.activity_files drop constraint if exists activity_files_slides_size;
alter table public.activity_files add constraint activity_files_slides_size
  check (
    mime_type not in (
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    )
    or size_bytes <= 10485760
  );
