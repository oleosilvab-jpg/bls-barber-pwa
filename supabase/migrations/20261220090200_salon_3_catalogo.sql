-- BLS Salon PRO | Migração 3 de 5: catálogo de serviços do Salon.
-- ADITIVO. Tabelas novas + colunas novas (com valor padrão) em public.services.
-- Nenhuma política, função ou permissão existente do Barber é alterada.
-- Para serviços do Barber as colunas novas ficam no padrão (0 / null / true) e não mudam nada.
-- Desfazer: 20261220090200_salon_3_catalogo.down.sql

-- 1) Categorias por estabelecimento (Cabelo, Unhas, Estética...)
create table if not exists public.service_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  name text not null check (char_length(trim(name)) between 2 and 60),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint service_categories_id_org_unique unique (id, organization_id)
);
create unique index if not exists service_categories_org_name_key
  on public.service_categories (organization_id, lower(trim(name)));

-- 2) Colunas novas em services (todas com padrão neutro)
alter table public.services
  add column if not exists description text,
  add column if not exists category_id uuid,
  add column if not exists buffer_before_minutes integer not null default 0,
  add column if not exists buffer_after_minutes integer not null default 0,
  add column if not exists processing_offset_minutes integer,
  add column if not exists processing_minutes integer not null default 0,
  add column if not exists online_booking boolean not null default true,
  add column if not exists sort_order integer not null default 0;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'services_category_org_fkey') then
    alter table public.services add constraint services_category_org_fkey
      foreign key (category_id, organization_id) references public.service_categories (id, organization_id)
      on delete set null (category_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'services_salon_times_check') then
    -- intervalos de 0 a 120 min; tempo de pausa (ex.: química agindo) sempre dentro da duração do serviço
    alter table public.services add constraint services_salon_times_check check (
      buffer_before_minutes between 0 and 120
      and buffer_after_minutes between 0 and 120
      and processing_minutes between 0 and 480
      and (processing_minutes = 0 and processing_offset_minutes is null
           or processing_minutes > 0 and processing_offset_minutes > 0
              and processing_offset_minutes + processing_minutes < duration_minutes));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'services_description_check') then
    alter table public.services add constraint services_description_check
      check (description is null or char_length(description) <= 500);
  end if;
end $$;
create index if not exists services_category_idx on public.services (organization_id, category_id) where category_id is not null;

-- 3) Quem faz cada serviço. Sem linhas para um serviço = qualquer profissional ativo pode fazer.
create table if not exists public.service_professionals (
  service_id uuid not null,
  professional_id uuid not null,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (service_id, professional_id),
  constraint service_professionals_service_org_fkey foreign key (service_id, organization_id)
    references public.services (id, organization_id) on delete cascade,
  constraint service_professionals_professional_org_fkey foreign key (professional_id, organization_id)
    references public.professionals (id, organization_id) on delete cascade
);
create index if not exists service_professionals_prof_idx on public.service_professionals (organization_id, professional_id);

-- 4) Modelos de catálogo da BLS para começar rápido (globais, só leitura para quem está logado)
create table if not exists public.catalog_templates (
  id uuid primary key default gen_random_uuid(),
  segment text not null default 'salon' check (segment in ('salon')),
  category text not null,
  name text not null,
  duration_minutes integer not null check (duration_minutes between 5 and 600),
  buffer_after_minutes integer not null default 0,
  processing_offset_minutes integer,
  processing_minutes integer not null default 0,
  sort_order integer not null default 0,
  active boolean not null default true,
  unique (segment, category, name)
);
insert into public.catalog_templates (category, name, duration_minutes, buffer_after_minutes, processing_offset_minutes, processing_minutes, sort_order) values
  ('Cabelo', 'Corte feminino', 60, 10, null, 0, 10),
  ('Cabelo', 'Escova', 45, 5, null, 0, 20),
  ('Cabelo', 'Coloração', 120, 10, 30, 40, 30),
  ('Cabelo', 'Mechas', 180, 15, 60, 45, 40),
  ('Cabelo', 'Hidratação', 45, 5, null, 0, 50),
  ('Cabelo', 'Progressiva', 180, 15, 60, 30, 60),
  ('Unhas', 'Manicure', 45, 5, null, 0, 10),
  ('Unhas', 'Pedicure', 50, 5, null, 0, 20),
  ('Unhas', 'Esmaltação em gel', 60, 5, null, 0, 30),
  ('Estética', 'Design de sobrancelha', 30, 5, null, 0, 10),
  ('Estética', 'Limpeza de pele', 75, 10, null, 0, 20),
  ('Estética', 'Depilação', 40, 10, null, 0, 30)
on conflict (segment, category, name) do nothing;

-- 5) Segurança: o Supabase dá ALL para anon/authenticated em tabela nova; tiramos e damos só o mínimo.
revoke all on public.service_categories, public.service_professionals, public.catalog_templates from anon, authenticated;
grant select, insert, update, delete on public.service_categories, public.service_professionals to authenticated;
grant select on public.catalog_templates to authenticated;

alter table public.service_categories enable row level security;
alter table public.service_professionals enable row level security;
alter table public.catalog_templates enable row level security;

drop policy if exists "Managers manage service categories" on public.service_categories;
create policy "Managers manage service categories" on public.service_categories for all to authenticated
  using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));
drop policy if exists "Members read service categories" on public.service_categories;
create policy "Members read service categories" on public.service_categories for select to authenticated
  using (private.is_org_member(organization_id));
drop policy if exists "BLS admin manages service categories" on public.service_categories;
create policy "BLS admin manages service categories" on public.service_categories for all to authenticated
  using (private.is_bls_admin()) with check (private.is_bls_admin());

drop policy if exists "Managers manage service professionals" on public.service_professionals;
create policy "Managers manage service professionals" on public.service_professionals for all to authenticated
  using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));
drop policy if exists "Members read service professionals" on public.service_professionals;
create policy "Members read service professionals" on public.service_professionals for select to authenticated
  using (private.is_org_member(organization_id));

drop policy if exists "Signed in users read catalog templates" on public.catalog_templates;
create policy "Signed in users read catalog templates" on public.catalog_templates for select to authenticated
  using (active);
