-- Desfaz 20261220090200_salon_3_catalogo.sql
-- Recusa se já existir catálogo de salão cadastrado (para não apagar dados reais sem querer).
do $$ begin
  if exists (select 1 from public.service_categories) or exists (select 1 from public.service_professionals)
     or exists (select 1 from public.services where category_id is not null or description is not null
                 or buffer_before_minutes <> 0 or buffer_after_minutes <> 0 or processing_minutes <> 0
                 or online_booking = false or sort_order <> 0) then
    raise exception 'Há dados do catálogo do Salon. Exporte-os antes de desfazer esta migração.';
  end if;
end $$;

drop table if exists public.service_professionals;
alter table public.services drop constraint if exists services_category_org_fkey;
alter table public.services drop constraint if exists services_salon_times_check;
alter table public.services drop constraint if exists services_description_check;
drop index if exists public.services_category_idx;
alter table public.services
  drop column if exists description,
  drop column if exists category_id,
  drop column if exists buffer_before_minutes,
  drop column if exists buffer_after_minutes,
  drop column if exists processing_offset_minutes,
  drop column if exists processing_minutes,
  drop column if exists online_booking,
  drop column if exists sort_order;
drop table if exists public.service_categories;
drop table if exists public.catalog_templates;
