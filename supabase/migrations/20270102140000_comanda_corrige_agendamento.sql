-- Editar a comanda corrige o agendamento: cliente, profissional, dia e horário e cidade (ajuste de preço).
-- Por ser o registro do que aconteceu, aceita horário passado, ocupado, bloqueado ou fora do expediente, e comanda já finalizada.
-- Só o dono ou gestor. As outras telas continuam com as regras de sempre (guard_appointment_management não muda).
-- Não altera nenhum dado existente. Desfazer: 20270102140000_comanda_corrige_agendamento.down.sql
create or replace function public.update_appointment_from_comanda_v1(p_appointment_ids uuid[], p_client_id uuid default null,
  p_professional_id uuid default null, p_starts_at timestamptz default null, p_set_area boolean default false, p_area_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_main public.appointments%rowtype; v_a public.appointments%rowtype; v_cli public.clients%rowtype; v_area public.organization_service_areas%rowtype;
  v_id uuid; v_price numeric; v_amount numeric; v_adj jsonb; v_address text; v_shift interval := '0';
begin
  if coalesce(array_length(p_appointment_ids, 1), 0) not between 1 and 10 then raise exception 'Agendamento não informado.'; end if;
  select * into v_main from public.appointments where id = p_appointment_ids[1] for update;
  if v_main.id is null or not private.can_manage_org(v_main.organization_id) then
    raise exception 'Somente o proprietário ou administrador pode corrigir este agendamento.' using errcode = '42501';
  end if;
  if v_main.visit_id is not null then raise exception 'Este atendimento é do app do Salon.' using errcode = '42501'; end if;
  if v_main.status in ('cancelled', 'rejected') then raise exception 'Este agendamento foi cancelado.' using errcode = '22023'; end if;

  v_address := v_main.address;
  if p_client_id is distinct from v_main.client_id and p_client_id is not null then
    select * into v_cli from public.clients where id = p_client_id and organization_id = v_main.organization_id;
    if v_cli.id is null then raise exception 'Cliente não encontrado nesta barbearia.'; end if;
    -- a domicílio, o endereço é o do cliente (igual ao agendamento manual)
    if (select organization_type from public.organizations where id = v_main.organization_id) = 'solo' then
      v_address := coalesce(nullif(concat_ws(', ', v_cli.address, v_cli.number, v_cli.neighborhood, v_cli.city), ''), 'Endereço a combinar');
    end if;
  end if;
  if p_professional_id is not null and p_professional_id <> v_main.professional_id
     and not exists (select 1 from public.professionals where id = p_professional_id and organization_id = v_main.organization_id) then
    raise exception 'Profissional não encontrado nesta barbearia.';
  end if;
  if p_starts_at is not null then v_shift := p_starts_at - v_main.starts_at; end if;
  if p_set_area and p_area_id is not null then
    select * into v_area from public.organization_service_areas where id = p_area_id and organization_id = v_main.organization_id;
    if v_area.id is null then raise exception 'Região não encontrada. Atualize a tela e escolha de novo.'; end if;
    select price into v_price from public.services where id = v_main.service_id;
    v_amount := private.area_amount(v_area.adjustment_type, v_area.adjustment_value, v_price);
    if v_area.adjustment_type is not null and v_amount <> 0 then
      v_adj := jsonb_build_object('area_id', v_area.id, 'name', concat_ws(', ', v_area.region, v_area.city), 'type', v_area.adjustment_type,
        'value', v_area.adjustment_value, 'amount', v_amount, 'price', v_price + v_amount, 'service_id', v_main.service_id);
    end if;
  end if;

  foreach v_id in array p_appointment_ids loop
    select * into v_a from public.appointments where id = v_id for update;
    if v_a.id is null or v_a.organization_id <> v_main.organization_id or v_a.visit_id is not null
       or v_a.client_id is distinct from v_main.client_id or v_a.professional_id <> v_main.professional_id then
      raise exception 'Os horários não são do mesmo atendimento.' using errcode = '42501';
    end if;
    if v_a.status in ('cancelled', 'rejected') then continue; end if;
    perform set_config('bls.comanda_na_agenda', v_id::text, true);
    update public.appointments set client_id = coalesce(p_client_id, client_id), professional_id = coalesce(p_professional_id, professional_id),
      starts_at = starts_at + v_shift, address = v_address,
      area_adjustment = case when not p_set_area then area_adjustment when v_id = v_main.id then v_adj end
     where id = v_id;
    -- o aviso de confirmação era para o cliente anterior
    if v_cli.id is not null then delete from public.client_booking_notices where appointment_id = v_id; end if;
  end loop;
  perform set_config('bls.comanda_na_agenda', '', true);
end $$;
revoke execute on function public.update_appointment_from_comanda_v1(uuid[], uuid, uuid, timestamptz, boolean, uuid) from public, anon;
grant execute on function public.update_appointment_from_comanda_v1(uuid[], uuid, uuid, timestamptz, boolean, uuid) to authenticated;
