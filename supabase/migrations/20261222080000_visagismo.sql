-- Visagismo: diagnóstico e fotos (3 do antes + resultado) da comanda, guardados na ficha do cliente.
-- Aditivo: tabela visagismo, bucket PRIVADO "visagismo" (arquivos "<org>/<arquivo>.jpg") e as funções *_visagismo_*.
-- Quem acessa: só o dono e o gestor da própria barbearia (a equipe BLS não vê, nem pelo espelho do ADM).
-- O barbeiro da equipe vê só o resumo (e a foto do resultado) dos clientes que atendeu, e só se o dono liberar
-- a permissão nova view_visagismo, desligada por padrão. Nada aqui é público e nada vai para a vitrine.
-- Desfazer: 20261222080000_visagismo.down.sql
create table public.visagismo (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- Comanda e cliente da Gestão (mgmt_records); client_id é o mesmo cliente no app, quando ele tem cadastro lá.
  comanda_id text not null check (length(comanda_id) between 1 and 120),
  mgmt_client_id text not null check (length(mgmt_client_id) between 1 and 120),
  client_id uuid references public.clients(id) on delete set null,
  attended_on date not null,
  professional_name text check (length(professional_name) <= 120),
  diagnosis jsonb not null default '{}'::jsonb check (jsonb_typeof(diagnosis) = 'object'),
  photos jsonb not null default '{}'::jsonb check (jsonb_typeof(photos) = 'object'),
  -- Autorização do cliente para guardar as fotos na ficha. Não autoriza publicar.
  photo_consent_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, comanda_id),
  check (photos = '{}'::jsonb or photo_consent_at is not null)
);
create index visagismo_client_idx on public.visagismo (organization_id, client_id);
create index visagismo_mgmt_client_idx on public.visagismo (organization_id, mgmt_client_id);
alter table public.visagismo enable row level security;
revoke all on public.visagismo from public, anon, authenticated;
grant select on public.visagismo to authenticated;
create policy "Managers read visagismo" on public.visagismo for select to authenticated
  using ((select private.is_org_manager(organization_id)));

