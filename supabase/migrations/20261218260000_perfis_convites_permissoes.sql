-- Estrutura de perfis do BLS Barber Pro.
-- Tipos de conta (dono e barbeiro / gestor com equipe / BLS Barber Exclusive a domicílio),
-- convite de barbeiro por link, permissões por barbeiro e regiões de atendimento do Exclusive.
-- Aditivo: nada é apagado; funções antigas continuam com o mesmo contrato.

-- 1) Tipo de conta -----------------------------------------------------------
alter table public.organizations add column if not exists account_kind text;
alter table public.organizations add column if not exists owner_attends boolean not null default true;

update public.organizations o
   set account_kind = case
     when o.organization_type = 'solo' then 'exclusive'
     when (select count(*) from public.professionals p where p.organization_id = o.id and p.active) > 1 then 'owner_team'
     else 'owner_barber' end
 where o.account_kind is null;

alter table public.organizations
  add constraint organizations_account_kind_check check (account_kind in ('owner_barber', 'owner_team', 'exclusive'));

-- Mantém organization_type (solo = a domicílio, barbershop = ponto fixo) coerente com o tipo de conta.
create or replace function private.sync_account_kind()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.account_kind is null then
    new.account_kind := case when new.organization_type = 'solo' then 'exclusive' else 'owner_barber' end;
  elsif tg_op = 'UPDATE' and new.organization_type is distinct from old.organization_type
        and new.account_kind is not distinct from old.account_kind then
    -- Alteração feita pelo caminho antigo (só organization_type): ajusta o tipo de conta.
    new.account_kind := case when new.organization_type = 'solo' then 'exclusive'
                             when old.account_kind = 'exclusive' then 'owner_barber' else old.account_kind end;
  end if;
  new.organization_type := case when new.account_kind = 'exclusive' then 'solo' else 'barbershop' end;
  return new;
end;
$$;
create trigger sync_account_kind before insert or update of account_kind, organization_type
  on public.organizations for each row execute function private.sync_account_kind();

alter table public.organizations alter column account_kind set not null;

-- 2) Permissões dos barbeiros -------------------------------------------------
alter table public.organization_members add column if not exists permissions jsonb not null default '{}'::jsonb;

create or replace function private.default_barber_permissions()
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'manage_own_appointments', true,
    'block_own_hours', true,
    'edit_own_hours', false,
    'view_own_commissions', true,
    'view_own_sales', true,
    'view_clients', true);
$$;

-- Permissões efetivas do usuário logado na organização (gestor = tudo).
create or replace function private.my_permissions(p_organization_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case
    when m.role in ('owner', 'admin') then
      (select jsonb_object_agg(k, true) from jsonb_object_keys(private.default_barber_permissions()) k)
      || jsonb_build_object('manage_team', true)
    else private.default_barber_permissions()
         || (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
               from jsonb_each(m.permissions) e(k, v)
              where private.default_barber_permissions() ? k and jsonb_typeof(v) = 'boolean')
         || jsonb_build_object('manage_team', false)
  end
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.organization_id = p_organization_id and m.user_id = auth.uid()
    and m.status = 'active' and o.status = 'active'
  limit 1;
$$;

create or replace function private.member_can(p_organization_id uuid, p_permission text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((private.my_permissions(p_organization_id) ->> p_permission)::boolean, false);
$$;

-- O barbeiro só gerencia os próprios atendimentos se a barbearia e a permissão dele deixarem.
create or replace function private.barber_can_manage(p_organization_id uuid, p_professional_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_own_professional_appointment(p_organization_id, p_professional_id)
     and coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                   where s.organization_id = p_organization_id limit 1), true)
     and private.member_can(p_organization_id, 'manage_own_appointments');
$$;

-- Barbeiro bloqueia os próprios horários e, se permitido, edita o próprio horário de atendimento.
create policy "Barbers manage own blocked dates" on public.blocked_dates for all to authenticated
  using (professional_id is not null and private.is_own_professional_appointment(organization_id, professional_id)
         and private.member_can(organization_id, 'block_own_hours'))
  with check (professional_id is not null and private.is_own_professional_appointment(organization_id, professional_id)
              and private.member_can(organization_id, 'block_own_hours'));

create policy "Barbers manage own availability" on public.availability for all to authenticated
  using (professional_id is not null and private.is_own_professional_appointment(organization_id, professional_id)
         and private.member_can(organization_id, 'edit_own_hours'))
  with check (professional_id is not null and private.is_own_professional_appointment(organization_id, professional_id)
              and private.member_can(organization_id, 'edit_own_hours'));

-- 3) Convites por link -------------------------------------------------------
create table if not exists public.organization_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  display_name text not null check (char_length(display_name) between 2 and 120),
  email text check (email is null or email = lower(trim(email))),
  role text not null default 'barber' check (role in ('barber')),
  permissions jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_by uuid,
  accepted_at timestamptz,
  revoked_at timestamptz
);
create index if not exists organization_invites_org_idx on public.organization_invites (organization_id);
alter table public.organization_invites enable row level security;
revoke all on public.organization_invites from anon, authenticated;

