-- Mensalidade vencida: a barbearia fica indisponível para clientes (catálogo, horários e novos agendamentos)
-- e sai da busca. A equipe da barbearia continua vendo a própria agenda. Pedido da Talita em 19/12.
create or replace function private.is_org_bookable(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (private.is_bls_public_org(p_organization_id) and private.org_access_active(p_organization_id))
      or private.is_org_member(p_organization_id);
$$;

-- Público: diz só se a barbearia existe e se está disponível, para o app mostrar a mensagem certa.
create or replace function public.get_public_org_status_v1(p_organization_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('name', o.name, 'available', private.org_access_active(o.id))
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug)) and o.status = 'active' and o.approval_status = 'approved';
$$;
grant execute on function public.get_public_org_status_v1(text) to anon, authenticated;

create or replace function public.search_public_organizations_v2(p_query text default '', p_kind text default 'all')
returns table (name text, slug text, organization_type text, account_kind text, city text, region text, areas text[])
language sql stable security definer set search_path = ''
as $$
  select o.name, o.slug, o.organization_type, o.account_kind, o.city, o.region,
         (select array_agg(a.city || coalesce(' · ' || a.region, '') order by a.city, a.region)
            from public.organization_service_areas a where a.organization_id = o.id)
  from public.organizations o
  where o.status = 'active' and o.approval_status = 'approved' and o.listed
    and private.org_access_active(o.id)
    and (coalesce(p_kind, 'all') = 'all'
         or (p_kind = 'home' and o.account_kind = 'exclusive')
         or (p_kind = 'fixed' and o.account_kind <> 'exclusive'))
    and (coalesce(trim(p_query), '') = ''
         or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%'
         or o.region ilike '%' || trim(p_query) || '%'
         or exists (select 1 from public.organization_service_areas a
                     where a.organization_id = o.id
                       and (a.city ilike '%' || trim(p_query) || '%' or a.region ilike '%' || trim(p_query) || '%')))
  order by o.name
  limit 50;
$$;
