-- Visagismo: fotos do depois, ficha do projeto (execução) e dossiê na conta do cliente.
-- Aditivo: colunas project e dossier_at, duas fotos novas (depois2 e depois3; "resultado" é o depois de frente) e as funções abaixo.
-- O telefone da conta do cliente não é confirmado. Por isso o dossiê só aparece depois de um código que a barbearia mostra a ele:
-- usado uma vez, liga aquele cadastro àquela conta (private.visagismo_accounts), e os próximos dossiês aparecem sozinhos.
-- Aplicar ANTES de publicar o app. Depende de 20261222050000 (private.phone_key) e 20261224060000 (diagnóstico).
-- Desfazer: 20261224070000_visagismo_dossie.down.sql
alter table public.visagismo
  add column project jsonb not null default '{}'::jsonb check (jsonb_typeof(project) = 'object'),
  add column dossier_at timestamptz;
comment on column public.visagismo.dossier_at is 'Quando o dossiê foi gerado. Só a partir daí o cliente, com o código, vê o registro na conta dele.';

create table private.visagismo_accounts (
  client_id uuid primary key references public.clients(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  linked_at timestamptz not null default now()
);
create index visagismo_accounts_user_idx on private.visagismo_accounts (user_id);
create table private.visagismo_codes (
  client_id uuid primary key references public.clients(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code_hash text not null, expires_at timestamptz not null, attempts int not null default 0
);
alter table private.visagismo_accounts enable row level security;
alter table private.visagismo_codes enable row level security;
revoke all on private.visagismo_accounts, private.visagismo_codes from public, anon, authenticated;

-- save_visagismo_v1 passa a aceitar as duas fotos novas.
do $$
declare v_def text := pg_get_functiondef('public.save_visagismo_v1(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean)'::regprocedure);
  v_old text := $x$'antes3', 'resultado')$x$;
begin
  if position(v_old in v_def) = 0 then raise exception 'save_visagismo_v1 mudou: revise esta migração.'; end if;
  execute replace(v_def, v_old, $x$'antes3', 'resultado', 'depois2', 'depois3')$x$);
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

