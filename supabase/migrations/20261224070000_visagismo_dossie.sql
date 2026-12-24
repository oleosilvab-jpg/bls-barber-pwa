-- Visagismo: fotos do depois, ficha do projeto (execução) e dossiê na conta do cliente.
-- Aditivo: colunas project e dossier_at, a escolha das imagens, três fotos novas (termo, depois2 e depois3; "resultado" é o depois de frente) e as funções abaixo.
-- O telefone da conta do cliente não é confirmado. Por isso o dossiê só aparece depois que o dono ou gestor vê o e-mail da conta
-- ligada ao cadastro e libera (private.visagismo_accounts). Vale só para aquela conta, e os próximos dossiês aparecem sozinhos.
-- O profissional com a permissão view_visagismo e agendamento com o cliente vê todo o histórico dele, feito por qualquer colega, com as respostas de saúde.
-- Aplicar ANTES de publicar o app. Depende de 20261222050000 (private.phone_key) e 20261224060000 (diagnóstico).
-- Desfazer: 20261224070000_visagismo_dossie.down.sql
alter table public.visagismo
  add column project jsonb not null default '{}'::jsonb check (jsonb_typeof(project) = 'object'),
  add column dossier_at timestamptz;
comment on column public.visagismo.dossier_at is 'Quando o dossiê foi gerado. Só a partir daí o cliente liberado vê o registro na conta dele.';

