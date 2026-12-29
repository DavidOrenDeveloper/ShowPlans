-- עדכון v4 (גרסה 1.44.0). להריץ ב-SQL Editor אחרי כל הקבצים הקודמים. בטוח להריץ שוב.
-- הסרת גישה ומחיקת עובד שאפשר לחזור מהן: שום הרשאה או שיתוף לא נמחקים, רק נרשם על העובד שהוא מוקפא.
-- ההחזרה מנקה את הרישום, ולכן הכול חוזר בדיוק כמו שהיה, כמעט בלי תעבורה.
--   blocked_at = כל הגישה הוסרה (החשבון פעיל, לא רואים כלום)   ·   removed_at = העובד נמחק (גם הכניסה חסומה)

alter table public.profiles add column if not exists blocked_at timestamptz;
alter table public.profiles add column if not exists removed_at timestamptz;

create or replace function public.is_frozen(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = u and (removed_at is not null or (blocked_at is not null and role <> 'admin')))
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and removed_at is null)
$$;

create or replace function public.folder_level_for(u uuid, fid text) returns int
language sql stable security definer set search_path = public as $$
  select case
    when public.is_frozen(u) then 0
    when exists (select 1 from public.profiles where id = u and role = 'admin') then 4
    when fid is null then 0
    else coalesce((
      with recursive up(id, parent_id, depth) as (
        select id, parent_id, 0 from public.folders where id = fid
        union all
        select f.id, f.parent_id, up.depth + 1 from public.folders f join up on f.id = up.parent_id where up.depth < 60
      )
      select public.lvl(g.level) from public.grants g join up on g.folder_id = up.id
      where g.user_id = u
      order by up.depth asc
      limit 1
    ), 0)
  end
$$;

create or replace function public.plan_level_for(u uuid, pid text) returns int
language sql stable security definer set search_path = public as $$
  select case
    when public.is_frozen(u) then 0
    when exists (select 1 from public.profiles where id = u and role = 'admin') then 4
    else coalesce(
      (select public.lvl(g.level) from public.grants g where g.user_id = u and g.plan_id = pid limit 1),
      (select public.folder_level_for(u, p.folder_id) from public.plans p where p.id = pid),
      0)
  end
$$;

create or replace function public.folder_visible(fid text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (not public.is_frozen(auth.uid()) and (public.folder_level(fid) >= 1 or exists (
    with recursive down(id, depth) as (
      select id, 0 from public.folders where id = fid
      union all
      select f.id, d.depth + 1 from public.folders f join down d on f.parent_id = d.id where d.depth < 60
    )
    select 1 from public.plans p
      where p.folder_id in (select id from down) and not p.deleted and public.plan_level(p.id) >= 1
    union all
    select 1 from public.grants g
      where g.user_id = auth.uid() and g.level <> 'none' and g.folder_id in (select id from down)
  )))
$$;

-- עובד מוקפא נשאר ברשימת השמות (כדי שהשם שלו ימשיך להופיע על הסימונים שלו), עם role = 'blocked' / 'removed'
create or replace function public.people() returns table(id uuid, display_name text, email text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, case when public.is_admin() then p.email end,
    case when p.removed_at is not null then 'removed' when p.blocked_at is not null and p.role <> 'admin' then 'blocked' else p.role end
  from public.profiles p
  where auth.uid() is not null and (
    public.is_admin()
    or p.id = auth.uid()
    or (not public.is_frozen(auth.uid()) and (
      exists (select 1 from public.grants g where g.user_id = auth.uid() and g.level = 'edit')
      or p.id in (select i.owner_id from public.item_shares s join public.items i on i.id = s.item_id where s.user_id = auth.uid())
      or p.id in (select a.author_id from public.author_shares a where a.viewer_id = auth.uid()))))
$$;

-- מנהל בלבד. p_action: 'block' / 'unblock' (הסרת כל הגישה / החזרתה), 'remove' / 'restore' (מחיקת עובד / שחזורו)
create or replace function public.set_worker_state(p_user uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.profiles; ban boolean := true;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'אי אפשר לשנות את החשבון של עצמך'; end if;
  if p_action not in ('block','unblock','remove','restore') then raise exception 'פעולה לא תקינה'; end if;
  update public.profiles set
    blocked_at = case p_action when 'block' then coalesce(blocked_at, now()) when 'unblock' then null else blocked_at end,
    removed_at = case p_action when 'remove' then coalesce(removed_at, now()) when 'restore' then null else removed_at end
    where id = p_user returning * into r;
  if not found then raise exception 'העובד לא נמצא'; end if;
  if p_action in ('remove','restore') then
    begin -- חסימת הכניסה. גם אם היא לא מתאפשרת, העובד לא רואה כלום (is_frozen)
      update auth.users set banned_until = case p_action when 'remove' then timestamptz '2999-01-01' end where id = p_user;
    exception when others then ban := false;
    end;
  end if;
  -- נגיעה בהרשאה אחת בלי לשנות אותה: המכשיר של העובד מקבל עדכון חי ומתעדכן מיד
  update public.grants set level = level where id = (select g.id from public.grants g where g.user_id = p_user limit 1);
  return jsonb_build_object('blocked_at', r.blocked_at, 'removed_at', r.removed_at, 'ban', ban);
end $$;

-- ---------- הרשאת חריגים ----------
-- update-v3.sql דרס את הכללים של exceptions.sql, ועובדים עם הרשאת חריגים הפסיקו לראות חריגים של אחרים. כאן שני הכללים יחד.
alter table public.profiles add column if not exists perms jsonb not null default '{}'::jsonb;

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

revoke execute on function public.is_frozen(uuid), public.folder_level_for(uuid, text), public.plan_level_for(uuid, text) from public, anon, authenticated;
revoke execute on function public.is_admin(), public.folder_visible(text), public.people(), public.set_worker_state(uuid, text) from public, anon;
grant execute on function public.is_admin(), public.folder_visible(text), public.people(), public.set_worker_state(uuid, text) to authenticated;

notify pgrst, 'reload schema';
