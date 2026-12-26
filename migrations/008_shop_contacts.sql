-- 008: несколько телефонов у магазина (продавцы работают сменно).
-- contacts = [{ "name": "Айгуль", "phone": "8 707 123 45 67" }, ...]
alter table public.shops add column if not exists contacts jsonb not null default '[]'::jsonb;
update public.shops set contacts = jsonb_build_array(jsonb_build_object('name', '', 'phone', phone))
 where phone is not null and phone <> '' and contacts = '[]'::jsonb;
select 'Готово ✓' as result;