create table private.visagismo_accounts (
  client_id uuid primary key references public.clients(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  linked_at timestamptz not null default now()
);
create index visagismo_accounts_user_idx on private.visagismo_accounts (user_id);
alter table private.visagismo_accounts enable row level security;
revoke all on private.visagismo_accounts from public, anon, authenticated;

-- Escolha do cliente sobre as imagens: arquivo e divulgação são separadas. Nulo: ainda não perguntaram.
alter table public.visagismo add column allow_archive boolean, add column allow_promo boolean, add column image_choice_at timestamptz,
  drop constraint visagismo_check, add constraint visagismo_photo_consent check (photos - 'termo' = '{}'::jsonb or photo_consent_at is not null);
comment on column public.visagismo.allow_archive is 'Fotos de frente, lado e costas, só no cadastro e no dossiê. Falso: elas não são tiradas.';
comment on column public.visagismo.allow_promo is 'Outras fotos e vídeos, para as redes sociais e os materiais de divulgação da barbearia. Só a escolha fica aqui.';

-- v2: fotos novas (depois2, depois3 e termo), escolha das imagens e autorização da saúde à parte. A v1 continua para o app antigo.
create function public.save_visagismo_v2(
  p_organization_id uuid, p_comanda_id text, p_mgmt_client_id text, p_client_id uuid, p_attended_on date,
  p_professional_name text, p_diagnosis jsonb, p_photos jsonb default '{}'::jsonb, 
  p_allow_archive boolean default null, p_allow_promo boolean default null, p_health_consent boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_diag jsonb; v_new jsonb := jsonb_strip_nulls(coalesce(p_photos, '{}'::jsonb)); v_cur public.visagismo; v_photos jsonb;
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Só o dono ou gestor da barbearia pode registrar visagismo.'; end if;
  if p_client_id is not null and not exists (select 1 from public.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then
    raise exception 'Cliente não encontrado nesta barbearia.';
  end if;
  if exists (select 1 from jsonb_each(coalesce(p_diagnosis, '{}'::jsonb)) e where not coalesce(case jsonb_typeof(e.value)
      when 'string' then length(e.value #>> '{}') <= 1000 and e.key in ('servico', 'rosto', 'cabelo', 'cabelo_tipo', 'cabelo_cor', 'cabelo_brancos', 'barba', 'barba_cor', 'barba_brancos', 'gosta', 'nao_gosta', 'objetivo', 'imagem',
        'atividade', 'arruma', 'tempo_arrumar', 'saude_detalhes', 'invest_tempo', 'invest_retorno', 'invest_dinheiro', 'recomendacao', 'observacoes')
      when 'array' then e.key in ('caracteristicas', 'vestimenta', 'usa', 'saude') and jsonb_array_length(e.value) <= 20
        and not exists (select 1 from jsonb_array_elements(e.value) x where jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > 60)
      else false end, false)) then
    raise exception 'Confira o diagnóstico: cada campo aceita até 1000 letras.';
  end if;
  select coalesce(jsonb_object_agg(e.key, case jsonb_typeof(e.value) when 'string' then to_jsonb(trim(e.value #>> '{}')) else e.value end), '{}'::jsonb) into v_diag
    from jsonb_each(coalesce(p_diagnosis, '{}'::jsonb)) e where e.value <> '[]'::jsonb and trim(e.value #>> '{}') <> '';
  if exists (select 1 from jsonb_object_keys(coalesce(p_photos, '{}'::jsonb)) k where k not in ('antes1', 'antes2', 'antes3', 'resultado', 'depois2', 'depois3', 'termo'))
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
  -- Sem a autorização de arquivo não há foto do cliente. O termo é um papel, e vale também para registrar a recusa.
  if v_photos - 'termo' <> '{}'::jsonb and p_allow_archive is not true then
    raise exception 'O cliente não autorizou fotos para arquivo. Tire as fotos ou confira a escolha dele.';
  end if;
  if v_diag ?| array['saude', 'saude_detalhes'] and v_cur.health_consent_at is null and not coalesce(p_health_consent, false) then
    raise exception 'Confirme que o cliente autorizou guardar as respostas de saúde.';
  end if;
  update public.visagismo set mgmt_client_id = p_mgmt_client_id, client_id = p_client_id, attended_on = p_attended_on,
    professional_name = nullif(trim(p_professional_name), ''), diagnosis = v_diag, photos = v_photos, updated_at = now(),
    photo_consent_at = case when p_allow_archive then coalesce(photo_consent_at, now()) end,
    allow_archive = p_allow_archive, allow_promo = p_allow_promo,
    image_choice_at = case when (allow_archive, allow_promo) is distinct from (p_allow_archive, p_allow_promo) then now() else image_choice_at end,
    health_consent_at = case when v_diag ?| array['saude', 'saude_detalhes'] then coalesce(health_consent_at, now()) end
  where id = v_cur.id returning id into v_id;
  return v_id;
end $$;

create or replace function public.save_visagismo_project_v1(p_id uuid, p_project jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if exists (select 1 from jsonb_each(coalesce(p_project, '{}'::jsonb)) e where not coalesce(case jsonb_typeof(e.value)
      when 'string' then length(e.value #>> '{}') <= 1000 and e.key in ('corte_comprimento', 'corte_nuca', 'corte_cor_detalhe', 'corte_descricao',
        'barba_cor_detalhe', 'barba_descricao', 'manutencao', 'retorno')
      when 'array' then e.key in ('corte_feito', 'corte_tipo', 'corte_ferramentas', 'corte_pentes', 'corte_topo', 'corte_cor', 'corte_final',
        'barba_feito', 'barba_tipo', 'barba_ferramentas', 'barba_pentes', 'barba_contorno', 'barba_tratamento') and jsonb_array_length(e.value) <= 20
        and not exists (select 1 from jsonb_array_elements(e.value) x where jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > 60)
      else false end, false)) then
    raise exception 'Confira a ficha do projeto: cada campo aceita até 1000 letras.';
  end if;
  select coalesce(jsonb_object_agg(e.key, case jsonb_typeof(e.value) when 'string' then to_jsonb(trim(e.value #>> '{}')) else e.value end), '{}'::jsonb) into v
    from jsonb_each(coalesce(p_project, '{}'::jsonb)) e where e.value <> '[]'::jsonb and trim(e.value #>> '{}') <> '';
  update public.visagismo set project = v, updated_at = now() where id = p_id and private.is_org_manager(organization_id);
  if not found then raise exception 'Registro de visagismo não encontrado.'; end if;
end $$;

-- Conta ligada ao cadastro do cliente, para o gestor conferir antes de liberar. confirmed: a pessoa provou que o e-mail é dela.
create or replace function private.visagismo_account(p_org uuid, p_client uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('in_app', p_client is not null, 'account', (
    select jsonb_build_object('user_id', u.id, 'name', coalesce(nullif(trim(p.full_name), ''), c.name), 'email', u.email, 'confirmed', u.email_confirmed_at is not null,
      'released', exists (select 1 from private.visagismo_accounts a where a.client_id = c.id and a.user_id = u.id))
    from public.clients c join auth.users u on u.id = c.auth_user_id left join public.profiles p on p.id = u.id
    where c.id = p_client and c.organization_id = p_org));
$$;
revoke execute on function private.visagismo_account(uuid, uuid) from public, anon, authenticated;

create or replace function public.get_visagismo_account_v1(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.visagismo;
begin
  select * into v from public.visagismo where id = p_id and private.is_org_manager(organization_id);
  if v.id is null then raise exception 'Registro de visagismo não encontrado.'; end if;
  return private.visagismo_account(v.organization_id, private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id));
end $$;

create or replace function public.finish_visagismo_v1(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.visagismo;
begin
  select * into v from public.visagismo where id = p_id and private.is_org_manager(organization_id) for update;
  if v.id is null then raise exception 'Registro de visagismo não encontrado.'; end if;
  if v.allow_archive is null and v.photo_consent_at is null then raise exception 'Registre a escolha do cliente sobre as fotos antes de gerar o PDF.'; end if;
  if v.allow_archive is not false and not v.photos ?& array['antes1', 'antes2', 'antes3', 'resultado', 'depois2', 'depois3'] then raise exception 'Faltam fotos do antes ou do depois.'; end if;
  if v.project = '{}'::jsonb then raise exception 'Preencha a ficha do projeto antes de gerar o PDF.'; end if;
  update public.visagismo set dossier_at = coalesce(dossier_at, now()), updated_at = now() where id = p_id;
end $$;

-- Libera (ou tira) os dossiês do cliente na conta dele. p_user_id é a conta que o gestor viu na tela: se ela mudou nesse meio tempo, recusa.
create or replace function public.release_visagismo_v1(p_id uuid, p_user_id uuid, p_release boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.visagismo; v_client uuid; v_acc jsonb;
begin
  select * into v from public.visagismo where id = p_id and private.is_org_manager(organization_id);
  if v.id is null then raise exception 'Registro de visagismo não encontrado.'; end if;
  v_client := private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id);
  if not coalesce(p_release, false) then
    delete from private.visagismo_accounts where client_id = v_client;
  else
    if v.dossier_at is null then raise exception 'Gere o PDF antes de liberar.'; end if;
    perform 1 from public.clients c where c.id = v_client for update;
    v_acc := private.visagismo_account(v.organization_id, v_client) -> 'account';
    if v_acc ->> 'user_id' is distinct from p_user_id::text or p_user_id is null then raise exception 'A conta ligada a este cliente mudou. Confira de novo antes de liberar.'; end if;
    if not (v_acc ->> 'confirmed')::boolean then raise exception 'O cliente ainda não confirmou o e-mail da conta.'; end if;
    insert into private.visagismo_accounts (client_id, organization_id, user_id) values (v_client, v.organization_id, p_user_id)
    on conflict (client_id) do update set user_id = excluded.user_id, linked_at = now();
  end if;
  return private.visagismo_account(v.organization_id, v_client);
end $$;

-- Conta do cliente: dossiês liberados. As observações são da barbearia e não saem daqui.
create or replace function public.list_my_visagismos_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', v.id, 'shop', o.name, 'client_name', c.name, 'attended_on', v.attended_on, 'professional_name', v.professional_name,
      'diagnosis', v.diagnosis - 'observacoes', 'allow_archive', v.allow_archive, 'allow_promo', v.allow_promo, 'project', v.project, 'photos', v.photos - 'termo') order by v.attended_on desc, v.created_at desc)
    from private.visagismo_accounts a join public.clients c on c.id = a.client_id and c.auth_user_id = a.user_id join public.organizations o on o.id = a.organization_id
    join public.visagismo v on v.organization_id = a.organization_id and private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id) = a.client_id
    where a.user_id = auth.uid() and v.dossier_at is not null), '[]'::jsonb);
end $$;

-- No atendimento: o dono, o gestor e o profissional liberado que atende o cliente veem tudo, inclusive a saúde e as observações.
create or replace function public.get_visagismo_dossier_v1(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_res jsonb;
begin
  select jsonb_build_object('id', v.id, 'shop', o.name, 'client_name', c.name, 'attended_on', v.attended_on, 'professional_name', v.professional_name,
    'diagnosis', v.diagnosis,
    'allow_archive', v.allow_archive, 'allow_promo', v.allow_promo, 'project', v.project, 'photos', v.photos) into v_res
  from public.visagismo v join public.organizations o on o.id = v.organization_id
  join public.clients c on c.id = private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)
  where v.id = p_id and private.can_view_visagismo_summary(v.organization_id, c.id);
  if v_res is null then raise exception 'Visagismo não encontrado.'; end if;
  return v_res;
end $$;

-- Fotos: o profissional liberado que atende o cliente abre todas; o cliente, as dos dossiês liberados para a conta dele.
create or replace function private.can_read_visagismo_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_visagismo_file(p_name) or exists (
    select 1 from public.visagismo v
    cross join lateral (select private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id) as id) c
    where v.organization_id::text = split_part(p_name, '/', 1)
      and exists (select 1 from jsonb_each_text(v.photos) f where f.value = p_name)
      and (private.can_view_visagismo_summary(v.organization_id, c.id)
        or (v.dossier_at is not null and v.photos ->> 'termo' is distinct from p_name and exists (select 1 from private.visagismo_accounts a join public.clients k on k.id = a.client_id and k.auth_user_id = a.user_id
          where a.client_id = c.id and a.user_id = auth.uid()))));
$$;

-- Resumo com três colunas a mais: se já tem dossiê e a escolha do cliente sobre as imagens. O app antigo ignora as colunas.
drop function public.list_visagismo_summary_v1(uuid, uuid);
create function public.list_visagismo_summary_v1(p_organization_id uuid, p_client_id uuid default null)
returns table (id uuid, client_id uuid, client_name text, attended_on date, professional_name text, face_shape text, recommendation text, result_path text, has_dossier boolean, allow_archive boolean, allow_promo boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_org_manager(p_organization_id)
          or (private.is_org_member(p_organization_id) and private.member_can(p_organization_id, 'view_visagismo'))) then
    raise exception 'Só a equipe autorizada da barbearia pode ver o visagismo.';
  end if;
  return query
    select v.id, c.id, c.name, v.attended_on, v.professional_name, v.diagnosis ->> 'rosto', v.diagnosis ->> 'recomendacao', v.photos ->> 'resultado', v.dossier_at is not null,
      coalesce(v.allow_archive, v.photo_consent_at is not null), coalesce(v.allow_promo, false)
    from public.visagismo v
    join public.clients c on c.id = private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)
    where v.organization_id = p_organization_id and (p_client_id is null or c.id = p_client_id)
      and private.can_view_visagismo_summary(p_organization_id, c.id)
    order by v.attended_on desc, v.created_at desc limit 500;
end $$;

revoke execute on function public.list_visagismo_summary_v1(uuid, uuid), public.save_visagismo_project_v1(uuid, jsonb), public.save_visagismo_v2(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean, boolean, boolean),
  public.finish_visagismo_v1(uuid), public.get_visagismo_account_v1(uuid),
  public.release_visagismo_v1(uuid, uuid, boolean), public.list_my_visagismos_v1(), public.get_visagismo_dossier_v1(uuid) from public, anon;
grant execute on function public.list_visagismo_summary_v1(uuid, uuid), public.save_visagismo_project_v1(uuid, jsonb), public.save_visagismo_v2(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean, boolean, boolean),
  public.finish_visagismo_v1(uuid), public.get_visagismo_account_v1(uuid),
  public.release_visagismo_v1(uuid, uuid, boolean), public.list_my_visagismos_v1(), public.get_visagismo_dossier_v1(uuid) to authenticated;
