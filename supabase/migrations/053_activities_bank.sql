-- 053_activities_bank.sql
-- מ״פ, 04.12.2026: the help page becomes a bank of short activities a
-- commander can take and run with the platoon without much planning — a
-- get-to-know round, a team game, a short military drill. Anyone in the
-- company adds one; everyone sees all of them.
--
-- Who may do what:
--   read    — any active, approved user (current_app_user_id() is set)
--   add     — the same, as themselves (created_by = current_app_user_id())
--   edit / remove — whoever added it, or a commander (is_commander: מ״פ,
--             סמ״פ, מש״ד, level >= 90)
-- An OAuth client (Claude, ChatGPT) may read but not write, like the other
-- tables that have no MCP write tool.

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 2 and 120),
  category text not null default 'אחר' check (category in ('היכרות', 'גיבוש', 'צבאי', 'אחר')),
  duration_minutes integer not null check (duration_minutes between 1 and 600),
  summary text check (summary is null or char_length(summary) <= 300),
  equipment text check (equipment is null or char_length(equipment) <= 500),
  details text not null check (char_length(btrim(details)) between 1 and 6000),
  created_by uuid references public.users(id) on delete set null,
  -- Stamped by the trigger below: most users can read only their own row
  -- in users, so the page could not look the name up itself.
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists activities_created_at_idx on public.activities (created_at desc);

drop trigger if exists set_activities_updated_at on public.activities;
create trigger set_activities_updated_at
  before update on public.activities
  for each row execute function public.set_updated_at();

alter table public.activities enable row level security;

drop policy if exists "activities: active approved select" on public.activities;
create policy "activities: active approved select" on public.activities
  for select to authenticated
  using (public.current_app_user_id() is not null);

drop policy if exists "activities: insert own" on public.activities;
create policy "activities: insert own" on public.activities
  for insert to authenticated
  with check (created_by = public.current_app_user_id());

drop policy if exists "activities: update own or commander" on public.activities;
create policy "activities: update own or commander" on public.activities
  for update to authenticated
  using (created_by = public.current_app_user_id() or public.is_commander((select auth.uid())))
  -- stamp_activity_creator (below) keeps created_by from changing.
  with check (public.current_app_user_id() is not null);

drop policy if exists "activities: delete own or commander" on public.activities;
create policy "activities: delete own or commander" on public.activities
  for delete to authenticated
  using (created_by = public.current_app_user_id() or public.is_commander((select auth.uid())));

drop policy if exists "oauth: no insert" on public.activities;
create policy "oauth: no insert" on public.activities as restrictive
  for insert to authenticated with check (not public.is_oauth_client_request());
drop policy if exists "oauth: no update" on public.activities;
create policy "oauth: no update" on public.activities as restrictive
  for update to authenticated
  using (not public.is_oauth_client_request()) with check (not public.is_oauth_client_request());
drop policy if exists "oauth: no delete" on public.activities;
create policy "oauth: no delete" on public.activities as restrictive
  for delete to authenticated using (not public.is_oauth_client_request());

grant select, insert, update, delete on public.activities to authenticated;
revoke all on public.activities from anon;

-- On insert, record the adder's name; an edit never changes who added it.
-- security definer: it reads users.name, which RLS hides from most users.
create or replace function public.stamp_activity_creator()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by_name := (select u.name from public.users u where u.id = new.created_by);
    return new;
  end if;
  if new.created_by is distinct from old.created_by then
    raise exception 'an activity keeps the person who added it' using errcode = '42501';
  end if;
  new.created_by_name := old.created_by_name;
  return new;
end;
$$;

revoke execute on function public.stamp_activity_creator() from public, anon, authenticated;

drop trigger if exists stamp_activity_creator on public.activities;
create trigger stamp_activity_creator
  before insert or update on public.activities
  for each row execute function public.stamp_activity_creator();

