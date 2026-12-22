-- Cliente que agenda pelo link com o mesmo telefone de um cadastro da barbearia passa a usar esse cadastro, em vez de criar outro.
-- A linha de clients continua a mesma (mesmo id): agenda, comandas, pacotes e fiado ligados a ela não mudam.
-- O telefone não é confirmado por código. Por isso a conta só enxerga o que foi marcado depois da ligação (clients.linked_at);
-- o histórico anterior continua só com a barbearia.
-- Depende de 20261222050000_editar_excluir_cliente (private.phone_key e clients.deleted_at).
-- Desfazer: 20261222060000_juntar_cliente_pelo_telefone.down.sql
do $$ begin
  if to_regprocedure('private.phone_key(text)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'clients' and column_name = 'deleted_at') then
    raise exception 'Aplique antes a migração 20261222050000_editar_excluir_cliente.';
  end if;
end $$;

alter table public.clients add column if not exists linked_at timestamptz;
comment on column public.clients.linked_at is 'Quando a conta do cliente foi ligada a este cadastro pelo telefone. Nulo: cadastro sem conta ou criado pela própria conta.';

-- Como estava o cadastro antes de cada ligação, para desfazer à mão se o telefone era de outra pessoa.
create table if not exists private.client_links (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  auth_user_id uuid not null,
  linked_at timestamptz not null default now(),
  before jsonb not null
);
create index if not exists client_links_client_idx on private.client_links (client_id);
alter table private.client_links enable row level security;
revoke all on private.client_links from public, anon, authenticated;

-- Chave de comparação: phone_key e, no celular, sem o 9 da frente. Assim 11 98888-7777 e 11 8888-7777 batem.
create or replace function private.phone_match_key(p_phone text)
returns text language sql immutable set search_path = '' as $$
  select case when k ~ '^\d{2}9[6-9]\d{7}$' then left(k, 2) || substr(k, 4) else k end
  from (select private.phone_key(p_phone) as k) x;
$$;
revoke all on function private.phone_match_key(text) from public, anon, authenticated;

-- Liga a conta ao cadastro da casa que tem o mesmo telefone. Não faz nada se a conta já tem cadastro nesta barbearia,
-- se o cadastro já é de outra conta ou se há mais de um cadastro possível e o primeiro nome não resolve.
create or replace function private.link_client_by_phone(p_organization_id uuid, p_user_id uuid, p_name text, p_phone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_key text := private.phone_match_key(p_phone);
  v_first text := lower(split_part(trim(coalesce(p_name, '')), ' ', 1));
  v_ids uuid[]; v_same uuid[]; v_id uuid;
begin
  if v_key is null or p_user_id is null then return null; end if;
  -- Duas contas com o mesmo telefone ao mesmo tempo: uma espera a outra.
  perform pg_advisory_xact_lock(hashtextextended('cliente-telefone:' || p_organization_id::text || ':' || v_key, 0));
  if exists (select 1 from public.clients c where c.organization_id = p_organization_id and c.auth_user_id = p_user_id) then
    return null;
  end if;
  -- Cadastros em uso têm preferência; o excluído só vale quando não há outro (o agendamento o recupera).
  select array_agg(x.id), array_agg(x.id) filter (where x.first_name = v_first) into v_ids, v_same
  from (
    select c.id, lower(split_part(trim(c.name), ' ', 1)) as first_name,
           c.deleted_at is null as em_uso, bool_or(c.deleted_at is null) over () as ha_em_uso
    from public.clients c
    where c.organization_id = p_organization_id and c.auth_user_id is null and private.phone_match_key(c.phone) = v_key
  ) x where x.em_uso or not x.ha_em_uso;
  if cardinality(v_ids) = 1 then v_id := v_ids[1];
  elsif cardinality(v_same) = 1 then v_id := v_same[1];
  else return null; end if;

  insert into private.client_links (client_id, auth_user_id, before)
  select c.id, p_user_id, jsonb_build_object('name', c.name, 'phone', c.phone, 'email', c.email, 'address', c.address,
         'number', c.number, 'neighborhood', c.neighborhood, 'city', c.city, 'deleted_at', c.deleted_at)
  from public.clients c where c.id = v_id;
  update public.clients set auth_user_id = p_user_id, linked_at = now() where id = v_id;
  return v_id;
end $$;
revoke all on function private.link_client_by_phone(uuid, uuid, text, text) from public, anon, authenticated;

-- Agendamento pelo link: liga antes de gravar. O INSERT ... ON CONFLICT que já existe atualiza nome, telefone, e-mail e endereço.
do $$
declare
  v_def text := pg_get_functiondef('public.submit_authenticated_booking_request_v1(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,text)'::regprocedure);
  v_old text := '  INSERT INTO public.clients (';
begin
  if position('private.link_client_by_phone(' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'submit_authenticated_booking_request_v1 mudou: revise esta migração.';
  end if;
  execute replace(v_def, v_old, '  PERFORM private.link_client_by_phone(v_org_id, v_user_id, p_name, p_phone);' || E'\n\n' || v_old);
end $$;

-- Meus horários e avaliações: só o que foi marcado a partir da ligação.
do $$
declare
  v_def text := pg_get_functiondef('public.get_my_booking_history_v1(integer,integer)'::regprocedure);
  v_old text := '  WHERE c.auth_user_id = v_user_id';
begin
  if position('c.linked_at' in v_def) = 0 then
    if position(v_old in v_def) = 0 then raise exception 'get_my_booking_history_v1 mudou: revise esta migração.'; end if;
    execute replace(v_def, v_old, v_old || E'\n    AND (c.linked_at IS NULL OR a.created_at >= c.linked_at)');
  end if;
  v_def := pg_get_functiondef('public.get_my_reviews_v1()'::regprocedure);
  v_old := 'where c.auth_user_id = auth.uid() and a.status = ''completed''';
  if position('c.linked_at' in v_def) = 0 then
    if position(v_old in v_def) = 0 then raise exception 'get_my_reviews_v1 mudou: revise esta migração.'; end if;
    execute replace(v_def, v_old, v_old || E'\n        and (c.linked_at is null or a.created_at >= c.linked_at)');
  end if;
end $$;
