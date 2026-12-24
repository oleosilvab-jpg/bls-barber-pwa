-- Minha conta no app do cliente: foto, contato e endereço que ele mesmo edita.
-- Fica em public.profiles (uma linha por conta). Salvar atualiza também o cadastro dele em cada barbearia onde já agendou.
-- Nada de agendamento muda: endereço e valor de horários já marcados ficam gravados no próprio agendamento.
-- O e-mail daqui é de contato e recebe os avisos do app; o de entrada (auth.users) não muda.
-- Aplicar ANTES de publicar o app. Depende de 20261222050000 (private.phone_key) e 20261224040000 (e-mails).
-- Desfazer: 20261224050000_minha_conta_cliente.down.sql

-- Cópia de como estava antes.
create table if not exists private.backup_20261224_profiles as select * from public.profiles;
create table if not exists private.backup_20261224_clients as select * from public.clients;
alter table private.backup_20261224_profiles enable row level security;
alter table private.backup_20261224_clients enable row level security;
revoke all on private.backup_20261224_profiles, private.backup_20261224_clients from public, anon, authenticated;

-- Nulo: o cliente ainda não salvou, e a tela sugere o que ele usou no último agendamento. Vazio: ele apagou.
alter table public.profiles
  add column if not exists contact_email text,
  add column if not exists address text,
  add column if not exists number text,
  add column if not exists neighborhood text,
  add column if not exists city text,
  add column if not exists photo_path text;
comment on column public.profiles.contact_email is 'E-mail de contato, que recebe os avisos do app. Nulo: usa o e-mail de entrada.';

create or replace function public.get_my_account_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  select jsonb_build_object(
    'name', coalesce(nullif(trim(p.full_name), ''), c.name, ''),
    'phone', coalesce(nullif(trim(p.phone), ''), c.phone, ''),
    'contact_email', coalesce(p.contact_email, u.email, ''),
    'address', coalesce(p.address, c.address, ''), 'number', coalesce(p.number, c.number, ''),
    'neighborhood', coalesce(p.neighborhood, c.neighborhood, ''), 'city', coalesce(p.city, c.city, ''),
    'photo_path', p.photo_path) into v
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join lateral (
    select c.* from public.clients c where c.auth_user_id = u.id
    order by (select max(a.created_at) from public.appointments a where a.client_id = c.id) desc nulls last, c.created_at desc limit 1
  ) c on true
  where u.id = v_uid;
  return v;
end $$;

create or replace function public.save_my_account_v1(p_name text, p_phone text, p_contact_email text, p_address text default null,
  p_number text default null, p_neighborhood text default null, p_city text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid(); v_login text;
  v_name text := trim(coalesce(p_name, '')); v_phone text := trim(coalesce(p_phone, '')); v_email text := lower(trim(coalesce(p_contact_email, '')));
  v_address text := trim(coalesce(p_address, '')); v_number text := trim(coalesce(p_number, ''));
  v_neighborhood text := trim(coalesce(p_neighborhood, '')); v_city text := trim(coalesce(p_city, ''));
begin
  if v_uid is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  if length(v_name) < 2 then raise exception 'Informe o seu nome.'; end if;
  if private.phone_key(v_phone) is null then raise exception 'Informe um telefone com DDD.'; end if;
  if v_email !~ '^[^@\s,;:<>"()]+@[^@\s,;:<>"()]+\.[^@\s,;:<>"()]+$' then raise exception 'Confira o e-mail.'; end if;
  if length(v_name) > 120 or length(v_phone) > 30 or length(v_email) > 254 or length(v_address) > 200
     or length(v_number) > 30 or length(v_neighborhood) > 100 or length(v_city) > 100 then
    raise exception 'Um ou mais campos excedem o tamanho permitido.';
  end if;
  select lower(u.email) into v_login from auth.users u where u.id = v_uid;

  insert into public.profiles as p (id, full_name, phone, contact_email, address, number, neighborhood, city)
  values (v_uid, v_name, v_phone, nullif(v_email, v_login), v_address, v_number, v_neighborhood, v_city)
  on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone, contact_email = excluded.contact_email,
    address = excluded.address, number = excluded.number, neighborhood = excluded.neighborhood, city = excluded.city, updated_at = now();

  -- Só cadastros já ligados a esta conta: trocar o telefone aqui nunca liga nem mostra o cadastro de outra pessoa.
  -- Endereço em branco não apaga o que a barbearia tem. Com rua, bairro ou cidade, o endereço vai inteiro, sem misturar com o antigo.
  update public.clients c set name = v_name, phone = v_phone, email = v_email,
    address = case when e.tem then nullif(v_address, '') else c.address end,
    number = case when e.tem then nullif(v_number, '') else c.number end,
    neighborhood = case when e.tem then nullif(v_neighborhood, '') else c.neighborhood end,
    city = case when e.tem then nullif(v_city, '') else c.city end
  from (select v_address || v_neighborhood || v_city <> '' as tem) e
  where c.auth_user_id = v_uid;
  return public.get_my_account_v1();
end $$;

-- Foto: bucket privado, uma pasta por conta. Só o próprio cliente lê e grava.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('client-photos', 'client-photos', false, 1048576, array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists "Client photo upload" on storage.objects;
create policy "Client photo upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'client-photos' and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.jpg$'));
drop policy if exists "Client photo read own" on storage.objects;
create policy "Client photo read own" on storage.objects for select to authenticated
  using (bucket_id = 'client-photos' and split_part(name, '/', 1) = (select auth.uid())::text);
drop policy if exists "Client photo delete own" on storage.objects;
create policy "Client photo delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'client-photos' and split_part(name, '/', 1) = (select auth.uid())::text);

create or replace function public.set_my_photo_v1(p_photo_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  if p_photo_path is not null and (split_part(p_photo_path, '/', 1) <> auth.uid()::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'client-photos' and o.name = p_photo_path)) then
    raise exception 'Foto não encontrada. Envie de novo.';
  end if;
  insert into public.profiles (id, photo_path) values (auth.uid(), p_photo_path)
  on conflict (id) do update set photo_path = excluded.photo_path, updated_at = now();
end $$;

revoke execute on function public.get_my_account_v1() from public, anon;
revoke execute on function public.save_my_account_v1(text, text, text, text, text, text, text) from public, anon;
revoke execute on function public.set_my_photo_v1(text) from public, anon;
grant execute on function public.get_my_account_v1() to authenticated;
grant execute on function public.save_my_account_v1(text, text, text, text, text, text, text) to authenticated;
grant execute on function public.set_my_photo_v1(text) to authenticated;

-- Avisos do app vão para o e-mail da conta; sem ele, para o de entrada.
do $$
declare
  v_def text := pg_get_functiondef('public.claim_client_emails_v1(text)'::regprocedure);
  v_old text := 'q.kind, u.email::text,'; v_new text := 'q.kind, coalesce(pr.contact_email, u.email)::text,';
begin
  if position(v_new in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'claim_client_emails_v1 mudou: revise esta migração.'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
