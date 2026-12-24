-- Preço por região no BLS Barber Exclusive: o serviço tem um preço só e cada região pode ter um ajuste
-- (desconto ou acréscimo, em R$ ou em %). O valor final fica gravado no agendamento, em items, e segue para a comanda.
-- Só acrescenta colunas e funções; sem ajuste cadastrado, nada muda. Desfazer: 20261224030000_preco_por_regiao.down.sql
alter table public.organization_service_areas
  add column if not exists adjustment_type text,
  add column if not exists adjustment_value numeric(10, 2) not null default 0;
alter table public.organization_service_areas drop constraint if exists organization_service_areas_adjustment_check;
alter table public.organization_service_areas add constraint organization_service_areas_adjustment_check check (
  (adjustment_type is null and adjustment_value = 0)
  or (adjustment_type = 'fixed' and adjustment_value <> 0 and adjustment_value between -10000 and 10000)
  or (adjustment_type = 'percent' and adjustment_value <> 0 and adjustment_value between -100 and 500));
comment on column public.organization_service_areas.adjustment_value is 'Negativo = desconto, positivo = acréscimo. fixed: R$ uma vez por atendimento; percent: % sobre os serviços.';

alter table public.appointments add column if not exists area_adjustment jsonb;
comment on column public.appointments.area_adjustment is 'Ajuste da região quando foi agendado: {area_id, name, type, value, amount, price, service_id}. {outside: true}: cliente de fora das regiões cadastradas.';

