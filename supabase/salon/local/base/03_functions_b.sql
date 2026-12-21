CREATE OR REPLACE FUNCTION public.accept_invite_v1(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.admin_finance_overview_v1()
 RETURNS TABLE(organization_id uuid, organization_name text, owner_email text, organization_status text, plan_code text, price_cents integer, plan_status text, current_period_end timestamp with time zone, days_left integer, access_active boolean, open_request boolean, last_paid_at date, last_amount_cents integer, total_paid_cents bigint, payments_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.owner_email, o.status, s.plan_code, pl.price_cents, s.status, s.current_period_end,
           case when s.current_period_end is null then null
                else ceil(extract(epoch from (s.current_period_end - now())) / 86400)::integer end,
           private.org_access_active(o.id),
           exists (select 1 from public.organization_access_requests r where r.organization_id = o.id and r.status = 'open'),
           lp.paid_at, lp.amount_cents,
           coalesce((select sum(x.amount_cents) from public.subscription_payments x where x.organization_id = o.id and x.voided_at is null), 0),
           (select count(*) from public.subscription_payments x where x.organization_id = o.id and x.voided_at is null)
    from public.organizations o
    left join public.organization_subscriptions s on s.organization_id = o.id
    left join public.plans pl on pl.code = s.plan_code
    left join lateral (select x.paid_at, x.amount_cents from public.subscription_payments x
                       where x.organization_id = o.id and x.voided_at is null
                       order by x.paid_at desc, x.created_at desc limit 1) lp on true
    order by s.current_period_end asc nulls last, o.name;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_finance_overview_v2()
 RETURNS TABLE(organization_id uuid, organization_name text, owner_email text, organization_status text, account_kind text, plan_code text, tier_code text, tier_name text, team_size integer, price_cents integer, plan_status text, current_period_end timestamp with time zone, days_left integer, access_active boolean, open_request boolean, last_paid_at date, last_amount_cents integer, total_paid_cents bigint, payments_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.owner_email, o.status, o.account_kind, s.plan_code, pr.tier_code, pr.tier_name, pr.team_size,
           pr.price_cents, s.status, s.current_period_end,
           case when s.current_period_end is null then null
                else ceil(extract(epoch from (s.current_period_end - now())) / 86400)::integer end,
           private.org_access_active(o.id),
           exists (select 1 from public.organization_access_requests r where r.organization_id = o.id and r.status = 'open'),
           lp.paid_at, lp.amount_cents,
           coalesce((select sum(x.amount_cents) from public.subscription_payments x where x.organization_id = o.id and x.voided_at is null), 0),
           (select count(*) from public.subscription_payments x where x.organization_id = o.id and x.voided_at is null)
    from public.organizations o
    left join public.organization_subscriptions s on s.organization_id = o.id
    left join lateral private.org_price(o.id) pr on true
    left join lateral (select x.paid_at, x.amount_cents from public.subscription_payments x
                       where x.organization_id = o.id and x.voided_at is null
                       order by x.paid_at desc, x.created_at desc limit 1) lp on true
    order by s.current_period_end asc nulls last, o.name;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_get_organization_v1(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.admin_get_organization_v2(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return public.admin_get_organization_v1(p_organization_id)
    || (select jsonb_build_object('address', o.address, 'phone', o.phone) from public.organizations o where o.id = p_organization_id);
end $function$
;
CREATE OR REPLACE FUNCTION public.admin_list_organizations_v1()
 RETURNS TABLE(id uuid, name text, slug text, organization_type text, city text, region text, owner_email text, status text, listed boolean, created_at timestamp with time zone, services_count bigint, hours_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.slug, o.organization_type, o.city, o.region, o.owner_email, o.status, o.listed, o.created_at,
           (select count(*) from public.services s where s.organization_id = o.id and s.active),
           (select count(*) from public.availability a where a.organization_id = o.id and a.active)
    from public.organizations o
    order by o.listed, o.created_at desc;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_list_organizations_v2()
 RETURNS TABLE(id uuid, name text, slug text, organization_type text, city text, region text, owner_email text, status text, approval_status text, listed boolean, created_at timestamp with time zone, services_count bigint, hours_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.slug, o.organization_type, o.city, o.region, o.owner_email, o.status,
           o.approval_status, o.listed, o.created_at,
           (select count(*) from public.services s where s.organization_id = o.id and s.active),
           (select count(*) from public.availability a where a.organization_id = o.id and a.active)
    from public.organizations o
    order by (o.approval_status = 'pending') desc, o.created_at desc;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_list_organizations_v3()
 RETURNS TABLE(id uuid, name text, slug text, organization_type text, city text, region text, owner_email text, status text, approval_status text, listed boolean, created_at timestamp with time zone, services_count bigint, hours_count bigint, plan_code text, plan_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.admin_list_organizations_v4()
 RETURNS TABLE(id uuid, name text, slug text, organization_type text, city text, region text, owner_email text, status text, approval_status text, listed boolean, created_at timestamp with time zone, services_count bigint, hours_count bigint, plan_code text, plan_status text, current_period_end timestamp with time zone, access_active boolean, request_message text, request_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.admin_list_payments_v1(p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, organization_id uuid, organization_name text, owner_email text, plan_code text, amount_cents integer, method text, paid_at date, days integer, period_end timestamp with time zone, note text, created_at timestamp with time zone, voided_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select p.id, p.organization_id, o.name, o.owner_email, p.plan_code, p.amount_cents, p.method,
           p.paid_at, p.days, p.period_end, p.note, p.created_at, p.voided_at
    from public.subscription_payments p
    join public.organizations o on o.id = p.organization_id
    where p_organization_id is null or p.organization_id = p_organization_id
    order by p.paid_at desc, p.created_at desc;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_list_professionals_v1()
 RETURNS TABLE(membership_id uuid, user_id uuid, full_name text, email text, phone text, role text, member_status text, joined_at timestamp with time zone, last_sign_in_at timestamp with time zone, organization_id uuid, organization_name text, organization_slug text, city text, organization_status text, approval_status text, plan_code text, plan_status text, current_period_end timestamp with time zone, days_left integer, access_active boolean, open_request boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select m.id, m.user_id,
           coalesce(nullif(p.full_name, ''), pr.display_name),
           coalesce(u.email::text, m.invite_email),
           p.phone, m.role, m.status, coalesce(m.joined_at, m.created_at), u.last_sign_in_at,
           o.id, o.name, o.slug, o.city, o.status, o.approval_status,
           sub.plan_code, sub.status, sub.current_period_end,
           case when sub.current_period_end is null then null
                else ceil(extract(epoch from (sub.current_period_end - now())) / 86400)::integer end,
           private.org_access_active(o.id),
           exists (select 1 from public.organization_access_requests r
                   where r.organization_id = o.id and r.status = 'open')
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    left join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    left join lateral (select x.display_name from public.professionals x
                       where x.organization_id = o.id and x.user_id = m.user_id
                       limit 1) pr on true
    left join public.organization_subscriptions sub on sub.organization_id = o.id
    where m.status <> 'removed'
    order by sub.current_period_end asc nulls last, o.name, (m.role = 'owner') desc;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_record_payment_v1(p_organization_id uuid, p_amount_cents integer, p_method text, p_paid_at date DEFAULT NULL::date, p_days integer DEFAULT 30, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_end timestamptz; v_plan text; v_id uuid;
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_amount_cents is null or p_amount_cents < 0 then raise exception 'Informe o valor pago.'; end if;
  select plan_code into v_plan from public.organization_subscriptions where organization_id = p_organization_id;
  if v_plan is null then raise exception 'Barbearia sem plano.'; end if;
  v_end := public.admin_renew_subscription_v1(p_organization_id, coalesce(p_days, 30));
  insert into public.subscription_payments (organization_id, plan_code, amount_cents, method, paid_at, days, period_end, note)
  values (p_organization_id, v_plan, p_amount_cents, p_method,
          coalesce(p_paid_at, (now() at time zone 'America/Sao_Paulo')::date), coalesce(p_days, 30), v_end, nullif(trim(p_note), ''))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'period_end', v_end);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_renew_subscription_v1(p_organization_id uuid, p_days integer DEFAULT 30)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_organization_approval_v1(p_organization_id uuid, p_approval_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_approval_status not in ('pending', 'approved', 'rejected') then raise exception 'Situação inválida.'; end if;
  update public.organizations o
     set approval_status = p_approval_status,
         approved_at = case when p_approval_status = 'approved' then now() else null end,
         approved_by = case when p_approval_status = 'approved' then auth.uid() else null end,
         listed = case when p_approval_status = 'approved' then o.listed else false end,
         listed_at = case when p_approval_status = 'approved' then o.listed_at else null end,
         updated_at = now()
   where o.id = p_organization_id;
  if not found then raise exception 'Barbearia não encontrada.'; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_organization_domain_v1(p_organization_id uuid, p_hostname text, p_kind text, p_verified boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_organization_listing_v1(p_organization_id uuid, p_listed boolean, p_status text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_status is not null and p_status not in ('active', 'suspended') then raise exception 'Status inválido.'; end if;
  update public.organizations o
     set listed = p_listed,
         listed_at = case when p_listed then now() else null end,
         approval_status = case when p_listed then 'approved' else o.approval_status end,
         approved_at = case when p_listed and o.approval_status <> 'approved' then now() else o.approved_at end,
         approved_by = case when p_listed and o.approval_status <> 'approved' then auth.uid() else o.approved_by end,
         status = coalesce(p_status, o.status),
         updated_at = now()
   where o.id = p_organization_id;
  if not found then raise exception 'Barbearia não encontrada.'; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_organization_plan_v1(p_organization_id uuid, p_plan_code text, p_status text DEFAULT 'active'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if not exists (select 1 from public.plans p where p.code = p_plan_code) then raise exception 'Plano inválido.'; end if;
  if p_status not in ('trial', 'active', 'past_due', 'cancelled') then raise exception 'Situação inválida.'; end if;
  insert into public.organization_subscriptions (organization_id, plan_code, status, updated_by)
  values (p_organization_id, p_plan_code, p_status, auth.uid())
  on conflict (organization_id) do update
    set plan_code = excluded.plan_code, status = excluded.status, updated_at = now(), updated_by = auth.uid();
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_plan_price_v1(p_plan_code text, p_price_cents integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_price_cents is not null and p_price_cents < 0 then raise exception 'Valor inválido.'; end if;
  update public.plans set price_cents = p_price_cents where code = p_plan_code;
  if not found then raise exception 'Plano não encontrado.'; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_price_tier_v1(p_code text, p_price_cents integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_price_cents is null or p_price_cents < 0 then raise exception 'Valor inválido.'; end if;
  update public.price_tiers set price_cents = p_price_cents where code = p_code;
  if not found then raise exception 'Faixa não encontrada.'; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_void_payment_v1(p_payment_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  update public.subscription_payments set voided_at = now(), voided_by = auth.uid()
   where id = p_payment_id and voided_at is null;
  if not found then raise exception 'Pagamento não encontrado ou já estornado.'; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.am_i_bls_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select private.is_bls_admin(); $function$
;
CREATE OR REPLACE FUNCTION public.create_barber_invitation(p_organization_id uuid, p_email text, p_display_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := lower(trim(coalesce(p_email,'')));
  v_name text := trim(coalesce(p_display_name,''));
  v_member_id uuid;
begin
  if auth.uid() is null then
    raise exception 'É necessário entrar na sua conta.';
  end if;
  if v_email = '' or length(v_email) > 254 or position('@' in v_email) < 2 then
    raise exception 'Informe um e-mail válido.';
  end if;
  if v_name = '' or length(v_name) > 120 then
    raise exception 'Informe o nome do barbeiro.';
  end if;
  if not private.is_org_manager(p_organization_id) then
    raise exception 'Você não tem permissão para convidar membros desta barbearia.';
  end if;
  if exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id
      and lower(coalesce(m.invite_email,'')) = v_email
      and m.status in ('invited','active','suspended')
  ) or exists (
    select 1 from public.organization_members m
    join auth.users u on u.id = m.user_id
    where m.organization_id = p_organization_id
      and lower(u.email) = v_email
      and m.status in ('active','suspended')
  ) then
    raise exception 'Este e-mail já possui convite ou vínculo nesta barbearia.';
  end if;

  insert into public.organization_members (
    organization_id, invite_email, role, status, invited_by, invited_at
  ) values (
    p_organization_id, v_email, 'barber', 'invited', auth.uid(), now()
  ) returning id into v_member_id;

  insert into public.professionals (
    organization_id, user_id, display_name, professional_type, active, invitation_membership_id
  ) values (
    p_organization_id, null, v_name, 'barber', false, v_member_id
  );
  return v_member_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_client_v1(p_organization_id uuid, p_name text, p_phone text, p_email text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_number text DEFAULT NULL::text, p_neighborhood text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); v_existing boolean := false;
begin
  if not (private.can_manage_org(p_organization_id) or exists (
      select 1 from public.professionals pr where pr.organization_id = p_organization_id and pr.user_id = auth.uid()
         and private.barber_can_manage(p_organization_id, pr.id))) then
    raise exception 'Sem permissão para cadastrar clientes nesta barbearia.';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Informe o nome do cliente.'; end if;
  if length(v_digits) < 10 then raise exception 'Informe o telefone com DDD.'; end if;
  if length(trim(p_name)) > 120 or length(coalesce(p_email, '')) > 254 or length(coalesce(p_address, '')) > 200
     or length(coalesce(p_notes, '')) > 1000 then raise exception 'Um ou mais campos excedem o tamanho permitido.'; end if;
  select c.id into v_id from public.clients c
   where c.organization_id = p_organization_id and regexp_replace(c.phone, '\D', '', 'g') = v_digits
   order by c.created_at limit 1;
  if v_id is not null then
    v_existing := true;
  else
    insert into public.clients (organization_id, name, phone, email, address, number, neighborhood, city, notes)
    values (p_organization_id, trim(p_name), trim(p_phone), nullif(lower(trim(coalesce(p_email, ''))), ''),
            nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_number, '')), ''),
            nullif(trim(coalesce(p_neighborhood, '')), ''), nullif(trim(coalesce(p_city, '')), ''), nullif(trim(coalesce(p_notes, '')), ''))
    returning id into v_id;
  end if;
  return jsonb_build_object('id', v_id, 'existing', v_existing);
end $function$
;
CREATE OR REPLACE FUNCTION public.create_invite_link_v1(p_organization_id uuid, p_display_name text, p_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_kind text; v_inv public.organization_invites;
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode convidar barbeiros.'; end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Informe o nome do barbeiro.'; end if;
  select account_kind into v_kind from public.organizations where id = p_organization_id;
  if v_kind = 'exclusive' then raise exception 'Contas a domicílio (Exclusive) não têm equipe.'; end if;
  if v_kind = 'owner_barber' then
    update public.organizations set account_kind = 'owner_team', updated_at = now() where id = p_organization_id;
  end if;
  insert into public.organization_invites (organization_id, display_name, email)
  values (p_organization_id, trim(p_display_name), nullif(lower(trim(coalesce(p_email, ''))), ''))
  returning * into v_inv;
  return jsonb_build_object('id', v_inv.id, 'token', v_inv.token, 'expires_at', v_inv.expires_at);
end;
$function$
;
