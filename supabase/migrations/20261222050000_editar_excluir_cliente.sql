-- Editar e excluir clientes no app. O cliente excluído some das listas e das buscas, mas a linha fica no banco:
-- horários marcados, comandas, pacotes, fiado e histórico continuam apontando para ele. Nada é apagado.
-- Aplicar ANTES de publicar o app: a aba Clientes, a agenda e a Gestão leem a coluna deleted_at.
-- Desfazer: 20261222050000_editar_excluir_cliente.down.sql
alter table public.clients add column if not exists deleted_at timestamptz;
comment on column public.clients.deleted_at is 'Excluído pelo dono ou gestor. Nulo: em uso. Volta a nulo quando o cliente é cadastrado de novo ou agenda de novo.';

-- Telefone para comparar cadastros: só dígitos, sem zeros à esquerda e sem o 55 do país. Nulo com menos de 10 dígitos.
create or replace function private.phone_key(p_phone text)
returns text language sql immutable set search_path = '' as $$
  select case when length(d) >= 10 then d end
  from (select regexp_replace(ltrim(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '0'), '^55(?=\d{10,11}$)', '') as d) x;
$$;
revoke execute on function private.phone_key(text) from public, anon, authenticated;

create or replace function public.update_client_v1(
  p_client_id uuid, p_name text, p_phone text default null, p_email text default null, p_address text default null,
  p_number text default null, p_neighborhood text default null, p_city text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_client public.clients%rowtype; v_other text;
  v_phone text := trim(coalesce(p_phone, '')); v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  select * into v_client from public.clients where id = p_client_id;
  if v_client.id is null or not private.can_manage_org(v_client.organization_id) then raise exception 'Só o dono ou gestor pode editar clientes.'; end if;
  if v_client.deleted_at is not null then raise exception 'Este cliente foi excluído. Atualize a lista.'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Informe o nome do cliente.'; end if;
  -- cliente importado sem telefone pode continuar sem; um telefone informado precisa estar completo
  if v_phone <> '' and private.phone_key(v_phone) is null then raise exception 'Informe o telefone com DDD.'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Confira o e-mail.'; end if;
  if length(trim(p_name)) > 120 or length(v_phone) > 30 or length(coalesce(v_email, '')) > 254 or length(coalesce(p_address, '')) > 200
     or length(coalesce(p_number, '')) > 30 or length(coalesce(p_neighborhood, '')) > 120 or length(coalesce(p_city, '')) > 120
     or length(coalesce(p_notes, '')) > 1000 then raise exception 'Um ou mais campos excedem o tamanho permitido.'; end if;
  -- só confere quando o número muda, para não travar a edição de cadastros que já estavam repetidos
  if private.phone_key(v_phone) is distinct from private.phone_key(v_client.phone) then
    select c.name into v_other from public.clients c
     where c.organization_id = v_client.organization_id and c.id <> v_client.id and c.deleted_at is null
       and private.phone_key(c.phone) = private.phone_key(v_phone) limit 1;
    if v_other is not null then raise exception 'Este telefone já é de outro cliente: %.', v_other; end if;
  end if;
  update public.clients set
    name = trim(p_name), phone = v_phone, email = v_email,
    address = nullif(trim(coalesce(p_address, '')), ''), number = nullif(trim(coalesce(p_number, '')), ''),
    neighborhood = nullif(trim(coalesce(p_neighborhood, '')), ''), city = nullif(trim(coalesce(p_city, '')), ''),
    notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = v_client.id;
  return jsonb_build_object('id', v_client.id);
end $$;

create or replace function public.delete_client_v1(p_client_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_client public.clients%rowtype;
begin
  select * into v_client from public.clients where id = p_client_id;
  if v_client.id is null or not private.can_manage_org(v_client.organization_id) then raise exception 'Só o dono ou gestor pode excluir clientes.'; end if;
  update public.clients set deleted_at = coalesce(deleted_at, now()) where id = v_client.id;
  return jsonb_build_object('id', v_client.id);
end $$;

revoke execute on function public.update_client_v1(uuid, text, text, text, text, text, text, text, text) from public, anon;
revoke execute on function public.delete_client_v1(uuid) from public, anon;
grant execute on function public.update_client_v1(uuid, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.delete_client_v1(uuid) to authenticated;

-- Cliente excluído que agenda de novo (pelo app dele ou pela barbearia) volta para a lista.
create or replace function private.restore_client_on_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.clients set deleted_at = null where id = new.client_id and deleted_at is not null;
  return null;
end $$;
revoke execute on function private.restore_client_on_booking() from public, anon, authenticated;
drop trigger if exists appointments_restore_client on public.appointments;
create trigger appointments_restore_client after insert on public.appointments
  for each row execute function private.restore_client_on_booking();

-- Cadastrar de novo com o mesmo telefone recupera o cliente excluído, com o histórico e os dados novos por cima.
create or replace function public.create_client_v1(p_organization_id uuid, p_name text, p_phone text, p_email text default null, p_address text default null,
  p_number text default null, p_neighborhood text default null, p_city text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare v_id uuid; v_deleted timestamptz; v_key text := private.phone_key(p_phone); v_existing boolean := false;
begin
  if not (private.can_manage_org(p_organization_id) or exists (
      select 1 from public.professionals pr where pr.organization_id = p_organization_id and pr.user_id = auth.uid()
         and private.barber_can_manage(p_organization_id, pr.id))) then
    raise exception 'Sem permissão para cadastrar clientes nesta barbearia.';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Informe o nome do cliente.'; end if;
  if v_key is null then raise exception 'Informe o telefone com DDD.'; end if;
  if length(trim(p_name)) > 120 or length(coalesce(p_email, '')) > 254 or length(coalesce(p_address, '')) > 200
     or length(coalesce(p_notes, '')) > 1000 then raise exception 'Um ou mais campos excedem o tamanho permitido.'; end if;
  select c.id, c.deleted_at into v_id, v_deleted from public.clients c
   where c.organization_id = p_organization_id and private.phone_key(c.phone) = v_key
   order by (c.deleted_at is not null), c.created_at limit 1;
  if v_deleted is not null then
    update public.clients c set deleted_at = null, name = trim(p_name), phone = trim(p_phone),
      email = coalesce(nullif(lower(trim(coalesce(p_email, ''))), ''), c.email),
      address = coalesce(nullif(trim(coalesce(p_address, '')), ''), c.address),
      number = coalesce(nullif(trim(coalesce(p_number, '')), ''), c.number),
      neighborhood = coalesce(nullif(trim(coalesce(p_neighborhood, '')), ''), c.neighborhood),
      city = coalesce(nullif(trim(coalesce(p_city, '')), ''), c.city),
      notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), c.notes)
    where c.id = v_id;
  elsif v_id is not null then
    v_existing := true;
  else
    insert into public.clients (organization_id, name, phone, email, address, number, neighborhood, city, notes)
    values (p_organization_id, trim(p_name), trim(p_phone), nullif(lower(trim(coalesce(p_email, ''))), ''),
            nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_number, '')), ''),
            nullif(trim(coalesce(p_neighborhood, '')), ''), nullif(trim(coalesce(p_city, '')), ''), nullif(trim(coalesce(p_notes, '')), ''))
    returning id into v_id;
  end if;
  return jsonb_build_object('id', v_id, 'existing', v_existing, 'restored', v_deleted is not null);
