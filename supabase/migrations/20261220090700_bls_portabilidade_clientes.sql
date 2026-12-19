-- BLS | Fase 2.1: portabilidade da lista de clientes entre produtos BLS (Excel).
-- 1) O DONO da empresa pede a exportação: o banco devolve só dados cadastrais dos clientes daquela empresa
--    (nome, telefone, e-mail, endereço, observações). Nunca devolve conta de login, senha, permissões,
--    agendamentos ou histórico. O app monta o Excel no navegador.
-- 2) No outro produto, o DONO importa o arquivo, confirmando que tem autorização para usar esses dados.
--    O banco valida cada linha, junta duplicados pelo telefone (e e-mail) e permite desfazer.
-- 3) Toda exportação e importação fica registrada (quem, quando, empresa, produto, quantidade, impressão digital).
-- O arquivo é o único elo entre os produtos: nada é copiado de banco para banco.
-- Depende de 20261220090600_bls_identidade_produto (private.org_product).
-- Desfazer: 20261220090700_bls_portabilidade_clientes.down.sql

create table if not exists private.client_portability_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('export', 'import', 'undo')),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  product text not null,
  requested_by uuid references auth.users (id) on delete set null,
  row_count integer not null default 0,
  content_sha256 text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists client_portability_log_org_idx on private.client_portability_log (organization_id, created_at desc);
revoke all on private.client_portability_log from public, anon, authenticated;
alter table private.client_portability_log enable row level security;

-- de qual importação veio cada cliente (para relatório e para desfazer)
alter table public.clients add column if not exists portability_import_id uuid;
create index if not exists clients_portability_import_idx on public.clients (portability_import_id) where portability_import_id is not null;

create or replace function private.is_org_owner(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id and m.user_id = auth.uid() and m.role = 'owner'
      and m.status = 'active' and o.status = 'active');
$$;
revoke execute on function private.is_org_owner(uuid) from public, anon, authenticated;

