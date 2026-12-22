-- Videoaulas: quem lê e quem cadastra. Autossuficiente: cria um esquema mínimo num Postgres local VAZIO (nunca em produção).
--   createdb videoaulas_teste && psql -d videoaulas_teste -v ON_ERROR_STOP=1 -f supabase/tests/videoaulas.sql
\set ON_ERROR_STOP on
do $$ begin
  if to_regclass('public.organizations') is not null then raise exception 'Use um banco vazio.'; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth; create schema private;
grant usage on schema auth, private, public to anon, authenticated;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
create table private.admin_allowlist (email text primary key, enabled boolean not null);
create table public.organizations (id uuid primary key, status text, segment text);
create table public.organization_members (organization_id uuid, user_id uuid, role text, status text);
create table public.organization_subscriptions (organization_id uuid primary key, status text, current_period_end timestamptz);
-- Cópias das regras em produção (conferidas em 22/12/2026)
create function private.is_bls_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u join private.admin_allowlist a on a.email = lower(u.email) and a.enabled = true
                 where u.id = (select auth.uid()) and u.email_confirmed_at is not null) $$;
create function private.is_org_manager(p_organization_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id and m.user_id = auth.uid() and m.status = 'active' and m.role in ('owner', 'admin') and o.status = 'active') $$;
create function private.org_access_active(p_organization_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organization_subscriptions s where s.organization_id = p_organization_id
    and s.status in ('trial', 'active') and (s.current_period_end is null or s.current_period_end > now())) $$;

\ir ../migrations/20261222150000_videoaulas.sql

-- u1 equipe BLS; u2 dono em dia; u3 barbeiro da equipe; u4 dono vencido; u5 dono de salão; u6 cliente; u7 dono em teste
insert into auth.users select ('00000000-0000-4000-8000-00000000000' || i)::uuid, 'u' || i || '@example.com', now() from generate_series(1, 7) i;
insert into private.admin_allowlist values ('u1@example.com', true);
insert into public.organizations values
  ('10000000-0000-4000-8000-000000000001', 'active', 'barber'), ('10000000-0000-4000-8000-000000000002', 'active', 'barber'),
  ('10000000-0000-4000-8000-000000000003', 'active', 'salon'), ('10000000-0000-4000-8000-000000000004', 'active', 'barber');
insert into public.organization_subscriptions values
  ('10000000-0000-4000-8000-000000000001', 'active', now() + interval '10 days'), ('10000000-0000-4000-8000-000000000002', 'active', now() - interval '1 day'),
  ('10000000-0000-4000-8000-000000000003', 'active', null), ('10000000-0000-4000-8000-000000000004', 'trial', now() + interval '5 days');
insert into public.organization_members values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'barber', 'active'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000004', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000005', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000007', 'owner', 'active');

create function pg_temp.entrar(n int) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"00000000-0000-4000-8000-00000000000%s"}', n), true) $$;
do $t$
declare
  b1 uuid := '10000000-0000-4000-8000-000000000001'; n int; c record;
begin
  set local role authenticated;
  -- equipe BLS cadastra, edita e lê
  perform pg_temp.entrar(1);
  insert into public.video_lessons (title, category, youtube_id, position, published) values
    ('Segunda', 'corte', 'bbbbbbbbbbb', 2, true), ('Primeira', 'app', 'aaaaaaaaaaa', 1, true), ('Rascunho', 'gestao', 'ccccccccccc', 0, false);
  assert (select count(*) from public.video_lessons) = 3, 'equipe BLS lê tudo';
  begin insert into public.video_lessons (title, category, youtube_id) values ('x', 'app', 'link ruim'); assert false, 'id inválido passou'; exception when check_violation then null; end;
  begin insert into public.video_lessons (title, category, youtube_id) values ('x', 'app', 'aaaaaaaaaaa'); assert false, 'repetido passou'; exception when unique_violation then null; end;
  -- assinante em dia e em teste: só as publicadas, na ordem; nada direto na tabela
  perform pg_temp.entrar(2);
  assert (select string_agg(title, ',') from public.list_video_lessons_v1(b1)) = 'Primeira,Segunda', 'lista do assinante';
  assert (select count(*) from public.video_lessons) = 0, 'assinante não lê a tabela';
  update public.video_lessons set title = 'x'; get diagnostics n = row_count; assert n = 0, 'assinante não edita';
  delete from public.video_lessons; get diagnostics n = row_count; assert n = 0, 'assinante não apaga';
  begin insert into public.video_lessons (title, category, youtube_id) values ('x', 'app', 'ddddddddddd'); assert false, 'assinante cadastrou'; exception when insufficient_privilege then null; end;
  perform pg_temp.entrar(7);
  assert (select count(*) from public.list_video_lessons_v1('10000000-0000-4000-8000-000000000004')) = 2, 'em teste assiste';
  -- recusados: barbeiro da equipe, vencida, salão, cliente, dono de outra barbearia
  for c in select * from (values (3, 1), (4, 2), (5, 3), (6, 1), (7, 1)) v(usuario, org) loop
    perform pg_temp.entrar(c.usuario);
    begin
      perform * from public.list_video_lessons_v1(('10000000-0000-4000-8000-00000000000' || c.org)::uuid);
      assert false, format('usuário %s não podia ver', c.usuario);
    exception when insufficient_privilege then null; end;
  end loop;
  reset role; set local role anon;
  begin perform * from public.list_video_lessons_v1(b1); assert false, 'anônimo viu'; exception when insufficient_privilege then null; end;
  begin perform * from public.video_lessons; assert false, 'anônimo leu a tabela'; exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'VIDEOAULAS: tudo certo';
end $t$;

\ir ../migrations/20261222150000_videoaulas.down.sql
