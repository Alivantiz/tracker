-- ════════════════════════════════════════════════════════════════════
-- 005: очистка записей: всё по выбранный день или отрезок между двумя датами.
-- Запуск: Supabase → SQL Editor → New query → вставить всё → Run. После 004.
-- Можно запускать повторно. Если заново запускаешь 004 — потом запусти и этот файл.
-- Сам по себе скрипт ничего не стирает: он только добавляет функции.
-- ════════════════════════════════════════════════════════════════════

-- Остаток долга за стёртые дни одной строкой: с какого дня он висит и сколько тогда взяли
alter table public.payments add column if not exists carried_since  date;
alter table public.payments add column if not exists carried_charge numeric(12,2);

-- Остаток наличных развозчика за стёртые дни (дата = последний стёртый день)
create table if not exists public.courier_openings (
  courier_id uuid not null references public.profiles(id) on delete cascade,
  date       date not null,
  amount     numeric(12,2) not null,
  primary key (courier_id, date)
);
alter table public.courier_openings enable row level security;
drop policy if exists courier_openings_read on public.courier_openings;
create policy courier_openings_read on public.courier_openings for select to authenticated
  using (public.is_owner() or courier_id = auth.uid());

-- Какие дни уже стирали (закрыта от всех, читает только функция)
create table if not exists public.cleared_ranges (
  id         uuid primary key default gen_random_uuid(),
  date_from  date not null,
  date_to    date not null,
  created_at timestamptz default now()
);
alter table public.cleared_ranges enable row level security;

-- ── Баланс магазинов: перенесённый долг помнит свою дату ──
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
  owed as (
    select shop_id, date, amt from daily where amt > 0
    union all
    select shop_id, carried_since, carried_charge from public.payments where carried_since is not null and carried_charge > 0
  ),
  cum as (
    select shop_id, date, amt, sum(amt) over (partition by shop_id order by date desc) as c from owed
  )
  select b.shop_id, b.charged, b.paid, b.debt,
         case when b.debt > 0 then
           (select min(c.date) from cum c where c.shop_id = b.shop_id and c.c - c.amt < b.debt)
         end,
         b.last_payment
  from bal b
$$;
grant execute on function public.shop_balances() to authenticated;

-- ── Наличные у развозчиков: плюс остаток за стёртые дни ──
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
  h as (select handovers.courier_id as uid, sum(amount) as handed, max(date) as last from handovers group by 1),
  o as (select courier_openings.courier_id as uid, sum(amount) as amount from courier_openings group by 1)
  select pr.id, pr.name,
         coalesce(s.cash,0) + coalesce(p.cash,0) + coalesce(o.amount,0),
         coalesce(s.kaspi,0) + coalesce(p.kaspi,0),
         coalesce(h.handed,0),
         coalesce(s.cash,0) + coalesce(p.cash,0) + coalesce(o.amount,0) - coalesce(h.handed,0),
         h.last
  from profiles pr
  left join s on s.uid = pr.id left join p on p.uid = pr.id left join h on h.uid = pr.id
  left join o on o.uid = pr.id
  where pr.role = 'courier' and (public.is_owner() or pr.id = auth.uid())
$$;
grant execute on function public.courier_cash() to authenticated;

-- ── Что станет с долгом каждого магазина ──
-- Отрезок: с p_from (пусто = с самого начала) по p_date включительно.
-- Деньги сначала закрывают свой день, остальное гасит самые старые долги.
-- net   — как эти дни меняют баланс (плюс = долг)
-- lost  — долг за эти дни, не оплаченный и сегодня: он пропадёт, если стирать долги
-- gross — на сколько взяли за эти дни
create or replace function public._clear_shops(p_from date, p_date date)
returns table (shop_id uuid, now_debt numeric, net numeric, lost numeric, gross numeric)
language sql stable security definer set search_path = public as $$
  with x as (
    select sa.shop_id, d.date, greatest(0, v.amt - v.got) as lot, greatest(0, v.got - v.amt) as spare, greatest(0, v.amt) as gross
    from sales sa join days d on d.id = sa.day_id,
         lateral (select (coalesce(sa.quantity,0) - coalesce(sa.returns,0)) * coalesce(sa.price,0) as amt,
                         coalesce(sa.paid_cash,0) + coalesce(sa.paid_kaspi,0) as got) v
    union all
    select p.shop_id, p.date, greatest(0, -p.amount), greatest(0, p.amount), coalesce(p.carried_charge, 0) from payments p
  ),
  y as (select x.*, date < p_from as before, date <= p_date and (p_from is null or date >= p_from) as mid from x),
  g as (
    select y.shop_id,
           coalesce(sum(lot) filter (where before), 0) as lot_before,
           coalesce(sum(lot) filter (where mid), 0) as lot_mid,
           coalesce(sum(lot - spare) filter (where mid), 0) as net,
           coalesce(sum(y.gross) filter (where mid), 0) as gross,
           sum(spare) as money, sum(lot - spare) as now_debt
    from y group by 1
  )
  select sh.id, coalesce(g.now_debt, 0), coalesce(g.net, 0),
         coalesce(least(lot_mid, greatest(0, lot_before + lot_mid - money)), 0), coalesce(g.gross, 0)
  from shops sh left join g on g.shop_id = sh.id
