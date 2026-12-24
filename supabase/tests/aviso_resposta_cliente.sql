-- Aviso da resposta para o cliente. Rodar no banco LOCAL (supabase/salon/local + seed_fixture.sql) com as migrações aplicadas.
-- Tudo desfeito no fim (exceção de propósito).
do $t$
declare
  o constant uuid := '22222222-0000-4000-8000-000000000001'; p constant uuid := '44444444-0000-4000-8000-000000000002';
  u_dono constant uuid := '11111111-0000-4000-8000-000000000001'; u_cli constant uuid := '11111111-0000-4000-8000-000000000003'; u_out constant uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  srv constant uuid := '55555555-0000-4000-8000-000000000005';
  dia timestamptz := (((now() at time zone 'America/Sao_Paulo')::date + 5) + time '10:00') at time zone 'America/Sao_Paulo';
  a1 uuid; a2 uuid; m uuid; c uuid; k int; ok int := 0; n int := 0; r text := '';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  select appointment_id into a1 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid());
  select appointment_id into a2 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p, 'Cliente Teste', '47999990000', null, srv, dia + interval '2 hours', 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select count(*) from public.client_booking_notices) = 0 then ok := ok + 1; else r := r || ' [pedido já avisa]'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select client_id into c from public.appointments where id = a1;
  m := (public.create_manual_appointment_v2(o, p, c, dia + interval '6 hours', array[srv]) -> 'ids' ->> 0)::uuid;
  update public.appointments set status = 'approved' where id = a1; update public.appointments set status = 'rejected' where id = a2;
  update public.appointments set status = 'cancelled' where id = m;
  n := n + 1; if (select count(*) from public.client_booking_notices) = 0 then ok := ok + 1; else r := r || ' [dono lê aviso do cliente]'; end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; if (select string_agg(status, ',' order by status) from public.client_booking_notices) = 'approved,rejected' then ok := ok + 1; else r := r || ' [confirmado e recusado, sem o manual]'; end if;
  n := n + 1; begin update public.client_booking_notices set status = 'rejected'; r := r || ' [cliente muda situação]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin insert into public.client_booking_notices (appointment_id, user_id, status) values (m, u_cli, 'approved'); r := r || ' [cliente cria]'; exception when insufficient_privilege then ok := ok + 1; end;
  update public.client_booking_notices set read_at = now(); get diagnostics k = row_count;
  n := n + 1; if k = 2 then ok := ok + 1; else r := r || ' [marcar lido]'; end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.client_booking_notices set read_at = null; get diagnostics k = row_count;
  n := n + 1; if k = 0 and (select count(*) from public.client_booking_notices) = 0 then ok := ok + 1; else r := r || ' [outra conta]'; end if;
  reset role; execute 'set local role anon';
  n := n + 1; begin perform 1 from public.client_booking_notices; r := r || ' [anônimo]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  -- Concluir e reabrir a comanda não avisam; cancelar depois volta como não lido, no mesmo aviso.
  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  update public.appointments set status = 'completed' where id = a1; update public.appointments set status = 'approved' where id = a1;
  n := n + 1; if (select read_at from public.client_booking_notices where appointment_id = a1) is not null then ok := ok + 1; else r := r || ' [reabrir avisou]'; end if;
  update public.appointments set status = 'cancelled' where id = a1;
  n := n + 1; if (select status = 'cancelled' and read_at is null from public.client_booking_notices where appointment_id = a1) then ok := ok + 1; else r := r || ' [cancelado depois]'; end if;
  raise exception 'RESULTADO: %/% %', ok, n, r;
end $t$;
