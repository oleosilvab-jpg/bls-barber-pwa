-- Tudo é desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada.
do $$ declare r text := ''; ok boolean; j jsonb; a public.appointments; b public.appointments; v_msg text;
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3'; v_pro uuid := 'dc6c562d-0894-40a9-a0c0-bde1f248ab06'; v_cli uuid := 'd9ac2ac5-545d-4a4b-abd3-7f09e8af88e1';
  v_combo uuid := '6dd4d7b3-20a0-4e6c-b086-c92f1038776d'; v_corte uuid; v_sob uuid; v_dono uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_1 uuid; v_2 uuid; v_3 uuid; begin
  insert into public.services(organization_id, name, price, duration_minutes) values (v_org, 'Corte T', 100, 30) returning id into v_corte;
  insert into public.services(organization_id, name, price, duration_minutes) values (v_org, 'Sobrancelha T', 50, 15) returning id into v_sob;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role','authenticated')::text, true); execute 'set local role authenticated';
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2027-03-09T14:00:00-03:00', array[v_combo], null, false); v_1 := (j->'ids'->>0)::uuid;
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2027-03-09T16:00:00-03:00', array[v_corte, v_sob], null, false); v_2 := (j->'ids'->>0)::uuid; v_3 := (j->'ids'->>1)::uuid;

  perform public.sync_appointment_items_v1(array[v_1], jsonb_build_array(jsonb_build_object('service_id', v_corte, 'name', 'Corte T', 'type', 'Serviço', 'price', 100)), 30);
  select * into a from public.appointments where id = v_1;
  r := r || ' | trocou o serviço: ' || (a.service_id = v_corte and a.duration_minutes = 30 and a.items->0->>'name' = 'Corte T' and a.status = 'approved');

  update public.appointments set status = 'completed' where id = v_1;
  perform public.sync_appointment_items_v1(array[v_1], jsonb_build_array(jsonb_build_object('service_id', v_combo, 'name', 'Combo', 'type', 'Serviço', 'price', 200), jsonb_build_object('service_id', v_sob, 'name', 'Sobrancelha T', 'type', 'Serviço', 'price', 50), jsonb_build_object('service_id', null, 'name', 'Pomada', 'type', 'Produto', 'price', 40)), 75);
  select * into a from public.appointments where id = v_1;
  r := r || ' | concluído com 3 itens: ' || (jsonb_array_length(a.items) = 3 and a.duration_minutes = 75 and a.service_id = v_combo and a.status = 'completed');

  perform public.sync_appointment_items_v1(array[v_2, v_3], jsonb_build_array(jsonb_build_object('service_id', v_corte, 'name', 'Corte T', 'type', 'Serviço', 'price', 90)), 30);
  select * into a from public.appointments where id = v_2; select * into b from public.appointments where id = v_3;
  r := r || ' | duas linhas viram uma: ' || (a.items->0->>'price' = '90.00' and a.status = 'approved' and b.items = '[]' and b.status = 'cancelled');

  begin perform public.sync_appointment_items_v1(array[v_2, v_1], jsonb_build_array(jsonb_build_object('name', 'X', 'price', -1)), 30); ok := false; exception when others then ok := true; end;
  r := r || ' | valor negativo recusado: ' || ok;
  begin update public.appointments set items = '[]' where id = v_2; ok := false; exception when others then ok := true; end;
  r := r || ' | mudança direta recusada: ' || ok;
  begin perform public.sync_appointment_items_v1(array[v_3], jsonb_build_array(jsonb_build_object('name', 'X', 'price', 1)), 30); ok := false; exception when others then ok := true; end;
  r := r || ' | cancelado recusado: ' || ok;
  execute 'reset role';
  -- depois da função, o guard volta a valer na mesma transação
  begin update public.appointments set notes = 'x' where id = v_3; ok := false; exception when others then ok := true; end;
  r := r || ' | guard continua valendo: ' || ok;
  update public.clients set auth_user_id = v_dono where id = v_cli;
  r := r || ' | histórico do cliente: ' || (select string_agg(h.service_name, ' / ' order by h.starts_at) from public.get_my_booking_history_v1(50, 0) h where h.appointment_id in (v_1, v_2, v_3));

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role','authenticated')::text, true); execute 'set local role authenticated';
  begin perform public.sync_appointment_items_v1(array[v_1], jsonb_build_array(jsonb_build_object('name', 'X', 'price', 1)), 30); ok := false; exception when others then ok := sqlerrm like 'Sem permissão%'; end;
  r := r || ' | estranho recusado: ' || ok;
  execute 'reset role';
  raise exception 'RESULTADO: %', r; end $$;
