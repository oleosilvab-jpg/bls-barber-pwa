-- Bio e foto no catálogo. Roda no Postgres local com seed_fixture.sql e a migração foto_e_bio. Tudo é desfeito no fim (RESULTADO).
do $t$
declare v_org uuid := '22222222-0000-4000-8000-000000000001'; n int; v_ok int := 0; v_res text := '';
begin
  perform set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}', true); execute 'set local role authenticated';
  update public.organizations set bio = 'Barbeiro há 10 anos' where id = v_org; get diagnostics n = row_count;
  if n = 1 then v_ok := v_ok + 1; else v_res := v_res || ' 1FALHOU'; end if;
  begin update public.organizations set bio = repeat('a', 201) where id = v_org; v_res := v_res || ' 2FALHOU'; exception when check_violation then v_ok := v_ok + 1; end;
  -- barbeiro da equipe e cliente não mudam
  perform set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-000000000002","role":"authenticated"}', true);
  update public.organizations set bio = 'x' where id = v_org; get diagnostics n = row_count; if n = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 3FALHOU'; end if;
  perform set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-000000000003","role":"authenticated"}', true);
  update public.organizations set bio = 'x' where id = v_org; get diagnostics n = row_count; if n = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 4FALHOU'; end if;
  execute 'reset role'; perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  if public.get_public_booking_catalog('barbearia-equipe-fixture') #>> '{organization,bio}' = 'Barbeiro há 10 anos' then v_ok := v_ok + 1; else v_res := v_res || ' 5FALHOU'; end if;
  execute 'reset role';
  raise exception 'RESULTADO: %/5 %', v_ok, v_res;
end $t$;
