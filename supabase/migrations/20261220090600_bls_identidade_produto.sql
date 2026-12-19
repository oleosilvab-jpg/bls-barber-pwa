-- BLS | Fase 2.1: identidade independente por produto (BLS Barber PRO, BLS Barber Exclusive, BLS Salon PRO).
-- Uma conta profissional (dono, equipe, administração de empresa) pertence a UM produto só.
-- O vínculo é decidido pelo banco no momento em que a conta entra numa empresa (organization_members),
-- nunca por dado enviado pelo app. Um único gatilho cobre todos os caminhos: cadastro de barbearia,
-- cadastro de salão, convites do Barber e do Salon e inclusão pela central. Nenhuma função do Barber muda.
-- Clientes que só agendam não são vinculados (podem agendar em qualquer produto, com cadastro separado por empresa).
-- A equipe BLS (admin_allowlist) fica fora da regra.
-- Desfazer: 20261220090600_bls_identidade_produto.down.sql

create table if not exists private.account_products (
  user_id uuid primary key references auth.users (id) on delete cascade,
  product text not null check (product in ('barber_pro', 'barber_exclusive', 'salon_pro')),
  bound_at timestamptz not null default now(),
  bound_via text not null
);
revoke all on private.account_products from public, anon, authenticated;
alter table private.account_products enable row level security;

-- Produto de uma empresa
create or replace function private.org_product(p_organization_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select case when o.segment = 'salon' then 'salon_pro'
              when o.account_kind = 'exclusive' then 'barber_exclusive'
              else 'barber_pro' end
  from public.organizations o where o.id = p_organization_id;
$$;

create or replace function private.product_label(p_product text)
returns text language sql immutable set search_path = ''
as $$
  select case p_product when 'barber_pro' then 'BLS Barber PRO' when 'barber_exclusive' then 'BLS Barber Exclusive'
                        when 'salon_pro' then 'BLS Salon PRO' else p_product end;
$$;

create or replace function private.is_bls_staff_user(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.users u join private.admin_allowlist a on a.email = lower(u.email) and a.enabled
                 where u.id = p_user_id);
$$;

-- Vincula (ou confere) a conta ao produto da empresa
create or replace function private.bind_account_product(p_user_id uuid, p_organization_id uuid, p_via text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_product text := private.org_product(p_organization_id); v_current text;
begin
  if p_user_id is null or v_product is null or private.is_bls_staff_user(p_user_id) then return; end if;
  select product into v_current from private.account_products where user_id = p_user_id for update;
  if v_current is null then
    insert into private.account_products (user_id, product, bound_via) values (p_user_id, v_product, p_via);
  elsif v_current <> v_product then
    raise exception 'Este e-mail já está cadastrado no %. Para usar o %, cadastre outro e-mail.',
      private.product_label(v_current), private.product_label(v_product) using errcode = '42501';
  end if;
end;
$$;

create or replace function private.guard_member_product()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.user_id is not null and new.status in ('invited', 'active', 'suspended') then
    perform private.bind_account_product(new.user_id, new.organization_id, 'membership:' || new.role);
  end if;
  return new;
end;
$$;
drop trigger if exists guard_member_product on public.organization_members;
create trigger guard_member_product before insert or update of user_id, organization_id, status on public.organization_members
  for each row execute function private.guard_member_product();

-- Troca Pro <-> Exclusive pela central: o vínculo acompanha a empresa (mesmo produto Barber, nada é movido).
-- Se algum membro já estiver em outra empresa do produto antigo, a troca é recusada.
create or replace function private.rebind_org_product()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_new text := private.org_product(new.id); r record;
begin
  if new.account_kind is not distinct from old.account_kind and new.segment is not distinct from old.segment then return new; end if;
  for r in select m.user_id from public.organization_members m
           where m.organization_id = new.id and m.user_id is not null and m.status in ('invited', 'active', 'suspended') loop
    if exists (select 1 from public.organization_members m2
               where m2.user_id = r.user_id and m2.organization_id <> new.id and m2.status in ('invited', 'active', 'suspended')
                 and private.org_product(m2.organization_id) <> v_new) then
      raise exception 'Um membro desta empresa também está em outra empresa do produto atual. Resolva antes de trocar o tipo de conta.'
        using errcode = '42501';
    end if;
    update private.account_products set product = v_new, bound_at = now(), bound_via = 'account_kind_change'
     where user_id = r.user_id and product <> v_new;
  end loop;
  return new;
end;
$$;
drop trigger if exists rebind_org_product on public.organizations;
create trigger rebind_org_product after update of account_kind, segment on public.organizations
  for each row execute function private.rebind_org_product();

revoke execute on function private.org_product(uuid), private.product_label(text), private.is_bls_staff_user(uuid),
  private.bind_account_product(uuid, uuid, text), private.guard_member_product(), private.rebind_org_product()
  from public, anon, authenticated;

-- Produto da conta logada, para o app abrir o site certo depois do login.
-- product = null: conta sem empresa (cliente). is_bls_staff = equipe BLS (abre o /adm).
create or replace function public.get_my_product_v1()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'product', (select ap.product from private.account_products ap where ap.user_id = auth.uid()),
    'is_bls_staff', private.is_bls_staff_user(auth.uid()))
  where auth.uid() is not null;
$$;
revoke execute on function public.get_my_product_v1() from public, anon;
grant execute on function public.get_my_product_v1() to authenticated;

-- Contas que já existem: vincula pelo produto das empresas atuais. Para tudo se houver conta em dois produtos.
do $$ begin
  if exists (select m.user_id from public.organization_members m
             where m.user_id is not null and m.status in ('invited', 'active', 'suspended')
               and not private.is_bls_staff_user(m.user_id)
             group by m.user_id having count(distinct private.org_product(m.organization_id)) > 1) then
    raise exception 'Existem contas em mais de um produto. Separe-as antes de aplicar esta migração.';
  end if;
  insert into private.account_products (user_id, product, bound_via)
  select distinct on (m.user_id) m.user_id, private.org_product(m.organization_id), 'backfill'
  from public.organization_members m
  where m.user_id is not null and m.status in ('invited', 'active', 'suspended') and not private.is_bls_staff_user(m.user_id)
  order by m.user_id, m.created_at
  on conflict (user_id) do nothing;
end $$;