$$;

-- То же для наличных у развозчиков: сдачи сначала закрывают самые старые деньги
create or replace function public._clear_cash(p_from date, p_date date)
returns table (courier_id uuid, name text, now_cash numeric, net numeric, lost numeric)
language sql stable security definer set search_path = public as $$
  with since as (select value::date as d from app_config where key = 'handover_since'),
  x as (
    select sa.collected_by as uid, d.date, coalesce(sa.paid_cash,0) as amount
    from sales sa join days d on d.id = sa.day_id, since where d.date >= since.d
    union all
    select created_by, date, amount from payments, since where kind = 'extra' and method = 'Наличка' and date >= since.d
    union all
    select o.courier_id, o.date, o.amount from courier_openings o
    union all
    select h.courier_id, h.date, -h.amount from handovers h
  ),
  y as (select x.*, date < p_from as before, date <= p_date and (p_from is null or date >= p_from) as mid from x where uid is not null),
  g as (
    select uid,
           coalesce(sum(amount) filter (where before and amount > 0), 0) as lot_before,
           coalesce(sum(amount) filter (where mid and amount > 0), 0) as lot_mid,
           coalesce(sum(amount) filter (where mid), 0) as net,
           coalesce(-sum(amount) filter (where amount < 0), 0) as money, sum(amount) as now_cash
    from y group by 1
  )
  select pr.id, pr.name, coalesce(g.now_cash, 0), coalesce(g.net, 0),
         coalesce(least(lot_mid, greatest(0, lot_before + lot_mid - money)), 0)
  from profiles pr left join g on g.uid = pr.id where pr.role = 'courier'
$$;

-- «на 18 декабря» или «за 10–18 декабря»
create or replace function public._clear_label(p_from date, p_date date) returns text
language sql stable set search_path = public as $$
  with m as (select array['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'] as a),
  t as (select extract(day from p_date)::int || ' ' || a[extract(month from p_date)::int]
               || case when extract(year from p_date) <> extract(year from now()) then ' ' || extract(year from p_date)::int else '' end as till,
               extract(day from p_from)::int as d1, a[extract(month from p_from)::int] as m1 from m)
  select case when p_from is null then 'на ' || till
              when p_from = p_date then 'за ' || till
              when date_trunc('month', p_from) = date_trunc('month', p_date) then 'за ' || d1 || '–' || till
              when extract(year from p_from) = extract(year from p_date) then 'за ' || d1 || ' ' || m1 || ' – ' || till
              else 'за ' || d1 || ' ' || m1 || ' ' || extract(year from p_from)::int || ' – ' || till end from t
$$;
revoke execute on function public._clear_shops(date, date) from public, anon, authenticated;
revoke execute on function public._clear_cash(date, date)  from public, anon, authenticated;
revoke execute on function public._clear_label(date, date) from public, anon, authenticated;

