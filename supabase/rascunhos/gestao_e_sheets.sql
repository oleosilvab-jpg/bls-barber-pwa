-- =====================================================================================
-- RASCUNHO · NÃO APLICADO · depende da aprovação da Talita antes de rodar no projeto
-- Gestão (comandas, caixa, despesas, pacotes, estoque, metas) + fila de sincronização
-- com o Google Sheets. Tudo aditivo: nenhuma tabela, coluna ou RPC existente muda,
-- e a agenda/fluxo de agendamento continua igual (appointments só é lida/referenciada).
-- Requer as extensões pg_cron e pg_net (para chamar a função de sincronização a cada minuto).
-- Para desfazer: gestao_e_sheets.down.sql
-- =====================================================================================

-- ---------- Ajustes da gestão por barbearia (Config da planilha) ----------
create table public.mgmt_settings (
  organization_id uuid primary key references public.organizations(id),
  reference_year int not null default extract(year from now())::int,
  monthly_growth numeric(6,4) not null default 0.05 check (monthly_growth between -1 and 10),
  agenda_step_minutes int not null default 30 check (agenda_step_minutes in (15, 30, 60)),
  expense_categories text[] not null default array['Aluguel','Energia','Água','Internet','Produtos / Insumos','Salários / Pró-labore','Marketing','Impostos','Manutenção','Equipamentos','Sistema / Agenda','Outros'],
  updated_at timestamptz not null default now()
);

-- % geral de comissão do barbeiro (Config E)
create table public.mgmt_professional_rates (
  professional_id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  default_commission numeric(5,4) not null default 0 check (default_commission between 0 and 1),
  updated_at timestamptz not null default now(),
  foreign key (professional_id, organization_id) references public.professionals(id, organization_id)
);

-- Itens da comanda (Config A–G). Serviços podem apontar para public.services (o catálogo do agendamento).
create table public.mgmt_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  service_id uuid,
  name text not null check (length(trim(name)) between 1 and 80),
  kind text not null check (kind in ('Serviço','Produto','Gorjeta')),
  price numeric(10,2) not null default 0 check (price >= 0),
  commission_rate numeric(5,4) check (commission_rate between 0 and 1), -- vazio = regra geral
  duration_minutes int not null default 0 check (duration_minutes >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (service_id, organization_id) references public.services(id, organization_id)
);

-- ---------- Comanda (Diário A–P) ----------
create table public.mgmt_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  appointment_id uuid references public.appointments(id),
  client_id uuid not null,
  professional_id uuid not null,
  attended_on date not null,              -- Diário A (data do atendimento)
  attended_time time,
  payment_method text not null check (payment_method in ('Pix','Dinheiro','Cartão de débito','Cartão de crédito','Fiado','Pacote','Parceria','Presente')),
  paid_amount numeric(10,2) not null default 0 check (paid_amount >= 0), -- Diário K (0 no fiado)
  received_on date,                       -- Diário L (vazio no fiado)
  package_id uuid,
  status text not null default 'finalizada' check (status in ('finalizada','cancelada')),
  cancel_reason text,
  cancelled_at timestamptz,
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1,
  unique (id, organization_id),
  foreign key (client_id, organization_id) references public.clients(id, organization_id),
  foreign key (professional_id, organization_id) references public.professionals(id, organization_id),
  check ((payment_method = 'Fiado') = (received_on is null)),
  check (status <> 'cancelada' or cancel_reason is not null)
);
create unique index mgmt_orders_one_per_appointment on public.mgmt_orders(appointment_id) where appointment_id is not null and status = 'finalizada';
create index on public.mgmt_orders(organization_id, attended_on);
create index on public.mgmt_orders(organization_id, received_on);

