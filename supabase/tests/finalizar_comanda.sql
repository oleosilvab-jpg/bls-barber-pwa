do $t$
declare
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_user uuid := gen_random_uuid(); v_pro uuid := gen_random_uuid(); v_mem uuid := gen_random_uuid();
  v_a1 uuid := gen_random_uuid(); v_a2 uuid := gen_random_uuid(); v_a3 uuid := gen_random_uuid();
  v_ok int := 0; v_res text := '';
begin
  insert into auth.users(id, email, aud, role) values (v_user, 'teste-barbeiro@exemplo.invalid', 'authenticated', 'authenticated');
  set local session_replication_role = replica;
  insert into public.professionals(id, organization_id, user_id, display_name, active) values (v_pro, v_org, v_user, 'Teste', true);
  insert into public.organization_members(id, organization_id, user_id, role, status, permissions) values (v_mem, v_org, v_user, 'barber', 'active', '{}');
  insert into public.appointments(id, organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
  select x, v_org, v_pro, 'd9ac2ac5-545d-4a4b-abd3-7f09e8af88e1', '6dd4d7b3-20a0-4e6c-b086-c92f1038776d', now() + (n||' hours')::interval, 60, 'approved', 'Teste'
  from (values (v_a1, 1), (v_a2, 3), (v_a3, 5)) v(x, n);
  set local session_replication_role = origin;
  insert into public.app_settings(organization_id) select v_org where not exists (select 1 from public.app_settings where organization_id = v_org);
  update public.app_settings set barbers_manage_own_appointments = true where organization_id = v_org;

  -- 1) padrão (sem chave): barbeiro conclui
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.appointments set status = 'completed' where id = v_a1;
  if (select status from public.appointments where id = v_a1) = 'completed' then v_ok := v_ok + 1; v_res := v_res || ' 1ok'; end if;
  reset role;
  -- 2) dono tira a permissão: barbeiro recusado
  update public.organization_members set permissions = '{"close_comandas": false}' where id = v_mem;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    update public.appointments set status = 'completed' where id = v_a2;
    v_res := v_res || ' 2FALHOU';
  exception when insufficient_privilege then v_ok := v_ok + 1; v_res := v_res || ' 2ok(' || sqlerrm || ')';
  end;
  -- 3) sem a permissão, ainda pode cancelar
  update public.appointments set status = 'cancelled' where id = v_a3;
  if (select status from public.appointments where id = v_a3) = 'cancelled' then v_ok := v_ok + 1; v_res := v_res || ' 3ok'; end if;
  reset role;
  -- 4) dono conclui sempre
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.appointments set status = 'completed' where id = v_a2;
  if (select status from public.appointments where id = v_a2) = 'completed' then v_ok := v_ok + 1; v_res := v_res || ' 4ok'; end if;
  -- 5) dono libera de novo pela RPC e a lista mostra
  perform public.set_member_permissions_v1(v_mem, '{"close_comandas": true}');
  if (select (permissions->>'close_comandas')::boolean from public.list_team_v1(v_org) where id = v_mem) then v_ok := v_ok + 1; v_res := v_res || ' 5ok'; end if;
  reset role;
  raise exception 'RESULTADO: %/5 %', v_ok, v_res;
end $t$;
