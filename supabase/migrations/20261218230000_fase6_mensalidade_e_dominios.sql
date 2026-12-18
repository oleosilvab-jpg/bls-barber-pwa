-- BLS | Fase 6: mensalidade de 30 dias (cobrança manual), pedido de acesso e domínios próprios
-- ADITIVO. A barbearia do Leo fica sem vencimento (current_period_end nulo).
-- Desfazer: 20261218230000_fase6_mensalidade_e_dominios.down.sql

-- 1) Barbearia nova ganha 30 dias de teste
create or replace function private.create_default_subscription()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.organization_subscriptions (organization_id, plan_code, status, current_period_end)
  values (new.id, 'standard', 'trial', now() + interval '30 days')
  on conflict (organization_id) do nothing;
  return new;
end;
$$;

-- Acesso em dia: situação ativa/teste e dentro do prazo (prazo nulo = sem vencimento)
create or replace function private.org_access_active(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organization_subscriptions s
    where s.organization_id = p_organization_id
      and s.status in ('trial', 'active')
      and (s.current_period_end is null or s.current_period_end > now())
  );
$$;
revoke execute on function private.org_access_active(uuid) from public, anon;
grant execute on function private.org_access_active(uuid) to authenticated;

-- Recursos do plano só valem com o acesso em dia
create or replace function private.org_has_feature(p_organization_id uuid, p_feature text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.org_access_active(p_organization_id) and exists (
    select 1 from public.organization_subscriptions s
    join public.plans p on p.code = s.plan_code
    where s.organization_id = p_organization_id
      and p_feature = any (p.features)
  );
$$;

-- 2) Pedido de acesso / renovação feito pelo dono ou admin da barbearia
create table if not exists public.organization_access_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  requested_by uuid references auth.users(id) on delete set null,
  message text check (message is null or length(message) <= 500),
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table public.organization_access_requests enable row level security;
create policy "Managers read own access requests" on public.organization_access_requests
  for select to authenticated using (private.is_org_manager(organization_id));
grant select on public.organization_access_requests to authenticated;
create unique index if not exists organization_access_requests_one_open
  on public.organization_access_requests (organization_id) where status = 'open';

create or replace function public.request_access_renewal_v1(p_organization_id uuid, p_message text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_org_manager(p_organization_id) then
    raise exception 'Só o dono ou o administrador pode pedir a renovação.';
  end if;
  insert into public.organization_access_requests (organization_id, requested_by, message)
  values (p_organization_id, auth.uid(), nullif(left(trim(coalesce(p_message, '')), 500), ''))
  on conflict (organization_id) where status = 'open'
  do update set message = excluded.message, requested_by = excluded.requested_by, created_at = now();
end;
$$;
revoke execute on function public.request_access_renewal_v1(uuid, text) from public, anon;
grant execute on function public.request_access_renewal_v1(uuid, text) to authenticated;

-- 3) Situação da mensalidade para o app Pro (só membros da barbearia)
create or replace function public.get_my_subscription_v1(p_organization_id uuid)
returns table (plan_code text, plan_name text, status text, current_period_end timestamptz,
               access_active boolean, days_left int, pending_request boolean)
language sql stable security definer set search_path = ''
as $$
  select s.plan_code, p.name, s.status, s.current_period_end,
         private.org_access_active(s.organization_id),
         case when s.current_period_end is null then null
              else greatest(0, ceil(extract(epoch from (s.current_period_end - now())) / 86400))::int end,
         exists (select 1 from public.organization_access_requests r
                 where r.organization_id = s.organization_id and r.status = 'open')
  from public.organization_subscriptions s
  join public.plans p on p.code = s.plan_code
  where s.organization_id = p_organization_id
    and private.is_org_member(p_organization_id);
$$;
revoke execute on function public.get_my_subscription_v1(uuid) from public, anon;
grant execute on function public.get_my_subscription_v1(uuid) to authenticated;

