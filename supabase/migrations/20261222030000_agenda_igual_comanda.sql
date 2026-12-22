-- A agenda mostra o que está na comanda: serviços, produtos, valores e duração.
-- appointments.items guarda a lista da comanda (nulo = vale o serviço agendado, como antes).
-- Só a função abaixo grava essa lista; nada é apagado. Desfazer: 20261222030000_agenda_igual_comanda.down.sql
alter table public.appointments add column if not exists items jsonb;
comment on column public.appointments.items is 'Itens da comanda [{service_id, name, type, price}]. Nulo: vale service_id. []: linha juntada em outra do mesmo atendimento.';

-- O guard dos agendamentos continua barrando mudanças diretas; deixa passar só o que vem da função (que confere a permissão).
do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_begin text := $x$BEGIN
  v_is_manager := $x$;
  v_notes text := $x$     OR NEW.notes IS DISTINCT FROM OLD.notes
$x$;
begin
  if position('bls.comanda_na_agenda' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_begin, ''))) <> length(v_begin) then raise exception 'Início do guard não encontrado'; end if;
  if (length(v_def) - length(replace(v_def, v_notes, ''))) <> length(v_notes) then raise exception 'Trecho das observações não encontrado'; end if;
  v_def := replace(v_def, v_begin, $x$BEGIN
  IF current_setting('bls.comanda_na_agenda', true) = OLD.id::text THEN
    RETURN NEW;
  END IF;
  v_is_manager := $x$);
  v_def := replace(v_def, v_notes, v_notes || $x$     OR NEW.items IS DISTINCT FROM OLD.items
$x$);
  execute v_def;
end $$;

/* Leva a comanda para o agendamento. p_appointment_ids: as linhas do mesmo atendimento, a principal primeiro;
   a principal fica com todos os itens e a duração, e as outras (um serviço por linha) são juntadas nela.
   A duração pode passar por cima do próximo horário: é o que está sendo feito na cadeira, como no encaixe. */
create or replace function public.sync_appointment_items_v1(p_appointment_ids uuid[], p_items jsonb, p_duration_minutes integer default null)
returns void language plpgsql security definer set search_path = ''
as $function$
declare
  v_a public.appointments%rowtype; v_main public.appointments%rowtype; v_id uuid; v_item jsonb; v_items jsonb := '[]'; v_sid uuid; v_first uuid; v_price numeric;
begin
  if coalesce(array_length(p_appointment_ids, 1), 0) not between 1 and 10 then raise exception 'Agendamento não informado.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'Confira os itens da comanda.'; end if;
  if p_duration_minutes is not null and p_duration_minutes not between 1 and 1440 then raise exception 'Confira a duração.'; end if;

  select * into v_main from public.appointments where id = p_appointment_ids[1] for update;
  if v_main.id is null or not (private.can_manage_org(v_main.organization_id) or private.barber_can_manage(v_main.organization_id, v_main.professional_id)) then
    raise exception 'Sem permissão para mudar este agendamento.' using errcode = '42501';
  end if;
  if v_main.visit_id is not null then raise exception 'Este atendimento é do app do Salon.' using errcode = '42501'; end if;
  if v_main.status in ('cancelled', 'rejected') then raise exception 'Este agendamento foi cancelado.' using errcode = '22023'; end if;
  if v_main.status = 'completed' and not (private.can_manage_org(v_main.organization_id) or private.member_can(v_main.organization_id, 'close_comandas')) then
    raise exception 'O proprietário não liberou para você finalizar comandas pelo app.' using errcode = '42501';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_sid := nullif(v_item ->> 'service_id', '')::uuid;
    v_price := (v_item ->> 'price')::numeric;
    if v_price is null or not (v_price >= 0 and v_price <= 1000000) or coalesce(trim(v_item ->> 'name'), '') = '' then raise exception 'Confira os itens da comanda.'; end if;
    if v_sid is not null then
      if not exists (select 1 from public.services s where s.id = v_sid and s.organization_id = v_main.organization_id) then raise exception 'Serviço não encontrado nesta barbearia.'; end if;
      v_first := coalesce(v_first, v_sid);
    end if;
    v_items := v_items || jsonb_build_object('service_id', v_sid, 'name', left(trim(v_item ->> 'name'), 120), 'type', left(coalesce(v_item ->> 'type', 'Serviço'), 20), 'price', round(v_price, 2));
  end loop;

  perform set_config('bls.comanda_na_agenda', v_main.id::text, true);
  update public.appointments set items = v_items, service_id = coalesce(v_first, service_id),
    duration_minutes = case when v_first is null then duration_minutes else coalesce(p_duration_minutes, duration_minutes) end
   where id = v_main.id;

  foreach v_id in array p_appointment_ids[2:] loop
    select * into v_a from public.appointments where id = v_id for update;
    if v_a.id is null or v_a.id = v_main.id then continue; end if;
    if v_a.organization_id <> v_main.organization_id or v_a.professional_id <> v_main.professional_id
       or v_a.client_id is distinct from v_main.client_id or v_a.visit_id is not null then
      raise exception 'Os horários não são do mesmo atendimento.' using errcode = '42501';
    end if;
    if v_a.status in ('cancelled', 'rejected') then continue; end if;
    perform set_config('bls.comanda_na_agenda', v_a.id::text, true);
    update public.appointments set items = '[]', status = 'cancelled' where id = v_a.id;
  end loop;
  perform set_config('bls.comanda_na_agenda', '', true);
end $function$;
revoke execute on function public.sync_appointment_items_v1(uuid[], jsonb, integer) from public, anon;
grant execute on function public.sync_appointment_items_v1(uuid[], jsonb, integer) to authenticated;

-- O histórico do cliente mostra os mesmos serviços e não repete as linhas que foram juntadas.
do $$
declare
  v_def text := pg_get_functiondef('public.get_my_booking_history_v1(integer,integer)'::regprocedure);
  v_name text := $x$    s.name,
$x$;
  v_where text := $x$  WHERE c.auth_user_id = v_user_id
$x$;
begin
  if position('a.items' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_name, ''))) <> length(v_name) or (length(v_def) - length(replace(v_def, v_where, ''))) <> length(v_where) then raise exception 'Trecho do histórico não encontrado'; end if;
  v_def := replace(v_def, v_name, $x$    coalesce((SELECT string_agg(i.v ->> 'name', ', ' ORDER BY i.n) FROM jsonb_array_elements(a.items) WITH ORDINALITY i(v, n) WHERE i.v ->> 'type' = 'Serviço'), s.name),
$x$);
  v_def := replace(v_def, v_where, v_where || $x$    AND a.items IS DISTINCT FROM '[]'::jsonb
$x$);
  execute v_def;
end $$;
