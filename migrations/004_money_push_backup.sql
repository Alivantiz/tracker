-- ════════════════════════════════════════════════════════════════════
-- 004: сдача денег развозчиками, телефоны магазинов, напоминания,
--      резервные копии.
-- Запуск: Supabase → SQL Editor → New query → вставить всё → Run.
-- Можно запускать повторно.
-- ВНИМАНИЕ: после повторного запуска этого файла запусти 005 и 006,
-- иначе перестанут работать резервная копия и напоминания (006 хранит ключ робота как хеш).
-- ════════════════════════════════════════════════════════════════════

-- ── Телефон магазина (для напоминаний о долге в WhatsApp) ──
alter table public.shops add column if not exists phone text;

-- ── Кто принял деньги по продаже ──
alter table public.sales add column if not exists collected_by uuid references public.profiles(id) on delete set null;

create or replace function public.sales_collected_by() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.paid_cash,0) + coalesce(new.paid_kaspi,0) > 0 then new.collected_by := auth.uid(); end if;
  elsif new.paid_cash is distinct from old.paid_cash or new.paid_kaspi is distinct from old.paid_kaspi then
    new.collected_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists sales_collected_by on public.sales;
create trigger sales_collected_by before insert or update on public.sales
  for each row execute function public.sales_collected_by();

-- ── Настройки приложения (закрыты от всех, читают только функции) ──
create table if not exists public.app_config (key text primary key, value text not null);
alter table public.app_config enable row level security;
insert into public.app_config(key, value) values ('handover_since', current_date::text) on conflict (key) do nothing;
insert into public.app_config(key, value) values ('robot_key', 'КЛЮЧ_РОБОТА')
  on conflict (key) do update set value = excluded.value;

-- ── Сдача наличных развозчиком владельцу ──
create table if not exists public.handovers (
  id         uuid primary key default gen_random_uuid(),
  courier_id uuid not null references public.profiles(id) on delete restrict,
  date       date not null default current_date,
  amount     numeric(12,2) not null check (amount > 0),
  note       text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz default now()
);
alter table public.handovers enable row level security;
drop policy if exists handovers_read  on public.handovers;
drop policy if exists handovers_write on public.handovers;
create policy handovers_read  on public.handovers for select to authenticated using (public.is_owner() or courier_id = auth.uid());
create policy handovers_write on public.handovers for all    to authenticated using (public.is_owner()) with check (public.is_owner());

-- Наличные на руках у развозчиков: собрал − сдал (считается с даты запуска этой функции)
create or replace function public.courier_cash()
returns table (courier_id uuid, name text, cash numeric, kaspi numeric, handed numeric, on_hand numeric, last_handover date)
language sql stable security definer set search_path = public as $$
  with since as (select value::date as d from app_config where key = 'handover_since'),
  s as (
    select sa.collected_by as uid, sum(coalesce(sa.paid_cash,0)) as cash, sum(coalesce(sa.paid_kaspi,0)) as kaspi
    from sales sa join days d on d.id = sa.day_id, since
    where d.date >= since.d and sa.collected_by is not null group by 1
  ),
  p as (
    select created_by as uid,
           sum(amount) filter (where method = 'Наличка') as cash,
           sum(amount) filter (where method = 'Каспи') as kaspi
    from payments, since where kind = 'extra' and date >= since.d and created_by is not null group by 1
  ),
  h as (select courier_id as uid, sum(amount) as handed, max(date) as last from handovers group by 1)
  select pr.id, pr.name,
         coalesce(s.cash,0) + coalesce(p.cash,0),
         coalesce(s.kaspi,0) + coalesce(p.kaspi,0),
         coalesce(h.handed,0),
         coalesce(s.cash,0) + coalesce(p.cash,0) - coalesce(h.handed,0),
         h.last
  from profiles pr
  left join s on s.uid = pr.id left join p on p.uid = pr.id left join h on h.uid = pr.id
  where pr.role = 'courier' and (public.is_owner() or pr.id = auth.uid())
$$;
grant execute on function public.courier_cash() to authenticated;

-- ── Подписки на уведомления (каждый видит только свои) ──
create table if not exists public.push_subs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz default now()
);
alter table public.push_subs enable row level security;
drop policy if exists push_subs_own on public.push_subs;
create policy push_subs_own on public.push_subs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Функции для «робота» (Cloudflare): работают только с секретным ключом ──
create or replace function public._robot_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_config where key = 'robot_key' and value = p_key and value not like 'КЛЮЧ%')
$$;
revoke execute on function public._robot_ok(text) from public, anon, authenticated;

-- Кому и что напомнить вечером: сколько магазинов не внесено сегодня, сколько давних долгов
create or replace function public.robot_push_targets(p_key text)
returns table (endpoint text, p256dh text, auth text, role text, unfilled int, overdue int)
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'UTC' + interval '5 hours')::date;
begin
  if not public._robot_ok(p_key) then raise exception 'нет доступа'; end if;
  return query
  with filled as (
    select sa.shop_id from sales sa join days d on d.id = sa.day_id
    where d.date = today and (coalesce(sa.quantity,0) > 0 or coalesce(sa.returns,0) > 0 or coalesce(sa.bonus,0) > 0)
  ),
  bal as (select * from public.shop_balances())
  select ps.endpoint, ps.p256dh, ps.auth, pr.role,
    (select count(*)::int from shops sh
       where not sh.archived and (pr.role = 'owner' or sh.courier_id = pr.id)
         and sh.id not in (select shop_id from filled)),
    (select count(*)::int from bal b join shops sh on sh.id = b.shop_id
       where b.debt > 0.5 and b.debt_since <= today - 3 and (pr.role = 'owner' or sh.courier_id = pr.id))
  from push_subs ps join profiles pr on pr.id = ps.user_id;
end $$;

create or replace function public.robot_push_remove(p_key text, p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._robot_ok(p_key) then raise exception 'нет доступа'; end if;
  delete from push_subs where endpoint = p_endpoint;
end $$;

-- Полная копия данных (раз в неделю робот сохраняет её у себя)
create or replace function public.robot_backup(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._robot_ok(p_key) then raise exception 'нет доступа'; end if;
  return jsonb_build_object(
    'made_at',  now(),
    'profiles', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from profiles t),
    'shops',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from shops t),
    'days',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from days t),
    'sales',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from sales t),
    'payments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from payments t),
    'expenses', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from expenses t),
    'handovers',(select coalesce(jsonb_agg(to_jsonb(t)), '[]') from handovers t),
    'materials',(select coalesce(jsonb_agg(to_jsonb(t)), '[]') from materials t),
    'expense_templates', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from expense_templates t)
  );
end $$;

revoke execute on function public.robot_push_targets(text) from public;
revoke execute on function public.robot_push_remove(text, text) from public;
revoke execute on function public.robot_backup(text) from public;
grant execute on function public.robot_push_targets(text) to anon;
grant execute on function public.robot_push_remove(text, text) to anon;
grant execute on function public.robot_backup(text) to anon;

select 'Готово ✓' as result;