create table public.mgmt_order_items (
  id uuid primary key default gen_random_uuid(),   -- ID da linha no Diário (coluna Q)
  organization_id uuid not null,
  order_id uuid not null,
  item_id uuid not null,
  name text not null,
  kind text not null check (kind in ('Serviço','Produto','Gorjeta')),
  amount numeric(10,2) not null check (amount >= 0),
  commission_rate numeric(5,4) not null check (commission_rate between 0 and 1), -- taxa gravada (Diário P)
  position int not null default 0,
  foreign key (order_id, organization_id) references public.mgmt_orders(id, organization_id) on delete cascade,
  foreign key (item_id, organization_id) references public.mgmt_items(id, organization_id)
);
create index on public.mgmt_order_items(order_id);

-- ---------- Saldo do cliente ----------
create table public.mgmt_client_balance_moves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null,
  moved_on date not null,
  kind text not null check (kind in ('Entrada','Saída')),
  amount numeric(10,2) not null check (amount > 0),
  payment_method text check (payment_method in ('Pix','Dinheiro','Cartão de débito','Cartão de crédito')),
  reason text,
  status text not null default 'ativo' check (status in ('ativo','cancelado')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (client_id, organization_id) references public.clients(id, organization_id),
  check (kind = 'Saída' or payment_method is not null),
  check (kind = 'Entrada' or length(trim(coalesce(reason,''))) > 0)
);

