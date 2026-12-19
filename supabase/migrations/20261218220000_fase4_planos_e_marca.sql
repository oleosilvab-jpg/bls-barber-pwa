-- BLS | Fase 4: planos (base) e marca / White Label
-- ADITIVO. Toda barbearia existente entra no plano padrão. Desfazer: ...fase4_planos_e_marca.down.sql

-- 1) Catálogo de planos e recursos
create table if not exists public.plans (
  code text primary key check (code ~ '^[a-z0-9_]+$'),
  name text not null,
  description text,
  features text[] not null default '{}',
  active boolean not null default true,
  sort_order int not null default 0
);
alter table public.plans enable row level security;
create policy "Anyone reads active plans" on public.plans for select to anon, authenticated using (active);
grant select on public.plans to anon, authenticated;

insert into public.plans (code, name, description, features, sort_order) values
  ('standard', 'BLS Barber', 'Página de agendamento com a identidade BLS e gestão pelo BLS Barber Pro.',
   array['booking_page', 'team', 'marketplace_eligible'], 1),
  ('white_label', 'White Label', 'Nome, logotipo, cores e endereço próprios, com a tecnologia BLS.',
   array['booking_page', 'team', 'marketplace_eligible', 'custom_branding', 'hide_bls_branding', 'custom_domain'], 2)
on conflict (code) do nothing;

-- 2) Plano contratado por barbearia (uma linha por barbearia; histórico fica para depois)
create table if not exists public.organization_subscriptions (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  plan_code text not null references public.plans(code),
  status text not null default 'active' check (status in ('trial', 'active', 'past_due', 'cancelled')),
  started_at timestamptz not null default now(),
  current_period_end timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.organization_subscriptions enable row level security;
create policy "Members read own subscription" on public.organization_subscriptions
  for select to authenticated using (private.is_org_member(organization_id));
grant select on public.organization_subscriptions to authenticated;

insert into public.organization_subscriptions (organization_id, plan_code)
select o.id, 'standard' from public.organizations o
on conflict (organization_id) do nothing;

-- Toda barbearia nova nasce no plano padrão
create or replace function private.create_default_subscription()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.organization_subscriptions (organization_id, plan_code)
  values (new.id, 'standard') on conflict (organization_id) do nothing;
  return new;
end;
$$;
revoke execute on function private.create_default_subscription() from public, anon, authenticated;
create trigger create_default_subscription after insert on public.organizations
  for each row execute function private.create_default_subscription();

-- Uma checagem única de recurso por plano
create or replace function private.org_has_feature(p_organization_id uuid, p_feature text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organization_subscriptions s
    join public.plans p on p.code = s.plan_code
    where s.organization_id = p_organization_id
      and s.status in ('trial', 'active')
      and p_feature = any (p.features)
  );
$$;
revoke execute on function private.org_has_feature(uuid, text) from public, anon;
grant execute on function private.org_has_feature(uuid, text) to authenticated;

-- Admin BLS define o plano
create or replace function public.admin_set_organization_plan_v1(p_organization_id uuid, p_plan_code text, p_status text default 'active')
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if not exists (select 1 from public.plans p where p.code = p_plan_code) then raise exception 'Plano inválido.'; end if;
  if p_status not in ('trial', 'active', 'past_due', 'cancelled') then raise exception 'Situação inválida.'; end if;
  insert into public.organization_subscriptions (organization_id, plan_code, status, updated_by)
  values (p_organization_id, p_plan_code, p_status, auth.uid())
  on conflict (organization_id) do update
    set plan_code = excluded.plan_code, status = excluded.status, updated_at = now(), updated_by = auth.uid();
end;
$$;
revoke execute on function public.admin_set_organization_plan_v1(uuid, text, text) from public, anon;
grant execute on function public.admin_set_organization_plan_v1(uuid, text, text) to authenticated;

-- 3) Marca da barbearia
create table if not exists public.organization_branding (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  display_name text check (display_name is null or length(trim(display_name)) between 2 and 80),
  logo_path text check (logo_path is null or logo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$'),
  primary_color text check (primary_color is null or primary_color ~ '^#[0-9a-fA-F]{6}$'),
  secondary_color text check (secondary_color is null or secondary_color ~ '^#[0-9a-fA-F]{6}$'),
  updated_at timestamptz not null default now()
);
alter table public.organization_branding enable row level security;
create policy "Members read own branding" on public.organization_branding
  for select to authenticated using (private.is_org_member(organization_id));
create policy "Managers with white label insert branding" on public.organization_branding
  for insert to authenticated
  with check (private.is_org_manager(organization_id) and private.org_has_feature(organization_id, 'custom_branding'));
create policy "Managers with white label update branding" on public.organization_branding
  for update to authenticated
  using (private.is_org_manager(organization_id) and private.org_has_feature(organization_id, 'custom_branding'))
  with check (private.is_org_manager(organization_id) and private.org_has_feature(organization_id, 'custom_branding'));
grant select on public.organization_branding to authenticated;
grant insert (organization_id, display_name, logo_path, primary_color, secondary_color),
      update (display_name, logo_path, primary_color, secondary_color, updated_at)
  on public.organization_branding to authenticated;

-- logo_path precisa apontar para a pasta da própria barbearia
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organization_branding_logo_own_folder') then
    alter table public.organization_branding add constraint organization_branding_logo_own_folder
      check (logo_path is null or split_part(logo_path, '/', 1) = organization_id::text);
  end if;
end $$;

-- 4) Logotipos no Storage: leitura pública, escrita só do dono/admin com White Label, na pasta da barbearia
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-logos', 'org-logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create or replace function private.can_manage_org_logo(p_object_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id::text = split_part(p_object_name, '/', 1)
      and private.is_org_manager(o.id)
      and private.org_has_feature(o.id, 'custom_branding')
  );
