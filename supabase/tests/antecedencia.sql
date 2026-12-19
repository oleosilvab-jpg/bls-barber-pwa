-- Testes da antecedência do agendamento online e da agenda livre do profissional (tudo é desfeito).
do $$
declare
  v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_pro uuid; v_svc uuid; v_client uuid; r text[] := '{}'; ok boolean; j jsonb;
begin
  select id into v_pro from public.professionals where organization_id = v_org and active limit 1;
  select id into v_svc from public.services where organization_id = v_org and active limit 1;
  insert into public.app_settings (organization_id, min_booking_notice_minutes) select v_org, 120
    where not exists (select 1 from public.app_settings where organization_id = v_org);
  update public.app_settings set min_booking_notice_minutes = 120 where organization_id = v_org;

  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_client := (public.create_client_v1(v_org, 'Cliente Antecedência', '11955554444')->>'id')::uuid;
  j := public.create_manual_appointment_v1(v_org, v_pro, v_client, now() - interval '3 hours', array[v_svc]);
  r := r || text ('profissional lança horário passado: ' || (jsonb_array_length(j->'ids') = 1));
  j := public.create_manual_appointment_v1(v_org, v_pro, v_client, now() + interval '20 minutes', array[v_svc]);
  r := r || text ('profissional agenda dentro da antecedência: ' || (jsonb_array_length(j->'ids') = 1));
  execute 'reset role';
  r := r || text ('antecedência pública = 120: ' || (public.get_booking_notice_v1((select slug from public.organizations where id = v_org)) = 120));

  -- Cliente (conta comum): gatilho na inserção
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  begin
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
    values (v_org, v_pro, v_client, v_svc, now() + interval '60 minutes', 30, 'pending', 'x');
    ok := false; exception when others then ok := sqlerrm like '%antecedência%'; end;
  r := r || text ('cliente dentro da antecedência recusado: ' || ok);
  begin
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
    values (v_org, v_pro, v_client, v_svc, now() - interval '1 hour', 30, 'pending', 'x');
    ok := false; exception when others then ok := sqlerrm like '%futuro%'; end;
  r := r || text ('cliente no passado recusado: ' || ok);
  insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
  values (v_org, v_pro, v_client, v_svc, now() + interval '3 days', 30, 'pending', 'x');
  r := r || text ('cliente fora da antecedência aceito: true');
  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end $$;
