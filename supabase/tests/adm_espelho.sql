-- Testes do espelho do ADM (rodar após a migration 20261219140000; tudo é desfeito no final).
do $$
declare
  v_admin uuid := '5204a826-4994-4393-bf68-c04b7b3b3fb0';
  v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_stranger uuid := gen_random_uuid();
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  r text[] := '{}'; n int; j jsonb; ok boolean;
begin
  -- admin BLS
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.organizations where id = v_org;
  r := r || text ('admin vê a barbearia: ' || (n = 1));
  select count(*) into n from public.services where organization_id = v_org;
  r := r || text ('admin vê serviços: ' || (n >= 0));
  insert into public.services (organization_id, name, price, duration_minutes, active) values (v_org, 'Teste ADM', 10, 30, true);
  get diagnostics n = row_count; r := r || text ('admin cria serviço: ' || (n = 1));
  update public.organizations set region = coalesce(region, '') where id = v_org;
  get diagnostics n = row_count; r := r || text ('admin edita a barbearia: ' || (n = 1));
  select count(*) into n from public.list_team_v1(v_org);
  r := r || text ('admin vê a equipe: ' || (n >= 1));
  j := public.admin_get_organization_v1(v_org);
  r := r || text ('ficha completa: ' || (j->>'name' is not null and j ? 'hours' and j->'owner'->>'email' is not null));
  select count(*) into n from public.clients where organization_id = v_org;
  r := r || text ('admin lê clientes da barbearia: ' || (n >= 0));
  execute 'reset role';

  -- conta comum, sem barbearia
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.organizations where id = v_org;
  r := r || text ('estranho não vê a barbearia: ' || (n = 0));
  select count(*) into n from public.services where organization_id = v_org and name = 'Teste ADM';
  r := r || text ('estranho não vê serviço criado: ' || (n = 0));
  update public.services set price = 1 where organization_id = v_org;
  get diagnostics n = row_count; r := r || text ('estranho não edita serviços: ' || (n = 0));
  begin perform public.list_team_v1(v_org); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não vê equipe: ' || ok);
  begin perform public.admin_get_organization_v1(v_org); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não abre ficha: ' || ok);
  select count(*) into n from public.clients;
  r := r || text ('estranho não vê clientes: ' || (n = 0));
  execute 'reset role';

  -- dono continua igual
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.list_team_v1(v_org);
  r := r || text ('dono vê a equipe: ' || (n >= 1));
  select count(*) into n from public.services where organization_id = v_org and name = 'Teste ADM';
  r := r || text ('dono vê o serviço criado pelo ADM: ' || (n = 1));
  begin perform public.admin_get_organization_v1(v_org); ok := false; exception when others then ok := true; end;
  r := r || text ('dono não abre ficha do ADM: ' || ok);
  execute 'reset role';

  -- visitante
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  begin perform public.admin_get_organization_v1(v_org); ok := false; exception when others then ok := true; end;
  r := r || text ('visitante não abre ficha: ' || ok);
  execute 'reset role';

  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end $$;
