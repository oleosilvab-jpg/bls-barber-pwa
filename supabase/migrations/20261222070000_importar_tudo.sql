-- Importar dados, parte 2: migração completa do app anterior.
-- 1) Faturamento importado vira comanda finalizada na Gestão (public.mgmt_records, entidade comandas):
--    aparece no Caixa, no Resumo e nos relatórios. Vendas importadas antes desta versão só vão para a
--    Gestão quando o dono pedir (send_import_to_gestao_v1), depois de conferir.
-- 2) Agendamentos (dia, hora, cliente, serviço, profissional, situação) entram em public.appointments.
--    Os passados ficam como histórico (concluído/cancelado); os futuros, confirmados na agenda.
--    Opcional: o agendamento concluído com valor também vira comanda (conta como faturamento).
-- 3) Produtos (catálogo + estoque inicial) e pacotes (créditos restantes) entram na Gestão.
-- 4) Clientes: telefone comparado com private.phone_match_key; nunca junta pessoas por semelhança
--    (mesmo nome sem telefone entra como cadastro novo, com aviso de possível duplicata);
--    excluído com o mesmo telefone é recuperado; pontos/ranking e plano/assinatura ficam nas observações.
-- Tudo passa por import_rows_v2 (import_rows_v1 continua igual). Desfazer: undo_import_v2.
-- Depende de 20261222050000_editar_excluir_cliente (phone_key, clients.deleted_at)
-- e de 20261222060000_juntar_cliente_pelo_telefone (phone_match_key).
-- Desfazer a migração: 20261222070000_importar_tudo.down.sql
do $$ begin
  if to_regprocedure('private.phone_match_key(text)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'clients' and column_name = 'deleted_at') then
    raise exception 'Aplique antes as migrações 20261222050000_editar_excluir_cliente e 20261222060000_juntar_cliente_pelo_telefone.';
  end if;
end $$;

alter table public.data_imports drop constraint if exists data_imports_kind_check;
alter table public.data_imports add constraint data_imports_kind_check
  check (kind in ('clients', 'services', 'sales', 'appointments', 'products', 'packages'));
alter table public.data_imports add column if not exists options jsonb not null default '{}'::jsonb;

alter table public.appointments add column if not exists import_id uuid references public.data_imports(id) on delete set null;
create index if not exists appointments_import_idx on public.appointments (import_id) where import_id is not null;
alter table public.imported_sales add column if not exists gestao_record_id text;

-- ---------- Ajudantes (só usados pelas funções de importação) ----------

-- Cliente da barbearia. Nunca junta pessoas por semelhança:
--  p_mode 'client' (aba Clientes): acha só por telefone (phone_match_key) ou e-mail, e só se houver um cadastro em uso;
--    sem telefone/e-mail cria um cadastro novo e avisa quando já existe alguém com o mesmo nome (possível duplicata).
--  p_mode 'link' (agenda, histórico, pacotes): liga o registro a um cliente pelo telefone ou, sem telefone,
--    pelo nome exato quando há um único cadastro em uso com esse nome; não achando, cria; com mais de um, não escolhe.
-- Um único cadastro excluído com o mesmo telefone é recuperado (deleted_at = null).
-- Devolve { id, created, dup, ambiguous }.
create or replace function private.imp_client(p_org uuid, p_name text, p_phone text, p_email text, p_mode text, p_import uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_key text := private.phone_match_key(p_phone);
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_ids uuid[]; v_del uuid[]; v_id uuid;
begin
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
  if v_key is not null then
    select array_agg(c.id) filter (where c.deleted_at is null), array_agg(c.id) filter (where c.deleted_at is not null) into v_ids, v_del
      from public.clients c where c.organization_id = p_org and private.phone_match_key(c.phone) = v_key;
    if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1]); end if;
    if cardinality(v_ids) > 1 then return jsonb_build_object('ambiguous', true); end if;
    if cardinality(v_del) = 1 then
      update public.clients set deleted_at = null where id = v_del[1];
      return jsonb_build_object('id', v_del[1]);
    end if;
  end if;
  if v_email is not null then
    select array_agg(c.id) filter (where c.deleted_at is null) into v_ids
      from public.clients c where c.organization_id = p_org and lower(c.email) = v_email;
    if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1]); end if;
    if cardinality(v_ids) > 1 then return jsonb_build_object('ambiguous', true); end if;
  end if;
  if v_name is null or length(v_name) < 2 then return jsonb_build_object(); end if;
  if p_mode = 'link' and v_key is null then
    select array_agg(c.id) into v_ids from public.clients c
     where c.organization_id = p_org and c.deleted_at is null and lower(trim(c.name)) = lower(v_name);
    if cardinality(v_ids) = 1 then return jsonb_build_object('id', v_ids[1]); end if;
    if cardinality(v_ids) > 1 then return jsonb_build_object('ambiguous', true); end if;
  end if;
  insert into public.clients (organization_id, name, phone, email, import_id)
  values (p_org, left(v_name, 120), left(trim(coalesce(p_phone, '')), 40), v_email, p_import)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'created', true, 'dup', exists (
    select 1 from public.clients c where c.organization_id = p_org and c.deleted_at is null and c.id <> v_id and lower(trim(c.name)) = lower(v_name)));
