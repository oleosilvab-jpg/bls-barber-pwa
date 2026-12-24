-- O preço segue a cidade do cadastro. Tudo é desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada.
do $$ declare r text := ''; j jsonb; n int; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3'; v_dono uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_pro uuid; v_cli uuid; v_corte uuid; v_a uuid; v_b uuid; v_f uuid; v_s uuid; h_livre uuid; h_comanda uuid; h_valor uuid; h_cancel uuid; h_mao uuid; h_ontem uuid; v_dia date := current_date + 40;
  c_preco constant text := 'select coalesce((items->0->>''price'')::numeric, 100) from public.appointments where id = $1'; p numeric; q numeric; begin
  select id into v_pro from public.professionals where organization_id = v_org and active order by created_at limit 1;
  insert into public.services(organization_id, name, price, duration_minutes) values (v_org, 'Corte S', 100, 30) returning id into v_corte;
  insert into public.clients(organization_id, name, phone) values (v_org, 'Cliente S', '47911114444') returning id into v_cli;
  insert into public.organization_service_areas(organization_id, city, adjustment_type, adjustment_value) values (v_org, 'Cidade A', 'percent', -40) returning id into v_a;
  insert into public.organization_service_areas(organization_id, city, adjustment_type, adjustment_value) values (v_org, 'Cidade B', 'fixed', 20) returning id into v_b;
  insert into public.organization_service_areas(organization_id, city, adjustment_type, adjustment_value) values (v_org, 'Cidade F', 'fixed', 5) returning id into v_f;
  insert into public.organization_service_areas(organization_id, city) values (v_org, 'Cidade Sem') returning id into v_s;
  -- na mesma transação created_at é igual: separa os atendimentos, como acontece de verdade
  insert into public.appointments(organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address, created_at)
    select v_org, v_pro, v_cli, v_corte, (v_dia + k + time '10:00') at time zone 'America/Sao_Paulo', 30, 'approved', 'x', now() - k * interval '1 minute' from generate_series(1, 5) k;
  select id into h_livre from public.appointments where client_id = v_cli order by starts_at offset 0 limit 1;
  select id into h_comanda from public.appointments where client_id = v_cli order by starts_at offset 1 limit 1;
  select id into h_valor from public.appointments where client_id = v_cli order by starts_at offset 2 limit 1;
  select id into h_cancel from public.appointments where client_id = v_cli order by starts_at offset 3 limit 1;
  select id into h_mao from public.appointments where client_id = v_cli order by starts_at offset 4 limit 1;
  perform set_config('session_replication_role', 'replica', true); -- a agenda não aceita marcar no passado
  insert into public.appointments(organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address, created_at)
    values (v_org, v_pro, v_cli, v_corte, now() - interval '3 days', 30, 'approved', 'x', now() - interval '4 days') returning id into h_ontem;
  perform set_config('session_replication_role', 'origin', true);
  insert into public.mgmt_records(organization_id, entity, record_id, data) values (v_org, 'comandas', 'cmd-s', jsonb_build_object('status', 'aberta', 'agendamentoId', h_comanda));
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role','authenticated')::text, true); execute 'set local role authenticated';
  perform public.sync_appointment_items_v1(array[h_valor], jsonb_build_array(jsonb_build_object('service_id', v_corte, 'name', 'Corte S', 'type', 'Serviço', 'price', 77)), 30);
  update public.appointments set status = 'cancelled' where id = h_cancel;
  perform public.set_appointment_area_v1(h_mao, v_f);

  j := public.update_client_v1(v_cli, 'Cliente S', '47911114444', p_notes => 'só observação');
  r := r || ' | mudar outro campo não mexe no preço: ' || ((j->>'repriced')::int = 0);
  j := public.update_client_v1(v_cli, 'Cliente S', '47911114444', p_city => 'cidade a');
  execute c_preco into p using h_livre;
  r := r || ' | preencher a cidade atualiza só o horário em aberto: ' || ((j->>'repriced')::int = 1 and p = 60);
  execute c_preco into p using h_comanda; execute c_preco into q using h_valor;
  r := r || ' | com comanda ou valor à mão fica como está: ' || (p = 100 and q = 77);
  execute c_preco into p using h_cancel; execute c_preco into q using h_ontem;
  r := r || ' | cancelado e dia passado ficam como estão: ' || (p = 100 and q = 100);
  execute c_preco into p using h_mao;
  r := r || ' | região escolhida à mão fica: ' || (p = 105);
  j := public.update_client_v1(v_cli, 'Cliente S', '47911114444', p_city => 'Cidade B'); execute c_preco into p using h_livre;
  r := r || ' | corrigir a cidade troca o ajuste, sem acumular: ' || ((j->>'repriced')::int = 1 and p = 120);
  j := public.update_client_v1(v_cli, 'Cliente S', '47911114444', p_city => 'Cidade Sem'); execute c_preco into p using h_livre;
  r := r || ' | cidade sem ajuste volta ao preço normal: ' || ((j->>'repriced')::int = 1 and p = 100);
  j := public.update_client_v1(v_cli, 'Cliente S', '47911114444', p_city => 'Cidade A');
  j := public.update_client_v1(v_cli, 'Cliente S', '47911114444'); execute c_preco into p using h_livre;
  r := r || ' | tirar a cidade volta ao preço normal: ' || (p = 100);
  begin perform private.reprice_client_appointments(v_cli, v_org, null, v_a); r := r || ' | função interna fechada: false'; exception when insufficient_privilege then r := r || ' | função interna fechada: true'; end;
  execute 'reset role';
  raise exception 'RESULTADO: %', r; end $$;
