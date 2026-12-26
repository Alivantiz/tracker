-- ════════════════════════════════════════════════════════════════════
-- 010: нормы «на 1 мешок». Когда во вкладке «День» закрываешь N мешков,
-- кроме муки сами ставятся расходы по нормам: например, рабочему 9 500 за мешок.
-- materials.per_bag — сколько единиц этого материала уходит на 1 мешок
-- (Азиз: 1 → 1 × 9 500 за мешок). Можно запускать повторно.
-- ════════════════════════════════════════════════════════════════════
alter table public.materials add column if not exists per_bag numeric(12,3) not null default 0;
alter table public.expenses  add column if not exists move_id uuid references public.stock_moves(id) on delete cascade;

-- После закрытия мешков: пересоздаём расходы по нормам для этого дня
create or replace function public.stock_moves_norms() returns trigger
language plpgsql set search_path = public as $$
declare v_day uuid;
begin
  delete from expenses where move_id = new.id and source = 'stock';
  if new.kind <> 'use' or not exists (select 1 from materials where id = new.material_id and track) then return null; end if;
  select id into v_day from days where date = new.date;
  insert into expenses(day_id, name, amount, category, stock, source, move_id)
  select v_day,
         m.name || ' × ' || trim(trailing '.' from to_char(new.qty * m.per_bag, 'FM999999990.999')) || ' ' || coalesce(m.unit, 'шт'),
         round(new.qty * m.per_bag * m.price_per_unit, 2),
         coalesce(m.category, '📦 Закупы'), false, 'stock', new.id
  from materials m
  where m.per_bag > 0 and not m.track and m.price_per_unit > 0;
  return null;
end $$;
drop trigger if exists stock_moves_norms on public.stock_moves;
create trigger stock_moves_norms after insert or update on public.stock_moves
  for each row execute function public.stock_moves_norms();

select 'Готово ✓' as result;
