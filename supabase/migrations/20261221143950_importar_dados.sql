-- Importar dados de outros sistemas (planilha modelo da BLS ou a exportação do sistema antigo).
-- Clientes e serviços entram nas tabelas de sempre; o faturamento antigo fica numa tabela própria
-- (imported_sales), para não ocupar a agenda. Cada importação fica registrada e pode ser desfeita.
-- Quem pode: gestor da barbearia ou admin BLS (private.can_manage_org). Tudo aditivo; o .down.sql desfaz.

create table public.data_imports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('clients', 'services', 'sales')),
  file_name text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  created_count int not null default 0,
  existing_count int not null default 0,
  error_count int not null default 0,
  undone_at timestamptz
);
create index data_imports_org_idx on public.data_imports (organization_id, created_at desc);

alter table public.clients add column if not exists import_id uuid references public.data_imports(id) on delete set null;
alter table public.services add column if not exists import_id uuid references public.data_imports(id) on delete set null;

create table public.imported_sales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  import_id uuid references public.data_imports(id) on delete cascade,
  sold_on date not null,
  client_id uuid references public.clients(id) on delete set null,
  client_name text,
  service_name text,
  professional_name text,
  amount numeric(12, 2) not null,
  payment_method text,
  notes text,
  row_hash text not null,
  created_at timestamptz not null default now(),
  unique (organization_id, row_hash)
);
create index imported_sales_org_date_idx on public.imported_sales (organization_id, sold_on);

alter table public.data_imports enable row level security;
alter table public.imported_sales enable row level security;
revoke all on public.data_imports, public.imported_sales from anon;
revoke insert, update, delete on public.data_imports, public.imported_sales from authenticated;
grant select on public.data_imports, public.imported_sales to authenticated;
create policy data_imports_select on public.data_imports for select to authenticated using (private.can_manage_org(organization_id));
create policy imported_sales_select on public.imported_sales for select to authenticated using (private.can_manage_org(organization_id));

