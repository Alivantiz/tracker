-- ════════════════════════════════════════════════════════════════════
-- 003: исправления после тестирования
-- Запуск: Supabase → SQL Editor → New query → вставить всё → Run.
-- Можно запускать повторно.
-- ════════════════════════════════════════════════════════════════════

-- ── Магазины не удаляются, а уходят в архив: история и долги сохраняются ──
alter table public.shops add column if not exists archived boolean not null default false;

-- Даже если магазин кто-то удалит напрямую — продажи и оплаты не пропадут
alter table public.sales    drop constraint if exists sales_shop_id_fkey;
alter table public.sales    add  constraint sales_shop_id_fkey    foreign key (shop_id) references public.shops(id) on delete restrict;
alter table public.payments drop constraint if exists payments_shop_id_fkey;
alter table public.payments add  constraint payments_shop_id_fkey foreign key (shop_id) references public.shops(id) on delete restrict;

-- ── Нельзя записать отрицательные значения (старые строки не проверяются) ──
alter table public.sales drop constraint if exists sales_nonneg;
alter table public.sales add constraint sales_nonneg check (
  coalesce(quantity,0) >= 0 and coalesce(returns,0) >= 0 and coalesce(bonus,0) >= 0
  and coalesce(price,0) >= 0 and paid_cash >= 0 and paid_kaspi >= 0) not valid;
alter table public.payments drop constraint if exists payments_amount_ok;
alter table public.payments add constraint payments_amount_ok check (kind = 'adjust' or amount > 0) not valid;
alter table public.expenses drop constraint if exists expenses_nonneg;
alter table public.expenses add constraint expenses_nonneg check (coalesce(amount,0) >= 0) not valid;

-- ── Оплаты: развозчик только принимает оплату; поправки и удаление чужого — владелец ──
drop policy if exists payments_all    on public.payments;
drop policy if exists payments_read   on public.payments;
drop policy if exists payments_insert on public.payments;
drop policy if exists payments_update on public.payments;
drop policy if exists payments_delete on public.payments;
create policy payments_read   on public.payments for select to authenticated using (public.can_shop(shop_id));
create policy payments_insert on public.payments for insert to authenticated
  with check (public.can_shop(shop_id) and (public.is_owner() or (kind = 'extra' and amount > 0 and created_by = auth.uid())));
create policy payments_update on public.payments for update to authenticated
  using (public.is_owner()) with check (public.is_owner());
-- развозчик может удалить только свою оплату и только в течение суток (если ошибся)
create policy payments_delete on public.payments for delete to authenticated
  using (public.is_owner() or (created_by = auth.uid() and kind = 'extra' and created_at > now() - interval '1 day'));

-- ── Дни: развозчик не может создать день в будущем или с «испечено» ──
drop policy if exists days_insert on public.days;
create policy days_insert on public.days for insert to authenticated
  with check (public.is_owner() or (coalesce(baked,0) = 0 and date <= current_date + 1));

-- Пустые дни, созданные просто при листании дат (без продаж и расходов) — убираем
delete from public.days d
where coalesce(d.baked,0) = 0
  and not exists (select 1 from public.sales s where s.day_id = d.id)
  and not exists (select 1 from public.expenses e where e.day_id = d.id);

select 'Готово ✓' as result;
