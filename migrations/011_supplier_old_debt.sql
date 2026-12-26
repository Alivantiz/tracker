-- 011: старый долг поставщику (был ещё до приложения). Склад не меняет, только долг.
alter table public.supplier_payments add column if not exists kind text not null default 'pay';
alter table public.supplier_payments drop constraint if exists supplier_payments_kind_check;
alter table public.supplier_payments add constraint supplier_payments_kind_check check (kind in ('pay', 'debt'));

create or replace function public.supplier_debts()
returns table (supplier text, bought numeric, paid numeric, debt numeric, last_date date)
language sql stable set search_path = public as $$
  with b as (
    select coalesce(nullif(trim(supplier), ''), 'Без поставщика') as supplier,
           sum(qty * price) as bought, sum(paid) as paid_now, max(date) as d
    from stock_moves where kind = 'in' group by 1
  ),
  p as (
    select supplier,
           coalesce(sum(amount) filter (where kind = 'pay'), 0)  as paid,
           coalesce(sum(amount) filter (where kind = 'debt'), 0) as old_debt,
           max(date) as d
    from supplier_payments group by 1
  )
  select coalesce(b.supplier, p.supplier),
         coalesce(b.bought, 0) + coalesce(p.old_debt, 0),
         coalesce(b.paid_now, 0) + coalesce(p.paid, 0),
         coalesce(b.bought, 0) + coalesce(p.old_debt, 0) - coalesce(b.paid_now, 0) - coalesce(p.paid, 0),
         greatest(b.d, p.d)
  from b full join p on p.supplier = b.supplier
  where public.is_owner()
  order by 4 desc
$$;
grant execute on function public.supplier_debts() to authenticated;
select 'Готово ✓' as result;
