-- Cliente que agenda pelo link com o telefone de um cadastro da casa usa o mesmo cadastro.
-- Rodar no banco LOCAL (supabase/salon/local + seed_fixture.sql) com as migrações aplicadas. Tudo desfeito no fim (exceção de propósito).
do $t$
declare
  o constant uuid := '22222222-0000-4000-8000-000000000001'; p constant uuid := '44444444-0000-4000-8000-000000000003';
  slug constant text := 'barbearia-equipe-fixture'; srv constant uuid := '55555555-0000-4000-8000-000000000005';
  u uuid[] := array(select gen_random_uuid() from generate_series(1, 8));
  pedro uuid := gen_random_uuid(); sem9 uuid := gen_random_uuid(); ana uuid := gen_random_uuid(); joao uuid := gen_random_uuid();
  ze1 uuid := gen_random_uuid(); ze2 uuid := gen_random_uuid(); exc uuid := gen_random_uuid(); vazio uuid := gen_random_uuid();
  antigo uuid := gen_random_uuid(); futuro uuid := gen_random_uuid();
  dia timestamptz := (((now() at time zone 'America/Sao_Paulo')::date + 5) + time '09:00') at time zone 'America/Sao_Paulo';
  v uuid; c public.clients%rowtype; r text := ''; ok int := 0; n int := 0; total int;
