-- Preço por região no Exclusive. Tudo é desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada.
do $$ declare r text := ''; ok boolean; j jsonb; a public.appointments; b public.appointments; v_slug text;
  v_dono uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3'; v_pro uuid; v_cli uuid; v_corte uuid; v_sob uuid; v_id uuid; v_key uuid := gen_random_uuid();
  v_penha uuid; v_dia date := (current_date + 40); begin
  select slug into v_slug from public.organizations where id = v_org;
  select id into v_pro from public.professionals where organization_id = v_org and active order by created_at limit 1;
  delete from public.organization_service_areas where organization_id = v_org;
  insert into public.services(organization_id, name, price, duration_minutes) values (v_org, 'Corte R', 100, 30) returning id into v_corte;
  insert into public.services(organization_id, name, price, duration_minutes) values (v_org, 'Sobrancelha R', 50, 15) returning id into v_sob;
  insert into public.clients(organization_id, name, phone) values (v_org, 'Cliente R', '47911112222') returning id into v_cli;
  insert into public.organization_service_areas(organization_id, city) values (v_org, 'Penha') returning id into v_penha;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role','authenticated')::text, true); execute 'set local role authenticated';

  r := r || ' | sem ajuste cadastrado, nada muda: ' || (public.get_area_price_v1(v_slug, v_corte, 'Centro', 'Penha') is null);
  update public.organization_service_areas set adjustment_type = 'fixed', adjustment_value = 20 where id = v_penha;
  insert into public.organization_service_areas(organization_id, city, region, adjustment_type, adjustment_value) values
    (v_org, 'Penha', 'Armação', 'percent', -10), (v_org, 'Balneário Camboriu', null, 'fixed', -120), (v_org, 'Itajaí', 'Fazenda', 'percent', 15);
  begin insert into public.organization_service_areas(organization_id, city, adjustment_type, adjustment_value) values (v_org, 'Xis', 'percent', -150); ok := false; exception when check_violation then ok := true; end;
  r := r || ' | desconto acima de 100% recusado: ' || ok;

  j := public.get_area_price_v1(v_slug, v_corte, 'Centro', ' PENHA - SC');
  r := r || ' | cidade inteira, sem acento nem maiúscula: ' || ((j->>'total')::numeric = 120 and not (j->>'outside')::boolean);
  j := public.get_area_price_v1(v_slug, v_corte, 'armacao', 'Penha');
  r := r || ' | bairro vale antes da cidade: ' || ((j->>'total')::numeric = 90 and j->>'area' = 'Armação, Penha');
  j := public.get_area_price_v1(v_slug, v_corte, 'Centro', 'balneario camboriú');
  r := r || ' | desconto não passa do preço: ' || ((j->>'total')::numeric = 0);
  j := public.get_area_price_v1(v_slug, v_corte, 'Centro', 'Itajaí');
  r := r || ' | bairro não cadastrado fica fora: ' || ((j->>'outside')::boolean and (j->>'total')::numeric = 100);

  select x.appointment_id into v_id from public.submit_authenticated_booking_request_v2(v_slug, v_pro, 'Cliente Novo', '47933334444', null, v_corte, (v_dia + time '10:00') at time zone 'America/Sao_Paulo', 'Rua A', '1', 'Centro', 'Penha', v_key) x;
  select * into a from public.appointments where id = v_id;
  r := r || ' | pedido do cliente grava o valor: ' || (a.status = 'pending' and (a.items->0->>'price')::numeric = 120 and (a.area_adjustment->>'amount')::numeric = 20 and a.area_adjustment->>'name' = 'Penha');
  r := r || ' | repetir o envio devolve o mesmo pedido: ' || ((select x.appointment_id from public.submit_authenticated_booking_request_v2(v_slug, v_pro, 'Cliente Novo', '47933334444', null, v_corte, (v_dia + time '10:00') at time zone 'America/Sao_Paulo', 'Rua A', '1', 'Centro', 'Penha', v_key) x) = v_id);
  update public.organization_service_areas set adjustment_value = 35 where id = v_penha;
  update public.services set price = 500 where id = v_corte;
  select * into a from public.appointments where id = v_id;
  r := r || ' | mudar o ajuste e a tabela não muda o que já foi marcado: ' || ((a.items->0->>'price')::numeric = 120);
  update public.services set price = 100 where id = v_corte;
  update public.appointments set status = 'approved' where id = v_id;
  r := r || ' | confirmar continua funcionando: ' || (select status = 'approved' from public.appointments where id = v_id);

  select x.appointment_id into v_id from public.submit_authenticated_booking_request_v2(v_slug, v_pro, 'Cliente Novo', '47933334444', null, v_corte, (v_dia + 1 + time '10:00') at time zone 'America/Sao_Paulo', 'Rua A', '1', 'Centro', 'Curitiba', gen_random_uuid()) x;
  select * into a from public.appointments where id = v_id;
  r := r || ' | fora das regiões: preço normal e aviso: ' || (a.items is null and a.area_adjustment = '{"outside": true}');

  j := public.create_manual_appointment_v3(v_org, v_pro, v_cli, (v_dia + 2 + time '10:00') at time zone 'America/Sao_Paulo', array[v_corte, v_sob], v_penha);
  select * into a from public.appointments where id = (j->'ids'->>0)::uuid; select * into b from public.appointments where id = (j->'ids'->>1)::uuid;
  r := r || ' | dois serviços, R$ uma vez só: ' || ((a.items->0->>'price')::numeric = 135 and b.items is null and b.area_adjustment is null);
  j := public.create_manual_appointment_v3(v_org, v_pro, v_cli, (v_dia + 3 + time '10:00') at time zone 'America/Sao_Paulo', array[v_corte, v_sob], (select id from public.organization_service_areas where organization_id = v_org and city like 'Baln%'));
  select * into a from public.appointments where id = (j->'ids'->>0)::uuid; select * into b from public.appointments where id = (j->'ids'->>1)::uuid;
  r := r || ' | desconto maior que o 1º serviço passa para o 2º: ' || ((a.items->0->>'price')::numeric = 0 and (b.items->0->>'price')::numeric = 30);
  j := public.create_manual_appointment_v3(v_org, v_pro, v_cli, (v_dia + 4 + time '10:00') at time zone 'America/Sao_Paulo', array[v_corte, v_sob], (select id from public.organization_service_areas where organization_id = v_org and region = 'Armação'));
  select * into a from public.appointments where id = (j->'ids'->>0)::uuid; select * into b from public.appointments where id = (j->'ids'->>1)::uuid;
  r := r || ' | % sobre o total: ' || ((a.items->0->>'price')::numeric + (b.items->0->>'price')::numeric = 135);
  j := public.create_manual_appointment_v3(v_org, v_pro, v_cli, (v_dia + 5 + time '10:00') at time zone 'America/Sao_Paulo', array[v_corte], null);
  select * into a from public.appointments where id = (j->'ids'->>0)::uuid;
  r := r || ' | sem região, preço normal: ' || (a.items is null and a.area_adjustment is null);
  begin update public.appointments set area_adjustment = null where id = a.id; ok := false; exception when others then ok := true; end;
  r := r || ' | mudança direta recusada: ' || ok;
  begin perform public.create_manual_appointment_v3(v_org, v_pro, v_cli, (v_dia + 6 + time '10:00') at time zone 'America/Sao_Paulo', array[v_corte], gen_random_uuid()); ok := false; exception when others then ok := sqlerrm like 'Região não encontrada%'; end;
  r := r || ' | região de outra conta recusada: ' || ok;
  begin perform private.apply_area_adjustment(array[a.id], v_penha); ok := false; exception when insufficient_privilege then ok := true; end;
  r := r || ' | função interna fechada: ' || ok;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role','authenticated')::text, true); execute 'set local role authenticated';
  update public.organization_service_areas set adjustment_value = 1 where id = v_penha;
  execute 'reset role';
  r := r || ' | estranho não muda o ajuste: ' || (select adjustment_value = 35 from public.organization_service_areas where id = v_penha);
  raise exception 'RESULTADO: %', r; end $$;