end $$;

-- Profissional pelo nome (inteiro ou primeiro nome); sem nome ou sem achar: o dono, ou o primeiro ativo.
create or replace function private.imp_professional(p_org uuid, p_name text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.id from public.professionals p where p.organization_id = p_org and nullif(trim(coalesce(p_name, '')), '') is not null
       and (lower(trim(p.display_name)) = lower(trim(p_name))
            or lower(split_part(trim(p.display_name), ' ', 1)) = lower(split_part(trim(p_name), ' ', 1)))
     order by (lower(trim(p.display_name)) = lower(trim(p_name))) desc, p.active desc, p.created_at limit 1),
    (select p.id from public.professionals p join public.organization_members m
        on m.organization_id = p.organization_id and m.user_id = p.user_id and m.role = 'owner'
      where p.organization_id = p_org order by p.active desc limit 1),
    (select p.id from public.professionals p where p.organization_id = p_org order by p.active desc, p.created_at limit 1));
$$;

-- Serviço em uso pelo nome.
create or replace function private.imp_service(p_org uuid, p_name text)
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.services s
   where s.organization_id = p_org and lower(trim(s.name)) = lower(trim(coalesce(p_name, '')))
   order by (s.deleted_at is null) desc, s.active desc limit 1;
$$;

-- ID do registro da Gestão que corresponde a um registro do app (cliente, profissional, serviço).
create or replace function private.imp_gestao_id(p_org uuid, p_entity text, p_app_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_app_id is null then '' else coalesce(
    (select r.record_id from public.mgmt_records r where r.organization_id = p_org and r.entity = p_entity
        and (r.record_id = p_app_id::text or r.data ->> 'appId' = p_app_id::text)
      order by (r.record_id = p_app_id::text) desc limit 1),
    p_app_id::text) end;
$$;

-- Item da Gestão (serviço ou produto) pelo nome: { id, tipo } ou nulo.
create or replace function private.imp_gestao_item(p_org uuid, p_name text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.record_id, 'tipo', r.data ->> 'tipo') from public.mgmt_records r
   where r.organization_id = p_org and r.entity = 'catalogo' and lower(trim(r.data ->> 'nome')) = lower(trim(coalesce(p_name, '')))
     and coalesce((r.data ->> 'excluido')::boolean, false) = false
   order by (r.data ->> 'tipo' = 'Serviço') desc limit 1;
$$;

-- Comanda finalizada na Gestão a partir de uma venda importada (idempotente pelo record_id).
create or replace function private.imp_sale_to_gestao(p_sale_id uuid, p_hora text default null, p_agendamento text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.imported_sales%rowtype; v_rid text; v_item jsonb; v_srv uuid; v_item_id text; v_tipo text; v_now text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into s from public.imported_sales where id = p_sale_id;
  if s.id is null then return null; end if;
  if s.gestao_record_id is not null then return s.gestao_record_id; end if;
  if s.amount < 0 then return null; end if; -- estorno: fica só no histórico importado
  v_rid := 'imp-' || s.row_hash;
  v_item := private.imp_gestao_item(s.organization_id, s.service_name);
  v_srv := private.imp_service(s.organization_id, s.service_name);
  v_item_id := coalesce(v_item ->> 'id', case when v_srv is null then '' else private.imp_gestao_id(s.organization_id, 'catalogo', v_srv) end);
  v_tipo := coalesce(v_item ->> 'tipo', 'Serviço');
  insert into public.mgmt_records (organization_id, entity, record_id, data)
  values (s.organization_id, 'comandas', v_rid, jsonb_build_object(
    'id', v_rid, 'criadoEm', v_now, 'atualizadoEm', v_now, 'sync', 'pendente', 'importId', s.import_id, 'importado', true,
    'agendamentoId', p_agendamento, 'data', to_char(s.sold_on, 'YYYY-MM-DD'), 'hora', coalesce(nullif(p_hora, ''), '12:00'),
    'clienteId', private.imp_gestao_id(s.organization_id, 'clientes', s.client_id),
    'barbeiroId', private.imp_gestao_id(s.organization_id, 'barbeiros', private.imp_professional(s.organization_id, s.professional_name)),
    'itens', jsonb_build_array(jsonb_build_object('id', v_rid || '-1', 'itemId', v_item_id,
        'nome', coalesce(s.service_name, 'Atendimento importado'), 'tipo', v_tipo, 'valor', s.amount, 'taxaHistorica', null)),
    'pagamento', coalesce(s.payment_method, 'Não informado'), 'pago', s.amount, 'recebidoEm', to_char(s.sold_on, 'YYYY-MM-DD'),
    'pacoteId', null, 'status', 'finalizada', 'observacoes', s.notes))
  on conflict (organization_id, entity, record_id) do nothing;
  update public.imported_sales set gestao_record_id = v_rid where id = s.id;
  return v_rid;
end $$;

revoke all on function private.imp_client(uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function private.imp_professional(uuid, text) from public, anon, authenticated;
revoke all on function private.imp_service(uuid, text) from public, anon, authenticated;
revoke all on function private.imp_gestao_id(uuid, text, uuid) from public, anon, authenticated;
revoke all on function private.imp_gestao_item(uuid, text) from public, anon, authenticated;
revoke all on function private.imp_sale_to_gestao(uuid, text, text) from public, anon, authenticated;

-- ---------- Abrir importação (com opções) ----------
create or replace function public.start_import_v2(p_organization_id uuid, p_kind text, p_file_name text default null, p_options jsonb default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Sem permissão para importar dados nesta barbearia.'; end if;
  if p_kind not in ('clients', 'services', 'sales', 'appointments', 'products', 'packages') then raise exception 'Tipo de importação inválido.'; end if;
  if p_kind = 'appointments' and exists (select 1 from public.organizations o where o.id = p_organization_id and o.segment = 'salon') then
    raise exception 'No Salon, os agendamentos antigos ainda não podem ser importados.';
  end if;
  insert into public.data_imports (organization_id, kind, file_name, options)
  values (p_organization_id, p_kind, left(nullif(trim(coalesce(p_file_name, '')), ''), 200),
          case when jsonb_typeof(p_options) = 'object' then p_options else '{}' end)
  returning id into v_id;
  return v_id;
end $$;

-- ---------- Gravar um lote (até 500 linhas) ----------
create or replace function public.import_rows_v2(p_import_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_imp public.data_imports%rowtype; r jsonb; v_line int; v_org uuid;
  v_created int := 0; v_existing int := 0; v_errors jsonb := '[]';
  v_name text; v_phone text; v_email text; v_id uuid; v_price numeric; v_dur int; v_notes text; v_extra text;
  v_date date; v_amount numeric; v_hash text; v_client uuid; v_pro uuid; v_srv uuid; v_start timestamptz; v_status text;
  v_hora text; v_rid text; v_now text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_tz text; v_address text; v_sale uuid; v_cab int; v_bar int; v_qtd numeric; v_found boolean; v_c jsonb; v_warn jsonb := '[]';
begin
  select * into v_imp from public.data_imports where id = p_import_id;
  if v_imp.id is null or not private.can_manage_org(v_imp.organization_id) then raise exception 'Importação não encontrada.'; end if;
  if v_imp.undone_at is not null then raise exception 'Esta importação foi desfeita.'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Envie no máximo 500 linhas por vez.'; end if;
  v_org := v_imp.organization_id;
  select coalesce(s.timezone, 'America/Sao_Paulo') into v_tz from public.app_settings s where s.organization_id = v_org limit 1;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  for r in select value from jsonb_array_elements(p_rows) loop
    v_line := coalesce((r->>'line')::int, 0);
    begin
      v_name := nullif(trim(coalesce(r->>'name', '')), '');

      if v_imp.kind = 'clients' then
        if v_name is null or length(v_name) < 2 then raise exception 'Sem nome do cliente.'; end if;
        v_phone := left(trim(coalesce(r->>'phone', '')), 40);
        v_extra := concat_ws(' · ', nullif(trim(coalesce(r->>'notes', '')), ''),
          'Pontos/ranking: ' || nullif(trim(coalesce(r->>'points', '')), ''),
          'Plano/assinatura: ' || nullif(trim(coalesce(r->>'plan', '')), ''));
        v_c := private.imp_client(v_org, v_name, v_phone, r->>'email', 'client', v_imp.id);
        if coalesce((v_c ->> 'ambiguous')::boolean, false) then
          raise exception 'Telefone ou e-mail em mais de um cadastro da barbearia; confira antes de importar esta linha.';
        end if;
        v_id := (v_c ->> 'id')::uuid;
        if coalesce((v_c ->> 'created')::boolean, false) then
          update public.clients c set
            address = left(nullif(trim(coalesce(r->>'address', '')), ''), 200), number = left(nullif(trim(coalesce(r->>'number', '')), ''), 20),
            neighborhood = left(nullif(trim(coalesce(r->>'neighborhood', '')), ''), 120), city = left(nullif(trim(coalesce(r->>'city', '')), ''), 120),
            notes = left(nullif(v_extra, ''), 1000)
          where c.id = v_id;
          if coalesce((v_c ->> 'dup')::boolean, false) then
            v_warn := v_warn || jsonb_build_object('line', v_line, 'message', 'Possível duplicata: já existe cliente com este nome. Entrou como cadastro novo; confira na lista de clientes.');
          end if;
          v_created := v_created + 1;
        else
          -- Já existe (mesmo telefone ou e-mail): só completa o que estiver em branco.
          update public.clients c set
            email = coalesce(c.email, nullif(lower(trim(coalesce(r->>'email', ''))), '')),
            address = coalesce(c.address, left(nullif(trim(coalesce(r->>'address', '')), ''), 200)),
            number = coalesce(c.number, left(nullif(trim(coalesce(r->>'number', '')), ''), 20)),
            neighborhood = coalesce(c.neighborhood, left(nullif(trim(coalesce(r->>'neighborhood', '')), ''), 120)),
            city = coalesce(c.city, left(nullif(trim(coalesce(r->>'city', '')), ''), 120)),
            notes = case when nullif(v_extra, '') is null or position(v_extra in coalesce(c.notes, '')) > 0 then c.notes
                         else left(concat_ws(' · ', nullif(c.notes, ''), v_extra), 1000) end
          where c.id = v_id;
          v_existing := v_existing + 1;
        end if;

      elsif v_imp.kind = 'services' then
        if v_name is null then raise exception 'Sem nome do serviço.'; end if;
        v_price := nullif(r->>'price', '')::numeric;
        v_dur := coalesce(nullif(r->>'duration', '')::numeric, 30)::int;
        if v_price is null or v_price < 0 or v_price > 100000 then raise exception 'Preço inválido.'; end if;
        if v_dur < 5 or v_dur > 600 then raise exception 'Duração deve ficar entre 5 e 600 minutos.'; end if;
        if exists (select 1 from public.services s where s.organization_id = v_org and s.deleted_at is null and lower(trim(s.name)) = lower(v_name)) then
          v_existing := v_existing + 1;
        else
          insert into public.services (organization_id, name, price, duration_minutes, active, import_id)
          values (v_org, left(v_name, 120), round(v_price, 2), v_dur, true, v_imp.id);
          v_created := v_created + 1;
        end if;

      elsif v_imp.kind = 'sales' then
        v_date := nullif(r->>'date', '')::date;
        v_amount := nullif(r->>'amount', '')::numeric;
        if v_date is null then raise exception 'Data inválida.'; end if;
        if v_date > current_date + 1 or v_date < date '1990-01-01' then raise exception 'Data fora do período aceito.'; end if;
        if v_amount is null or v_amount < -1000000 or v_amount > 1000000 then raise exception 'Valor inválido.'; end if;
        v_c := private.imp_client(v_org, r->>'client', r->>'phone', null, 'link', v_imp.id);
        v_client := (v_c ->> 'id')::uuid;
        if coalesce((v_c ->> 'ambiguous')::boolean, false) then
          v_warn := v_warn || jsonb_build_object('line', v_line, 'message', 'Mais de um cliente com este nome ou telefone: o lançamento entrou sem cliente.');
        end if;
        v_notes := left(nullif(trim(coalesce(r->>'notes', '')), ''), 500);
        v_hash := md5(concat_ws('|', v_date, lower(trim(coalesce(r->>'client', ''))), lower(trim(coalesce(r->>'service', ''))),
                                lower(trim(coalesce(r->>'professional', ''))), round(v_amount, 2), lower(trim(coalesce(r->>'payment', ''))),
                                coalesce(v_notes, ''), coalesce(r->>'dup', '0')));
        insert into public.imported_sales (organization_id, import_id, sold_on, client_id, client_name, service_name, professional_name,
                                           amount, payment_method, notes, row_hash)
        values (v_org, v_imp.id, v_date, v_client, left(nullif(trim(coalesce(r->>'client', '')), ''), 120),
                left(nullif(trim(coalesce(r->>'service', '')), ''), 200), left(nullif(trim(coalesce(r->>'professional', '')), ''), 120),
                round(v_amount, 2), left(nullif(trim(coalesce(r->>'payment', '')), ''), 60), v_notes, v_hash)
        on conflict (organization_id, row_hash) do nothing
        returning id into v_sale;
        if v_sale is not null then
          perform private.imp_sale_to_gestao(v_sale, nullif(r->>'time', ''), null);
          v_created := v_created + 1;
        else
          v_existing := v_existing + 1;
        end if;

      elsif v_imp.kind = 'appointments' then
        v_date := nullif(r->>'date', '')::date;
        v_hora := nullif(trim(coalesce(r->>'time', '')), '');
        if v_date is null then raise exception 'Data inválida.'; end if;
        if v_hora is null or v_hora !~ '^\d{1,2}:\d{2}$' then raise exception 'Hora inválida (use 14:30).'; end if;
        if v_date < date '1990-01-01' or v_date > current_date + 730 then raise exception 'Data fora do período aceito.'; end if;
        v_start := (v_date::text || ' ' || v_hora)::timestamp at time zone v_tz;
        v_dur := coalesce(nullif(r->>'duration', '')::numeric, 0)::int;
        v_srv := private.imp_service(v_org, r->>'service');
        if v_dur <= 0 then v_dur := coalesce((select s.duration_minutes from public.services s where s.id = v_srv), 30); end if;
        if v_dur < 5 or v_dur > 720 then raise exception 'Duração deve ficar entre 5 e 720 minutos.'; end if;
        v_c := private.imp_client(v_org, r->>'client', r->>'phone', null, 'link', v_imp.id);
        if coalesce((v_c ->> 'ambiguous')::boolean, false) then raise exception 'Mais de um cliente com este nome ou telefone; informe o telefone certo.'; end if;
        v_client := (v_c ->> 'id')::uuid;
        if v_client is null then raise exception 'Sem nome do cliente.'; end if;
        v_pro := private.imp_professional(v_org, r->>'professional');
        if v_pro is null then raise exception 'Cadastre um profissional antes de importar a agenda.'; end if;
        v_amount := nullif(r->>'amount', '')::numeric;
        if v_amount is not null and (v_amount < 0 or v_amount > 1000000) then raise exception 'Valor inválido.'; end if;
        v_status := lower(coalesce(r->>'status', ''));
        v_status := case
          when v_status ~ 'cancel|desmarc|falt|no.?show|recus' then 'cancelled'
          when v_start < now() then 'completed'
          else 'approved' end;
        select exists (select 1 from public.appointments a where a.organization_id = v_org and a.professional_id = v_pro
                         and a.starts_at = v_start and a.client_id = v_client) into v_found;
        if v_found then
          v_existing := v_existing + 1;
        else
          select case when o.organization_type = 'solo'
                   then coalesce(nullif(concat_ws(', ', c.address, c.number, c.neighborhood, c.city), ''), 'Endereço a combinar')
                   else coalesce(nullif(trim(coalesce(o.address, '')), ''), 'Na barbearia') end
            into v_address from public.organizations o, public.clients c where o.id = v_org and c.id = v_client;
          insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status,
                                           address, notes, price, items, created_at, import_id)
          values (v_org, v_pro, v_client, v_srv, v_start, v_dur, v_status, coalesce(v_address, 'Na barbearia'),
                  left(concat_ws(' · ', nullif(trim(coalesce(r->>'notes', '')), ''), 'Importado do app anterior'), 1000),
                  v_amount,
                  case when nullif(trim(coalesce(r->>'service', '')), '') is null then null else jsonb_build_array(jsonb_build_object(
                    'service_id', v_srv, 'name', left(trim(r->>'service'), 120), 'type', 'Serviço',
                    'price', coalesce(v_amount, (select s.price from public.services s where s.id = v_srv), 0))) end,
                  least(now(), v_start), v_imp.id)
          returning id into v_id;
          -- Concluído com valor: também vira faturamento (comanda na Gestão), se pedido na importação.
          if v_status = 'completed' and coalesce(v_amount, 0) > 0 and coalesce((v_imp.options ->> 'sales_from_completed')::boolean, false) then
            v_hash := md5('agenda|' || v_id::text);
            insert into public.imported_sales (organization_id, import_id, sold_on, client_id, client_name, service_name, professional_name,
                                               amount, payment_method, notes, row_hash)
            values (v_org, v_imp.id, v_date, v_client, left(nullif(trim(coalesce(r->>'client', '')), ''), 120),
                    left(nullif(trim(coalesce(r->>'service', '')), ''), 200),
                    (select p.display_name from public.professionals p where p.id = v_pro),
                    round(v_amount, 2), left(nullif(trim(coalesce(r->>'payment', '')), ''), 60), 'Atendimento importado da agenda', v_hash)
            on conflict (organization_id, row_hash) do nothing returning id into v_sale;
            if v_sale is not null then perform private.imp_sale_to_gestao(v_sale, v_hora, v_id::text); end if;
          end if;
          v_created := v_created + 1;
        end if;

      elsif v_imp.kind = 'products' then
        if v_name is null then raise exception 'Sem nome do produto.'; end if;
        v_price := nullif(r->>'price', '')::numeric;
        v_qtd := coalesce(nullif(r->>'stock', '')::numeric, 0);
        if v_price is null or v_price < 0 or v_price > 100000 then raise exception 'Preço inválido.'; end if;
        if v_qtd < 0 or v_qtd > 1000000 then raise exception 'Estoque inválido.'; end if;
        if exists (select 1 from public.mgmt_records m where m.organization_id = v_org and m.entity = 'catalogo'
                     and m.data ->> 'tipo' = 'Produto' and lower(trim(m.data ->> 'nome')) = lower(v_name)
                     and coalesce((m.data ->> 'excluido')::boolean, false) = false) then
          v_existing := v_existing + 1;
        else
          v_rid := 'imp-' || md5(v_org::text || '|produto|' || lower(v_name));
          insert into public.mgmt_records (organization_id, entity, record_id, data) values (v_org, 'catalogo', v_rid, jsonb_build_object(
            'id', v_rid, 'criadoEm', v_now, 'atualizadoEm', v_now, 'sync', 'pendente', 'importId', v_imp.id,
            'nome', left(v_name, 120), 'tipo', 'Produto', 'preco', round(v_price, 2), 'comissaoItem', null, 'duracaoMin', 0, 'ativo', true))
          on conflict (organization_id, entity, record_id) do update set data = excluded.data;
          insert into public.mgmt_records (organization_id, entity, record_id, data) values (v_org, 'produtos', v_rid || '-est', jsonb_build_object(
            'id', v_rid || '-est', 'criadoEm', v_now, 'atualizadoEm', v_now, 'sync', 'pendente', 'importId', v_imp.id,
            'itemId', v_rid, 'quantidadeInicial', v_qtd))
          on conflict (organization_id, entity, record_id) do update set data = excluded.data;
          v_created := v_created + 1;
        end if;

      elsif v_imp.kind = 'packages' then
        v_c := private.imp_client(v_org, r->>'client', r->>'phone', null, 'link', v_imp.id);
        if coalesce((v_c ->> 'ambiguous')::boolean, false) then raise exception 'Mais de um cliente com este nome ou telefone; informe o telefone certo.'; end if;
        v_client := (v_c ->> 'id')::uuid;
        if v_client is null then raise exception 'Sem nome do cliente.'; end if;
        v_cab := coalesce(nullif(r->>'hair', '')::numeric, 0)::int;
        v_bar := coalesce(nullif(r->>'beard', '')::numeric, 0)::int;
        if v_cab < 0 or v_bar < 0 or v_cab > 1000 or v_bar > 1000 then raise exception 'Créditos inválidos.'; end if;
        if v_cab + v_bar = 0 then raise exception 'Informe os créditos que o cliente ainda tem.'; end if;
        v_amount := coalesce(nullif(r->>'amount', '')::numeric, 0);
        if v_amount < 0 or v_amount > 1000000 then raise exception 'Valor inválido.'; end if;
        v_date := coalesce(nullif(r->>'date', '')::date, current_date);
        v_rid := 'imp-' || md5(concat_ws('|', v_org, 'pacote', v_client, lower(coalesce(v_name, '')), v_cab, v_bar, v_date, v_amount, coalesce(r->>'dup', '0')));
        insert into public.mgmt_records (organization_id, entity, record_id, data) values (v_org, 'pacotes', v_rid, jsonb_build_object(
          'id', v_rid, 'criadoEm', v_now, 'atualizadoEm', v_now, 'sync', 'pendente', 'importId', v_imp.id, 'importado', true,
          'clienteId', private.imp_gestao_id(v_org, 'clientes', v_client),
          'barbeiroId', private.imp_gestao_id(v_org, 'barbeiros', private.imp_professional(v_org, r->>'professional')),
          'nome', coalesce(left(v_name, 120), 'Pacote importado'), 'creditosCabelo', v_cab, 'creditosBarba', v_bar,
          'vendidoEm', to_char(v_date, 'YYYY-MM-DD'), 'valor', round(v_amount, 2), 'pagamento', coalesce(nullif(trim(coalesce(r->>'payment', '')), ''), 'Não informado'),
          'taxaHistorica', null, 'status', 'Ativo'))
        on conflict (organization_id, entity, record_id) do nothing;
        if found then v_created := v_created + 1; else v_existing := v_existing + 1; end if;
      end if;
    exception when others then
      if jsonb_array_length(v_errors) < 200 then
        v_errors := v_errors || jsonb_build_object('line', v_line, 'message',
          case when sqlstate in ('22P02', '22007', '22008', '22003') then 'Valor, data ou hora em formato inválido.' else sqlerrm end);
      end if;
      update public.data_imports set error_count = error_count + 1 where id = v_imp.id;
    end;
  end loop;

  update public.data_imports set created_count = created_count + v_created, existing_count = existing_count + v_existing where id = v_imp.id;
  return jsonb_build_object('created', v_created, 'existing', v_existing, 'errors', v_errors, 'warnings', v_warn);
end $$;

-- ---------- Desfazer ----------
-- Clientes e serviços: apaga os que ainda não foram usados. Agenda: apaga os agendamentos importados.
-- Gestão: as comandas e pacotes importados são cancelados e os produtos saem do catálogo (a Gestão não apaga registros).
create or replace function public.undo_import_v2(p_import_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_imp public.data_imports%rowtype; n int := 0; kept int := 0; k int; v_now text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_imp from public.data_imports where id = p_import_id;
  if v_imp.id is null or not private.can_manage_org(v_imp.organization_id) then raise exception 'Importação não encontrada.'; end if;
  if v_imp.undone_at is not null then raise exception 'Esta importação já foi desfeita.'; end if;

  -- comandas e pacotes da Gestão criados por esta importação
  update public.mgmt_records m set data = m.data || jsonb_build_object('status', 'cancelada', 'canceladaEm', v_now,
         'motivoCancelamento', 'Importação desfeita', 'atualizadoEm', v_now, 'sync', 'pendente')
   where m.organization_id = v_imp.organization_id and m.entity = 'comandas' and m.data ->> 'importId' = v_imp.id::text
     and m.data ->> 'status' <> 'cancelada';
  get diagnostics k = row_count; n := n + k;
  update public.mgmt_records m set data = m.data || jsonb_build_object('status', 'Cancelado', 'atualizadoEm', v_now, 'sync', 'pendente')
   where m.organization_id = v_imp.organization_id and m.entity = 'pacotes' and m.data ->> 'importId' = v_imp.id::text
     and m.data ->> 'status' <> 'Cancelado';
  get diagnostics k = row_count; n := n + k;
  update public.mgmt_records m set data = m.data || jsonb_build_object('ativo', false, 'excluido', true, 'atualizadoEm', v_now, 'sync', 'pendente')
   where m.organization_id = v_imp.organization_id and m.entity = 'catalogo' and m.data ->> 'importId' = v_imp.id::text
     and coalesce((m.data ->> 'excluido')::boolean, false) = false;
  get diagnostics k = row_count; n := n + k;

  delete from public.imported_sales where import_id = v_imp.id;
  get diagnostics k = row_count; if v_imp.kind = 'sales' then n := n + k; end if;

  delete from public.appointments a where a.import_id = v_imp.id
     and not exists (select 1 from public.appointment_change_history h where h.appointment_id = a.id)
     and not exists (select 1 from public.appointment_reviews rv where rv.appointment_id = a.id);
  get diagnostics k = row_count; n := n + k;
  update public.appointments set status = 'cancelled' where import_id = v_imp.id and status in ('pending', 'approved');
  select count(*) into k from public.appointments where import_id = v_imp.id; kept := kept + k;

  update public.imported_sales s set client_id = null from public.clients c where s.client_id = c.id and c.import_id = v_imp.id;
  delete from public.clients c where c.import_id = v_imp.id and c.auth_user_id is null
     and not exists (select 1 from public.appointments a where a.client_id = c.id);
  get diagnostics k = row_count; n := n + k;
  select count(*) into k from public.clients where import_id = v_imp.id; kept := kept + k;

  delete from public.services s where s.import_id = v_imp.id
     and not exists (select 1 from public.appointments a where a.service_id = s.id);
  get diagnostics k = row_count; n := n + k;
  update public.services set active = false where import_id = v_imp.id;
  get diagnostics k = row_count; kept := kept + k;

  update public.data_imports set undone_at = now() where id = v_imp.id;
  return jsonb_build_object('removed', n, 'kept', kept);
end $$;

revoke all on function public.start_import_v2(uuid, text, text, jsonb) from public, anon;
revoke all on function public.import_rows_v2(uuid, jsonb) from public, anon;
revoke all on function public.undo_import_v2(uuid) from public, anon;
grant execute on function public.start_import_v2(uuid, text, text, jsonb) to authenticated;
grant execute on function public.import_rows_v2(uuid, jsonb) to authenticated;
grant execute on function public.undo_import_v2(uuid) to authenticated;

-- ---------- Vendas importadas antes desta versão: vão para a Gestão só quando o dono pedir ----------
-- Nada é convertido automaticamente: o dono confere o histórico e toca em "Levar para a Gestão".
create or replace function public.send_import_to_gestao_v1(p_import_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_imp public.data_imports%rowtype; s record; n int := 0;
begin
  select * into v_imp from public.data_imports where id = p_import_id;
  if v_imp.id is null or not private.can_manage_org(v_imp.organization_id) then raise exception 'Importação não encontrada.'; end if;
  if v_imp.undone_at is not null then raise exception 'Esta importação foi desfeita.'; end if;
  for s in select id from public.imported_sales where import_id = v_imp.id and gestao_record_id is null and amount >= 0 order by sold_on loop
    if private.imp_sale_to_gestao(s.id, null, null) is not null then n := n + 1; end if;
  end loop;
  return jsonb_build_object('sent', n);
end $$;
revoke all on function public.send_import_to_gestao_v1(uuid) from public, anon;
grant execute on function public.send_import_to_gestao_v1(uuid) to authenticated;
