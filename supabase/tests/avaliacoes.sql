-- Avaliação do cliente. Rodar no banco LOCAL (supabase/salon/local + seed_fixture.sql) com as migrações aplicadas.
-- Tudo desfeito no fim (exceção de propósito).
do $t$
declare
  o constant uuid := '22222222-0000-4000-8000-000000000001'; p constant uuid := '44444444-0000-4000-8000-000000000003';
  u_dono constant uuid := '11111111-0000-4000-8000-000000000001'; u_cli constant uuid := '11111111-0000-4000-8000-000000000003';
  u_out constant uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; slug constant text := 'barbearia-equipe-fixture';
  c uuid := gen_random_uuid(); c_dono uuid := gen_random_uuid();
  a1 uuid := gen_random_uuid(); a2 uuid := gen_random_uuid(); a3 uuid := gen_random_uuid(); a4 uuid := gen_random_uuid(); a5 uuid := gen_random_uuid();
  dia timestamptz := (((now() at time zone 'America/Sao_Paulo')::date - 1) + time '10:00') at time zone 'America/Sao_Paulo';
  j jsonb; r text := ''; ok int := 0; n int := 0; e text;
begin
  insert into public.clients (id, organization_id, name, phone, auth_user_id) values
    (c, o, 'Carlos Souza', '47999990000', u_cli), (c_dono, o, 'Dono', '47999990001', u_dono);
  set local session_replication_role = replica;
  insert into public.appointments (id, organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address) values
    (a1, o, p, c, '55555555-0000-4000-8000-000000000005', dia, 30, 'approved', 'x'),
    (a2, o, p, c, '55555555-0000-4000-8000-000000000006', dia + interval '30 min', 30, 'approved', 'x'),
    (a3, o, p, c, '55555555-0000-4000-8000-000000000005', dia - interval '40 days', 30, 'completed', 'x'),
    (a4, o, p, c_dono, '55555555-0000-4000-8000-000000000005', dia - interval '1 day', 30, 'completed', 'x'),
    (a5, o, p, c, '55555555-0000-4000-8000-000000000005', dia - interval '2 days', 30, 'approved', 'x');
  set local session_replication_role = origin;

  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; if public.get_my_reviews_v1() = '[]'::jsonb then ok := ok + 1; else r := r || ' [antes de finalizar não pede]'; end if;
  n := n + 1; begin perform public.submit_review_v1(a1, 5, null); r := r || ' [não concluído aceito]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin perform 1 from public.appointment_reviews; r := r || ' [tabela aberta]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  -- O dono finaliza a comanda: os dois serviços da visita são concluídos.
  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.appointments set status = 'completed' where id in (a1, a2);
  n := n + 1; if public.get_my_reviews_v1() = '[]'::jsonb then ok := ok + 1; else r := r || ' [equipe avalia a si mesma]'; end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  j := public.get_my_reviews_v1();
  n := n + 1; if jsonb_array_length(j) = 1 and jsonb_array_length(j -> 0 -> 'appointment_ids') = 2 and j -> 0 ->> 'service_name' = 'Corte + Barba'
    and j -> 0 -> 'rating' = 'null' then ok := ok + 1; else r := r || ' [pendente: ' || j::text || ']'; end if;
  n := n + 1; begin perform public.submit_review_v1(a3, 5, null); r := r || ' [fora do prazo aceito]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin perform public.submit_review_v1(a1, 6, null); r := r || ' [6 estrelas]'; exception when invalid_parameter_value then ok := ok + 1; end;
  n := n + 1; begin perform public.submit_review_v1(a1, 5, repeat('a', 501)); r := r || ' [501 letras]'; exception when invalid_parameter_value then ok := ok + 1; end;
  perform public.submit_review_v1(a1, 5, '  Ótimo corte  ');
  perform public.submit_review_v1(a2, 4, '  Muito bom ');  -- mesma visita: altera, não duplica
  j := public.get_my_reviews_v1();
  n := n + 1; if jsonb_array_length(j) = 1 and (j -> 0 ->> 'rating')::int = 4 then ok := ok + 1; else r := r || ' [alterar: ' || j::text || ']'; end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; begin perform public.submit_review_v1(a1, 1, null); r := r || ' [outra conta avaliou]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  j := public.get_public_reviews_v1(slug, p);
  n := n + 1; if (j ->> 'count')::int = 1 and (j ->> 'average')::numeric = 4 and j #>> '{reviews,0,author}' = 'Carlos'
    and j #>> '{reviews,0,comment}' = 'Muito bom' and j::text not like '%Souza%' then ok := ok + 1; else r := r || ' [pública: ' || j::text || ']'; end if;
  n := n + 1; if (public.get_public_reviews_v1(slug) ->> 'count')::int = 1
    and (public.get_public_reviews_v1(slug, '44444444-0000-4000-8000-000000000002') ->> 'count')::int = 0 then ok := ok + 1; else r := r || ' [filtro]'; end if;
  n := n + 1; begin perform public.get_my_reviews_v1(); r := r || ' [anônimo]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  -- Comanda reaberta: a avaliação sai da vitrine até finalizar de novo.
  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  update public.appointments set status = 'approved' where id in (a1, a2);
  n := n + 1; if (public.get_public_reviews_v1(slug) ->> 'count')::int = 0 then ok := ok + 1; else r := r || ' [reaberta]'; end if;
  raise exception 'RESULTADO: %/% %', ok, n, r;
end $t$;