-- Permissão nova, desligada por padrão.
do $$
declare v_def text := pg_get_functiondef('private.default_barber_permissions()'::regprocedure); v_old text := $x$'reopen_comandas', false$x$;
begin
  if position('view_visagismo' in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'default_barber_permissions mudou: revise esta migração.'; end if;
  execute replace(v_def, v_old, v_old || $x$, 'view_visagismo', false$x$);
end $$;

-- Cliente do app ligado ao registro. Quem foi cadastrado só na Gestão pode ganhar cadastro no app depois (appId).
create or replace function private.visagismo_client(p_org uuid, p_client_id uuid, p_mgmt_client_id text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(p_client_id, (
    select c.id from public.mgmt_records r
    join public.clients c on c.organization_id = r.organization_id and c.id::text = r.data ->> 'appId'
    where r.organization_id = p_org and r.entity = 'clientes' and r.record_id = p_mgmt_client_id));
$$;
revoke execute on function private.visagismo_client(uuid, uuid, text) from public, anon, authenticated;

-- Resumo: o gestor vê o de todos; o barbeiro liberado, só o dos clientes que ele atendeu.
create or replace function private.can_view_visagismo_summary(p_org uuid, p_client uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_manager(p_org) or (
    private.is_org_member(p_org) and private.member_can(p_org, 'view_visagismo') and exists (
      select 1 from public.professionals p
      join public.appointments a on a.organization_id = p.organization_id and a.professional_id = p.id
      where p.organization_id = p_org and p.user_id = auth.uid() and p.active
        and a.client_id = p_client and a.status in ('approved', 'completed')));
$$;
revoke execute on function private.can_view_visagismo_summary(uuid, uuid) from public, anon, authenticated;

create or replace function private.can_manage_visagismo_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organizations o
    where o.id::text = split_part(p_name, '/', 1) and private.is_org_manager(o.id));
$$;
create or replace function private.can_read_visagismo_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_visagismo_file(p_name) or exists (
    select 1 from public.visagismo v
    where v.organization_id::text = split_part(p_name, '/', 1) and v.photos ->> 'resultado' = p_name
      and private.can_view_visagismo_summary(v.organization_id, private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)));
$$;
revoke execute on function private.can_manage_visagismo_file(text), private.can_read_visagismo_file(text) from public, anon;
grant execute on function private.can_manage_visagismo_file(text), private.can_read_visagismo_file(text) to authenticated;

-- Bucket privado: não existe endereço público para estas fotos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visagismo', 'visagismo', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false;
create policy "Visagismo upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'visagismo' and private.can_manage_visagismo_file(name));
create policy "Visagismo read" on storage.objects for select to authenticated
  using (bucket_id = 'visagismo' and private.can_read_visagismo_file(name));
create policy "Visagismo delete" on storage.objects for delete to authenticated
  using (bucket_id = 'visagismo' and private.can_manage_visagismo_file(name));

-- Grava pelo ID da comanda: reenviar não duplica. p_photos traz só o que mudou (nulo tira a foto).
create or replace function public.save_visagismo_v1(
  p_organization_id uuid, p_comanda_id text, p_mgmt_client_id text, p_client_id uuid, p_attended_on date,
  p_professional_name text, p_diagnosis jsonb, p_photos jsonb default '{}'::jsonb, p_photo_consent boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_diag jsonb; v_new jsonb := jsonb_strip_nulls(coalesce(p_photos, '{}'::jsonb)); v_cur public.visagismo; v_photos jsonb;
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Só o dono ou gestor da barbearia pode registrar visagismo.'; end if;
  if p_client_id is not null and not exists (select 1 from public.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then
    raise exception 'Cliente não encontrado nesta barbearia.';
  end if;
  if exists (select 1 from jsonb_each(coalesce(p_diagnosis, '{}'::jsonb)) e
             where e.key not in ('rosto', 'cabelo', 'barba', 'objetivo', 'recomendacao', 'observacoes')
                or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 1000) then
    raise exception 'Confira o diagnóstico: cada campo aceita até 1000 letras.';
  end if;
  select coalesce(jsonb_object_agg(e.key, trim(e.value)), '{}'::jsonb) into v_diag
    from jsonb_each_text(coalesce(p_diagnosis, '{}'::jsonb)) e where trim(e.value) <> '';
  if exists (select 1 from jsonb_object_keys(coalesce(p_photos, '{}'::jsonb)) k where k not in ('antes1', 'antes2', 'antes3', 'resultado'))
     or exists (select 1 from jsonb_each(v_new) e where jsonb_typeof(e.value) <> 'string'
                  or split_part(e.value #>> '{}', '/', 1) <> p_organization_id::text
                  or not exists (select 1 from storage.objects f where f.bucket_id = 'visagismo' and f.name = e.value #>> '{}')) then
    raise exception 'Foto inválida. Envie de novo.';
  end if;
  insert into public.visagismo (organization_id, comanda_id, mgmt_client_id, client_id, attended_on, created_by)
  values (p_organization_id, p_comanda_id, p_mgmt_client_id, p_client_id, p_attended_on, auth.uid())
  on conflict (organization_id, comanda_id) do nothing;
  select * into v_cur from public.visagismo where organization_id = p_organization_id and comanda_id = p_comanda_id for update;
  v_photos := jsonb_strip_nulls(v_cur.photos || coalesce(p_photos, '{}'::jsonb));
  if v_photos <> '{}'::jsonb and v_cur.photo_consent_at is null and not coalesce(p_photo_consent, false) then
    raise exception 'Confirme que o cliente autorizou guardar as fotos.';
  end if;
  update public.visagismo set mgmt_client_id = p_mgmt_client_id, client_id = p_client_id, attended_on = p_attended_on,
    professional_name = nullif(trim(p_professional_name), ''), diagnosis = v_diag, photos = v_photos, updated_at = now(),
    photo_consent_at = case when v_photos = '{}'::jsonb then null else coalesce(photo_consent_at, now()) end
  where id = v_cur.id returning id into v_id;
  return v_id;
end $$;

-- Tira uma foto (o app apaga o arquivo antes) ou o registro inteiro.
create or replace function public.remove_visagismo_photo_v1(p_id uuid, p_slot text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.visagismo set photos = photos - p_slot, updated_at = now(),
    photo_consent_at = case when photos - p_slot = '{}'::jsonb then null else photo_consent_at end
  where id = p_id and private.is_org_manager(organization_id);
  if not found then raise exception 'Registro de visagismo não encontrado.'; end if;
end $$;
create or replace function public.delete_visagismo_v1(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.visagismo where id = p_id and private.is_org_manager(organization_id);
  if not found then raise exception 'Registro de visagismo não encontrado.'; end if;
end $$;

-- Versão resumida para a ficha no app. Sem acesso, recusa em vez de devolver uma lista vazia.
create or replace function public.list_visagismo_summary_v1(p_organization_id uuid, p_client_id uuid default null)
returns table (id uuid, client_id uuid, client_name text, attended_on date, professional_name text, face_shape text, recommendation text, result_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_org_manager(p_organization_id)
          or (private.is_org_member(p_organization_id) and private.member_can(p_organization_id, 'view_visagismo'))) then
    raise exception 'Só a equipe autorizada da barbearia pode ver o visagismo.';
  end if;
  return query
    select v.id, c.id, c.name, v.attended_on, v.professional_name, v.diagnosis ->> 'rosto', v.diagnosis ->> 'recomendacao', v.photos ->> 'resultado'
    from public.visagismo v
    join public.clients c on c.id = private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)
    where v.organization_id = p_organization_id and (p_client_id is null or c.id = p_client_id)
      and private.can_view_visagismo_summary(p_organization_id, c.id)
    order by v.attended_on desc, v.created_at desc limit 500;
end $$;

revoke execute on function public.save_visagismo_v1(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean),
  public.remove_visagismo_photo_v1(uuid, text), public.delete_visagismo_v1(uuid), public.list_visagismo_summary_v1(uuid, uuid) from public, anon;
grant execute on function public.save_visagismo_v1(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean),
  public.remove_visagismo_photo_v1(uuid, text), public.delete_visagismo_v1(uuid), public.list_visagismo_summary_v1(uuid, uuid) to authenticated;
