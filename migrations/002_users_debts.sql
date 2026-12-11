-- ════════════════════════════════════════════════════════════════════
-- 002: пользователи (владелец + развозчики), долги магазинов, защита данных
--
-- Запуск: Supabase → SQL Editor → New query → вставить всё → Run.
-- Скрипт можно запускать повторно: уже созданное он не ломает.
--
-- Перед запуском замени три пароля ниже (строки с 'ПАРОЛЬ_...').
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto with schema extensions;

-- ── Профили: кто есть кто ───────────────────────────────────────────
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  login      text not null unique,
  name       text not null,
  role       text not null check (role in ('owner','courier')),
  created_at timestamptz default now()
);

-- ── Магазин закреплён за развозчиком (пусто = магазин владельца) ────
alter table public.shops add column if not exists courier_id uuid references public.profiles(id) on delete set null;

-- ── Деньги, полученные в день развоза — прямо в строке продажи ───────
-- Старые продажи считались оплаченными сразу (Наличка/Каспи) — переносим,
-- чтобы долги начались с нуля. Перенос делается один раз, при добавлении колонок.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'sales' and column_name = 'paid_cash') then
    alter table public.sales add column paid_cash  numeric(12,2) not null default 0;
    alter table public.sales add column paid_kaspi numeric(12,2) not null default 0;
    update public.sales set
      paid_cash  = case when coalesce(payment_type,'Наличка') = 'Наличка' then greatest(0, (coalesce(quantity,0) - coalesce(returns,0)) * coalesce(price,0)) else 0 end,
      paid_kaspi = case when payment_type = 'Каспи' then greatest(0, (coalesce(quantity,0) - coalesce(returns,0)) * coalesce(price,0)) else 0 end;
  end if;
end $$;

-- ── Оплаты долга в другие дни и ручные поправки ─────────────────────
-- kind = 'extra'  — магазин отдал деньги за прошлые дни (вкладка «Долги»)
-- kind = 'adjust' — поправка баланса: плюс = уменьшить долг, минус = добавить долг
create table if not exists public.payments (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops(id) on delete cascade,
  date       date not null,
  amount     numeric(12,2) not null default 0,
  method     text not null default 'Наличка' check (method in ('Наличка','Каспи','Поправка')),
  kind       text not null default 'extra' check (kind in ('extra','adjust')),
  note       text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz default now()
);
create index if not exists payments_shop_date on public.payments(shop_id, date);

-- ── Вспомогательные функции для прав ────────────────────────────────
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner')
$$;

