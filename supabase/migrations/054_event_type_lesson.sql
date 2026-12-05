-- 054_event_type_lesson.sql
-- מ״פ, 05.12.2026: a new kind of event in the schedule, "שיעור" (a lesson).
-- Added to event_type_enum right after 'training'. Nothing uses it in this
-- migration, so adding the value inside the migration's transaction is safe.

alter type public.event_type_enum add value if not exists 'lesson' after 'training';
