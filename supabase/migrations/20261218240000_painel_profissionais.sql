-- Painel de profissionais (Admin BLS): todos os perfis ligados a barbearias,
-- com dados de contato e o vencimento da mensalidade (ciclos de 30 dias).
-- Somente o admin da BLS pode executar. Nada é apagado ou alterado.

create or replace function public.admin_list_professionals_v1()
returns table (
  membership_id uuid, user_id uuid, full_name text, email text, phone text,
  role text, member_status text, joined_at timestamptz, last_sign_in_at timestamptz,
  organization_id uuid, organization_name text, organization_slug text, city text,
  organization_status text, approval_status text,
  plan_code text, plan_status text, current_period_end timestamptz,
  days_left integer, access_active boolean, open_request boolean
)
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

revoke execute on function public.admin_list_professionals_v1() from public, anon;
grant execute on function public.admin_list_professionals_v1() to authenticated;
