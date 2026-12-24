-- Avisos de novos pedidos. Rodar no banco LOCAL (supabase/salon/local + seed_fixture.sql) com as migrações aplicadas.
-- Tudo desfeito no fim (exceção de propósito).
do $t$
declare
  o constant uuid := '22222222-0000-4000-8000-000000000001'; o_outra constant uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  p_dono constant uuid := '44444444-0000-4000-8000-000000000002'; p_barb constant uuid := '44444444-0000-4000-8000-000000000003';
  u_dono constant uuid := '11111111-0000-4000-8000-000000000001'; u_barb constant uuid := '11111111-0000-4000-8000-000000000002';
  u_cli constant uuid := '11111111-0000-4000-8000-000000000003'; u_out constant uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  srv constant uuid := '55555555-0000-4000-8000-000000000005';
  dia timestamptz := (((now() at time zone 'America/Sao_Paulo')::date + 5) + time '10:00') at time zone 'America/Sao_Paulo';
  chave uuid := gen_random_uuid(); a1 uuid; a1b uuid; a2 uuid; c uuid; k int; ok int := 0; n int := 0; r text := '';
begin
  -- Cliente pede com o dono e com o barbeiro; repetir o mesmo envio não duplica.
  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select appointment_id into a1 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', chave);
  select appointment_id into a1b from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', chave);
  select appointment_id into a2 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_barb, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid());
  -- Horário ocupado: a reserva falha e não pode sobrar aviso.
  n := n + 1; begin perform public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid()); r := r || ' [ocupado aceito]'; exception when raise_exception then ok := ok + 1; end;
  n := n + 1; select count(*) into k from public.booking_notifications; if k = 0 then ok := ok + 1; else r := r || ' [cliente vê avisos]'; end if;
  n := n + 1; if public.mark_booking_notifications_read_v1(o) = 0 then ok := ok + 1; else r := r || ' [cliente marca lido]'; end if;
  reset role;
  n := n + 1; select count(*) into k from public.booking_notifications where organization_id = o; if a1 = a1b and k = 2 then ok := ok + 1; else r := r || ' [duplicado ou faltando: ' || k || ']'; end if;

  -- Dono vê os dois; agendamento manual não avisa.
  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select client_id into c from public.appointments where id = a1;
  perform public.create_manual_appointment_v2(o, p_dono, c, dia + interval '3 hours', array[srv]);
  perform public.create_manual_appointment_v2(o, p_dono, c, dia, array[srv], null, true);
  n := n + 1; select count(*) into k from public.booking_notifications; if k = 2 then ok := ok + 1; else r := r || ' [dono vê ' || k || ']'; end if;
  n := n + 1; if public.mark_booking_notifications_read_v1(o, array[a1]) = 1 and public.mark_booking_notifications_read_v1(o, array[a1]) = 0 then ok := ok + 1; else r := r || ' [marcar um]'; end if;
  n := n + 1; begin update public.booking_notifications set read_by = '{}'; r := r || ' [edição direta]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin insert into public.booking_notifications (appointment_id, organization_id, professional_id) values (a1, o, p_dono); r := r || ' [criação direta]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  -- Barbeiro vê só o dele, e a leitura do dono não vale para ele.
  perform set_config('request.jwt.claims', json_build_object('sub', u_barb, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; select count(*) into k from public.booking_notifications where appointment_id = a2 and not (u_barb = any (read_by)); if k = 1 and (select count(*) from public.booking_notifications) = 1 then ok := ok + 1; else r := r || ' [barbeiro]'; end if;
  n := n + 1; if public.mark_booking_notifications_read_v1(o, array[a1]) = 0 and public.mark_booking_notifications_read_v1(o) = 1 then ok := ok + 1; else r := r || ' [barbeiro marca]'; end if;
  reset role;
  n := n + 1; if (select read_by from public.booking_notifications where appointment_id = a2) = array[u_barb] and (select read_by from public.booking_notifications where appointment_id = a1) = array[u_dono] then ok := ok + 1; else r := r || ' [leitura por pessoa]'; end if;

  -- Dono de outra barbearia e visitante sem conta não veem nada.
  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; if (select count(*) from public.booking_notifications where organization_id = o) = 0 and public.mark_booking_notifications_read_v1(o) = 0 then ok := ok + 1; else r := r || ' [outra barbearia]'; end if;
  reset role; execute 'set local role anon';
  n := n + 1; begin perform 1 from public.booking_notifications; r := r || ' [anônimo lê]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin perform public.mark_booking_notifications_read_v1(o); r := r || ' [anônimo marca]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  -- Aprovar e recusar resolvem o aviso, que continua no histórico; remarcar não.
  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.appointments set starts_at = dia + interval '5 hours' where id = a1;
  n := n + 1; if (select resolved_at from public.booking_notifications where appointment_id = a1) is null then ok := ok + 1; else r := r || ' [remarcar resolveu]'; end if;
  update public.appointments set status = 'approved' where id = a1; update public.appointments set status = 'rejected' where id = a2;
  n := n + 1; if (select count(*) from public.booking_notifications where resolved_at is not null) = 2 then ok := ok + 1; else r := r || ' [resolver]'; end if;
  reset role;
  raise exception 'RESULTADO: %/% %', ok, n, r;
end $t$;
