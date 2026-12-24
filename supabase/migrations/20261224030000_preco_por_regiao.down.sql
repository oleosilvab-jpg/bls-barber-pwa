-- Desfaz o preço por região. Os valores já gravados nos agendamentos (items) continuam; some só a anotação da região.
do $$
declare
  v_def text := pg_get_functiondef('public.submit_authenticated_booking_request_v2(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,uuid,text)'::regprocedure);
begin
  execute replace(v_def, '  PERFORM private.apply_area_adjustment(array[v_result_appointment_id], private.match_service_area(v_org_id, p_neighborhood, p_city));

', '');
end $$;
drop function if exists public.create_manual_appointment_v3(uuid, uuid, uuid, timestamptz, uuid[], uuid, text, boolean);
drop function if exists public.get_area_price_v1(text, uuid, text, text);
drop function if exists private.apply_area_adjustment(uuid[], uuid);
drop function if exists private.area_amount(text, numeric, numeric);
drop function if exists private.org_adjusts_by_area(uuid);
drop function if exists private.match_service_area(uuid, text, text);
drop function if exists private.norm_place(text);
alter table public.appointments drop column if exists area_adjustment;
alter table public.organization_service_areas drop constraint if exists organization_service_areas_adjustment_check;
alter table public.organization_service_areas drop column if exists adjustment_type, drop column if exists adjustment_value;
