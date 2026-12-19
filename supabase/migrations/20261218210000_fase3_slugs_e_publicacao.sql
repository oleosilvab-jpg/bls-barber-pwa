-- BLS | Fase 3: slugs seguros para blsbarber.com.br/<slug> e subdomínios futuros
-- ADITIVO. Nenhum slug existente muda. Desfazer: 20261218210000_fase3_slugs_e_publicacao.down.sql

-- 1) Nomes reservados (rotas do app, áreas da BLS, subdomínios técnicos)
create table if not exists private.reserved_slugs (
  slug text primary key,
  reason text not null default 'rota'
);
alter table private.reserved_slugs enable row level security;

insert into private.reserved_slugs (slug, reason) values
  ('admin','rota'),('administrador','rota'),('api','rota'),('app','rota'),('apps','rota'),('assets','rota'),
  ('static','rota'),('auth','rota'),('login','rota'),('logout','rota'),('entrar','rota'),('sair','rota'),
  ('cadastro','rota'),('cadastrar','rota'),('conta','rota'),('minha-conta','rota'),('meus-horarios','rota'),
  ('agendar','rota'),('agenda','rota'),('painel','rota'),('configurar','rota'),('ajustes','rota'),
  ('b','rota'),('barbearia','rota'),('barbearias','rota'),('barbeiro','rota'),('barbeiros','rota'),
  ('pro','marca'),('bls','marca'),('blsbarber','marca'),('bls-barber','marca'),('bls-barber-pro','marca'),
  ('bls-admin','rota'),('admin-bls','rota'),('www','subdominio'),('mail','subdominio'),('email','subdominio'),
  ('smtp','subdominio'),('ftp','subdominio'),('cdn','subdominio'),('dev','subdominio'),('staging','subdominio'),
  ('teste','subdominio'),('test','subdominio'),('suporte','rota'),('ajuda','rota'),('contato','rota'),
  ('sobre','rota'),('termos','rota'),('privacidade','rota'),('planos','rota'),('precos','rota'),
  ('white-label','rota'),('blog','rota'),('dashboard','rota'),('manifest','rota'),('sw','rota'),
  ('favicon','rota'),('robots','rota'),('sitemap','rota'),('index','rota'),('cliente','rota'),('clientes','rota')
on conflict (slug) do nothing;

-- 2) Formato: 3 a 50 caracteres, letras minúsculas, números e hífen simples, sem hífen nas pontas.
--    (bls-barber-pro-leo-silva atende ao formato)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_slug_format_check') then
    alter table public.organizations add constraint organizations_slug_format_check
      check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 50);
  end if;
end $$;

create or replace function private.slug_is_reserved(p_slug text)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.reserved_slugs r where r.slug = lower(trim(p_slug))); $$;
revoke execute on function private.slug_is_reserved(text) from public, anon, authenticated;

-- Bloqueia slug reservado em qualquer insert/update (o slug atual não é reservado)
create or replace function private.guard_organization_slug()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.slug is distinct from old.slug then
    if private.slug_is_reserved(new.slug) then
      raise exception 'Este endereço é reservado. Escolha outro nome.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_organization_slug() from public, anon, authenticated;
create trigger guard_organization_slug before insert or update of slug on public.organizations
  for each row execute function private.guard_organization_slug();

-- 3) Disponibilidade de um endereço (para o app Pro mostrar antes de salvar)
create or replace function public.is_slug_available(p_slug text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(p_slug, '') ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     and length(p_slug) between 3 and 50
     and not private.slug_is_reserved(p_slug)
     and not exists (select 1 from public.organizations o where o.slug = p_slug);
$$;
revoke execute on function public.is_slug_available(text) from public, anon;
grant execute on function public.is_slug_available(text) to authenticated;

-- 4) Cadastro: mesma assinatura e retorno; o slug gerado pula nomes reservados
create or replace function public.register_organization_v1(
  p_name text,
  p_organization_type text,
  p_city text,
  p_region text,
  p_display_name text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := trim(coalesce(p_name, ''));
  v_type text := coalesce(p_organization_type, '');
  v_city text := nullif(trim(coalesce(p_city, '')), '');
  v_region text := nullif(trim(coalesce(p_region, '')), '');
  v_display text := trim(coalesce(p_display_name, ''));
  v_base text;
  v_slug text;
  v_org uuid;
  v_n int := 1;
begin
  if v_uid is null then raise exception 'É necessário entrar na sua conta.'; end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de cadastrar a barbearia.'; end if;
  if length(v_name) < 3 or length(v_name) > 80 then raise exception 'Informe o nome da barbearia (3 a 80 letras).'; end if;
  if v_type not in ('solo', 'barbershop') then raise exception 'Escolha o tipo de atendimento.'; end if;
  if v_city is null or length(v_city) > 80 then raise exception 'Informe a cidade.'; end if;
  if length(coalesce(v_region, '')) > 80 then raise exception 'Bairro ou região muito longo.'; end if;
  if length(v_display) < 2 or length(v_display) > 120 then raise exception 'Informe seu nome como profissional.'; end if;
  if exists (select 1 from public.organization_members m
             where m.user_id = v_uid and m.role = 'owner' and m.status in ('active', 'suspended')) then
    raise exception 'Esta conta já tem uma barbearia cadastrada.';
  end if;

  v_base := trim(both '-' from regexp_replace(lower(translate(v_name,
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', '-', 'g'));
  if length(v_base) < 3 then v_base := 'barbearia'; end if;
  v_base := trim(both '-' from left(v_base, 46));
  v_slug := v_base;
  while exists (select 1 from public.organizations o where o.slug = v_slug)
        or private.slug_is_reserved(v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;

  insert into public.organizations (name, slug, organization_type, owner_email, status, city, region, listed, created_by)
  values (v_name, v_slug, v_type, v_email, 'active', v_city, v_region, false, v_uid)
  returning id into v_org;

  insert into public.organization_members (organization_id, user_id, role, status, joined_at)
  values (v_org, v_uid, 'owner', 'active', now());

  insert into public.professionals (organization_id, user_id, display_name, professional_type, active)
  values (v_org, v_uid, v_display, 'barber', true);

  insert into public.app_settings (organization_id) values (v_org);

  return jsonb_build_object('id', v_org, 'slug', v_slug);
end;
$$;
