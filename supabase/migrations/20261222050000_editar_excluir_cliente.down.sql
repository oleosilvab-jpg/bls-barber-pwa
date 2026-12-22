-- Desfaz 20261222050000_editar_excluir_cliente.sql. Publicar antes a versão anterior do app.
-- Os clientes excluídos voltam para a lista.
do $$
declare
  v_def text; v_i int;
  v_fn regprocedure[] := array['public.import_rows_v1(uuid,jsonb)', 'public.export_clients_v1(uuid)',
    'public.import_clients_v1(uuid,jsonb,boolean,text,text)', 'public.admin_get_organization_v1(uuid)']::regprocedure[];
  v_new text[] := array['deleted_at = null, email = coalesce(c.email, v_email),',
    'where c.organization_id = p_organization_id and c.deleted_at is null;',
    'where c.deleted_at is null and c.organization_id = p_organization_id',
    'where c.organization_id = o.id and c.deleted_at is null)'];
  v_old text[] := array['email = coalesce(c.email, v_email),',
    'where c.organization_id = p_organization_id;',
    'where c.organization_id = p_organization_id',
    'where c.organization_id = o.id)'];
begin
  for v_i in 1 .. array_length(v_fn, 1) loop
    v_def := pg_get_functiondef(v_fn[v_i]);
    execute replace(v_def, v_new[v_i], v_old[v_i]);
  end loop;
end $$;
create or replace function public.create_client_v1(p_organization_id uuid, p_name text, p_phone text, p_email text default null, p_address text default null,
  p_number text default null, p_neighborhood text default null, p_city text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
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
end $function$;
drop trigger if exists appointments_restore_client on public.appointments;
drop function if exists private.restore_client_on_booking();
drop function if exists public.delete_client_v1(uuid);
drop function if exists public.update_client_v1(uuid, text, text, text, text, text, text, text, text);
drop function if exists private.phone_key(text);
alter table public.clients drop column if exists deleted_at;
