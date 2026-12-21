-- Barbeiro gestor (set_member_manager_v1). Roda num Postgres local, com auth.uid() lendo a configuração t.uid; não é para produção.
-- Tudo é desfeito no fim: a exceção RESULTADO traz o placar.
do $t$
declare
  v_org uuid := gen_random_uuid(); v_dono uuid := gen_random_uuid(); v_u1 uuid := gen_random_uuid(); v_u2 uuid := gen_random_uuid(); v_fora uuid := gen_random_uuid();
  m0 uuid := gen_random_uuid(); m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); v_ok int := 0; v_res text := '';
  v_antes text;
begin
  set local session_replication_role = replica;
  insert into public.organizations(id, account_kind) values (v_org, 'owner_team');
  insert into public.organization_members(id, organization_id, user_id, role, status) values
    (m0, v_org, v_dono, 'owner', 'active'), (m1, v_org, v_u1, 'barber', 'active'), (m2, v_org, v_u2, 'barber', 'active');
  set local session_replication_role = origin;
  v_antes := (select t::text from private.org_price(v_org) t);

  -- 1) barbeiro comum não se promove nem promove outro
  perform set_config('t.uid', v_u1::text, true);
  begin perform public.set_member_manager_v1(m1, true); v_res := v_res || ' 1FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform public.set_member_manager_v1(m2, true); v_res := v_res || ' 2FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- 3) quem é de fora não mexe
  perform set_config('t.uid', v_fora::text, true);
  begin perform public.set_member_manager_v1(m1, true); v_res := v_res || ' 3FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- 4) dono promove: vira gestor e o preço da equipe não muda
  perform set_config('t.uid', v_dono::text, true);
  perform public.set_member_manager_v1(m1, true);
  if (select role from public.organization_members where id = m1) = 'admin' then v_ok := v_ok + 1; else v_res := v_res || ' 4FALHOU'; end if;
  if (select t::text from private.org_price(v_org) t) = v_antes then v_ok := v_ok + 1; else v_res := v_res || ' 5FALHOU'; end if;
  -- 6) o gestor passa a ser reconhecido, promove outro, mas não muda o próprio acesso nem o do dono
  perform set_config('t.uid', v_u1::text, true);
  if private.is_org_manager(v_org) then v_ok := v_ok + 1; else v_res := v_res || ' 6FALHOU'; end if;
  perform public.set_member_manager_v1(m2, true); v_ok := v_ok + 1;
  begin perform public.set_member_manager_v1(m1, false); v_res := v_res || ' 8FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform public.set_member_manager_v1(m0, false); v_res := v_res || ' 9FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- 10) dono tira: volta a barbeiro, sem acesso
  perform set_config('t.uid', v_dono::text, true);
  perform public.set_member_manager_v1(m1, false);
  perform set_config('t.uid', v_u1::text, true);
  if not private.is_org_manager(v_org) then v_ok := v_ok + 1; else v_res := v_res || ' 10FALHOU'; end if;
  -- 11) suspenso não vira gestor
  perform set_config('t.uid', v_dono::text, true);
  update public.organization_members set status = 'suspended' where id = m1;
  begin perform public.set_member_manager_v1(m1, true); v_res := v_res || ' 11FALHOU'; exception when others then v_ok := v_ok + 1; end;
  raise exception 'RESULTADO: %/11 %', v_ok, v_res;
end $t$;