end $function$;

-- Trechos pequenos em funções grandes: importar recupera o excluído; exportar, importar de outro app BLS e a contagem do ADM ignoram excluídos.
do $$
declare
  v_def text; v_i int;
  v_fn regprocedure[] := array['public.import_rows_v1(uuid,jsonb)', 'public.export_clients_v1(uuid)',
    'public.import_clients_v1(uuid,jsonb,boolean,text,text)', 'public.admin_get_organization_v1(uuid)']::regprocedure[];
  v_old text[] := array[E'update public.clients c set\n            email = coalesce(c.email, v_email),',
    'from public.clients c where c.organization_id = p_organization_id;',
    'select 1 from public.clients c where c.organization_id = p_organization_id',
    'from public.clients c where c.organization_id = o.id)'];
  v_new text[] := array[E'update public.clients c set\n            deleted_at = null, email = coalesce(c.email, v_email),',
    'from public.clients c where c.organization_id = p_organization_id and c.deleted_at is null;',
    'select 1 from public.clients c where c.deleted_at is null and c.organization_id = p_organization_id',
    'from public.clients c where c.organization_id = o.id and c.deleted_at is null)'];
begin
  for v_i in 1 .. array_length(v_fn, 1) loop
    v_def := pg_get_functiondef(v_fn[v_i]);
    if position(v_new[v_i] in v_def) > 0 then continue; end if;
    if position(v_old[v_i] in v_def) = 0 then raise exception '% mudou: revise esta migração.', v_fn[v_i]; end if;
    execute replace(v_def, v_old[v_i], v_new[v_i]);
  end loop;
end $$;