-- ---------- Despesas ----------
create table public.mgmt_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  spent_on date not null,
  category text not null,
  kind text not null check (kind in ('Fixa','Variável')),
  description text not null check (length(trim(description)) > 0),
  amount numeric(10,2) not null check (amount > 0),
  payment_method text not null,
  status text not null default 'ativa' check (status in ('ativa','cancelada')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.mgmt_expenses(organization_id, spent_on);

-- ---------- Caixa ----------
create table public.mgmt_cash_days (
  organization_id uuid not null references public.organizations(id),
  day date not null,
  state text not null default 'Aberto' check (state in ('Aberto','Fechado')),
  closed_by uuid,
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  id uuid not null default gen_random_uuid() unique,
  primary key (organization_id, day)
);

-- ---------- Pacotes ----------
create table public.mgmt_packages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null,
  professional_id uuid not null,
  name text not null,
  hair_credits int not null default 0 check (hair_credits >= 0),
  beard_credits int not null default 0 check (beard_credits >= 0),
  sold_on date not null,
  amount numeric(10,2) not null check (amount >= 0),
  payment_method text not null,
  commission_rate numeric(5,4) check (commission_rate between 0 and 1),
  status text not null default 'Ativo' check (status in ('Ativo','Encerrado','Cancelado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (client_id, organization_id) references public.clients(id, organization_id),
  foreign key (professional_id, organization_id) references public.professionals(id, organization_id),
  check (hair_credits + beard_credits > 0)
);
create table public.mgmt_package_uses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  package_id uuid not null,
  order_id uuid references public.mgmt_orders(id),
  used_on date not null,
  credit text not null check (credit in ('cabelo','barba')),
  status text not null default 'ativo' check (status in ('ativo','cancelado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (package_id, organization_id) references public.mgmt_packages(id, organization_id)
);
alter table public.mgmt_orders add foreign key (package_id, organization_id) references public.mgmt_packages(id, organization_id);

-- ---------- Estoque ----------
create table public.mgmt_stock_products (
  item_id uuid primary key,
  organization_id uuid not null,
  initial_quantity int not null default 0,
  updated_at timestamptz not null default now(),
  foreign key (item_id, organization_id) references public.mgmt_items(id, organization_id)
);
create table public.mgmt_stock_moves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null,
  moved_on date not null,
  kind text not null check (kind in ('Entrada','Saída')),
  quantity int not null check (quantity > 0),
  reason text not null,
  order_id uuid references public.mgmt_orders(id),
  status text not null default 'ativo' check (status in ('ativo','cancelado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (item_id, organization_id) references public.mgmt_items(id, organization_id)
);

-- ---------- Metas ----------
create table public.mgmt_goals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  year int not null,
  month int not null check (month between 1 and 12),
  revenue_goal numeric(12,2) check (revenue_goal >= 0),
  profit_goal numeric(12,2),
  updated_at timestamptz not null default now(),
  unique (organization_id, year, month)
);

-- =====================================================================================
-- Regras no banco
-- =====================================================================================

-- Caixa fechado: nada muda em comandas, entradas de saldo e despesas daquele dia.
create or replace function private.mgmt_cash_is_closed(p_org uuid, p_day date)
returns boolean language sql stable security definer set search_path = ''
as $$ select p_day is not null and exists (select 1 from public.mgmt_cash_days c where c.organization_id = p_org and c.day = p_day and c.state = 'Fechado') $$;
revoke execute on function private.mgmt_cash_is_closed(uuid, date) from public, anon, authenticated;

create or replace function private.mgmt_guard_cash()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare d_old date; d_new date;
begin
  if tg_table_name = 'mgmt_orders' then
    d_new := coalesce(new.received_on, new.attended_on);
    if tg_op = 'UPDATE' then d_old := coalesce(old.received_on, old.attended_on); end if;
  elsif tg_table_name = 'mgmt_expenses' then
    d_new := new.spent_on; if tg_op = 'UPDATE' then d_old := old.spent_on; end if;
  elsif tg_table_name = 'mgmt_client_balance_moves' then
    d_new := case when new.kind = 'Entrada' then new.moved_on end;
    if tg_op = 'UPDATE' and old.kind = 'Entrada' then d_old := old.moved_on; end if;
  end if;
  if private.mgmt_cash_is_closed(new.organization_id, d_new) or private.mgmt_cash_is_closed(new.organization_id, d_old) then
    raise exception 'Caixa fechado. Reabra o dia antes de alterar.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger mgmt_orders_guard_cash before insert or update on public.mgmt_orders for each row execute function private.mgmt_guard_cash();
create trigger mgmt_expenses_guard_cash before insert or update on public.mgmt_expenses for each row execute function private.mgmt_guard_cash();
create trigger mgmt_balance_guard_cash before insert or update on public.mgmt_client_balance_moves for each row execute function private.mgmt_guard_cash();

-- Nada é apagado: cancelamento é um status. DELETE fica bloqueado para todos os papéis do app.
-- (sem policy de delete + revoke abaixo)

-- =====================================================================================
-- Auditoria e fila do Google Sheets
-- =====================================================================================
create table private.mgmt_audit (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  entity text not null,
  record_id uuid not null,
  action text not null,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now(),
  before jsonb,
  after jsonb
);
create index on private.mgmt_audit(organization_id, entity, record_id);

-- Uma linha por (entidade, registro) ainda não sincronizado: reprocessar não duplica.
create table private.sheets_outbox (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  entity text not null,
  record_id uuid not null,
  status text not null default 'pendente' check (status in ('pendente','processando','sincronizado','erro')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  enqueued_at timestamptz not null default now(),
  synced_at timestamptz
);
create unique index sheets_outbox_open on private.sheets_outbox(entity, record_id) where status in ('pendente','processando','erro');
create index on private.sheets_outbox(status, next_attempt_at);

-- Conexão Google de cada barbearia. O refresh token fica no Vault; aqui só o id do segredo.
create table private.sheets_connections (
  organization_id uuid primary key references public.organizations(id),
  spreadsheet_id text,
  google_email text,
  refresh_token_secret_id uuid,
  status text not null default 'desconectado' check (status in ('desconectado','conectado','erro')),
  connected_by uuid,
  connected_at timestamptz,
  last_error text
);

create or replace function private.mgmt_track()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare r jsonb := to_jsonb(new); rid uuid; org uuid;
begin
  rid := coalesce((r->>'id')::uuid, (r->>'item_id')::uuid, (r->>'professional_id')::uuid);
  org := (r->>'organization_id')::uuid;
  insert into private.mgmt_audit(organization_id, entity, record_id, action, before, after)
  values (org, tg_table_name, rid, lower(tg_op), case when tg_op = 'UPDATE' then to_jsonb(old) end, r);
  if exists (select 1 from private.sheets_connections c where c.organization_id = org and c.status = 'conectado') then
    insert into private.sheets_outbox(organization_id, entity, record_id)
    values (org, tg_table_name, rid)
    on conflict (entity, record_id) where status in ('pendente','processando','erro')
    do update set status = 'pendente', next_attempt_at = now(), attempts = 0, last_error = null;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['mgmt_settings','mgmt_professional_rates','mgmt_items','mgmt_orders','mgmt_client_balance_moves','mgmt_expenses','mgmt_cash_days','mgmt_packages','mgmt_package_uses','mgmt_stock_products','mgmt_stock_moves','mgmt_goals'] loop
    if t <> 'mgmt_settings' then
      execute format('create trigger %I after insert or update on public.%I for each row execute function private.mgmt_track()', t || '_track', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke delete, truncate on public.%I from anon, authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
-- itens da comanda entram na fila pela comanda (a planilha regrava as linhas da comanda inteira)
create or replace function private.mgmt_touch_order()
returns trigger language plpgsql security definer set search_path = ''
as $$ begin update public.mgmt_orders set updated_at = now(), version = version + 1 where id = coalesce(new.order_id, old.order_id); return null; end $$;
create trigger mgmt_order_items_touch after insert or update or delete on public.mgmt_order_items for each row execute function private.mgmt_touch_order();
alter table public.mgmt_order_items enable row level security;
revoke all on public.mgmt_order_items from anon;

-- =====================================================================================
-- Permissões (RLS)
-- Dono/admin: tudo da própria barbearia. Barbeiro: lê catálogo e clientes; lê e lança
-- comandas só dele; não vê despesas, caixa, metas nem dados de outros barbeiros.
-- Nenhuma barbearia enxerga dados de outra.
-- =====================================================================================
create or replace function private.my_professional_id(p_org uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select p.id from public.professionals p where p.organization_id = p_org and p.user_id = auth.uid() and p.active limit 1 $$;
revoke execute on function private.my_professional_id(uuid) from public, anon, authenticated;
grant execute on function private.my_professional_id(uuid) to authenticated;

create policy mgmt_settings_read on public.mgmt_settings for select to authenticated using (private.is_org_member(organization_id));
create policy mgmt_settings_write on public.mgmt_settings for all to authenticated using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));
create policy mgmt_rates_read on public.mgmt_professional_rates for select to authenticated using (private.is_org_manager(organization_id) or professional_id = private.my_professional_id(organization_id));
create policy mgmt_rates_write on public.mgmt_professional_rates for all to authenticated using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));
create policy mgmt_items_read on public.mgmt_items for select to authenticated using (private.is_org_member(organization_id));
create policy mgmt_items_write on public.mgmt_items for all to authenticated using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));