-- Exportação (só o dono; até 10 por dia por empresa)
create or replace function public.export_clients_v1(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_rows jsonb; v_id uuid; v_hash text; v_product text;
begin
  if not private.is_org_owner(p_organization_id) then
    raise exception 'Só o proprietário pode exportar a lista de clientes.' using errcode = '42501';
  end if;
  if (select count(*) from private.client_portability_log l where l.organization_id = p_organization_id
        and l.kind = 'export' and l.created_at > now() - interval '1 day') >= 10 then
    raise exception 'Limite de 10 exportações por dia atingido. Tente amanhã.' using errcode = '54000';
  end if;
  v_product := private.org_product(p_organization_id);
  select coalesce(jsonb_agg(jsonb_build_object(
           'nome', c.name, 'telefone', c.phone, 'email', c.email, 'endereco', c.address, 'numero', c.number,
           'bairro', c.neighborhood, 'cidade', c.city, 'observacoes', c.notes) order by c.name, c.phone), '[]'::jsonb)
    into v_rows
  from public.clients c where c.organization_id = p_organization_id;
  v_hash := encode(extensions.digest(v_rows::text, 'sha256'), 'hex');
  insert into private.client_portability_log (kind, organization_id, product, requested_by, row_count, content_sha256)
  values ('export', p_organization_id, v_product, auth.uid(), jsonb_array_length(v_rows), v_hash)
  returning id into v_id;
  return jsonb_build_object('export_id', v_id, 'product', v_product, 'generated_at', now(),
    'organization', (select o.name from public.organizations o where o.id = p_organization_id),
    'columns', jsonb_build_array('nome', 'telefone', 'email', 'endereco', 'numero', 'bairro', 'cidade', 'observacoes'),
    'content_sha256', v_hash, 'rows', v_rows);
end;
$$;

-- Importação (só o dono, com confirmação de autorização). Até 5.000 linhas por chamada.
-- p_rows: [{"nome","telefone","email","endereco","numero","bairro","cidade","observacoes"}]
create or replace function public.import_clients_v1(
  p_organization_id uuid, p_rows jsonb, p_authorized boolean, p_source_product text default null, p_file_name text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_import uuid := gen_random_uuid(); v_row jsonb; v_line integer := 0;
  v_name text; v_phone text; v_email text;
  v_seen_phones text[] := '{}'; v_inserted integer := 0; v_dup_existing integer := 0; v_dup_file integer := 0;
  v_invalid jsonb := '[]'::jsonb; v_product text;
begin
  if not private.is_org_owner(p_organization_id) then
    raise exception 'Só o proprietário pode importar clientes.' using errcode = '42501';
  end if;
  if p_authorized is distinct from true then
    raise exception 'Confirme que você tem autorização para usar esses dados (LGPD) antes de importar.' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception 'Envie de 1 a 5.000 linhas.' using errcode = '22023';
  end if;
  if p_source_product is not null and p_source_product not in ('barber_pro', 'barber_exclusive', 'salon_pro') then
    raise exception 'Produto de origem inválido.' using errcode = '22023';
  end if;
  v_product := private.org_product(p_organization_id);
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_line := v_line + 1;
    if jsonb_typeof(v_row) <> 'object' then
      v_invalid := v_invalid || jsonb_build_object('linha', v_line, 'motivo', 'linha inválida'); continue;
    end if;
    v_name := trim(coalesce(v_row ->> 'nome', ''));
    v_phone := regexp_replace(coalesce(v_row ->> 'telefone', ''), '\D', '', 'g');
    v_email := nullif(lower(trim(coalesce(v_row ->> 'email', ''))), '');
    if length(v_name) not between 2 and 120 then
      v_invalid := v_invalid || jsonb_build_object('linha', v_line, 'motivo', 'nome ausente ou muito longo'); continue;
    end if;
    if length(v_phone) not between 10 and 13 then
      v_invalid := v_invalid || jsonb_build_object('linha', v_line, 'motivo', 'telefone inválido'); continue;
    end if;
    if v_email is not null and (v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200) then
      v_invalid := v_invalid || jsonb_build_object('linha', v_line, 'motivo', 'e-mail inválido'); continue;
    end if;
    if v_phone = any (v_seen_phones) then v_dup_file := v_dup_file + 1; continue; end if;
    v_seen_phones := v_seen_phones || v_phone;
    if exists (select 1 from public.clients c where c.organization_id = p_organization_id
                and (regexp_replace(c.phone, '\D', '', 'g') = v_phone or (v_email is not null and lower(c.email) = v_email))) then
      v_dup_existing := v_dup_existing + 1; continue;
    end if;
    insert into public.clients (organization_id, name, phone, email, address, number, neighborhood, city, notes, portability_import_id)
    values (p_organization_id, v_name, v_phone, v_email,
            left(nullif(trim(coalesce(v_row ->> 'endereco', '')), ''), 200), left(nullif(trim(coalesce(v_row ->> 'numero', '')), ''), 20),
            left(nullif(trim(coalesce(v_row ->> 'bairro', '')), ''), 80), left(nullif(trim(coalesce(v_row ->> 'cidade', '')), ''), 80),
            left(nullif(trim(coalesce(v_row ->> 'observacoes', '')), ''), 500), v_import);
    v_inserted := v_inserted + 1;
  end loop;
  insert into private.client_portability_log (id, kind, organization_id, product, requested_by, row_count, content_sha256, details)
  values (v_import, 'import', p_organization_id, v_product, auth.uid(), v_inserted,
          encode(extensions.digest(p_rows::text, 'sha256'), 'hex'),
          jsonb_build_object('source_product', p_source_product, 'file_name', left(p_file_name, 200), 'lines', v_line,
                             'duplicates_existing', v_dup_existing, 'duplicates_in_file', v_dup_file,
                             'invalid', jsonb_array_length(v_invalid), 'authorized', true));
  return jsonb_build_object('import_id', v_import, 'lines', v_line, 'inserted', v_inserted,
    'duplicates_existing', v_dup_existing, 'duplicates_in_file', v_dup_file, 'invalid', v_invalid);
end;
$$;

-- Desfazer uma importação: remove só os clientes dela que ainda não têm agendamento nem visita.
create or replace function public.undo_client_import_v1(p_import_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_org uuid; v_removed integer; v_kept integer;
begin
  select l.organization_id into v_org from private.client_portability_log l where l.id = p_import_id and l.kind = 'import';
  if v_org is null or not private.is_org_owner(v_org) then
    raise exception 'Importação não encontrada.' using errcode = '42501';
  end if;
  with del as (
    delete from public.clients c where c.organization_id = v_org and c.portability_import_id = p_import_id
      and not exists (select 1 from public.appointments a where a.client_id = c.id)
      and (to_regclass('public.visits') is null
           or not exists (select 1 from public.visits v where v.client_id = c.id))
    returning 1)
  select count(*) into v_removed from del;
  select count(*) into v_kept from public.clients c where c.organization_id = v_org and c.portability_import_id = p_import_id;
  insert into private.client_portability_log (kind, organization_id, product, requested_by, row_count, details)
  values ('undo', v_org, private.org_product(v_org), auth.uid(), v_removed, jsonb_build_object('import_id', p_import_id, 'kept_with_history', v_kept));
  return jsonb_build_object('removed', v_removed, 'kept_with_history', v_kept);
end;
$$;

-- Histórico das transferências da empresa (dono) — a central BLS lê pela própria tabela privada.
create or replace function public.list_client_portability_v1(p_organization_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'product', l.product, 'row_count', l.row_count,
           'created_at', l.created_at, 'details', l.details) order by l.created_at desc), '[]'::jsonb)
  from private.client_portability_log l
  where l.organization_id = p_organization_id and (private.is_org_owner(p_organization_id) or private.is_bls_admin());
$$;

revoke execute on function public.export_clients_v1(uuid), public.import_clients_v1(uuid, jsonb, boolean, text, text),
  public.undo_client_import_v1(uuid), public.list_client_portability_v1(uuid) from public, anon;
grant execute on function public.export_clients_v1(uuid), public.import_clients_v1(uuid, jsonb, boolean, text, text),
  public.undo_client_import_v1(uuid), public.list_client_portability_v1(uuid) to authenticated;
