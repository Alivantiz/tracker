-- ════════════════════════════════════════════════════════════════════
-- 006: ключ робота хранится в базе только в виде SHA-256.
-- В живой базе уже применено (robot_key_hash_006). Запускать заново нужно
-- только после повторного запуска 004 — тогда сначала 005, потом 006.
-- Вместо ХЕШ_КЛЮЧА_РОБОТА подставь SHA-256 (hex) ключа из секрета ROBOT_KEY воркера.
-- ════════════════════════════════════════════════════════════════════

insert into public.app_config(key, value) values ('robot_key_sha256', 'ХЕШ_КЛЮЧА_РОБОТА')
  on conflict (key) do update set value = excluded.value;
delete from public.app_config where key = 'robot_key';

create or replace function public._robot_ok(p_key text) returns boolean
language sql stable security definer set search_path = public, pg_catalog as $$
  select exists (
    select 1 from app_config
    where key = 'robot_key_sha256'
      and value = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
  )
$$;
revoke execute on function public._robot_ok(text) from public, anon, authenticated;

select 'Готово ✓' as result;
