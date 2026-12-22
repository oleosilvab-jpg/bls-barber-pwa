-- Testes da importação completa (rodar após 20261222070000; tudo é desfeito pelo raise no final).
do $$
declare
  v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_c uuid; v_a uuid; v_s uuid; v_p uuid; v_k uuid; j jsonb; r text[] := '{}'; ok boolean; n int; v_cli uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_c := public.start_import_v2(v_org, 'clients', 'teste.xlsx');
  j := public.import_rows_v2(v_c, '[{"line":2,"name":"Teste Importa Um","phone":"(11) 97777-1001","points":"350","plan":"Clube mensal"},
                                    {"line":3,"name":"Teste Importa Um","phone":"11 7777-1001"}]');
  r := r || text ('cliente criado e celular sem o 9 junta: ' || ((j->>'created')::int = 1 and (j->>'existing')::int = 1));
  select id into v_cli from public.clients where organization_id = v_org and name = 'Teste Importa Um';
  j := public.import_rows_v2(v_c, '[{"line":4,"name":"Teste Sem Fone"},{"line":5,"name":"Teste Sem Fone"}]');
  r := r || text ('mesmo nome sem telefone não junta e avisa: ' || ((j->>'created')::int = 2 and jsonb_array_length(j->'warnings') = 1));
  r := r || text ('pontos e plano nas observações: ' || exists (select 1 from public.clients where id = v_cli and notes like '%Pontos/ranking: 350%' and notes like '%Plano/assinatura: Clube mensal%'));

  v_a := public.start_import_v2(v_org, 'appointments', 'teste.xlsx', '{"sales_from_completed":true}');
  j := public.import_rows_v2(v_a, ('[{"line":2,"date":"2026-11-03","time":"14:30","client":"Teste Importa Um","phone":"11977771001","service":"Corte","amount":"45","payment":"Pix"},
     {"line":3,"date":"2026-11-04","time":"10:00","client":"Teste Importa Dois","status":"Faltou"},
     {"line":4,"date":"' || to_char(current_date + 20, 'YYYY-MM-DD') || '","time":"09:00","client":"Teste Importa Um","phone":"11977771001"},
     {"line":5,"date":"2026-11-05","time":"25:99","client":"X"}]')::jsonb);
  r := r || text ('agenda: 3 criados e 1 erro: ' || ((j->>'created')::int = 3 and jsonb_array_length(j->'errors') = 1));
  select count(*) into n from public.appointments where import_id = v_a and status = 'completed' and created_at <= starts_at;
  r := r || text ('passado concluído com created_at antigo: ' || (n = 1));
  r := r || text ('faltou vira cancelado: ' || exists (select 1 from public.appointments where import_id = v_a and status = 'cancelled'));
  r := r || text ('futuro confirmado: ' || exists (select 1 from public.appointments where import_id = v_a and status = 'approved' and starts_at > now()));
  r := r || text ('concluído com valor vira comanda: ' || exists (select 1 from public.mgmt_records where organization_id = v_org and entity = 'comandas'
       and data->>'importId' = v_a::text and data->>'status' = 'finalizada' and (data->>'pago')::numeric = 45 and data->>'hora' = '14:30'));
  j := public.import_rows_v2(v_a, '[{"line":2,"date":"2026-11-03","time":"14:30","client":"Teste Importa Um","phone":"11977771001","service":"Corte","amount":"45"}]');
  r := r || text ('reimportar agenda não duplica: ' || ((j->>'existing')::int = 1));

  v_s := public.start_import_v2(v_org, 'sales', 'teste.xlsx');
  j := public.import_rows_v2(v_s, '[{"line":9,"date":"2026-10-02","client":"Teste Sem Fone","amount":"10"}]');
  r := r || text ('nome com dois cadastros: venda entra sem cliente e avisa: ' || (jsonb_array_length(j->'warnings') = 1
       and exists (select 1 from public.imported_sales where import_id = v_s and client_id is null)));
  j := public.import_rows_v2(v_s, '[{"line":2,"date":"2026-10-01","time":"11:00","client":"Teste Importa Um","service":"Barba","professional":"","amount":"30","payment":"Dinheiro"}]');
  r := r || text ('venda vira comanda finalizada: ' || exists (select 1 from public.mgmt_records m join public.imported_sales s on s.gestao_record_id = m.record_id
       where m.organization_id = v_org and m.entity = 'comandas' and s.import_id = v_s and m.data->>'data' = '2026-10-01' and m.data->>'barbeiroId' <> ''));

  v_p := public.start_import_v2(v_org, 'products', null);
  j := public.import_rows_v2(v_p, '[{"line":2,"name":"Pomada Teste Importa","price":"35","stock":"12"},{"line":3,"name":"pomada teste importa","price":"30","stock":"1"}]');
  r := r || text ('produto com estoque, repetido ignorado: ' || ((j->>'created')::int = 1 and (j->>'existing')::int = 1
       and exists (select 1 from public.mgmt_records where organization_id = v_org and entity = 'produtos' and data->>'importId' = v_p::text and (data->>'quantidadeInicial')::numeric = 12)));

  v_k := public.start_import_v2(v_org, 'packages', null);
  j := public.import_rows_v2(v_k, '[{"line":2,"client":"Teste Importa Um","phone":"11977771001","name":"4 cortes","hair":"2","beard":"0"},{"line":3,"client":"Sem Creditos","hair":"0","beard":"0"}]');
  r := r || text ('pacote com créditos restantes: ' || ((j->>'created')::int = 1 and jsonb_array_length(j->'errors') = 1
       and exists (select 1 from public.mgmt_records where organization_id = v_org and entity = 'pacotes' and data->>'importId' = v_k::text and (data->>'creditosCabelo')::int = 2 and data->>'status' = 'Ativo')));

  j := public.send_import_to_gestao_v1(v_s);
  r := r || text ('levar para a Gestão não duplica: ' || ((j->>'sent')::int = 0));

  -- Desfazer
  j := public.undo_import_v2(v_a);
  r := r || text ('desfazer agenda apaga os agendamentos: ' || not exists (select 1 from public.appointments where import_id = v_a));
  r := r || text ('desfazer agenda cancela a comanda: ' || exists (select 1 from public.mgmt_records where organization_id = v_org and entity = 'comandas' and data->>'importId' = v_a::text and data->>'status' = 'cancelada'));
  j := public.undo_import_v2(v_k);
  r := r || text ('desfazer pacote cancela: ' || exists (select 1 from public.mgmt_records where organization_id = v_org and entity = 'pacotes' and data->>'importId' = v_k::text and data->>'status' = 'Cancelado'));
  j := public.undo_import_v2(v_p);
  r := r || text ('desfazer produto tira do catálogo: ' || exists (select 1 from public.mgmt_records where organization_id = v_org and entity = 'catalogo' and data->>'importId' = v_p::text and (data->>'excluido')::boolean));

  -- Estranhos
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.start_import_v2(v_org, 'appointments', null); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não importa: ' || ok);
  begin perform public.import_rows_v2(v_s, '[{"line":1,"date":"2026-10-01","amount":"1"}]'); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não usa importação alheia: ' || ok);
  begin perform public.undo_import_v2(v_s); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não desfaz: ' || ok);
  execute 'reset role';
  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end $$;
