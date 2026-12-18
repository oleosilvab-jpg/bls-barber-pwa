-- BLS Barber PRO | Cadastro de barbearias pelo app das barbearias
-- ADITIVO: não apaga nem altera dados existentes. As barbearias atuais continuam visíveis.
-- Depende de busca_barbearias.sql (colunas city/region e search_public_organizations) já aplicado.
-- RASCUNHO: só aplicar com autorização da Talita.

-- 1) Aprovação: a barbearia nova fica oculta da busca até um admin da BLS aprovar.
alter table public.organizations
  add column if not exists listed boolean not null default true,
  add column if not exists listed_at timestamptz,
  add column if not exists created_by uuid references auth.users(id) on delete set null;

-- 2) Busca dos clientes: mesma função de antes, agora só mostra barbearias aprovadas.
create or replace function public.search_public_organizations(p_query text default '')
returns table (name text, slug text, organization_type text, city text, region text)
language sql stable security definer set search_path = ''
as $$
  select o.name, o.slug, o.organization_type, o.city, o.region
  from public.organizations o
  where o.status = 'active'
    and o.listed
    and (coalesce(trim(p_query), '') = ''
         or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%'
         or o.region ilike '%' || trim(p_query) || '%')
  order by o.name
  limit 30;
$$;

-- 3) Cadastro: cria barbearia + dono + profissional + ajustes numa transação só.
create or replace function public.register_organization_v1(
  p_name text,
  p_organization_type text,
  p_city text,
  p_region text,
  p_display_name text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := trim(coalesce(p_name, ''));
  v_type text := coalesce(p_organization_type, '');
  v_city text := nullif(trim(coalesce(p_city, '')), '');
  v_region text := nullif(trim(coalesce(p_region, '')), '');
  v_display text := trim(coalesce(p_display_name, ''));
  v_base text;
  v_slug text;
  v_org uuid;
  v_n int := 1;
begin
  if v_uid is null then raise exception 'É necessário entrar na sua conta.'; end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de cadastrar a barbearia.'; end if;
  if length(v_name) < 3 or length(v_name) > 80 then raise exception 'Informe o nome da barbearia (3 a 80 letras).'; end if;
  if v_type not in ('solo', 'barbershop') then raise exception 'Escolha o tipo de atendimento.'; end if;
  if v_city is null or length(v_city) > 80 then raise exception 'Informe a cidade.'; end if;
  if length(coalesce(v_region, '')) > 80 then raise exception 'Bairro ou região muito longo.'; end if;
  if length(v_display) < 2 or length(v_display) > 120 then raise exception 'Informe seu nome como profissional.'; end if;
  if exists (select 1 from public.organization_members m
             where m.user_id = v_uid and m.role = 'owner' and m.status in ('active', 'suspended')) then
    raise exception 'Esta conta já tem uma barbearia cadastrada.';
  end if;

  -- slug a partir do nome: "Barbearia do Zé" -> barbearia-do-ze (com -2, -3... se já existir)
  v_base := trim(both '-' from regexp_replace(lower(translate(v_name,
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', '-', 'g'));
  if length(v_base) < 3 then v_base := 'barbearia'; end if;
  v_base := left(v_base, 50);
  v_slug := v_base;
  while exists (select 1 from public.organizations o where o.slug = v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;

  insert into public.organizations (name, slug, organization_type, owner_email, status, city, region, listed, created_by)
  values (v_name, v_slug, v_type, v_email, 'active', v_city, v_region, false, v_uid)
  returning id into v_org;

  insert into public.organization_members (organization_id, user_id, role, status, joined_at)
  values (v_org, v_uid, 'owner', 'active', now());

  insert into public.professionals (organization_id, user_id, display_name, professional_type, active)
  values (v_org, v_uid, v_display, 'barber', true);

  insert into public.app_settings (organization_id) values (v_org);

  return jsonb_build_object('id', v_org, 'slug', v_slug);
end;
$$;
revoke execute on function public.register_organization_v1(text, text, text, text, text) from public, anon;
grant execute on function public.register_organization_v1(text, text, text, text, text) to authenticated;

-- 4) Painel do admin da BLS (e-mails em private.admin_allowlist): ver e aprovar cadastros.
create or replace function public.am_i_bls_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select private.is_bls_admin(); $$;
revoke execute on function public.am_i_bls_admin() from public, anon;
grant execute on function public.am_i_bls_admin() to authenticated;

create or replace function public.admin_list_organizations_v1()
returns table (id uuid, name text, slug text, organization_type text, city text, region text,
               owner_email text, status text, listed boolean, created_at timestamptz,
               services_count bigint, hours_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.slug, o.organization_type, o.city, o.region, o.owner_email, o.status, o.listed, o.created_at,
           (select count(*) from public.services s where s.organization_id = o.id and s.active),
           (select count(*) from public.availability a where a.organization_id = o.id and a.active)
    from public.organizations o
    order by o.listed, o.created_at desc;
end;
$$;
revoke execute on function public.admin_list_organizations_v1() from public, anon;
grant execute on function public.admin_list_organizations_v1() to authenticated;

create or replace function public.admin_set_organization_listing_v1(p_organization_id uuid, p_listed boolean, p_status text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_status is not null and p_status not in ('active', 'suspended') then raise exception 'Status inválido.'; end if;
  update public.organizations o
     set listed = p_listed,
         listed_at = case when p_listed then now() else null end,
         status = coalesce(p_status, o.status),
         updated_at = now()
   where o.id = p_organization_id;
  if not found then raise exception 'Barbearia não encontrada.'; end if;
end;
$$;
revoke execute on function public.admin_set_organization_listing_v1(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_organization_listing_v1(uuid, boolean, text) to authenticated;

-- 5) Dono pode corrigir o nome da barbearia (além de cidade e região, já liberados).
grant update (name) on public.organizations to authenticated;

-- DESFAZER:
-- revoke update (name) on public.organizations from authenticated;
-- drop function public.admin_set_organization_listing_v1(uuid, boolean, text);
-- drop function public.admin_list_organizations_v1();
-- drop function public.am_i_bls_admin();
-- drop function public.register_organization_v1(text, text, text, text, text);
-- (recriar search_public_organizations sem a linha "and o.listed", como em busca_barbearias.sql)
-- alter table public.organizations drop column created_by, drop column listed_at, drop column listed;
