-- Testes da gestão no Supabase (rodar após 20261219300000; tudo é desfeito no final).
do $$
declare v_org uuid; v_owner uuid; v_outra uuid; n int; r text[] := '{}'; ok boolean;
begin
  select m.organization_id, m.user_id into v_org, v_owner from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.role = 'owner' and m.status = 'active' and o.status = 'active' limit 1;
  select id into v_outra from public.organizations where id <> v_org limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into public.mgmt_records (organization_id, entity, record_id, data) values (v_org, 'clientes', 'teste-1', '{"nome":"A"}');
  insert into public.mgmt_records (organization_id, entity, record_id, data) values (v_org, 'clientes', 'teste-1', '{"nome":"B"}')
    on conflict (organization_id, entity, record_id) do update set data = excluded.data;
  select count(*) into n from public.mgmt_records where organization_id = v_org and record_id = 'teste-1';
  r := r || text ('upsert pelo ID sem duplicar: ' || (n = 1));
  begin insert into public.mgmt_records (organization_id, entity, record_id, data) values (v_outra, 'clientes', 'x', '{}'); ok := false; exception when others then ok := true; end;
  r := r || text ('outra barbearia recusada: ' || ok);
  begin delete from public.mgmt_records where record_id = 'teste-1'; ok := false; exception when others then ok := true; end;
  r := r || text ('apagar recusado: ' || ok);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.mgmt_records where organization_id = v_org;
  r := r || text ('outra conta não vê: ' || (n = 0));
  execute 'reset role';
  select count(*) into n from private.mgmt_records_history where organization_id = v_org and record_id = 'teste-1';
  r := r || text ('versão anterior no histórico: ' || (n = 1));
  raise exception 'RESULTADO %', array_to_string(r, ' | ');
end $$;
