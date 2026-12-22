-- Permissão de reabrir comanda (reopen_comandas). Roda no banco local (supabase/salon/local), não em produção.
-- Tudo é desfeito no fim: a exceção RESULTADO traz o placar.
do $t$
declare
  v_org uuid := gen_random_uuid(); v_dono uuid := gen_random_uuid(); v_user uuid := gen_random_uuid();
  v_pro uuid := gen_random_uuid(); v_mem uuid := gen_random_uuid(); v_cli uuid := gen_random_uuid(); v_srv uuid := gen_random_uuid();
  v_a uuid := gen_random_uuid(); v_ok int := 0; v_res text := ''; v_dia text; r record;
begin
  set local session_replication_role = replica;
  insert into auth.users(id, email, aud, role) select u, left(u::text, 8) || '@teste.invalid', 'authenticated', 'authenticated' from unnest(array[v_dono, v_user]) u;
  insert into public.organizations(id, name, slug, organization_type, account_kind, owner_email) values (v_org, 'Teste', 'teste-' || left(v_org::text, 8), 'barbershop', 'owner_team', 'dono@teste.invalid');
  insert into public.organization_members(id, organization_id, user_id, role, status) values (gen_random_uuid(), v_org, v_dono, 'owner', 'active'), (v_mem, v_org, v_user, 'barber', 'active');
  insert into public.professionals(id, organization_id, user_id, display_name, active) values (v_pro, v_org, v_user, 'Teste', true);
  insert into public.clients(id, organization_id, name, phone) values (v_cli, v_org, 'Cliente', '11900000001');
  insert into public.services(id, organization_id, name, price, duration_minutes, active) values (v_srv, v_org, 'Corte', 50, 30, true);
  insert into public.appointments(id, organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
    values (v_a, v_org, v_pro, v_cli, v_srv, now(), 30, 'completed', 'Teste');
  set local session_replication_role = origin;
  v_dia := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD');

  -- passo, permissões do barbeiro, registro da Gestão, quem tenta, mudança e trecho da recusa (nulo = aceita)
  for r in select * from (values
    (1, '{}'::jsonb, null::text, null::jsonb, 'barbeiro', 'approved', 'não liberou para você reabrir'),
    (2, '{"close_comandas": true}', null, null, 'barbeiro', 'approved', 'não liberou para você reabrir'),
    (3, '{"reopen_comandas": true}', null, null, 'barbeiro', 'approved', null),
    (4, '{"reopen_comandas": true}', 'caixas', jsonb_build_object('data', v_dia, 'estado', 'Fechado'), 'barbeiro', 'approved', 'caixa deste dia está fechado'),
    (5, '{"reopen_comandas": true}', 'caixas', jsonb_build_object('data', v_dia, 'estado', 'Aberto'), 'barbeiro', 'approved', null),
    (6, '{"reopen_comandas": true}', 'comandas', jsonb_build_object('agendamentoId', v_a, 'status', 'finalizada'), 'barbeiro', 'approved', 'já foi paga'),
    (7, '{"reopen_comandas": true}', 'comandas', jsonb_build_object('agendamentoId', v_a, 'status', 'aberta'), 'barbeiro', 'approved', null),
    (8, '{"reopen_comandas": true}', 'comandas', jsonb_build_object('agendamentoId', 'ag-local', 'status', 'finalizada'), 'barbeiro', 'approved', 'já foi paga'),
    (9, '{}', 'comandas', jsonb_build_object('agendamentoId', v_a, 'status', 'finalizada'), 'dono', 'approved', null),
    (10, '{"close_comandas": false, "reopen_comandas": true}', null, null, 'barbeiro', 'approved', null)
  ) v(n, perms, ent, reg, quem, novo, recusa) loop
    begin
      update public.organization_members set permissions = r.perms where id = v_mem;
      if r.ent is not null then insert into public.mgmt_records(organization_id, entity, record_id, data) values (v_org, r.ent, 'r1', r.reg); end if;
      if r.n = 8 then insert into public.mgmt_records(organization_id, entity, record_id, data) values (v_org, 'agenda', 'ag-local', jsonb_build_object('appIds', jsonb_build_array(v_a))); end if;
      perform set_config('request.jwt.claims', json_build_object('sub', case r.quem when 'dono' then v_dono else v_user end, 'role', 'authenticated')::text, true);
      execute 'set local role authenticated';
      update public.appointments set status = r.novo where id = v_a;
      if not found then raise exception 'nenhuma linha'; end if;
      raise exception 'ACEITO';
    exception when others then
      if (r.recusa is null and sqlerrm = 'ACEITO') or (r.recusa is not null and position(r.recusa in sqlerrm) > 0) then v_ok := v_ok + 1;
      else v_res := v_res || format(' %s FALHOU (%s)', r.n, sqlerrm); end if;
    end;
    reset role;
  end loop;
  -- 11) o dono libera pela RPC e a lista da equipe mostra; 12) por padrão vem desligada
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  if not (select (permissions ->> 'reopen_comandas')::boolean from public.list_team_v1(v_org) where id = v_mem) then v_ok := v_ok + 1; else v_res := v_res || ' 12 FALHOU'; end if;
  perform public.set_member_permissions_v1(v_mem, '{"reopen_comandas": true}');
  if (select (permissions ->> 'reopen_comandas')::boolean from public.list_team_v1(v_org) where id = v_mem) then v_ok := v_ok + 1; else v_res := v_res || ' 11 FALHOU'; end if;
  raise exception 'RESULTADO: %/12%', v_ok, v_res;
end $t$;
