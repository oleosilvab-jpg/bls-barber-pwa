-- Preços da mensalidade definidos pela Talita:
--   1 profissional (BLS Barber Pro "dono e barbeiro" ou BLS Barber Exclusive): R$ 49,90
--   Gestor + até 5 profissionais: R$ 99,90
--   Gestor + acima de 5 profissionais: R$ 199,90
--   White Label (sem limite de profissionais): R$ 299,90
-- Aditivo: nova tabela de faixas, preço no plano White Label e nova visão do financeiro (v2).

create table if not exists public.price_tiers (
  code text primary key,
  name text not null,
  max_barbers integer,            -- vazio = sem limite
  price_cents integer not null check (price_cents >= 0),
  sort_order integer not null default 0
);
alter table public.price_tiers enable row level security;
grant select on public.price_tiers to anon, authenticated;
create policy "Anyone reads price tiers" on public.price_tiers for select to anon, authenticated using (true);

insert into public.price_tiers (code, name, max_barbers, price_cents, sort_order) values
  ('individual', '1 profissional (Pro ou Exclusive)', 0, 4990, 1),
  ('equipe_5', 'Gestor + até 5 profissionais', 5, 9990, 2),
  ('equipe_mais', 'Gestor + acima de 5 profissionais', null, 19990, 3)
on conflict (code) do nothing;

update public.plans set price_cents = 29990 where code = 'white_label' and price_cents is null;

-- Faixa e preço de cada barbearia: White Label tem preço fixo; o padrão depende do tipo e do tamanho da equipe.
create or replace function private.org_price(p_organization_id uuid)
returns table (tier_code text, tier_name text, price_cents integer, team_size integer)
language sql stable security definer set search_path = ''
as $$
  with o as (
    select org.account_kind, s.plan_code,
           (select count(*)::int from public.organization_members m
             where m.organization_id = org.id and m.role = 'barber' and m.status = 'active') as barbers
    from public.organizations org
    left join public.organization_subscriptions s on s.organization_id = org.id
    where org.id = p_organization_id
  )
  select case when o.plan_code = 'white_label' then 'white_label' else t.code end,
         case when o.plan_code = 'white_label' then 'White Label · sem limite de profissionais' else t.name end,
         case when o.plan_code = 'white_label' then (select pl.price_cents from public.plans pl where pl.code = 'white_label')
              else t.price_cents end,
         o.barbers
  from o
  left join lateral (
    select pt.* from public.price_tiers pt
     where (o.account_kind <> 'owner_team' and pt.code = 'individual')
        or (o.account_kind = 'owner_team' and pt.code <> 'individual'
            and (pt.max_barbers is null or o.barbers <= pt.max_barbers))
     order by pt.sort_order limit 1
  ) t on true;
$$;

create or replace function public.admin_set_price_tier_v1(p_code text, p_price_cents integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_price_cents is null or p_price_cents < 0 then raise exception 'Valor inválido.'; end if;
  update public.price_tiers set price_cents = p_price_cents where code = p_code;
  if not found then raise exception 'Faixa não encontrada.'; end if;
end;
$$;

create or replace function public.admin_finance_overview_v2()
returns table (organization_id uuid, organization_name text, owner_email text, organization_status text, account_kind text,
               plan_code text, tier_code text, tier_name text, team_size integer, price_cents integer, plan_status text,
               current_period_end timestamptz, days_left integer, access_active boolean, open_request boolean,
               last_paid_at date, last_amount_cents integer, total_paid_cents bigint, payments_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- O dono vê quanto paga (tela de renovação).
create or replace function public.get_my_price_v1(p_organization_id uuid)
returns table (tier_code text, tier_name text, price_cents integer, team_size integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Somente o gestor vê a mensalidade.'; end if;
  return query select * from private.org_price(p_organization_id);
end;
$$;

revoke execute on function public.admin_set_price_tier_v1(text, integer) from public, anon;
revoke execute on function public.admin_finance_overview_v2() from public, anon;
revoke execute on function public.get_my_price_v1(uuid) from public, anon;
grant execute on function public.admin_set_price_tier_v1(text, integer) to authenticated;
grant execute on function public.admin_finance_overview_v2() to authenticated;
grant execute on function public.get_my_price_v1(uuid) to authenticated;