create or replace function public.create_invite_link_v1(p_organization_id uuid, p_display_name text, p_email text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_kind text; v_inv public.organization_invites;
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Somente o gestor pode convidar barbeiros.'; end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Informe o nome do barbeiro.'; end if;
  select account_kind into v_kind from public.organizations where id = p_organization_id;
  if v_kind = 'exclusive' then raise exception 'Contas a domicílio (Exclusive) não têm equipe.'; end if;
  -- Ao convidar o primeiro barbeiro, "dono e barbeiro" passa a "barbearia com equipe".
  if v_kind = 'owner_barber' then
    update public.organizations set account_kind = 'owner_team', updated_at = now() where id = p_organization_id;
  end if;
  insert into public.organization_invites (organization_id, display_name, email)
  values (p_organization_id, trim(p_display_name), nullif(lower(trim(coalesce(p_email, ''))), ''))
  returning * into v_inv;
  return jsonb_build_object('id', v_inv.id, 'token', v_inv.token, 'expires_at', v_inv.expires_at);
end;
$$;

-- Público: só o necessário para mostrar a tela do convite.
create or replace function public.get_invite_v1(p_token text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'organization_name', o.name, 'organization_slug', o.slug, 'display_name', i.display_name,
    'email_required', i.email is not null,
    'valid', i.accepted_at is null and i.revoked_at is null and i.expires_at > now() and o.status = 'active')
  from public.organization_invites i
  join public.organizations o on o.id = i.organization_id
  where i.token = p_token;
$$;

create or replace function public.accept_invite_v1(p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_email text; v_inv public.organization_invites; v_name text; v_member uuid;
begin
  if v_uid is null then raise exception 'Entre na sua conta para aceitar o convite.'; end if;
  select lower(email) into v_email from auth.users where id = v_uid and email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de aceitar o convite.'; end if;
  select * into v_inv from public.organization_invites where token = p_token for update;
  if v_inv.id is null or v_inv.revoked_at is not null or v_inv.expires_at <= now() then
    raise exception 'Convite inválido ou vencido. Peça um novo link ao gestor.'; end if;
  if v_inv.accepted_at is not null then raise exception 'Este convite já foi usado.'; end if;
  if v_inv.email is not null and v_inv.email <> v_email then
    raise exception 'Este convite foi feito para outro e-mail.'; end if;
  if exists (select 1 from public.organization_members m where m.organization_id = v_inv.organization_id
             and m.user_id = v_uid and m.status in ('active', 'suspended')) then
    raise exception 'Você já faz parte desta barbearia.'; end if;

  insert into public.organization_members (organization_id, user_id, role, status, invited_by, invited_at, joined_at, permissions)
  values (v_inv.organization_id, v_uid, 'barber', 'active', v_inv.created_by, v_inv.created_at, now(), v_inv.permissions)
  returning id into v_member;
  select coalesce(nullif(trim(p.full_name), ''), v_inv.display_name) into v_name from public.profiles p where p.id = v_uid;
  insert into public.professionals (organization_id, user_id, display_name, professional_type, active, invitation_membership_id)
  values (v_inv.organization_id, v_uid, coalesce(v_name, v_inv.display_name), 'barber', true, v_member);
  update public.organization_invites set accepted_by = v_uid, accepted_at = now() where id = v_inv.id;
  return jsonb_build_object('organization_id', v_inv.organization_id, 'member_id', v_member);
end;
$$;

create or replace function public.revoke_invite_v1(p_invite_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_org uuid;
begin
  select organization_id into v_org from public.organization_invites where id = p_invite_id;
  if v_org is null or not private.is_org_manager(v_org) then raise exception 'Convite não encontrado.'; end if;
  update public.organization_invites set revoked_at = now() where id = p_invite_id and accepted_at is null;
end;
$$;

-- 4) Equipe (visão do gestor) --------------------------------------------------
create or replace function public.list_team_v1(p_organization_id uuid)
returns table (kind text, id uuid, user_id uuid, role text, status text, display_name text, email text, phone text,
               professional_id uuid, permissions jsonb, created_at timestamptz, expires_at timestamptz, token text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Somente o gestor vê a equipe.'; end if;
  return query
    select 'member'::text, m.id, m.user_id, m.role, m.status,
           coalesce(pr.display_name, p.full_name), coalesce(u.email::text, m.invite_email), p.phone, pr.id,
           case when m.role in ('owner', 'admin') then null
                else private.default_barber_permissions() || m.permissions end,
           coalesce(m.joined_at, m.created_at), null::timestamptz, null::text
    from public.organization_members m
    left join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    left join lateral (select x.id, x.display_name from public.professionals x
                       where x.organization_id = m.organization_id
                         and (x.user_id = m.user_id or x.invitation_membership_id = m.id)
                       order by x.active desc limit 1) pr on true
    where m.organization_id = p_organization_id and m.status <> 'removed'
    union all
    select 'invite', i.id, null, i.role, 'invited', i.display_name, i.email, null, null,
           private.default_barber_permissions() || i.permissions, i.created_at, i.expires_at, i.token
    from public.organization_invites i
    where i.organization_id = p_organization_id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now();
end;
$$;

create or replace function public.set_member_permissions_v1(p_member_id uuid, p_permissions jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_m public.organization_members; v_clean jsonb;
begin
  select * into v_m from public.organization_members where id = p_member_id;
  if v_m.id is null or not private.is_org_manager(v_m.organization_id) then raise exception 'Membro não encontrado.'; end if;
  if v_m.role <> 'barber' then raise exception 'O gestor já tem todas as permissões.'; end if;
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_clean
    from jsonb_each(coalesce(p_permissions, '{}'::jsonb)) e(k, v)
   where private.default_barber_permissions() ? k and jsonb_typeof(v) = 'boolean';
  update public.organization_members set permissions = permissions || v_clean where id = p_member_id;
  return private.default_barber_permissions() || (select permissions from public.organization_members where id = p_member_id);
end;
$$;

-- Suspender, reativar ou remover um barbeiro da equipe (nada é apagado).
create or replace function public.set_member_status_v1(p_member_id uuid, p_status text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_m public.organization_members;
begin
  select * into v_m from public.organization_members where id = p_member_id;
  if v_m.id is null or not private.is_org_manager(v_m.organization_id) then raise exception 'Membro não encontrado.'; end if;
  if v_m.role <> 'barber' then raise exception 'Não é possível alterar o gestor por aqui.'; end if;
  if p_status not in ('active', 'suspended', 'removed') then raise exception 'Situação inválida.'; end if;
  update public.organization_members set status = p_status where id = p_member_id;
  update public.professionals set active = (p_status = 'active'), updated_at = now()
   where organization_id = v_m.organization_id
     and (user_id = v_m.user_id or invitation_membership_id = v_m.id);
end;
$$;

-- Gestor muda o tipo da conta ou se também atende.
create or replace function public.set_account_kind_v1(p_organization_id uuid, p_account_kind text, p_owner_attends boolean default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Somente o gestor pode mudar o tipo da conta.'; end if;
  if p_account_kind not in ('owner_barber', 'owner_team', 'exclusive') then raise exception 'Tipo de conta inválido.'; end if;
  if p_account_kind <> 'owner_team' and exists (
       select 1 from public.organization_members m where m.organization_id = p_organization_id
          and m.role = 'barber' and m.status = 'active') then
    raise exception 'Há barbeiros na equipe. Remova-os antes de mudar o tipo.';
  end if;
  update public.organizations
     set account_kind = p_account_kind,
         owner_attends = case when p_account_kind = 'owner_team' then coalesce(p_owner_attends, owner_attends) else true end,
         updated_at = now()
   where id = p_organization_id;
  -- O gestor que não atende sai da agenda (o profissional dele fica inativo, sem apagar nada).
  update public.professionals p
     set active = (select o.owner_attends from public.organizations o where o.id = p_organization_id), updated_at = now()
   where p.organization_id = p_organization_id
     and p.user_id in (select m.user_id from public.organization_members m
                        where m.organization_id = p_organization_id and m.role = 'owner');
end;
$$;

-- 5) Regiões do BLS Barber Exclusive ---------------------------------------------
create table if not exists public.organization_service_areas (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  city text not null check (char_length(trim(city)) between 2 and 80),
  region text check (region is null or char_length(trim(region)) between 2 and 80),
  created_at timestamptz not null default now()
);
create unique index if not exists organization_service_areas_uniq
  on public.organization_service_areas (organization_id, lower(city), lower(coalesce(region, '')));
alter table public.organization_service_areas enable row level security;
grant select on public.organization_service_areas to anon, authenticated;
grant insert, update, delete on public.organization_service_areas to authenticated;
create policy "Public reads areas of public orgs" on public.organization_service_areas for select to anon, authenticated
  using (private.is_bls_public_org(organization_id));
create policy "Members read own areas" on public.organization_service_areas for select to authenticated
  using (private.is_org_member(organization_id));
create policy "Managers manage own areas" on public.organization_service_areas for all to authenticated
  using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));

insert into public.organization_service_areas (organization_id, city, region)
select o.id, o.city, o.region from public.organizations o
 where o.account_kind = 'exclusive' and o.city is not null
   and not exists (select 1 from public.organization_service_areas a where a.organization_id = o.id);

-- 6) Cadastro com tipo de conta ------------------------------------------------------
create or replace function public.register_organization_v2(
  p_name text, p_account_kind text, p_city text, p_region text, p_display_name text,
  p_owner_attends boolean default true, p_areas jsonb default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_j jsonb; v_org uuid; v_area jsonb;
begin
  if p_account_kind not in ('owner_barber', 'owner_team', 'exclusive') then raise exception 'Escolha o tipo de conta.'; end if;
  v_j := public.register_organization_v1(p_name, case when p_account_kind = 'exclusive' then 'solo' else 'barbershop' end,
                                         p_city, p_region, p_display_name);
  v_org := (v_j ->> 'id')::uuid;
  update public.organizations
     set account_kind = p_account_kind,
         owner_attends = case when p_account_kind = 'owner_team' then coalesce(p_owner_attends, true) else true end
   where id = v_org;
  if p_account_kind = 'owner_team' and not coalesce(p_owner_attends, true) then
    update public.professionals set active = false where organization_id = v_org and user_id = auth.uid();
  end if;
  if p_account_kind = 'exclusive' then
    insert into public.organization_service_areas (organization_id, city, region)
    values (v_org, trim(p_city), nullif(trim(coalesce(p_region, '')), ''))
    on conflict do nothing;
    for v_area in select * from jsonb_array_elements(coalesce(p_areas, '[]'::jsonb)) loop
      if length(trim(coalesce(v_area ->> 'city', ''))) >= 2 then
        insert into public.organization_service_areas (organization_id, city, region)
        values (v_org, trim(v_area ->> 'city'), nullif(trim(coalesce(v_area ->> 'region', '')), ''))
        on conflict do nothing;
      end if;
    end loop;
  end if;
  return v_j || jsonb_build_object('account_kind', p_account_kind);
end;
$$;

-- 7) Minhas organizações com tipo de conta e permissões ------------------------------
create or replace function public.get_my_organizations_v2()
returns table (organization_id uuid, name text, slug text, organization_type text, account_kind text, owner_attends boolean,
               role text, professional_id uuid, approval_status text, listed boolean, status text,
               barbers_manage_own_appointments boolean, permissions jsonb)
language sql stable security definer set search_path = ''
as $$
  select o.id, o.name, o.slug, o.organization_type, o.account_kind, o.owner_attends, m.role,
         (select p.id from public.professionals p
           where p.organization_id = o.id and p.user_id = m.user_id limit 1),
         o.approval_status, o.listed, o.status,
         coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                    where s.organization_id = o.id limit 1), true),
         private.my_permissions(o.id)
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid() and m.status = 'active'
  order by (m.role = 'owner') desc, o.name;