-- 4) Admin BLS: renovar N dias (padrão 30) depois de receber, e ver os pedidos
create or replace function public.admin_renew_subscription_v1(p_organization_id uuid, p_days int default 30)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare v_end timestamptz;
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_days is null or p_days not between 1 and 366 then raise exception 'Informe de 1 a 366 dias.'; end if;
  update public.organization_subscriptions s
     set status = 'active',
         current_period_end = greatest(now(), coalesce(s.current_period_end, now())) + make_interval(days => p_days),
         updated_at = now(), updated_by = auth.uid()
   where s.organization_id = p_organization_id
  returning s.current_period_end into v_end;
  if v_end is null then raise exception 'Barbearia sem plano.'; end if;
  update public.organization_access_requests
     set status = 'done', resolved_at = now()
   where organization_id = p_organization_id and status = 'open';
  return v_end;
end;
$$;
revoke execute on function public.admin_renew_subscription_v1(uuid, int) from public, anon;
grant execute on function public.admin_renew_subscription_v1(uuid, int) to authenticated;

create or replace function public.admin_list_organizations_v4()
returns table (id uuid, name text, slug text, organization_type text, city text, region text,
               owner_email text, status text, approval_status text, listed boolean, created_at timestamptz,
               services_count bigint, hours_count bigint, plan_code text, plan_status text,
               current_period_end timestamptz, access_active boolean, request_message text, request_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.slug, o.organization_type, o.city, o.region, o.owner_email, o.status,
           o.approval_status, o.listed, o.created_at,
           (select count(*) from public.services s where s.organization_id = o.id and s.active),
           (select count(*) from public.availability a where a.organization_id = o.id and a.active),
           sub.plan_code, sub.status, sub.current_period_end, private.org_access_active(o.id),
           req.message, req.created_at
    from public.organizations o
    left join public.organization_subscriptions sub on sub.organization_id = o.id
    left join public.organization_access_requests req on req.organization_id = o.id and req.status = 'open'
    order by (o.approval_status = 'pending') desc, (req.id is not null) desc, o.created_at desc;
end;
$$;
revoke execute on function public.admin_list_organizations_v4() from public, anon;
grant execute on function public.admin_list_organizations_v4() to authenticated;

-- 5) Domínios: subdomínio (slug.blsbarber.com.br) e domínio próprio (White Label)
create table if not exists public.organization_domains (
  hostname text primary key check (hostname ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' and length(hostname) <= 253),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  kind text not null check (kind in ('subdomain', 'custom')),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.organization_domains enable row level security;
create policy "Members read own domains" on public.organization_domains
  for select to authenticated using (private.is_org_member(organization_id));
grant select on public.organization_domains to authenticated;

create or replace function public.admin_set_organization_domain_v1(p_organization_id uuid, p_hostname text, p_kind text, p_verified boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_host text := lower(trim(p_hostname));
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_kind = 'custom' and not private.org_has_feature(p_organization_id, 'custom_domain') then
    raise exception 'Domínio próprio é recurso do plano White Label.';
  end if;
  insert into public.organization_domains (hostname, organization_id, kind, verified_at)
  values (v_host, p_organization_id, p_kind, case when p_verified then now() end)
  on conflict (hostname) do update
    set verified_at = case when p_verified then now() else null end
    where public.organization_domains.organization_id = excluded.organization_id;
  if not found then raise exception 'Este domínio já pertence a outra barbearia.'; end if;
end;
$$;
revoke execute on function public.admin_set_organization_domain_v1(uuid, text, text, boolean) from public, anon;
grant execute on function public.admin_set_organization_domain_v1(uuid, text, text, boolean) to authenticated;

-- Resolução pública do endereço: devolve só o slug, e só de domínio verificado
create or replace function public.resolve_organization_host_v1(p_hostname text)
returns text language sql stable security definer set search_path = ''
as $$
  select o.slug
  from public.organization_domains d
  join public.organizations o on o.id = d.organization_id
  where d.hostname = lower(trim(p_hostname))
    and d.verified_at is not null
    and o.status = 'active'
    and private.is_bls_public_org(o.id)
    and (d.kind = 'subdomain' or private.org_has_feature(o.id, 'custom_domain'))
  limit 1;
$$;
grant execute on function public.resolve_organization_host_v1(text) to anon, authenticated;
