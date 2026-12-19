-- BLS Barber ADM: espelho do painel do dono.
-- A equipe BLS (private.is_bls_admin, lista de e-mails liberados) passa a ver e editar o painel de qualquer
-- barbearia como se fosse o gestor. Nada muda para donos, barbeiros e clientes: só políticas novas e
-- permissivas para o admin BLS e a troca da checagem de gestor por can_manage_org nas funções da equipe.
-- Clientes continuam por barbearia (public.clients.organization_id): só entram na lista de uma barbearia
-- quando agendam nela; o admin vê a lista de cada barbearia separada, sem cruzar dados.

create or replace function private.can_manage_org(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_manager(p_organization_id) or private.is_bls_admin();
$$;
revoke all on function private.can_manage_org(uuid) from public, anon;
grant execute on function private.can_manage_org(uuid) to authenticated;
grant execute on function private.is_bls_admin() to authenticated;

-- Políticas do admin BLS (somam às dos gestores; nenhuma política existente é alterada).
create policy "BLS admin reads organizations" on public.organizations for select to authenticated using (private.is_bls_admin());
create policy "BLS admin updates organizations" on public.organizations for update to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin manages services" on public.services for all to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin manages availability" on public.availability for all to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin manages blocked dates" on public.blocked_dates for all to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin reads appointments" on public.appointments for select to authenticated using (private.is_bls_admin());
create policy "BLS admin updates appointment status" on public.appointments for update to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin reads professionals" on public.professionals for select to authenticated using (private.is_bls_admin());
create policy "BLS admin manages settings" on public.app_settings for all to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin reads branding" on public.organization_branding for select to authenticated using (private.is_bls_admin());
create policy "BLS admin manages areas" on public.organization_service_areas for all to authenticated using (private.is_bls_admin()) with check (private.is_bls_admin());
create policy "BLS admin reads subscriptions" on public.organization_subscriptions for select to authenticated using (private.is_bls_admin());
create policy "BLS admin reads clients" on public.clients for select to authenticated using (private.is_bls_admin());

-- Funções da equipe e a trava de remarcação: gestor OU admin BLS. O corpo de cada função é mantido;
-- só a chamada private.is_org_manager( vira private.can_manage_org(.
do $$
declare f record; v_def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('private','guard_appointment_management'), ('public','list_team_v1'),
      ('public','create_invite_link_v1'), ('public','revoke_invite_v1'), ('public','set_account_kind_v1'),
      ('public','set_member_permissions_v1'), ('public','set_member_status_v1'))
  loop
    v_def := pg_get_functiondef(f.oid);
    if position('private.is_org_manager(' in v_def) = 0 then raise exception 'Função sem checagem de gestor: %', f.oid::regprocedure; end if;
    execute replace(v_def, 'private.is_org_manager(', 'private.can_manage_org(');
  end loop;
end $$;

-- Ficha completa de uma barbearia para o ADM (dados do dono e da barbearia; sem dados de clientes).
create or replace function public.admin_get_organization_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  select jsonb_build_object(
    'id', o.id, 'name', o.name, 'slug', o.slug, 'organization_type', o.organization_type, 'account_kind', o.account_kind,
    'owner_attends', o.owner_attends, 'city', o.city, 'region', o.region, 'status', o.status,
    'approval_status', o.approval_status, 'listed', o.listed, 'created_at', o.created_at, 'approved_at', o.approved_at,
    'owner', (select jsonb_build_object('name', coalesce(pf.full_name, pr.display_name), 'email', coalesce(u.email::text, o.owner_email), 'phone', pf.phone)
              from public.organization_members m
              left join auth.users u on u.id = m.user_id
              left join public.profiles pf on pf.id = m.user_id
              left join public.professionals pr on pr.organization_id = o.id and pr.user_id = m.user_id
              where m.organization_id = o.id and m.role = 'owner' order by m.created_at limit 1),
    'settings', (select jsonb_build_object('travel_minutes', s.travel_minutes, 'approval_required', s.approval_required, 'timezone', s.timezone,
                 'barbers_manage_own_appointments', s.barbers_manage_own_appointments) from public.app_settings s where s.organization_id = o.id limit 1),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', a.start_time, 'end', a.end_time, 'professional', p.display_name) order by a.weekday, a.start_time)
              from public.availability a left join public.professionals p on p.id = a.professional_id
              where a.organization_id = o.id and a.active), '[]'::jsonb),
    'services', coalesce((select jsonb_agg(jsonb_build_object('name', s.name, 'price', s.price, 'duration_minutes', s.duration_minutes) order by s.name)
              from public.services s where s.organization_id = o.id and s.active), '[]'::jsonb),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('city', a.city, 'region', a.region)) from public.organization_service_areas a where a.organization_id = o.id), '[]'::jsonb),
    'team', jsonb_build_object(
       'barbers', (select count(*) from public.organization_members m where m.organization_id = o.id and m.role = 'barber' and m.status = 'active'),
       'professionals', (select count(*) from public.professionals p where p.organization_id = o.id and p.active)),
    'subscription', (select jsonb_build_object('plan_code', s.plan_code, 'status', s.status, 'current_period_end', s.current_period_end,
                     'access_active', private.org_access_active(o.id), 'price_cents', private.org_price(o.id))
                     from public.organization_subscriptions s where s.organization_id = o.id),
    'stats', jsonb_build_object(
       'clients', (select count(*) from public.clients c where c.organization_id = o.id),
       'appointments', (select count(*) from public.appointments a where a.organization_id = o.id),
       'upcoming', (select count(*) from public.appointments a where a.organization_id = o.id and a.status in ('pending','approved') and a.starts_at >= now()),
       'completed', (select count(*) from public.appointments a where a.organization_id = o.id and a.status = 'completed'),
       'last_appointment', (select max(a.starts_at) from public.appointments a where a.organization_id = o.id))
  ) into v
  from public.organizations o where o.id = p_organization_id;
  if v is null then raise exception 'Barbearia não encontrada.'; end if;
  return v;
end $$;
revoke all on function public.admin_get_organization_v1(uuid) from public, anon;
grant execute on function public.admin_get_organization_v1(uuid) to authenticated;