$$;

-- 8) Busca do cliente: ponto fixo e a domicílio -----------------------------------------
create or replace function public.search_public_organizations_v2(p_query text default '', p_kind text default 'all')
returns table (name text, slug text, organization_type text, account_kind text, city text, region text, areas text[])
language sql stable security definer set search_path = ''
as $$
  select o.name, o.slug, o.organization_type, o.account_kind, o.city, o.region,
         (select array_agg(a.city || coalesce(' · ' || a.region, '') order by a.city, a.region)
            from public.organization_service_areas a where a.organization_id = o.id)
  from public.organizations o
  where o.status = 'active' and o.approval_status = 'approved' and o.listed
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

-- Permissões de execução -----------------------------------------------------------------
revoke execute on function public.create_invite_link_v1(uuid, text, text) from public, anon;
revoke execute on function public.accept_invite_v1(text) from public, anon;
revoke execute on function public.revoke_invite_v1(uuid) from public, anon;
revoke execute on function public.list_team_v1(uuid) from public, anon;
revoke execute on function public.set_member_permissions_v1(uuid, jsonb) from public, anon;
revoke execute on function public.set_member_status_v1(uuid, text) from public, anon;
revoke execute on function public.set_account_kind_v1(uuid, text, boolean) from public, anon;
revoke execute on function public.register_organization_v2(text, text, text, text, text, boolean, jsonb) from public, anon;
revoke execute on function public.get_my_organizations_v2() from public, anon;
grant execute on function public.create_invite_link_v1(uuid, text, text) to authenticated;
grant execute on function public.accept_invite_v1(text) to authenticated;
grant execute on function public.revoke_invite_v1(uuid) to authenticated;
grant execute on function public.list_team_v1(uuid) to authenticated;
grant execute on function public.set_member_permissions_v1(uuid, jsonb) to authenticated;
grant execute on function public.set_member_status_v1(uuid, text) to authenticated;
grant execute on function public.set_account_kind_v1(uuid, text, boolean) to authenticated;
grant execute on function public.register_organization_v2(text, text, text, text, text, boolean, jsonb) to authenticated;
grant execute on function public.get_my_organizations_v2() to authenticated;
grant execute on function public.get_invite_v1(text) to anon, authenticated;
grant execute on function public.search_public_organizations_v2(text, text) to anon, authenticated;