begin
  insert into auth.users (id, email, email_confirmed_at) select x, 'tel-' || left(x::text, 8) || '@bls.local', now() from unnest(u) x;
  insert into public.clients (id, organization_id, name, phone, notes) values
    (pedro, o, 'Pedro', '(47) 98888-7777', 'corta baixo'), (sem9, o, 'Rui', '47 8777-6666', null),
    (ana, o, 'Ana', '47966665555', null), (joao, o, 'João', '47966665555', null),
    (ze1, o, 'Zé', '47955554444', null), (ze2, o, 'Zé', '47955554444', null), (vazio, o, 'Sem telefone', '', null);
  insert into public.clients (id, organization_id, name, phone, deleted_at) values (exc, o, 'Lia', '47944443333', now());
  -- Um atendimento concluído ontem e um horário futuro, marcados pela barbearia antes de o Pedro ter conta.
  set local session_replication_role = replica;
  insert into public.appointments (id, organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address, created_at) values
    (antigo, o, p, pedro, srv, now() - interval '1 day', 30, 'completed', 'Rua antiga', now() - interval '3 days'),
    (futuro, o, p, pedro, srv, dia + interval '9 hours', 30, 'approved', 'Rua antiga', now() - interval '1 day');
  set local session_replication_role = origin;
  select count(*) into total from public.clients where organization_id = o;

  -- Pedro: +55, DDD e 9, sem pontuação.
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select appointment_id into v from public.submit_authenticated_booking_request_v2(slug, p, 'Pedro Henrique Alves', '+5547988887777', 'pedro@teste.local', srv, dia, 'Rua Nova', '10', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select count(*) from public.get_my_booking_history_v1()) = 1 and (select appointment_id from public.get_my_booking_history_v1()) = v then ok := ok + 1; else r := r || ' [vê horário anterior à ligação]'; end if;
  n := n + 1; if public.get_my_reviews_v1() = '[]'::jsonb then ok := ok + 1; else r := r || ' [avalia visita anterior]'; end if;
  n := n + 1; begin perform public.submit_review_v1(antigo, 1, null); r := r || ' [avaliou visita anterior]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin perform private.link_client_by_phone(o, u[1], 'x', '47966665555'); r := r || ' [função aberta]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;
  select * into c from public.clients where id = pedro;
  n := n + 1; if c.auth_user_id = u[1] and c.name = 'Pedro Henrique Alves' and c.email = 'pedro@teste.local' and c.notes = 'corta baixo' and c.linked_at is not null then ok := ok + 1; else r := r || ' [Pedro não ligou]'; end if;
  n := n + 1; if (select count(*) from public.appointments where client_id = pedro) = 3 then ok := ok + 1; else r := r || ' [histórico da casa]'; end if;
  n := n + 1; if (select count(*) from public.clients where organization_id = o) = total then ok := ok + 1; else r := r || ' [duplicou]'; end if;
  n := n + 1; if (select before ->> 'name' from private.client_links where client_id = pedro) = 'Pedro' then ok := ok + 1; else r := r || ' [registro]'; end if;

  -- Segundo agendamento da mesma conta: mesmo cadastro, sem nova ligação.
  perform set_config('request.jwt.claims', json_build_object('sub', u[1], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'Pedro Henrique Alves', '47988887777', null, srv, dia + interval '1 hour', 'Rua Nova', '10', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select count(*) from private.client_links where client_id = pedro) = 1 and (select count(*) from public.get_my_booking_history_v1()) = 2 then ok := ok + 1; else r := r || ' [segundo agendamento]'; end if;

  -- Outra conta com o telefone do Pedro, já ligado: cadastro separado, sem ver nada dele.
  perform set_config('request.jwt.claims', json_build_object('sub', u[2], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'Pedro', '47988887777', null, srv, dia + interval '2 hours', 'R', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select auth_user_id from public.clients where id = pedro) = u[1] and (select count(*) from public.get_my_booking_history_v1()) = 1 then ok := ok + 1; else r := r || ' [segunda conta]'; end if;

  -- Cadastro da casa sem o 9.
  perform set_config('request.jwt.claims', json_build_object('sub', u[3], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'Rui Lima', '47987776666', null, srv, dia + interval '3 hours', 'R', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select auth_user_id from public.clients where id = sem9) = u[3] then ok := ok + 1; else r := r || ' [sem o 9]'; end if;

  -- Dois da casa com o mesmo telefone: o primeiro nome decide; se não decidir, não junta.
  perform set_config('request.jwt.claims', json_build_object('sub', u[4], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'ana Paula', '47966665555', null, srv, dia + interval '4 hours', 'R', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select auth_user_id from public.clients where id = ana) = u[4] and (select auth_user_id from public.clients where id = joao) is null then ok := ok + 1; else r := r || ' [repetido por nome]'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u[5], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'Zé', '47955554444', null, srv, dia + interval '5 hours', 'R', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if not exists (select 1 from public.clients where id in (ze1, ze2) and auth_user_id is not null) then ok := ok + 1; else r := r || ' [ambíguo juntou]'; end if;

  -- Cadastro excluído: só ele tem o telefone, então é usado.
  perform set_config('request.jwt.claims', json_build_object('sub', u[6], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'Lia Souza', '47944443333', null, srv, dia + interval '6 hours', 'R', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select auth_user_id from public.clients where id = exc) = u[6] then ok := ok + 1; else r := r || ' [excluído]'; end if;

  -- Telefone novo: cadastro novo, e a conta vê tudo o que é dela.
  perform set_config('request.jwt.claims', json_build_object('sub', u[7], 'role', 'authenticated')::text, true);
  perform public.submit_authenticated_booking_request_v2(slug, p, 'Novo', '47933332222', null, srv, dia + interval '7 hours', 'R', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; if (select linked_at from public.clients where auth_user_id = u[7]) is null and (select count(*) from public.get_my_booking_history_v1()) = 1 then ok := ok + 1; else r := r || ' [novo]'; end if;
  -- Falha no agendamento (horário ocupado) desfaz a ligação junto.
  perform set_config('request.jwt.claims', json_build_object('sub', u[8], 'role', 'authenticated')::text, true);
  begin perform public.submit_authenticated_booking_request_v2(slug, p, 'João', '47966665555', null, srv, dia, 'R', '1', 'Centro', 'Itajaí', gen_random_uuid()); r := r || ' [ocupado aceito]'; exception when others then null; end;
  n := n + 1; if (select auth_user_id from public.clients where id = joao) is null and (select auth_user_id from public.clients where id = vazio) is null then ok := ok + 1; else r := r || ' [ligou sem agendar]'; end if;
  raise exception 'RESULTADO: %/% %', ok, n, r;
end $t$;