-- Three to start with, added in the מ״פ's name.
insert into public.activities (title, category, duration_minutes, summary, equipment, details, created_by)
select v.title, v.category, v.duration_minutes, v.summary, v.equipment, v.details,
       (select u.id from public.users u
         where replace(u.role, chr(1524), '"') = U&'\05DE"\05E4' and u.status = 'active'
         order by u.permission_level desc limit 1)
  from (values
    (
      'החפץ שלי — שיחת היכרות', 'היכרות', 35,
      'כל חייל מוציא חפץ אחד מהכיס או מהתיק ומספר דרכו משהו על עצמו.',
      'אין — חפץ אישי של כל חייל',
      E'מטרה: היכרות ראשונה ותחילת תחושת שייכות בכיתה.\n\nמהלך:\n1. יושבים במעגל. המפקד פותח ראשון ומדגים — הפתיחות שלו קובעת את הרמה של כולם.\n2. כל חייל מוציא חפץ אחד (מפתחות, צמיד, תמונה בטלפון) ומספר: מה זה, למה זה איתו, ודבר אחד עליו שאף אחד פה עוד לא יודע.\n3. אחרי כל דובר — שאלה אחת מהקבוצה.\n4. סיכום מפקד: דבר אחד משותף שגילינו על הכיתה.\n\nדגשים:\n• כ־3 דקות לחייל — לשמור על שעון.\n• אף אחד לא חייב לחשוף. מותר "פאס" ולחזור בסוף.'
    ),
    (
      'משחק קים — ציוד צבאי', 'צבאי', 15,
      'מציגים פריטי ציוד לדקה, מכסים, והכיתה צריכה לזכור כמה שיותר. תרגיל תצפית וזיכרון.',
      '15–20 פריטי ציוד (מחסנית, פנס, מצפן, תחבושת אישית, כפפות…), שמיכה לכיסוי, דף ועט לכל זוג',
      E'מטרה: חידוד תצפית, ריכוז וזיכרון — משמש גם באימוני צלפים וקומנדו.\n\nמהלך:\n1. המפקד פורס את הפריטים על שמיכה ומכסה.\n2. חושפים ל־60 שניות. מסתכלים בלי לכתוב.\n3. מכסים. כל זוג רושם כמה שיותר פריטים תוך 2 דקות.\n4. סבב שני: מוציאים או מזיזים 2–3 פריטים — מי מזהה מה השתנה?\n5. בודקים יחד. הזוג המנצח בוחר את הציוד לסבב הבא.\n\nדגשים:\n• להתחיל ב־15 פריטים ולהעלות.\n• לחבר בסוף לשטח: מה רואים בתצפית של דקה על ציר.'
    ),
    (
      'שפצור ציוד בזוגות', 'צבאי', 20,
      'כל חייל בודק ומתקן את הציוד של בן הזוג לפי רשימה קצרה, ובסוף מבחן קפיצה.',
      'הציוד האישי (ווסט, קסדה, מימיות), אזיקונים, נייר דבק, רשימת בדיקה',
      E'מטרה: כשירות ציוד ואחריות הדדית — "אני אחראי על הציוד של מי שלידי".\n\nמהלך:\n1. מתחלקים לזוגות ומחליפים ציוד.\n2. 10 דקות בדיקה ותיקון: רצועות ואבזמים, סדר כיסים קבוע, מימיות מלאות, תחבושת אישית במקום, שום דבר לא מקשקש.\n3. מתקנים במקום: אזיקון, דבק, הידוק רצועה.\n4. בדיקת מ״כ: קפיצה במקום — כל דבר שמקשקש זו נקודה לזוג.\n5. סבב סיכום: הבעיה הנפוצה שמצאנו ואיך מונעים אותה.\n\nדגשים:\n• לעשות לפני יציאה לשטח, לא אחרי.\n• אפשר להפוך לתחרות בין כיתות.'
    )
  ) as v(title, category, duration_minutes, summary, equipment, details)
 where not exists (select 1 from public.activities a where a.title = v.title);