-- ── Посмотреть, что сотрётся (ничего не меняет) ──
create or replace function public.clear_preview(p_from date, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_first date;   -- самая ранняя запись
  v_edge  date;   -- то же вместе с остатками от прошлых очисток
  v_lo    date;
begin
  if not public.is_owner() then raise exception 'Только владелец'; end if;
  select min(d) into v_first from (select min(date) d from days union all select min(date) from payments where carried_since is null union all select min(date) from handovers) x;
  select min(d) into v_edge  from (select v_first as d union all select min(date) from payments union all select min(date) from courier_openings) x;
  if p_from <= v_edge then p_from := null; end if;     -- раньше записей нет, это «с самого начала»
  v_lo := coalesce(p_from, '-infinity'::date);
  return (
    with s as (select * from _clear_shops(p_from, p_date)), c as (select * from _clear_cash(p_from, p_date))
    select jsonb_build_object(
      'first',      coalesce(v_first, v_edge),
      'from',       p_from,
      'next',       (select min(date) from days where date > p_date),
      'label',      _clear_label(p_from, p_date),
      'days',       (select count(*) from days where date between v_lo and p_date),
      'sales',      (select count(*) from sales sa join days d on d.id = sa.day_id where d.date between v_lo and p_date),
      'expenses',   (select count(*) from expenses e join days d on d.id = e.day_id where d.date between v_lo and p_date),
      'payments',   (select count(*) from payments where date between v_lo and p_date),
      'handovers',  (select count(*) from handovers where date between v_lo and p_date),
      'shops',      (select count(*) from shops where not archived),
      'debt_now',   (select coalesce(sum(now_debt) filter (where now_debt > 0.5), 0) from s),
      'debt_after', (select coalesce(sum(now_debt - lost) filter (where now_debt - lost > 0.5), 0) from s),
      'debt_lost',  (select coalesce(sum(lost), 0) from s),
      'debt_shops', (select count(*) from s where lost > 0.5),
      'cash_now',   (select sum(greatest(0, now_cash)) from c),
      'cash_after', (select sum(greatest(0, now_cash - lost)) from c),
      'cash_lost',  (select coalesce(sum(lost), 0) from c),
      'cash_names', (select coalesce(jsonb_agg(name order by name) filter (where lost > 0.5), '[]') from c)
    )
  );
end $$;
revoke execute on function public.clear_preview(date, date) from public, anon;
grant  execute on function public.clear_preview(date, date) to authenticated;

-- ── Стереть записи с p_from (пусто = с самого начала) по p_date включительно ──
-- p_keep_debts = true  — долги магазинов и наличные развозчиков остаются прежними (одной строкой)
-- p_keep_debts = false — неоплаченное за стёртые дни пропадает
-- Переплаты и долги за другие дни сохраняются всегда. Всё выполняется целиком или не выполняется совсем.
create or replace function public.clear_until(p_from date, p_date date, p_keep_debts boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today  date := (now() at time zone 'UTC' + interval '5 hours')::date;
  v_lo     date;
  v_before jsonb;
  v_shops  jsonb;
  v_cash   jsonb;
begin
  if not public.is_owner() then raise exception 'Только владелец'; end if;
  if p_date is null or p_keep_debts is null then raise exception 'Не выбрана дата'; end if;
  if p_date > v_today then raise exception 'Дата ещё не наступила'; end if;
  if p_from > p_date then raise exception 'Первый день позже последнего'; end if;

  -- пока идёт очистка, развозчики не могут записать в эти таблицы
  lock table days, sales, expenses, payments, handovers, courier_openings in share row exclusive mode;

  v_before := public.clear_preview(p_from, p_date);
  p_from   := (v_before->>'from')::date;
  v_lo     := coalesce(p_from, '-infinity'::date);

  select coalesce(jsonb_agg(jsonb_build_object('id', c.shop_id, 'now', c.now_debt, 'net', c.net, 'lost', c.lost, 'gross', c.gross, 'since', b.debt_since)), '[]')
    into v_shops from _clear_shops(p_from, p_date) c join shop_balances() b on b.shop_id = c.shop_id where c.net <> 0 or c.gross <> 0;
  select coalesce(jsonb_agg(jsonb_build_object('id', courier_id, 'net', net, 'lost', lost)), '[]')
    into v_cash from _clear_cash(p_from, p_date) where net <> 0;

  delete from payments         where date between v_lo and p_date;
  delete from handovers        where date between v_lo and p_date;
  delete from courier_openings where date between v_lo and p_date;
  delete from expenses where day_id in (select id from days where date between v_lo and p_date);
  delete from sales    where day_id in (select id from days where date between v_lo and p_date);
  delete from days     where date between v_lo and p_date;

  -- остаток одной строкой: минус = долг, плюс = деньги, зачтённые другим дням
  insert into payments (shop_id, date, amount, method, kind, note, carried_since, carried_charge)
  select x.id, p_date, x.amount, 'Поправка', 'adjust',
         case when x.amount > 0 and p_from is null then 'Переплата '
              when x.amount > 0 then 'Оплаты '
              when p_keep_debts then 'Долг '
              else 'Оплаченный долг ' end || (v_before->>'label'),
         case when p_keep_debts then least(p_date, x.since) else p_date end,
         case when p_keep_debts then x.gross else greatest(0, -x.amount) end
  from (select t.*, round(case when p_keep_debts then 0 else lost end - net, 2) as amount
        from jsonb_to_recordset(v_shops) as t(id uuid, now numeric, net numeric, lost numeric, gross numeric, since date)) x
  where x.amount <> 0
     or (p_keep_debts and p_from is not null and x.now > 0.5 and x.since <= p_date);   -- чтобы не сбилось «должен с …»

  insert into courier_openings (courier_id, date, amount)
  select id, p_date, x.amount
  from (select id, round(net - case when p_keep_debts then 0 else lost end, 2) as amount
        from jsonb_to_recordset(v_cash) as t(id uuid, net numeric, lost numeric)) x
  where x.amount <> 0;

  insert into cleared_ranges (date_from, date_to) values (v_lo, p_date);
  return v_before;
end $$;
revoke execute on function public.clear_until(date, date, boolean) from public, anon;
grant  execute on function public.clear_until(date, date, boolean) to authenticated;

-- ── Правка со старого телефона развозчика не воскресит стёртый день ──
create or replace function public.is_cleared(p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from cleared_ranges where p_date between date_from and date_to)
$$;
revoke execute on function public.is_cleared(date) from public, anon;
grant  execute on function public.is_cleared(date) to authenticated;
drop policy if exists days_insert on public.days;
create policy days_insert on public.days for insert to authenticated
  with check (public.is_owner() or (coalesce(baked,0) = 0 and date <= current_date + 1 and not public.is_cleared(date)));

-- ── Недельная копия: добавлен остаток наличных за стёртые дни ──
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
    'courier_openings',(select coalesce(jsonb_agg(to_jsonb(t)), '[]') from courier_openings t),
    'materials',(select coalesce(jsonb_agg(to_jsonb(t)), '[]') from materials t),
    'expense_templates', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from expense_templates t)
  );
end $$;

select 'Готово ✓' as result;
