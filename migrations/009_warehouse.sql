-- ════════════════════════════════════════════════════════════════════
-- 009: склад.
--  • Приход: сколько взял, по чём, у кого, сколько заплатил сразу (остальное — долг поставщику).
--  • Расход: «закрыл 3 мешка» — расход дня ставится сам по средней цене прихода.
--  • Оплаты поставщикам.
-- Мелочи (яйца, дрожжи…) при приходе сами попадают в расходы как «надолго».
-- Видит и меняет только владелец. Можно запускать повторно.
-- ════════════════════════════════════════════════════════════════════

-- Материал, который списывается по расходу (мука: «закрыл N мешков»)
alter table public.materials add column if not exists track boolean not null default false;
update public.materials set track = true where name ilike 'мука%' and not track
  and not exists (select 1 from public.materials where track);
update public.materials set unit = 'мешок' where track and unit in ('шт', '');

-- Откуда взялся расход: null — внесён вручную, 'stock' — создан складом
alter table public.expenses add column if not exists source text;

create table if not exists public.stock_moves (
  id          uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials(id) on delete restrict,
  date        date not null default current_date,
  kind        text not null check (kind in ('start', 'in', 'use', 'adjust')),
  qty         numeric(12,3) not null,
  price       numeric(12,2) not null default 0,      -- цена за единицу (для прихода)
  supplier    text,
  paid        numeric(12,2) not null default 0,      -- сколько заплатил сразу при приходе
  expense_id  uuid references public.expenses(id) on delete set null,
  note        text,
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz default now(),
  check (kind = 'adjust' or qty > 0),
  check (price >= 0 and paid >= 0)
);
create index if not exists stock_moves_mat_date on public.stock_moves(material_id, date);
create unique index if not exists stock_moves_one_use on public.stock_moves(material_id, date) where kind = 'use';

create table if not exists public.supplier_payments (
  id         uuid primary key default gen_random_uuid(),
  supplier   text not null,
  date       date not null default current_date,
  amount     numeric(12,2) not null check (amount > 0),
  method     text not null default 'Наличка' check (method in ('Наличка', 'Каспи')),
  note       text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz default now()
);

alter table public.stock_moves       enable row level security;
alter table public.supplier_payments enable row level security;
drop policy if exists stock_moves_owner       on public.stock_moves;
drop policy if exists supplier_payments_owner on public.supplier_payments;
create policy stock_moves_owner       on public.stock_moves       for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy supplier_payments_owner on public.supplier_payments for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- Средняя цена единицы материала по всем приходам (и начальному остатку)
create or replace function public.stock_avg_price(p_material uuid) returns numeric
language sql stable set search_path = public as $$
  select coalesce(
    (select sum(qty * price) / nullif(sum(qty), 0) from stock_moves
      where material_id = p_material and kind in ('in', 'start') and price > 0),
    (select price_per_unit from materials where id = p_material), 0)
$$;

-- Расход дня для движения склада: создаём / обновляем / удаляем строку в expenses
create or replace function public.stock_moves_expense() returns trigger
language plpgsql set search_path = public as $$
declare
  m materials%rowtype;
  v_day uuid;
  v_amount numeric;
  v_name text;
  v_stock boolean;
  need boolean;
begin
  if tg_op = 'DELETE' then
    if old.expense_id is not null then delete from expenses where id = old.expense_id and source = 'stock'; end if;
    return old;
  end if;

  select * into m from materials where id = new.material_id;
  -- расход дня: списание отслеживаемого материала; приход мелочей — как покупка «надолго»
  need := (new.kind = 'use' and m.track) or (new.kind = 'in' and not m.track);
  if not need then
    if new.expense_id is not null then delete from expenses where id = new.expense_id and source = 'stock'; new.expense_id := null; end if;
    return new;
  end if;

  if new.kind = 'use' then
    v_amount := round(new.qty * public.stock_avg_price(new.material_id), 2);
    v_stock := false;
  else
    v_amount := round(new.qty * new.price, 2);
    v_stock := true;
  end if;
  v_name := m.name || ' × ' || trim(trailing '.' from to_char(new.qty, 'FM999999990.999')) || ' ' || coalesce(m.unit, 'шт');

  insert into days(date, baked) values (new.date, 0) on conflict (date) do nothing;
  select id into v_day from days where date = new.date;

  if new.expense_id is not null and exists (select 1 from expenses where id = new.expense_id) then
    update expenses set day_id = v_day, name = v_name, amount = v_amount,
           category = coalesce(m.category, '📦 Закупы'), stock = v_stock, source = 'stock'
     where id = new.expense_id;
  else
    insert into expenses(day_id, name, amount, category, stock, source)
    values (v_day, v_name, v_amount, coalesce(m.category, '📦 Закупы'), v_stock, 'stock')
    returning id into new.expense_id;
  end if;
  return new;
end $$;

drop trigger if exists stock_moves_expense on public.stock_moves;
create trigger stock_moves_expense before insert or update on public.stock_moves
  for each row execute function public.stock_moves_expense();
drop trigger if exists stock_moves_expense_del on public.stock_moves;
create trigger stock_moves_expense_del after delete on public.stock_moves
  for each row execute function public.stock_moves_expense();

-- Остатки и долги поставщикам одним запросом
create or replace function public.stock_summary()
returns table (material_id uuid, name text, unit text, track boolean, on_hand numeric, avg_price numeric,
               used_30 numeric, last_in date)
language sql stable set search_path = public as $$
  select m.id, m.name, m.unit, m.track,
    coalesce(sum(case when s.kind in ('start','in') then s.qty when s.kind = 'use' then -s.qty else s.qty end), 0),
    public.stock_avg_price(m.id),
    coalesce(sum(s.qty) filter (where s.kind = 'use' and s.date > current_date - 30), 0),
    max(s.date) filter (where s.kind = 'in')
  from materials m left join stock_moves s on s.material_id = m.id
  where public.is_owner()
  group by m.id
  order by m.track desc, m.sort_order
$$;
grant execute on function public.stock_summary() to authenticated;

create or replace function public.supplier_debts()
returns table (supplier text, bought numeric, paid numeric, debt numeric, last_date date)
language sql stable set search_path = public as $$
  with b as (
    select coalesce(nullif(trim(supplier), ''), 'Без поставщика') as supplier,
           sum(qty * price) as bought, sum(paid) as paid_now, max(date) as d
    from stock_moves where kind in ('in') group by 1
  ),
  p as (select supplier, sum(amount) as paid, max(date) as d from supplier_payments group by 1)
  select coalesce(b.supplier, p.supplier),
         coalesce(b.bought, 0),
         coalesce(b.paid_now, 0) + coalesce(p.paid, 0),
         coalesce(b.bought, 0) - coalesce(b.paid_now, 0) - coalesce(p.paid, 0),
         greatest(b.d, p.d)
  from b full join p on p.supplier = b.supplier
  where public.is_owner()
  order by 4 desc
$$;
grant execute on function public.supplier_debts() to authenticated;

-- Резервная копия — теперь и со складом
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
    'expense_templates', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from expense_templates t),
    'stock_moves',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from stock_moves t),
    'supplier_payments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from supplier_payments t)
  );
end $$;
revoke execute on function public.robot_backup(text) from public;
grant execute on function public.robot_backup(text) to anon;

select 'Готово ✓' as result;