-- Abre uma importação (um arquivo, um tipo de dado).
create or replace function public.start_import_v1(p_organization_id uuid, p_kind text, p_file_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Sem permissão para importar dados nesta barbearia.'; end if;
  if p_kind not in ('clients', 'services', 'sales') then raise exception 'Tipo de importação inválido.'; end if;
  insert into public.data_imports (organization_id, kind, file_name)
  values (p_organization_id, p_kind, left(nullif(trim(coalesce(p_file_name, '')), ''), 200)) returning id into v_id;
  return v_id;
end $$;

-- Grava um lote de linhas (até 1000). Linhas repetidas não duplicam: cliente pelo telefone (ou e-mail, ou nome
-- quando não há telefone), serviço pelo nome, lançamento pelo conjunto data+cliente+serviço+profissional+valor.
create or replace function public.import_rows_v1(p_import_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_imp public.data_imports%rowtype; r jsonb; v_line int;
  v_created int := 0; v_existing int := 0; v_errors jsonb := '[]';
  v_name text; v_phone text; v_digits text; v_email text; v_id uuid; v_price numeric; v_dur int;
  v_date date; v_amount numeric; v_hash text; v_client uuid; v_notes text;
begin
  select * into v_imp from public.data_imports where id = p_import_id;
  if v_imp.id is null or not private.can_manage_org(v_imp.organization_id) then raise exception 'Importação não encontrada.'; end if;
  if v_imp.undone_at is not null then raise exception 'Esta importação foi desfeita.'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'Envie no máximo 1000 linhas por vez.'; end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    v_line := coalesce((r->>'line')::int, 0);
    begin
      v_name := nullif(trim(coalesce(r->>'name', '')), '');

      if v_imp.kind = 'clients' then
        if v_name is null or length(v_name) < 2 then raise exception 'Sem nome do cliente.'; end if;
        v_phone := left(trim(coalesce(r->>'phone', '')), 40);
        v_digits := regexp_replace(v_phone, '\D', '', 'g');
        v_email := nullif(lower(trim(coalesce(r->>'email', ''))), '');
        if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
        v_id := null;
        if length(v_digits) >= 10 then
          select c.id into v_id from public.clients c where c.organization_id = v_imp.organization_id
             and right(regexp_replace(c.phone, '\D', '', 'g'), 11) = right(v_digits, 11) limit 1;
        elsif v_email is not null then
          select c.id into v_id from public.clients c where c.organization_id = v_imp.organization_id and c.email = v_email limit 1;
        else
          select c.id into v_id from public.clients c where c.organization_id = v_imp.organization_id
             and lower(c.name) = lower(v_name) and regexp_replace(c.phone, '\D', '', 'g') = '' limit 1;
        end if;
        if v_id is not null then
          -- Já existe: só completa o que estiver em branco.
          update public.clients c set
            email = coalesce(c.email, v_email),
            address = coalesce(c.address, left(nullif(trim(coalesce(r->>'address', '')), ''), 200)),
            number = coalesce(c.number, left(nullif(trim(coalesce(r->>'number', '')), ''), 20)),
            neighborhood = coalesce(c.neighborhood, left(nullif(trim(coalesce(r->>'neighborhood', '')), ''), 120)),
            city = coalesce(c.city, left(nullif(trim(coalesce(r->>'city', '')), ''), 120)),
            notes = coalesce(c.notes, left(nullif(trim(coalesce(r->>'notes', '')), ''), 1000))
          where c.id = v_id;
          v_existing := v_existing + 1;
        else
          insert into public.clients (organization_id, name, phone, email, address, number, neighborhood, city, notes, import_id)
          values (v_imp.organization_id, left(v_name, 120), v_phone, v_email,
                  left(nullif(trim(coalesce(r->>'address', '')), ''), 200), left(nullif(trim(coalesce(r->>'number', '')), ''), 20),
                  left(nullif(trim(coalesce(r->>'neighborhood', '')), ''), 120), left(nullif(trim(coalesce(r->>'city', '')), ''), 120),
                  left(nullif(trim(coalesce(r->>'notes', '')), ''), 1000), v_imp.id);
          v_created := v_created + 1;
        end if;

      elsif v_imp.kind = 'services' then
        if v_name is null then raise exception 'Sem nome do serviço.'; end if;
        v_price := nullif(r->>'price', '')::numeric;
        v_dur := coalesce(nullif(r->>'duration', '')::numeric, 30)::int;
        if v_price is null or v_price < 0 or v_price > 100000 then raise exception 'Preço inválido.'; end if;
        if v_dur < 5 or v_dur > 600 then raise exception 'Duração deve ficar entre 5 e 600 minutos.'; end if;
        if exists (select 1 from public.services s where s.organization_id = v_imp.organization_id and lower(trim(s.name)) = lower(v_name)) then
          v_existing := v_existing + 1;
        else
          insert into public.services (organization_id, name, price, duration_minutes, active, import_id)
          values (v_imp.organization_id, left(v_name, 120), round(v_price, 2), v_dur, true, v_imp.id);
          v_created := v_created + 1;
        end if;

      else -- sales
        v_date := nullif(r->>'date', '')::date;
        v_amount := nullif(r->>'amount', '')::numeric;
        if v_date is null then raise exception 'Data inválida.'; end if;
        if v_date > current_date + 1 or v_date < date '1990-01-01' then raise exception 'Data fora do período aceito.'; end if;
        if v_amount is null or v_amount < -1000000 or v_amount > 1000000 then raise exception 'Valor inválido.'; end if;
        v_phone := trim(coalesce(r->>'phone', ''));
        v_digits := regexp_replace(v_phone, '\D', '', 'g');
        v_client := null;
        if length(v_digits) >= 10 then
          select c.id into v_client from public.clients c where c.organization_id = v_imp.organization_id
             and right(regexp_replace(c.phone, '\D', '', 'g'), 11) = right(v_digits, 11) limit 1;
        end if;
        if v_client is null and nullif(trim(coalesce(r->>'client', '')), '') is not null then
          select c.id into v_client from public.clients c where c.organization_id = v_imp.organization_id
             and lower(c.name) = lower(trim(r->>'client')) order by c.created_at limit 1;
        end if;
        v_notes := left(nullif(trim(coalesce(r->>'notes', '')), ''), 500);
        v_hash := md5(concat_ws('|', v_date, lower(trim(coalesce(r->>'client', ''))), lower(trim(coalesce(r->>'service', ''))),
                                lower(trim(coalesce(r->>'professional', ''))), round(v_amount, 2), lower(trim(coalesce(r->>'payment', ''))),
                                coalesce(v_notes, ''), coalesce(r->>'dup', '0')));
        insert into public.imported_sales (organization_id, import_id, sold_on, client_id, client_name, service_name, professional_name,
                                           amount, payment_method, notes, row_hash)
        values (v_imp.organization_id, v_imp.id, v_date, v_client, left(nullif(trim(coalesce(r->>'client', '')), ''), 120),
                left(nullif(trim(coalesce(r->>'service', '')), ''), 200), left(nullif(trim(coalesce(r->>'professional', '')), ''), 120),
                round(v_amount, 2), left(nullif(trim(coalesce(r->>'payment', '')), ''), 60), v_notes, v_hash)
        on conflict (organization_id, row_hash) do nothing;
        if found then v_created := v_created + 1; else v_existing := v_existing + 1; end if;
      end if;
    exception when others then
      if jsonb_array_length(v_errors) < 200 then
        v_errors := v_errors || jsonb_build_object('line', v_line, 'message',
          case when sqlstate in ('22P02', '22007', '22008', '22003') then 'Valor ou data em formato inválido.' else sqlerrm end);
      end if;
      update public.data_imports set error_count = error_count + 1 where id = v_imp.id;
    end;
  end loop;

  update public.data_imports set created_count = created_count + v_created, existing_count = existing_count + v_existing where id = v_imp.id;
  return jsonb_build_object('created', v_created, 'existing', v_existing, 'errors', v_errors);
end $$;

-- Desfaz uma importação: apaga o que ela criou (clientes e serviços que ainda não foram usados na agenda).
create or replace function public.undo_import_v1(p_import_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_imp public.data_imports%rowtype; n int := 0; kept int := 0;
begin
  select * into v_imp from public.data_imports where id = p_import_id;
  if v_imp.id is null or not private.can_manage_org(v_imp.organization_id) then raise exception 'Importação não encontrada.'; end if;
  if v_imp.undone_at is not null then raise exception 'Esta importação já foi desfeita.'; end if;
  if v_imp.kind = 'sales' then
    delete from public.imported_sales where import_id = v_imp.id; get diagnostics n = row_count;
  elsif v_imp.kind = 'clients' then
    update public.imported_sales s set client_id = null from public.clients c
     where s.client_id = c.id and c.import_id = v_imp.id;
    delete from public.clients c where c.import_id = v_imp.id and c.auth_user_id is null
       and not exists (select 1 from public.appointments a where a.client_id = c.id);
    get diagnostics n = row_count;
    select count(*) into kept from public.clients where import_id = v_imp.id;
  else
    delete from public.services s where s.import_id = v_imp.id
       and not exists (select 1 from public.appointments a where a.service_id = s.id);
    get diagnostics n = row_count;
    update public.services set active = false where import_id = v_imp.id;
    get diagnostics kept = row_count;
  end if;
  update public.data_imports set undone_at = now() where id = v_imp.id;
  return jsonb_build_object('removed', n, 'kept', kept);
end $$;

revoke all on function public.start_import_v1(uuid, text, text) from public, anon;
revoke all on function public.import_rows_v1(uuid, jsonb) from public, anon;
revoke all on function public.undo_import_v1(uuid) from public, anon;
grant execute on function public.start_import_v1(uuid, text, text) to authenticated;
grant execute on function public.import_rows_v1(uuid, jsonb) to authenticated;
grant execute on function public.undo_import_v1(uuid) to authenticated;
