-- חריגים (גרסה 1.33.0): הרשאה לעובד לראות / לסמן חריגים של כולם.
-- להריץ פעם אחת ב-Supabase: SQL Editor ← הדביקו ← Run. בטוח להרצה חוזרת.
-- בלי ההרצה האפליקציה עובדת: מנהל רואה הכל, ועובד רואה רק חריגים שהוא סימן או ששותפו איתו.

alter table public.profiles add column if not exists perms jsonb not null default '{}'::jsonb;

-- רק מנהל מעדכן פרופילים (מדיניות profiles_update הקיימת), ולכן עובד לא יכול לתת לעצמו הרשאה

-- רמת ההרשאה לחריגים של המשתמש הנוכחי: 0 ללא, 1 צפייה, 2 עריכה
create or replace function public.exc_level() returns int
language sql stable security definer set search_path = public as $$
  select case coalesce((select perms->>'exc' from public.profiles where id = auth.uid()), 'none')
    when 'edit' then 2 when 'view' then 1 else 0 end
$$;

create or replace function public.is_exc_item(p_item text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.items i where i.id = p_item and i.kind = 'markups' and i.data ? 'exc')
$$;

-- צפייה: הכללים הקיימים, ובנוסף חריגים של כולם למי שיש לו הרשאת חריגים וגישה לתוכנית
create or replace function public.item_can_see(p_item text, p_plan text, p_kind text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (
    public.plan_level(p_plan) >= 1 and (
      p_kind = 'links'
      or p_owner = auth.uid()
      or (p_kind = 'calibrations' and exists (select 1 from public.items i where i.id = p_item and i.data->>'shared' = 'true'))
      or public.item_share_level(p_item, p_plan, p_owner) >= 1
      or (p_kind = 'markups' and public.exc_level() >= 1 and public.is_exc_item(p_item))))
$$;

-- עריכה: הכללים הקיימים, ובנוסף חריגים של כולם למי שיש לו הרשאת עריכת חריגים והרשאת סימון בתוכנית
create or replace function public.item_can_edit(p_item text, p_plan text, p_kind text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or case
    when p_kind = 'links' then public.plan_level(p_plan) >= 3
    when p_kind = 'calibrations' then p_owner = auth.uid() and public.plan_level(p_plan) >= 2
    else public.plan_level(p_plan) >= 1 and (
      (p_owner = auth.uid() and public.plan_level(p_plan) >= 2)
      or public.item_share_level(p_item, p_plan, p_owner) >= 2
      or (p_kind = 'markups' and public.exc_level() >= 2 and public.plan_level(p_plan) >= 2 and public.is_exc_item(p_item)))
  end
$$;