create policy mgmt_orders_read on public.mgmt_orders for select to authenticated
  using (private.is_org_manager(organization_id) or professional_id = private.my_professional_id(organization_id));
create policy mgmt_orders_insert on public.mgmt_orders for insert to authenticated
  with check (private.is_org_manager(organization_id) or professional_id = private.my_professional_id(organization_id));
create policy mgmt_orders_update on public.mgmt_orders for update to authenticated
  using (private.is_org_manager(organization_id) or professional_id = private.my_professional_id(organization_id))
  with check (private.is_org_manager(organization_id) or professional_id = private.my_professional_id(organization_id));
create policy mgmt_order_items_rw on public.mgmt_order_items for all to authenticated
  using (exists (select 1 from public.mgmt_orders o where o.id = order_id and (private.is_org_manager(o.organization_id) or o.professional_id = private.my_professional_id(o.organization_id))))
  with check (exists (select 1 from public.mgmt_orders o where o.id = order_id and o.organization_id = organization_id and (private.is_org_manager(o.organization_id) or o.professional_id = private.my_professional_id(o.organization_id))));

do $$
declare t text;
begin
  foreach t in array array['mgmt_client_balance_moves','mgmt_expenses','mgmt_cash_days','mgmt_packages','mgmt_package_uses','mgmt_stock_products','mgmt_stock_moves','mgmt_goals'] loop
    execute format('create policy %I on public.%I for all to authenticated using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id))', t || '_manager', t);
  end loop;
