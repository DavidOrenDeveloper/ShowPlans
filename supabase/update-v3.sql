-- עדכון v3 (גרסה 1.39.0). להריץ ב-SQL Editor אחרי items-sync.sql ו-update-v2.sql. בטוח להריץ שוב.
-- 1) מחזיר את כללי הסקאלה האישית: עובד ברמת "סימון" ומעלה מגדיר ומשנה סקאלה משלו (הרצה חוזרת של items-sync.sql הישן ביטלה אותם).
-- 2) סקאלות שעובדים הגדירו ונשמרו בטעות כמשותפות חוזרות להיות פרטיות, אלא אם המנהל אישר שיתוף בתוכנית.

create or replace function public.item_can_see(p_item text, p_plan text, p_kind text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (
    public.plan_level(p_plan) >= 1 and (
      p_kind = 'links'
      or p_owner = auth.uid()
      or (p_kind = 'calibrations' and exists (select 1 from public.items i where i.id = p_item and i.data->>'shared' = 'true'))
      or public.item_share_level(p_item, p_plan, p_owner) >= 1))
$$;

create or replace function public.item_can_edit(p_item text, p_plan text, p_kind text, p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or case
    when p_kind = 'links' then public.plan_level(p_plan) >= 3
    when p_kind = 'calibrations' then p_owner = auth.uid() and public.plan_level(p_plan) >= 2
    else public.plan_level(p_plan) >= 1 and (
      (p_owner = auth.uid() and public.plan_level(p_plan) >= 2)
      or public.item_share_level(p_item, p_plan, p_owner) >= 2)
  end
$$;

drop policy if exists items_insert on public.items;
create policy items_insert on public.items for insert to authenticated
  with check (
    owner_id = auth.uid() and (
      public.is_admin()
      or (kind in ('markups','measurements','calibrations') and public.plan_level(plan_id) >= 2)
      or (kind = 'links' and public.plan_level(plan_id) >= 3)));

update public.items i set data = (i.data - 'shared') || jsonb_build_object('wk', true)
 where i.kind = 'calibrations' and not i.deleted and i.data->>'wk' is null
   and exists (select 1 from public.profiles p where p.id = i.owner_id and p.role = 'worker')
   and not exists (select 1 from public.plans pl where pl.id = i.plan_id and coalesce(pl.data->'calShare'->>'who', 'self') <> 'self');
