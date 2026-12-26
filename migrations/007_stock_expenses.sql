-- ════════════════════════════════════════════════════════════════════
-- 007: расходы «на несколько дней» (дрожжи, масло, аренда и т.п.).
-- Такая покупка в отчётах растягивается до следующей покупки того же самого.
-- Можно запускать повторно.
-- ════════════════════════════════════════════════════════════════════
alter table public.expenses          add column if not exists stock boolean not null default false;
alter table public.materials         add column if not exists stock boolean not null default false;
alter table public.expense_templates add column if not exists stock boolean not null default false;

select 'Готово ✓' as result;