end $$;

-- Status de sincronização para a tela (Sincronizado, Pendente ou Erro), só da própria barbearia.
create or replace function public.mgmt_sync_status_v1(p_organization_id uuid)
returns table(entity text, record_id uuid, status text, attempts int, last_error text, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select distinct on (o.entity, o.record_id) o.entity, o.record_id, o.status, o.attempts, o.last_error, coalesce(o.synced_at, o.enqueued_at)
  from private.sheets_outbox o
  where o.organization_id = p_organization_id and private.is_org_manager(p_organization_id)
  order by o.entity, o.record_id, o.id desc
$$;
revoke execute on function public.mgmt_sync_status_v1(uuid) from public, anon;
grant execute on function public.mgmt_sync_status_v1(uuid) to authenticated;

-- Só a função de servidor (service role) pega lotes da fila, sem duas execuções pegarem o mesmo item.
create or replace function private.sheets_claim_batch(p_limit int default 50)
returns setof private.sheets_outbox language sql security definer set search_path = ''
as $$
  update private.sheets_outbox o set status = 'processando', attempts = o.attempts + 1
  where o.id in (
    select id from private.sheets_outbox
    where status in ('pendente','erro') and next_attempt_at <= now()
    order by id limit p_limit for update skip locked)
  returning o.*
$$;
create or replace function private.sheets_finish(p_id bigint, p_ok boolean, p_error text default null)
returns void language sql security definer set search_path = ''
as $$
  update private.sheets_outbox set
    status = case when p_ok then 'sincronizado' else 'erro' end,
    synced_at = case when p_ok then now() end,
    last_error = p_error,
    -- espera crescente: 1, 2, 4… até 60 minutos
    next_attempt_at = case when p_ok then next_attempt_at else now() + least(interval '60 minutes', interval '1 minute' * power(2, greatest(attempts - 1, 0))) end
  where id = p_id
$$;
revoke execute on function private.sheets_claim_batch(int) from public, anon, authenticated;
revoke execute on function private.sheets_finish(bigint, boolean, text) from public, anon, authenticated;

-- Agendamento a cada minuto (depois de habilitar pg_cron e pg_net e guardar a URL e a chave no Vault):
-- select cron.schedule('sheets-sync', '* * * * *', $$
--   select net.http_post(
--     url := (select decrypted_secret from vault.decrypted_secrets where name = 'sheets_sync_url'),
--     headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sheets_sync_key'))
--   ) $$);

-- =====================================================================================
-- RPCs usadas só pelas Edge Functions (service_role). Nenhuma fica acessível ao app.
-- =====================================================================================
alter table private.sheets_connections add column if not exists last_full_refresh_at timestamptz;

create or replace function public.sheets_save_connection_v1(p_org uuid, p_user uuid, p_email text, p_refresh_token text, p_spreadsheet_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_secret uuid; v_old uuid;
begin
  select refresh_token_secret_id into v_old from private.sheets_connections where organization_id = p_org;
  if v_old is not null then
    perform vault.update_secret(v_old, p_refresh_token);
    v_secret := v_old;
  else
    v_secret := vault.create_secret(p_refresh_token, 'google_refresh_' || p_org::text, 'Token Google da planilha de gestão');
  end if;
  insert into private.sheets_connections(organization_id, spreadsheet_id, google_email, refresh_token_secret_id, status, connected_by, connected_at, last_error)
  values (p_org, p_spreadsheet_id, p_email, v_secret, 'conectado', p_user, now(), null)
  on conflict (organization_id) do update set spreadsheet_id = coalesce(excluded.spreadsheet_id, private.sheets_connections.spreadsheet_id),
    google_email = excluded.google_email, refresh_token_secret_id = v_secret, status = 'conectado', connected_by = p_user, connected_at = now(), last_error = null;
end $$;

create or replace function public.sheets_get_connection_v1(p_org uuid)
returns table(spreadsheet_id text, refresh_token text, status text, last_full_refresh_at timestamptz)
language sql security definer set search_path = ''
as $$
  select c.spreadsheet_id, s.decrypted_secret, c.status, c.last_full_refresh_at
  from private.sheets_connections c left join vault.decrypted_secrets s on s.id = c.refresh_token_secret_id
  where c.organization_id = p_org
$$;

create or replace function public.sheets_set_connection_state_v1(p_org uuid, p_status text, p_error text default null, p_full_refresh boolean default false)
returns void language sql security definer set search_path = ''
as $$ update private.sheets_connections set status = p_status, last_error = p_error,
  last_full_refresh_at = case when p_full_refresh then now() else last_full_refresh_at end where organization_id = p_org $$;

create or replace function public.sheets_claim_batch_v1(p_limit int default 50)
returns setof private.sheets_outbox language sql security definer set search_path = ''
as $$ select * from private.sheets_claim_batch(p_limit) $$;

create or replace function public.sheets_finish_v1(p_id bigint, p_ok boolean, p_error text default null)
returns void language sql security definer set search_path = ''
as $$ select private.sheets_finish(p_id, p_ok, p_error) $$;

-- Primeira carga: põe na fila tudo o que a barbearia já tem.
create or replace function public.sheets_enqueue_all_v1(p_org uuid)
returns int language plpgsql security definer set search_path = ''
as $$
declare t text; n int := 0; c int;
begin
  foreach t in array array['mgmt_orders','mgmt_client_balance_moves','mgmt_expenses','mgmt_cash_days','mgmt_packages','mgmt_goals'] loop
    execute format($q$insert into private.sheets_outbox(organization_id, entity, record_id)
      select organization_id, %L, id from public.%I where organization_id = $1
      on conflict (entity, record_id) where status in ('pendente','processando','erro') do nothing$q$, t, t) using p_org;
    get diagnostics c = row_count; n := n + c;
  end loop;
  insert into private.sheets_outbox(organization_id, entity, record_id) values (p_org, 'mgmt_items', p_org)
  on conflict (entity, record_id) where status in ('pendente','processando','erro') do nothing;
  return n;
end $$;

do $$
declare f text;
begin
  foreach f in array array['sheets_save_connection_v1(uuid,uuid,text,text,text)','sheets_get_connection_v1(uuid)','sheets_set_connection_state_v1(uuid,text,text,boolean)','sheets_claim_batch_v1(int)','sheets_finish_v1(bigint,boolean,text)','sheets_enqueue_all_v1(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Status da conexão para a tela de Config (sem o token).
create or replace function public.sheets_connection_status_v1(p_org uuid)
returns table(status text, spreadsheet_id text, google_email text, connected_at timestamptz, last_error text, pendentes bigint, erros bigint)
language sql stable security definer set search_path = ''
as $$
  select c.status, c.spreadsheet_id, c.google_email, c.connected_at, c.last_error,
    (select count(*) from private.sheets_outbox o where o.organization_id = p_org and o.status in ('pendente','processando')),
    (select count(*) from private.sheets_outbox o where o.organization_id = p_org and o.status = 'erro')
  from private.sheets_connections c where c.organization_id = p_org and private.is_org_manager(p_org)
$$;
revoke execute on function public.sheets_connection_status_v1(uuid) from public, anon;
grant execute on function public.sheets_connection_status_v1(uuid) to authenticated;
