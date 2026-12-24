-- Volta a gravar só o cadastro. Os valores já atualizados nos horários continuam.
do $$
begin
  execute replace(pg_get_functiondef('public.update_client_v1(uuid,text,text,text,text,text,text,text,text)'::regprocedure),
$x$  return jsonb_build_object('id', v_client.id, 'repriced', private.reprice_client_appointments(v_client.id, v_client.organization_id,
    private.match_service_area(v_client.organization_id, v_client.neighborhood, v_client.city), private.match_service_area(v_client.organization_id, p_neighborhood, p_city)));
$x$, $x$  return jsonb_build_object('id', v_client.id);
$x$);
end $$;
drop function if exists private.reprice_client_appointments(uuid, uuid, uuid, uuid);