-- Código de 6 números, guardado só como resumo (hash). Um novo substitui o anterior.
create or replace function private.new_visagismo_code(p_org uuid, p_client uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_code text := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0');
  v_until timestamptz := now() + interval '7 days';
begin
  insert into private.visagismo_codes as c (client_id, organization_id, code_hash, expires_at)
  values (p_client, p_org, encode(sha256(convert_to(p_client || v_code, 'UTF8')), 'hex'), v_until)
  on conflict (client_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0;
  return jsonb_build_object('linked', false, 'code', v_code, 'expires_at', v_until);
end $$;
revoke execute on function private.new_visagismo_code(uuid, uuid) from public, anon, authenticated;

-- Gera o dossiê (ou só um código novo, com p_new_code). Devolve o código quando o cliente ainda não ligou a conta dele.
create or replace function public.finish_visagismo_v1(p_id uuid, p_new_code boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.visagismo; v_client uuid;
begin
  select * into v from public.visagismo where id = p_id and private.is_org_manager(organization_id) for update;
  if v.id is null then raise exception 'Registro de visagismo não encontrado.'; end if;
  if not v.photos ?& array['antes1', 'antes2', 'antes3', 'resultado', 'depois2', 'depois3'] then raise exception 'Faltam fotos do antes ou do depois.'; end if;
  if v.project = '{}'::jsonb then raise exception 'Preencha a ficha do projeto antes de gerar o PDF.'; end if;
  v_client := private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id);
  update public.visagismo set dossier_at = coalesce(dossier_at, now()), updated_at = now() where id = p_id;
  if v_client is null then return jsonb_build_object('linked', false, 'code', null); end if; -- cliente só na Gestão: fica o PDF
  if not p_new_code and exists (select 1 from private.visagismo_accounts a where a.client_id = v_client) then return jsonb_build_object('linked', true, 'code', null); end if;
  return private.new_visagismo_code(v.organization_id, v_client);
end $$;

-- Códigos que valem para a conta: do cadastro já ligado a ela ou com o mesmo telefone.
create or replace function private.my_visagismo_codes()
returns setof private.visagismo_codes language sql stable security definer set search_path = '' as $$
  select k.* from private.visagismo_codes k join public.clients c on c.id = k.client_id
  where k.expires_at > now() and k.attempts < 5 and c.deleted_at is null and (c.auth_user_id = auth.uid() or private.phone_key(c.phone) in (
    select private.phone_key(p.phone) from public.profiles p where p.id = auth.uid()
    union select private.phone_key(m.phone) from public.clients m where m.auth_user_id = auth.uid()));
$$;
revoke execute on function private.my_visagismo_codes() from public, anon, authenticated;

-- Não usa exceção para código errado: a tentativa precisa ficar contada. Com 5 erros o código deixa de valer.
create or replace function public.redeem_visagismo_code_v1(p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g'); k private.visagismo_codes;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  if length(v_code) <> 6 then return false; end if;
  perform 1 from private.visagismo_codes x where x.client_id in (select m.client_id from private.my_visagismo_codes() m) for update;
  select * into k from private.my_visagismo_codes() m where m.code_hash = encode(sha256(convert_to(m.client_id || v_code, 'UTF8')), 'hex') limit 1;
  if k.client_id is null then
    update private.visagismo_codes x set attempts = attempts + 1 where x.client_id in (select m.client_id from private.my_visagismo_codes() m);
    return false;
  end if;
  insert into private.visagismo_accounts (client_id, organization_id, user_id) values (k.client_id, k.organization_id, auth.uid())
  on conflict (client_id) do update set user_id = excluded.user_id, linked_at = now();
  delete from private.visagismo_codes x where x.client_id = k.client_id;
  return true;
end $$;

-- Conta do cliente: dossiês dele e se há um código esperando. As observações são da barbearia e não saem daqui.
create or replace function public.list_my_visagismos_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  return jsonb_build_object('pending', exists (select 1 from private.my_visagismo_codes()), 'dossiers', coalesce((
    select jsonb_agg(jsonb_build_object('id', v.id, 'shop', o.name, 'client_name', c.name, 'attended_on', v.attended_on, 'professional_name', v.professional_name,
      'diagnosis', v.diagnosis - 'observacoes', 'project', v.project, 'photos', v.photos) order by v.attended_on desc, v.created_at desc)
    from private.visagismo_accounts a join public.clients c on c.id = a.client_id join public.organizations o on o.id = a.organization_id
    join public.visagismo v on v.organization_id = a.organization_id and private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id) = a.client_id
    where a.user_id = auth.uid() and v.dossier_at is not null), '[]'::jsonb));
end $$;

-- No atendimento: o gestor vê tudo; o barbeiro liberado que atende o cliente vê sem as respostas de saúde.
create or replace function public.get_visagismo_dossier_v1(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_res jsonb;
begin
  select jsonb_build_object('id', v.id, 'shop', o.name, 'client_name', c.name, 'attended_on', v.attended_on, 'professional_name', v.professional_name,
    'diagnosis', v.diagnosis - 'observacoes' - case when private.is_org_manager(v.organization_id) then array[]::text[] else array['saude', 'saude_detalhes'] end,
    'project', v.project, 'photos', v.photos) into v_res
  from public.visagismo v join public.organizations o on o.id = v.organization_id
  join public.clients c on c.id = private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)
  where v.id = p_id and v.dossier_at is not null and private.can_view_visagismo_summary(v.organization_id, c.id);
  if v_res is null then raise exception 'Dossiê não encontrado.'; end if;
  return v_res;
end $$;

-- Fotos: com o dossiê gerado, também as abrem o cliente que usou o código e o barbeiro liberado que o atende.
create or replace function private.can_read_visagismo_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_visagismo_file(p_name) or exists (
    select 1 from public.visagismo v
    cross join lateral (select private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id) as id) c
    where v.organization_id::text = split_part(p_name, '/', 1)
      and exists (select 1 from jsonb_each_text(v.photos) f where f.value = p_name)
      and (((v.dossier_at is not null or v.photos ->> 'resultado' = p_name) and private.can_view_visagismo_summary(v.organization_id, c.id))
        or (v.dossier_at is not null and exists (select 1 from private.visagismo_accounts a where a.client_id = c.id and a.user_id = auth.uid()))));
$$;

-- Resumo com uma coluna a mais: se já tem dossiê. O app antigo ignora a coluna.
drop function public.list_visagismo_summary_v1(uuid, uuid);
create function public.list_visagismo_summary_v1(p_organization_id uuid, p_client_id uuid default null)
returns table (id uuid, client_id uuid, client_name text, attended_on date, professional_name text, face_shape text, recommendation text, result_path text, has_dossier boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_org_manager(p_organization_id)
          or (private.is_org_member(p_organization_id) and private.member_can(p_organization_id, 'view_visagismo'))) then
    raise exception 'Só a equipe autorizada da barbearia pode ver o visagismo.';
  end if;
  return query
    select v.id, c.id, c.name, v.attended_on, v.professional_name, v.diagnosis ->> 'rosto', v.diagnosis ->> 'recomendacao', v.photos ->> 'resultado', v.dossier_at is not null
    from public.visagismo v
    join public.clients c on c.id = private.visagismo_client(v.organization_id, v.client_id, v.mgmt_client_id)
    where v.organization_id = p_organization_id and (p_client_id is null or c.id = p_client_id)
      and private.can_view_visagismo_summary(p_organization_id, c.id)
    order by v.attended_on desc, v.created_at desc limit 500;
end $$;

revoke execute on function public.list_visagismo_summary_v1(uuid, uuid), public.save_visagismo_project_v1(uuid, jsonb), public.finish_visagismo_v1(uuid, boolean),
  public.redeem_visagismo_code_v1(text), public.list_my_visagismos_v1(), public.get_visagismo_dossier_v1(uuid) from public, anon;
grant execute on function public.list_visagismo_summary_v1(uuid, uuid), public.save_visagismo_project_v1(uuid, jsonb), public.finish_visagismo_v1(uuid, boolean),
  public.redeem_visagismo_code_v1(text), public.list_my_visagismos_v1(), public.get_visagismo_dossier_v1(uuid) to authenticated;
