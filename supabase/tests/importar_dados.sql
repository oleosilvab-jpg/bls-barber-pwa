-- Testes da importação de dados (rodar após 20261219180000; tudo é desfeito pelo raise no final).
do $$
declare
  v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_imp uuid; v_imp2 uuid; v_imp3 uuid; j jsonb; r text[] := '{}'; ok boolean; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- Clientes
  v_imp := public.start_import_v1(v_org, 'clients', 'clientes.xlsx');
  j := public.import_rows_v1(v_imp, '[
    {"line":2,"name":"Importado Um","phone":"(11) 97777-0001","email":"um@exemplo.com","city":"São Paulo"},
    {"line":3,"name":"Importado Dois","phone":"+55 11 97777-0002"},
    {"line":4,"name":"Mesmo Telefone","phone":"11977770001","neighborhood":"Centro"},
    {"line":5,"name":"Sem Telefone"},
    {"line":6,"name":""}]');
  r := r || text ('clientes criados 3: ' || ((j->>'created')::int = 3));
  r := r || text ('telefone repetido reaproveita: ' || ((j->>'existing')::int = 1));
  r := r || text ('linha sem nome vira erro com a linha: ' || ((j->'errors'->0->>'line')::int = 6));
  select count(*) into n from public.clients where organization_id = v_org and phone like '%97777-0001' and neighborhood = 'Centro';
  r := r || text ('completa campo em branco: ' || (n = 1));
  j := public.import_rows_v1(v_imp, '[{"line":2,"name":"Importado Um","phone":"11977770001"},{"line":5,"name":"Sem Telefone"}]');
  r := r || text ('reimportar não duplica: ' || ((j->>'created')::int = 0 and (j->>'existing')::int = 2));

  -- Serviços
  v_imp2 := public.start_import_v1(v_org, 'services', null);
  j := public.import_rows_v1(v_imp2, '[{"line":2,"name":"Corte Importado X","price":"45.5","duration":"40"},
    {"line":3,"name":"corte importado x","price":"50"},{"line":4,"name":"Sem preço"}]');
  r := r || text ('serviço criado, repetido ignorado, sem preço erro: ' || ((j->>'created')::int = 1 and (j->>'existing')::int = 1 and jsonb_array_length(j->'errors') = 1));

  -- Faturamento
  v_imp3 := public.start_import_v1(v_org, 'sales', 'faturamento.csv');
  j := public.import_rows_v1(v_imp3, '[
    {"line":2,"date":"2026-11-03","client":"Importado Um","phone":"11977770001","service":"Corte","professional":"Leo","amount":"45","payment":"Pix"},
    {"line":3,"date":"2026-11-03","client":"Importado Um","service":"Corte","professional":"Leo","amount":"45","payment":"Pix","dup":"1"},
    {"line":4,"date":"2026-11-04","client":"Fulano","amount":"30"},
    {"line":5,"date":"31/02/2026","amount":"30"},
    {"line":6,"date":"2026-11-05","amount":"abc"}]');
  r := r || text ('faturamento 3 lançamentos e 2 erros: ' || ((j->>'created')::int = 3 and jsonb_array_length(j->'errors') = 2));
  select count(*) into n from public.imported_sales where import_id = v_imp3 and client_id is not null;
  r := r || text ('liga ao cliente pelo telefone ou nome: ' || (n = 2));
  j := public.import_rows_v1(v_imp3, '[{"line":2,"date":"2026-11-03","client":"Importado Um","service":"Corte","professional":"Leo","amount":"45","payment":"Pix"}]');
  r := r || text ('reimportar faturamento não duplica: ' || ((j->>'existing')::int = 1));
  select count(*) into n from public.imported_sales where organization_id = v_org;
  r := r || text ('gestor lê o faturamento: ' || (n >= 3));
  begin insert into public.imported_sales (organization_id, sold_on, amount, row_hash) values (v_org, current_date, 1, 'x'); ok := false;
  exception when others then ok := true; end;
  r := r || text ('gravar direto na tabela recusado: ' || ok);

  -- Desfazer
  j := public.undo_import_v1(v_imp);
  select count(*) into n from public.clients where import_id = v_imp;
  r := r || text ('desfazer remove os clientes importados: ' || ((j->>'removed')::int = 3 and n = 0));
  begin perform public.import_rows_v1(v_imp, '[]'); ok := false; exception when others then ok := true; end;
  r := r || text ('importação desfeita não aceita mais linhas: ' || ok);
  j := public.undo_import_v1(v_imp3);
  r := r || text ('desfazer faturamento: ' || ((j->>'removed')::int = 3));

  -- Estranhos
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.start_import_v1(v_org, 'clients', null); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não importa: ' || ok);
  begin perform public.import_rows_v1(v_imp2, '[{"line":1,"name":"Hack","price":"1"}]'); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não usa importação alheia: ' || ok);
  select count(*) into n from public.data_imports where organization_id = v_org;
  r := r || text ('estranho não vê importações: ' || (n = 0));
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  begin perform public.start_import_v1(v_org, 'clients', null); ok := false; exception when others then ok := true; end;
  r := r || text ('visitante não importa: ' || ok);
  execute 'reset role';
  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end $$;