-- Compara cidade e bairro sem acento, sem maiúsculas e sem a sigla do estado ("Penha - SC" = "penha").
create or replace function private.norm_place(p text) returns text language sql immutable set search_path = ''
as $$
  select trim(regexp_replace(regexp_replace(
    translate(lower(trim(coalesce(p, ''))), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'),
    '\s*[/,(-]\s*[a-z]{2}\)?$', ''), '[^a-z0-9]+', ' ', 'g'));
$$;

/* Região do cliente: primeiro o bairro cadastrado, depois a cidade inteira. */
create or replace function private.match_service_area(p_org uuid, p_neighborhood text, p_city text)
returns uuid language sql stable security definer set search_path = ''
as $$
  select a.id from public.organization_service_areas a
   where a.organization_id = p_org and private.norm_place(a.city) = private.norm_place(p_city)
     and (a.region is null or private.norm_place(a.region) = private.norm_place(p_neighborhood))
   order by (a.region is null), a.created_at limit 1;
$$;

create or replace function private.org_adjusts_by_area(p_org uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.organizations o join public.organization_service_areas a on a.organization_id = o.id
                  where o.id = p_org and o.account_kind = 'exclusive' and a.adjustment_type is not null);
$$;

/* Valor do ajuste sobre um preço. O desconto nunca passa do próprio preço. */
create or replace function private.area_amount(p_type text, p_value numeric, p_price numeric)
returns numeric language sql immutable set search_path = ''
as $$
  select greatest(-p_price, case p_type when 'fixed' then p_value when 'percent' then round(p_price * p_value / 100, 2) else 0 end);
$$;

/* Grava o ajuste nas linhas de um atendimento recém-criado (uma por serviço).
   Em R$ conta uma vez só: o que não couber de desconto no primeiro serviço passa para o seguinte. */
create or replace function private.apply_area_adjustment(p_ids uuid[], p_area uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_area public.organization_service_areas%rowtype; v_id uuid; v_org uuid; v_svc public.services%rowtype; v_left numeric; v_amount numeric;
begin
  select organization_id into v_org from public.appointments where id = p_ids[1];
  if v_org is null or not private.org_adjusts_by_area(v_org) then return; end if;
  select * into v_area from public.organization_service_areas where id = p_area and organization_id = v_org;
  v_left := case when v_area.adjustment_type = 'fixed' then v_area.adjustment_value end;
  foreach v_id in array p_ids loop
    select s.* into v_svc from public.appointments a join public.services s on s.id = a.service_id where a.id = v_id and a.organization_id = v_org;
    if v_svc.id is null then continue; end if;
    perform set_config('bls.comanda_na_agenda', v_id::text, true);
    if v_area.id is null then
      update public.appointments set area_adjustment = '{"outside": true}' where id = v_id;
    elsif v_area.adjustment_type is not null then
      v_amount := private.area_amount(v_area.adjustment_type, coalesce(v_left, v_area.adjustment_value), v_svc.price);
      if v_left is not null then v_left := v_left - v_amount; end if;
      if v_amount <> 0 then
        update public.appointments set
          items = jsonb_build_array(jsonb_build_object('service_id', v_svc.id, 'name', left(v_svc.name, 120), 'type', 'Serviço', 'price', v_svc.price + v_amount)),
          area_adjustment = jsonb_build_object('area_id', v_area.id, 'name', concat_ws(', ', v_area.region, v_area.city),
            'type', v_area.adjustment_type, 'value', v_area.adjustment_value, 'amount', v_amount, 'price', v_svc.price + v_amount, 'service_id', v_svc.id)
         where id = v_id;
      end if;
    end if;
    perform set_config('bls.comanda_na_agenda', '', true);
  end loop;
end $$;

revoke execute on function private.norm_place(text), private.match_service_area(uuid, text, text), private.org_adjusts_by_area(uuid),
  private.area_amount(text, numeric, numeric), private.apply_area_adjustment(uuid[], uuid) from public, anon, authenticated;

/* O que o cliente vê antes de confirmar. Nulo: a conta não cobra por região. */
create or replace function public.get_area_price_v1(p_organization_slug text, p_service_id uuid, p_neighborhood text, p_city text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_org uuid; v_price numeric; v_area public.organization_service_areas%rowtype; v_amount numeric;
begin
  select id into v_org from public.organizations where slug = lower(trim(p_organization_slug)) and status = 'active';
  if v_org is null or not private.org_adjusts_by_area(v_org) then return null; end if;
  select price into v_price from public.services where id = p_service_id and organization_id = v_org and active;
  if v_price is null then return null; end if;
  select * into v_area from public.organization_service_areas where id = private.match_service_area(v_org, p_neighborhood, p_city);
  v_amount := coalesce(private.area_amount(v_area.adjustment_type, v_area.adjustment_value, v_price), 0);
  return jsonb_build_object('outside', v_area.id is null, 'area', nullif(concat_ws(', ', v_area.region, v_area.city), ''),
    'base', v_price, 'amount', v_amount, 'total', v_price + v_amount);
end $$;
revoke execute on function public.get_area_price_v1(text, uuid, text, text) from public, anon;
grant execute on function public.get_area_price_v1(text, uuid, text, text) to authenticated;

/* Agenda do profissional: igual à v2, com a região escolhida por ele. A v2 confere a permissão. */
create or replace function public.create_manual_appointment_v3(p_organization_id uuid, p_professional_id uuid, p_client_id uuid,
  p_starts_at timestamptz, p_service_ids uuid[], p_area_id uuid, p_notes text default null, p_fit_in boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_j jsonb;
begin
  v_j := public.create_manual_appointment_v2(p_organization_id, p_professional_id, p_client_id, p_starts_at, p_service_ids, p_notes, p_fit_in);
  if p_area_id is not null then
    if not exists (select 1 from public.organization_service_areas where id = p_area_id and organization_id = p_organization_id) then
      raise exception 'Região não encontrada. Atualize a tela e escolha de novo.';
    end if;
    perform private.apply_area_adjustment(array(select jsonb_array_elements_text(v_j -> 'ids')::uuid), p_area_id);
  end if;
  return v_j;
end $$;
revoke execute on function public.create_manual_appointment_v3(uuid, uuid, uuid, timestamptz, uuid[], uuid, text, boolean) from public, anon;
grant execute on function public.create_manual_appointment_v3(uuid, uuid, uuid, timestamptz, uuid[], uuid, text, boolean) to authenticated;

-- Pedido do cliente pelo app: depois de criar o agendamento, grava o ajuste. O resto da função continua igual.
do $$
declare
  v_def text := pg_get_functiondef('public.submit_authenticated_booking_request_v2(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,uuid,text)'::regprocedure);
  v_ins text := '  INSERT INTO private.booking_idempotency (';
begin
  if position('apply_area_adjustment' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_ins, ''))) <> length(v_ins) then raise exception 'Trecho do pedido não encontrado'; end if;
  execute replace(v_def, v_ins, '  PERFORM private.apply_area_adjustment(array[v_result_appointment_id], private.match_service_area(v_org_id, p_neighborhood, p_city));

' || v_ins);
end $$;
