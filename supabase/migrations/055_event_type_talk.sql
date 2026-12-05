-- 055_event_type_talk.sql
-- מ״פ, 05.12.2026: like "שיעור" (054), a new kind of event, "שיחה" (a talk).
-- Added to event_type_enum right after 'lesson'. Nothing uses it in this
-- migration, so adding the value inside the migration's transaction is safe.

alter type public.event_type_enum add value if not exists 'talk' after 'lesson';