$$;
revoke execute on function private.can_manage_org_logo(text) from public, anon;
grant execute on function private.can_manage_org_logo(text) to authenticated;

create policy "Org managers upload logo" on storage.objects for insert to authenticated
  with check (bucket_id = 'org-logos' and private.can_manage_org_logo(name));
create policy "Org managers update logo" on storage.objects for update to authenticated
  using (bucket_id = 'org-logos' and private.can_manage_org_logo(name))
  with check (bucket_id = 'org-logos' and private.can_manage_org_logo(name));
create policy "Org managers delete logo" on storage.objects for delete to authenticated
  using (bucket_id = 'org-logos' and private.can_manage_org_logo(name));

-- 5) Catálogo público: ganha a chave "branding" (só com White Label ativo). Demais chaves iguais.
create or replace function public.get_public_booking_catalog(p_organization_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'name', o.name,
      'slug', o.slug,
      'organization_type', o.organization_type
    ),
    'professionals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'display_name', p.display_name, 'professional_type', p.professional_type
      ) order by p.display_name)
      from public.professionals p
      where p.organization_id = o.id and p.active = true
    ), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'price', s.price, 'duration_minutes', s.duration_minutes
      ) order by s.name)
      from public.services s
      where s.organization_id = o.id and s.active = true
    ), '[]'::jsonb),
    'branding', (
      select jsonb_build_object(
        'display_name', b.display_name,
        'logo_path', b.logo_path,
        'primary_color', b.primary_color,
        'secondary_color', b.secondary_color,
        'hide_bls_branding', private.org_has_feature(o.id, 'hide_bls_branding')
      )
      from public.organization_branding b
      where b.organization_id = o.id and private.org_has_feature(o.id, 'custom_branding')
    )
  )
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug))
    and o.status = 'active'
    and private.is_org_bookable(o.id)
  limit 1;
$$;

-- 6) Lista do admin com o plano (v3; v1 e v2 continuam)
create or replace function public.admin_list_organizations_v3()
returns table (id uuid, name text, slug text, organization_type text, city text, region text,
               owner_email text, status text, approval_status text, listed boolean, created_at timestamptz,
               services_count bigint, hours_count bigint, plan_code text, plan_status text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.slug, o.organization_type, o.city, o.region, o.owner_email, o.status,
           o.approval_status, o.listed, o.created_at,
           (select count(*) from public.services s where s.organization_id = o.id and s.active),
           (select count(*) from public.availability a where a.organization_id = o.id and a.active),
           sub.plan_code, sub.status
    from public.organizations o
    left join public.organization_subscriptions sub on sub.organization_id = o.id
    order by (o.approval_status = 'pending') desc, o.created_at desc;
end;
$$;
revoke execute on function public.admin_list_organizations_v3() from public, anon;
grant execute on function public.admin_list_organizations_v3() to authenticated;
