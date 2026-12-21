-- BLS Salon PRO | Migração 1 de 5: segmento do produto (barber | salon).
-- ADITIVO. Todas as organizações existentes ficam com segment = 'barber' pelo valor padrão.
-- Altera o corpo (não a assinatura nem as permissões) de 5 funções do Barber para filtrar segment = 'barber':
--   search_public_organizations, search_public_organizations_v2, get_public_booking_catalog,
--   get_my_organizations_v1, get_my_organizations_v2, get_my_booking_history_v1.
-- Enquanto não existir organização de salão, o resultado dessas funções é idêntico ao atual.
-- Desfazer: 20261220090000_salon_1_segmento.down.sql

alter table public.organizations
  add column if not exists segment text not null default 'barber';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_segment_check') then
    alter table public.organizations add constraint organizations_segment_check check (segment in ('barber', 'salon'));
  end if;
end $$;

create index if not exists organizations_segment_idx on public.organizations (segment) where status = 'active';

-- O segmento não muda depois de criado (só a central BLS pode corrigir).
create or replace function private.guard_organization_segment()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.segment is distinct from old.segment and not private.is_bls_admin() then
    raise exception 'O segmento do estabelecimento não pode ser alterado.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_organization_segment() from public, anon, authenticated;
drop trigger if exists guard_organization_segment on public.organizations;
create trigger guard_organization_segment before update of segment on public.organizations
  for each row execute function private.guard_organization_segment();

-- Ajuste aprovado nº 1: vitrine e catálogo do Barber só mostram barbearias.
create or replace function public.search_public_organizations(p_query text DEFAULT ''::text)
 RETURNS TABLE(name text, slug text, organization_type text, city text, region text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.name, o.slug, o.organization_type, o.city, o.region
  from public.organizations o
  where o.status = 'active'
    and o.approval_status = 'approved'
    and o.listed
    and o.segment = 'barber'
    and (coalesce(trim(p_query), '') = ''
         or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%'
         or o.region ilike '%' || trim(p_query) || '%')
  order by o.name
  limit 30;
$function$;

create or replace function public.search_public_organizations_v2(p_query text DEFAULT ''::text, p_kind text DEFAULT 'all'::text)
 RETURNS TABLE(name text, slug text, organization_type text, account_kind text, city text, region text, areas text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.name, o.slug, o.organization_type, o.account_kind, o.city, o.region,
         (select array_agg(a.city || coalesce(' · ' || a.region, '') order by a.city, a.region)
            from public.organization_service_areas a where a.organization_id = o.id)
  from public.organizations o
  where o.status = 'active' and o.approval_status = 'approved' and o.listed
    and o.segment = 'barber'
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
$function$;

create or replace function public.get_public_booking_catalog(p_organization_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    and o.segment = 'barber'
    and private.is_org_bookable(o.id)
  limit 1;
$function$;

-- Ajuste aprovado nº 3: o login do Barber só enxerga organizações do Barber (o Salon usa get_my_organizations_v3).
create or replace function public.get_my_organizations_v1()
 RETURNS TABLE(organization_id uuid, name text, slug text, organization_type text, role text, professional_id uuid, approval_status text, listed boolean, status text, barbers_manage_own_appointments boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id, o.name, o.slug, o.organization_type, m.role,
         (select p.id from public.professionals p
           where p.organization_id = o.id and p.user_id = m.user_id limit 1),
         o.approval_status, o.listed, o.status,
         coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                    where s.organization_id = o.id limit 1), true)
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid() and m.status = 'active' and o.segment = 'barber'
  order by (m.role = 'owner') desc, o.name;
$function$;

create or replace function public.get_my_organizations_v2()
 RETURNS TABLE(organization_id uuid, name text, slug text, organization_type text, account_kind text, owner_attends boolean, role text, professional_id uuid, approval_status text, listed boolean, status text, barbers_manage_own_appointments boolean, permissions jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id, o.name, o.slug, o.organization_type, o.account_kind, o.owner_attends, m.role,
         (select p.id from public.professionals p
           where p.organization_id = o.id and p.user_id = m.user_id limit 1),
         o.approval_status, o.listed, o.status,
         coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                    where s.organization_id = o.id limit 1), true),
         private.my_permissions(o.id)
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid() and m.status = 'active' and o.segment = 'barber'
  order by (m.role = 'owner') desc, o.name;
$function$;

-- Histórico do cliente no app do Barber: só agendamentos de barbearias (o Salon usa get_my_salon_visits_v1).
create or replace function public.get_my_booking_history_v1(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(appointment_id uuid, organization_id uuid, organization_name text, professional_id uuid, professional_name text, service_id uuid, service_name text, starts_at timestamp with time zone, duration_minutes integer, booking_status text, address text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_limit integer;
  v_offset integer;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para consultar seu histórico.';
  END IF;

  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  RETURN QUERY
  SELECT
    a.id,
    a.organization_id,
    o.name,
    a.professional_id,
    p.display_name,
    a.service_id,
    s.name,
    a.starts_at,
    a.duration_minutes,
    a.status,
    a.address,
    a.created_at
  FROM public.clients c
  JOIN public.appointments a
    ON a.client_id = c.id
   AND a.organization_id = c.organization_id
  JOIN public.organizations o
    ON o.id = a.organization_id
  LEFT JOIN public.professionals p
    ON p.id = a.professional_id
   AND p.organization_id = a.organization_id
  LEFT JOIN public.services s
    ON s.id = a.service_id
   AND s.organization_id = a.organization_id
  WHERE c.auth_user_id = v_user_id
    AND o.segment = 'barber'
  ORDER BY a.starts_at DESC, a.created_at DESC, a.id DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$function$;
