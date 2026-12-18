-- Financeiro BLS: mensalidades pagas por cada dono de barbearia (cobrança manual).
-- Aditivo: nova coluna de preço nos planos, nova tabela de pagamentos e funções só do admin BLS.

alter table public.plans add column if not exists price_cents integer
  check (price_cents is null or price_cents >= 0);

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  plan_code text references public.plans(code),
  amount_cents integer not null check (amount_cents >= 0),
  method text not null check (method in ('pix', 'dinheiro', 'cartao', 'transferencia', 'boleto', 'outro')),
  paid_at date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  days integer not null check (days between 1 and 366),
  period_end timestamptz not null,
  note text check (char_length(note) <= 300),
  recorded_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid
);
create index if not exists subscription_payments_org_idx on public.subscription_payments (organization_id, paid_at desc);
alter table public.subscription_payments enable row level security;
revoke all on public.subscription_payments from anon, authenticated;
-- Sem políticas: leitura e escrita só pelas funções abaixo.

create or replace function public.admin_set_plan_price_v1(p_plan_code text, p_price_cents integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_price_cents is not null and p_price_cents < 0 then raise exception 'Valor inválido.'; end if;
  update public.plans set price_cents = p_price_cents where code = p_plan_code;
  if not found then raise exception 'Plano não encontrado.'; end if;
end;
$$;

-- Registra o pagamento e já renova o acesso (soma os dias ao que ainda resta).
create or replace function public.admin_record_payment_v1(
  p_organization_id uuid, p_amount_cents integer, p_method text,
  p_paid_at date default null, p_days integer default 30, p_note text default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Estorna um lançamento errado (some dos totais). Não mexe no vencimento: ajuste pelo "Renovar".
create or replace function public.admin_void_payment_v1(p_payment_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  update public.subscription_payments set voided_at = now(), voided_by = auth.uid()
   where id = p_payment_id and voided_at is null;
  if not found then raise exception 'Pagamento não encontrado ou já estornado.'; end if;
end;
$$;

create or replace function public.admin_list_payments_v1(p_organization_id uuid default null)
returns table (id uuid, organization_id uuid, organization_name text, owner_email text, plan_code text,
               amount_cents integer, method text, paid_at date, days integer, period_end timestamptz,
               note text, created_at timestamptz, voided_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- Uma linha por cadastro: plano, preço, vencimento, último pagamento e total pago.
create or replace function public.admin_finance_overview_v1()
returns table (organization_id uuid, organization_name text, owner_email text, organization_status text,
               plan_code text, price_cents integer, plan_status text, current_period_end timestamptz,
               days_left integer, access_active boolean, open_request boolean,
               last_paid_at date, last_amount_cents integer, total_paid_cents bigint, payments_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

revoke execute on function public.admin_set_plan_price_v1(text, integer) from public, anon;
revoke execute on function public.admin_record_payment_v1(uuid, integer, text, date, integer, text) from public, anon;
revoke execute on function public.admin_void_payment_v1(uuid) from public, anon;
revoke execute on function public.admin_list_payments_v1(uuid) from public, anon;
revoke execute on function public.admin_finance_overview_v1() from public, anon;
grant execute on function public.admin_set_plan_price_v1(text, integer) to authenticated;
grant execute on function public.admin_record_payment_v1(uuid, integer, text, date, integer, text) to authenticated;
grant execute on function public.admin_void_payment_v1(uuid) to authenticated;
grant execute on function public.admin_list_payments_v1(uuid) to authenticated;
grant execute on function public.admin_finance_overview_v1() to authenticated;