create or replace function public.can_shop(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner()
      or exists (select 1 from public.shops where id = p_shop and courier_id = auth.uid())
$$;

-- ── Создание пользователей и смена паролей ──────────────────────────
create or replace function public._create_user(p_login text, p_name text, p_password text, p_role text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id    uuid;
  v_email text := lower(trim(p_login)) || '@lepeshki.app';
begin
  select id into v_id from auth.users where email = v_email;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
            extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text,
            jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
            'email', now(), now(), now());
  end if;
  insert into public.profiles (id, login, name, role) values (v_id, lower(trim(p_login)), p_name, p_role)
  on conflict (id) do nothing;
  return v_id;
end $$;
revoke all on function public._create_user(text,text,text,text) from public, anon, authenticated;

-- Владелец добавляет развозчика из приложения
create or replace function public.create_staff(p_login text, p_name text, p_password text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Только владелец'; end if;
  if length(coalesce(p_password,'')) < 6 then raise exception 'Пароль минимум 6 символов'; end if;
  if exists (select 1 from public.profiles where login = lower(trim(p_login))) then
    raise exception 'Такой логин уже есть';
  end if;
  return public._create_user(p_login, p_name, p_password, 'courier');
end $$;
revoke all on function public.create_staff(text,text,text) from public, anon;
grant execute on function public.create_staff(text,text,text) to authenticated;

-- Владелец задаёт новый пароль развозчику
create or replace function public.set_staff_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_owner() then raise exception 'Только владелец'; end if;
  if length(coalesce(p_password,'')) < 6 then raise exception 'Пароль минимум 6 символов'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_user;
end $$;
revoke all on function public.set_staff_password(uuid,text) from public, anon;
grant execute on function public.set_staff_password(uuid,text) to authenticated;

-- Владелец меняет логин (себе или развозчику)
create or replace function public.set_staff_login(p_user uuid, p_login text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_login text := lower(trim(p_login));
  v_email text := lower(trim(p_login)) || '@lepeshki.app';
begin
  if not public.is_owner() then raise exception 'Только владелец'; end if;
  if v_login !~ '^[a-z0-9_.-]{3,}$' then raise exception 'Логин — латиницей или цифрами, от 3 символов'; end if;
  if exists (select 1 from public.profiles where login = v_login and id <> p_user) then raise exception 'Такой логин уже есть'; end if;
  update auth.users set email = v_email, updated_at = now() where id = p_user;
  update auth.identities set identity_data = identity_data || jsonb_build_object('email', v_email)
    where user_id = p_user and provider = 'email';
  update public.profiles set login = v_login where id = p_user;
end $$;
revoke all on function public.set_staff_login(uuid,text) from public, anon;
grant execute on function public.set_staff_login(uuid,text) to authenticated;

-- ── Баланс (долг) по магазинам ──────────────────────────────────────
-- debt_since — с какого дня висит неоплаченное (старые оплаты гасят старые продажи)
create or replace function public.shop_balances()
returns table (shop_id uuid, charged numeric, paid numeric, debt numeric, debt_since date, last_payment date)
language sql stable set search_path = public as $$
  with daily as (
    select sa.shop_id, d.date,
           sum((coalesce(sa.quantity,0) - coalesce(sa.returns,0)) * coalesce(sa.price,0)) as amt,
           sum(coalesce(sa.paid_cash,0) + coalesce(sa.paid_kaspi,0)) as got
    from public.sales sa join public.days d on d.id = sa.day_id
    group by sa.shop_id, d.date
  ),
  money as (
    select shop_id, date, got as amount, false as is_adjust from daily where got <> 0
    union all
    select shop_id, date, amount, kind = 'adjust' from public.payments
  ),
  ch as (select shop_id, sum(amt) as charged from daily group by shop_id),
  pa as (select shop_id, sum(amount) as paid, max(date) filter (where not is_adjust) as last_payment
         from money group by shop_id),
  bal as (
    select sh.id as shop_id, coalesce(ch.charged,0) as charged, coalesce(pa.paid,0) as paid,
           coalesce(ch.charged,0) - coalesce(pa.paid,0) as debt, pa.last_payment
    from public.shops sh left join ch on ch.shop_id = sh.id left join pa on pa.shop_id = sh.id
  ),
  cum as (
    select shop_id, date, amt, sum(amt) over (partition by shop_id order by date desc) as c
    from daily where amt > 0
  )
  select b.shop_id, b.charged, b.paid, b.debt,
         case when b.debt > 0 then
           (select min(c.date) from cum c where c.shop_id = b.shop_id and c.c - c.amt < b.debt)
         end,
         b.last_payment
  from bal b
$$;
grant execute on function public.shop_balances() to authenticated;

-- Чтобы бесплатная база не засыпала: внешний сервис раз в день вызывает ping()
create or replace function public.ping() returns int language sql stable as $$ select 1 $$;
grant execute on function public.ping() to anon, authenticated;

-- ── Защита данных (RLS) ─────────────────────────────────────────────
-- Без входа никто ничего не видит. Развозчик видит только свои магазины.
alter table public.profiles           enable row level security;
alter table public.shops              enable row level security;
alter table public.days               enable row level security;
alter table public.sales              enable row level security;
alter table public.payments           enable row level security;
alter table public.expenses           enable row level security;
alter table public.materials          enable row level security;
alter table public.expense_templates  enable row level security;
alter table public.expense_categories enable row level security;

do $$
declare r record;
begin
  -- убираем старые политики этих таблиц, чтобы скрипт можно было перезапускать
  for r in select policyname, tablename from pg_policies
           where schemaname = 'public'
             and tablename in ('profiles','shops','days','sales','payments','expenses','materials','expense_templates','expense_categories')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy profiles_read  on public.profiles for select to authenticated using (true);
create policy profiles_owner on public.profiles for update to authenticated using (public.is_owner()) with check (public.is_owner());

create policy shops_read  on public.shops for select to authenticated using (public.is_owner() or courier_id = auth.uid());
create policy shops_write on public.shops for all    to authenticated using (public.is_owner()) with check (public.is_owner());

create policy days_read   on public.days for select to authenticated using (true);
create policy days_insert on public.days for insert to authenticated with check (true);
create policy days_owner  on public.days for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy days_delete on public.days for delete to authenticated using (public.is_owner());

create policy sales_all    on public.sales    for all to authenticated using (public.can_shop(shop_id)) with check (public.can_shop(shop_id));
create policy payments_all on public.payments for all to authenticated using (public.can_shop(shop_id)) with check (public.can_shop(shop_id));

create policy expenses_owner   on public.expenses           for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy materials_owner  on public.materials          for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy templates_owner  on public.expense_templates  for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy categories_owner on public.expense_categories for all to authenticated using (public.is_owner()) with check (public.is_owner());

grant select, insert, update, delete on public.payments to authenticated;
grant select, update on public.profiles to authenticated;

-- ── Первые пользователи ─────────────────────────────────────────────
-- Логин вводится в приложении, пароль потом можно сменить в «Настройках».
select public._create_user('admin',  'Владелец',     'ПАРОЛЬ_ВЛАДЕЛЬЦА',  'owner');
select public._create_user('kurer1', 'Развозчик 1',  'ПАРОЛЬ_РАЗВОЗЧИКА1', 'courier');
select public._create_user('kurer2', 'Развозчик 2',  'ПАРОЛЬ_РАЗВОЗЧИКА2', 'courier');

select 'Готово ✓' as result;
