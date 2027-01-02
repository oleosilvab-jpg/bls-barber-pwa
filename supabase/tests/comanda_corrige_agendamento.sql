-- Comanda corrige o agendamento. Dados fictícios e tudo desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada.
do $$ declare r text := ''; ok boolean; j jsonb; a public.appointments; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_dono uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_pro uuid; v_c1 uuid; v_c2 uuid; v_corte uuid; v_1 uuid; v_2 uuid; v_pct uuid; v_ini timestamptz := (current_date - 2 + time '03:10') at time zone 'America/Sao_Paulo'; begin
  select id into v_pro from public.professionals where organization_id = v_org and active order by created_at limit 1;
  insert into public.services(organization_id, name, price, duration_minutes) values (v_org, 'Corte C', 100, 30) returning id into v_corte;
  insert into public.clients(organization_id, name, phone) values (v_org, 'Cliente C1', '47911114441') returning id into v_c1;
  insert into public.clients(organization_id, name, phone, city) values (v_org, 'Cliente C2', '47911114442', 'Cidade C') returning id into v_c2;
  insert into public.organization_service_areas(organization_id, city, adjustment_type, adjustment_value) values (v_org, 'Cidade C', 'percent', -40) returning id into v_pct;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role','authenticated')::text, true); execute 'set local role authenticated';
  j := public.create_manual_appointment_v2(v_org, v_pro, v_c1, now() + interval '40 days', array[v_corte, v_corte], null, true); v_1 := (j->'ids'->>0)::uuid; v_2 := (j->'ids'->>1)::uuid;
  update public.appointments set status = 'completed' where id = v_1;
  perform public.update_appointment_from_comanda_v1(array[v_1, v_2], v_c2, null, v_ini, true, v_pct);
  select * into a from public.appointments where id = v_1;
  r := r || ' | finalizada aceita cliente, horário passado e cidade: ' || (a.client_id = v_c2 and a.starts_at = v_ini and a.status = 'completed' and a.address like '%Cidade C%' and (a.area_adjustment->>'price')::numeric = 60);
  select * into a from public.appointments where id = v_2;
  r := r || ' | a outra linha do atendimento acompanha: ' || (a.client_id = v_c2 and a.starts_at = v_ini + interval '30 minutes');
  perform public.update_appointment_from_comanda_v1(array[v_1], p_set_area => true);
  select * into a from public.appointments where id = v_1;
  r := r || ' | volta ao preço normal sem mexer no resto: ' || (a.area_adjustment is null and a.client_id = v_c2 and a.starts_at = v_ini);
  begin perform public.update_appointment_from_comanda_v1(array[v_1], gen_random_uuid()); ok := false; exception when others then ok := sqlerrm like 'Cliente não%'; end;
  r := r || ' | cliente de fora recusado: ' || ok;
  begin update public.appointments set client_id = v_c1 where id = v_1; ok := false; exception when others then ok := true; end;
  r := r || ' | a trava da agenda continua: ' || ok;
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role','authenticated')::text, true);
  begin perform public.update_appointment_from_comanda_v1(array[v_1], v_c1); ok := false; exception when others then ok := sqlerrm like 'Somente%'; end;
  r := r || ' | outra pessoa recusada: ' || ok;
  raise exception 'RESULTADO%', r;
end $$;
