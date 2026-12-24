-- Visagismo. Roda no Postgres local com supabase/salon/local/seed_fixture.sql e as migrações visagismo, visagismo_ferramenta, visagismo_diagnostico e visagismo_dossie. Só dados fictícios.
-- Tudo é desfeito no fim: a exceção RESULTADO traz o placar.
do $t$
declare
  v_org uuid := '22222222-0000-4000-8000-000000000001'; v_outra uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_dono uuid := '11111111-0000-4000-8000-000000000001'; v_barb uuid := '11111111-0000-4000-8000-000000000002';
  v_cli uuid := '11111111-0000-4000-8000-000000000003'; v_adm uuid := '5204a826-4994-4393-bf68-c04b7b3b3fb0';
  v_dono_outra uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_mem uuid := '33333333-0000-4000-8000-000000000003';
  p_barb uuid := '44444444-0000-4000-8000-000000000003'; v_srv uuid := '55555555-0000-4000-8000-000000000005';
  c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); v_id uuid; v_id2 uuid; n int; u uuid;
  a text; r text; s text; j jsonb; v_ok int := 0; v_res text := '';
begin
  a := v_org || '/a.jpg'; r := v_org || '/r.jpg'; s := v_org || '/s.jpg';
  set local session_replication_role = replica;
  insert into public.clients(id, organization_id, name, phone) values (c1, v_org, 'Cliente Um', '11900000001'), (c2, v_org, 'Cliente Dois', '11900000002');
  insert into public.appointments(organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
    values (v_org, p_barb, c1, v_srv, now(), 30, 'completed', 'Teste');
  insert into public.mgmt_records(organization_id, entity, record_id, data) values (v_org, 'clientes', 'cli-local', jsonb_build_object('appId', c1));
  set local session_replication_role = origin;

  -- dono registra
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true); execute 'set local role authenticated';
  insert into storage.objects(bucket_id, name) values ('visagismo', a), ('visagismo', r), ('visagismo', s);
  begin insert into storage.objects(bucket_id, name) values ('visagismo', v_outra || '/x.jpg'); v_res := v_res || ' 1FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform public.save_visagismo_v1(v_org, 'cmd-1', 'cli-local', null, current_date, 'Dono', '{}', jsonb_build_object('antes1', a)); v_res := v_res || ' 2FALHOU';
  exception when others then if sqlerrm like '%autorizou%' then v_ok := v_ok + 1; else v_res := v_res || ' 2:' || sqlerrm; end if; end;
  v_id := public.save_visagismo_v1(v_org, 'cmd-1', 'cli-local', null, current_date, 'Dono', '{"rosto":"Oval","recomendacao":" Laterais baixas ","observacoes":"  "}', jsonb_build_object('antes1', a), true);
  v_id2 := public.save_visagismo_v1(v_org, 'cmd-1', 'cli-local', null, current_date, 'Dono', '{"rosto":"Oval","recomendacao":"Laterais baixas"}', jsonb_build_object('resultado', r));
  select count(*) into n from public.visagismo where photos = jsonb_build_object('antes1', a, 'resultado', r) and diagnosis = '{"rosto":"Oval","recomendacao":"Laterais baixas"}';
  if v_id = v_id2 and n = 1 then v_ok := v_ok + 1; else v_res := v_res || ' 3FALHOU'; end if;
  begin perform public.save_visagismo_v1(v_org, 'cmd-9', 'x', null, current_date, null, '{"cpf":"1"}'); v_res := v_res || ' 4FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform public.save_visagismo_v1(v_org, 'cmd-9', 'x', null, current_date, null, '{}', jsonb_build_object('antes1', v_outra || '/x.jpg'), true); v_res := v_res || ' 5FALHOU'; exception when others then v_ok := v_ok + 1; end;
  perform public.save_visagismo_v1(v_org, 'cmd-2', c2::text, c2, current_date, null, '{"rosto":"Redondo"}', jsonb_build_object('resultado', s), true);
  begin insert into public.visagismo(organization_id, comanda_id, mgmt_client_id, attended_on) values (v_org, 'z', 'z', current_date); v_res := v_res || ' 6FALHOU'; exception when others then v_ok := v_ok + 1; end;
  if (select count(*) from public.list_visagismo_summary_v1(v_org)) = 2 and (select count(*) from public.list_visagismo_summary_v1(v_org, c1)) = 1 then v_ok := v_ok + 1; else v_res := v_res || ' 7FALHOU'; end if;

  -- barbeiro sem a permissão, dono de outra barbearia, equipe BLS e cliente: nada
  foreach u in array array[v_barb, v_dono_outra, v_adm, v_cli] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    select count(*) into n from public.visagismo;
    n := n + (select count(*) from storage.objects where bucket_id = 'visagismo');
    begin perform public.list_visagismo_summary_v1(v_org); n := n + 100; exception when others then null; end;
    begin perform public.save_visagismo_v1(v_org, 'cmd-1', 'x', null, current_date, null, '{}'); n := n + 100; exception when others then null; end;
    begin perform public.delete_visagismo_v1(v_id); n := n + 100; exception when others then null; end;
    begin perform public.remove_visagismo_photo_v1(v_id, 'antes1'); n := n + 100; exception when others then null; end;
    begin insert into storage.objects(bucket_id, name) values ('visagismo', v_org || '/' || u || '.jpg'); n := n + 100; exception when others then null; end;
    if n = 0 then v_ok := v_ok + 1; else v_res := v_res || format(' 8 %s FALHOU(%s)', u, n); end if;
  end loop;
  execute 'reset role'; perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  n := 0; begin perform 1 from public.visagismo; n := 1; exception when others then null; end;
  begin perform public.list_visagismo_summary_v1(v_org); n := 1; exception when others then null; end;
  begin if (select count(*) from storage.objects where bucket_id = 'visagismo') > 0 then n := 1; end if; exception when others then null; end;
  if n = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 9FALHOU'; end if;
  execute 'reset role';

  -- barbeiro liberado: só o resumo e as fotos do cliente que atendeu
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true); execute 'set local role authenticated';
  perform public.set_member_permissions_v1(v_mem, '{"view_visagismo": true}');
  perform set_config('request.jwt.claims', json_build_object('sub', v_barb, 'role', 'authenticated')::text, true);
  if (select string_agg(client_name || face_shape || recommendation || result_path, '|') from public.list_visagismo_summary_v1(v_org)) = 'Cliente UmOvalLaterais baixas' || r then v_ok := v_ok + 1; else v_res := v_res || ' 10FALHOU'; end if;
  if (select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'visagismo') = a || ',' || r and (select count(*) from public.visagismo) = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 11FALHOU'; end if;
  delete from storage.objects where bucket_id = 'visagismo'; get diagnostics n = row_count;
  if n = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 12FALHOU'; end if;

  -- dono tira fotos e apaga o registro
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  delete from storage.objects where bucket_id = 'visagismo' and name in (a, r); get diagnostics n = row_count;
  perform public.remove_visagismo_photo_v1(v_id, 'antes1'); perform public.remove_visagismo_photo_v1(v_id, 'resultado');
  if n = 2 and (select photos = '{}' and photo_consent_at is null from public.visagismo where id = v_id) then v_ok := v_ok + 1; else v_res := v_res || ' 13FALHOU'; end if;
  perform public.delete_visagismo_v1(v_id);
  if not exists (select 1 from public.visagismo where id = v_id) then v_ok := v_ok + 1; else v_res := v_res || ' 14FALHOU'; end if;
  -- diagnóstico completo: aceita as respostas novas; saúde só com autorização; chave, tipo ou lista errada é recusada
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  n := 0;
  begin perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"saude":["Caspa"]}'); n := n + 1; exception when others then if sqlerrm not like '%saúde%' then n := n + 1; end if; end;
  begin perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"rosto":["Oval"]}'); n := n + 1; exception when others then null; end;
  begin perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"usa":[{"a":1}]}'); n := n + 1; exception when others then null; end;
  begin perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"saude":"Caspa"}', '{}', true); n := n + 1; exception when others then null; end;
  begin perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"rosto":null}'); n := n + 1; exception when others then null; end;
  perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"servico":"Cabelo","cabelo_tipo":"2B","cabelo_cor":"5.0 Castanho claro","cabelo_brancos":"25%","gosta":" Volume ","imagem":"Austero","caracteristicas":["Seriedade"],"usa":[],"saude":["Caspa","Ressecamento"]}', '{}', true);
  if n = 0 and exists (select 1 from public.visagismo where comanda_id = 'cmd-3' and health_consent_at is not null and photo_consent_at is null
      and diagnosis = '{"servico":"Cabelo","cabelo_tipo":"2B","cabelo_cor":"5.0 Castanho claro","cabelo_brancos":"25%","gosta":"Volume","imagem":"Austero","caracteristicas":["Seriedade"],"saude":["Caspa","Ressecamento"]}') then v_ok := v_ok + 1; else v_res := v_res || format(' 17FALHOU(%s)', n); end if;
  perform public.save_visagismo_v1(v_org, 'cmd-3', c2::text, c2, current_date, null, '{"cabelo_tipo":"2B"}');
  if (select health_consent_at is null from public.visagismo where comanda_id = 'cmd-3') then v_ok := v_ok + 1; else v_res := v_res || ' 18FALHOU'; end if;

  -- "Usar visagismo": nasce desligado; o dono liga; barbeiro e dono de outra barbearia não mudam
  n := 0; if (select visagismo_enabled from public.app_settings where organization_id = v_org) then n := 1; end if;
  foreach u in array array[v_barb, v_dono_outra, v_dono] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    update public.app_settings set visagismo_enabled = true where organization_id = v_org;
    if found <> (u = v_dono) then n := n + 1; end if;
  end loop;
  if n = 0 and (select visagismo_enabled from public.app_settings where organization_id = v_org) then v_ok := v_ok + 1; else v_res := v_res || ' 16FALHOU'; end if;

  -- projeto e dossiê: só gera completo; o cliente só vê depois do código, e só o dele
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  execute 'reset role'; set local session_replication_role = replica;
  update public.clients set phone = '11900000077' where id = c1;
  insert into public.profiles(id, phone) values (v_cli, '(11) 90000-0077'), (v_dono_outra, '11911111111') on conflict (id) do update set phone = excluded.phone;
  set local session_replication_role = origin; execute 'set local role authenticated';
  select jsonb_object_agg(k, v_org || '/' || k || '.jpg') into j from unnest(array['antes1', 'antes2', 'antes3', 'resultado', 'depois2', 'depois3']) k;
  insert into storage.objects(bucket_id, name) select 'visagismo', value from jsonb_each_text(j);
  v_id := public.save_visagismo_v2(v_org, 'cmd-5', 'cli-local', null, current_date, 'Dono', '{"servico":"Cabelo","saude":["Caspa"],"observacoes":"Interno"}', j - 'depois3', true, false, true);
  n := 0;
  begin perform public.finish_visagismo_v1(v_id); n := n + 1; exception when others then if sqlerrm not like 'Faltam fotos%' then n := n + 1; end if; end;
  perform public.save_visagismo_v2(v_org, 'cmd-5', 'cli-local', null, current_date, 'Dono', '{"servico":"Cabelo","saude":["Caspa"],"observacoes":"Interno"}', j, true, false);
  begin perform public.finish_visagismo_v1(v_id); n := n + 1; exception when others then if sqlerrm not like 'Preencha a ficha%' then n := n + 1; end if; end;
  begin perform public.save_visagismo_project_v1(v_id, '{"cpf":"1"}'); n := n + 1; exception when others then null; end;
  perform public.save_visagismo_project_v1(v_id, '{"corte_tipo":["Social"],"retorno":"15 dias","corte_descricao":" "}');
  if n = 0 and (select project = '{"corte_tipo":["Social"],"retorno":"15 dias"}' from public.visagismo where id = v_id) then v_ok := v_ok + 1; else v_res := v_res || format(' 19FALHOU(%s)', n); end if;
  -- sem conta ligada não há o que liberar; com conta, o gestor vê o e-mail e só libera a conta que viu
  n := 0;
  begin perform public.release_visagismo_v1(v_id, v_cli, true); n := n + 1; exception when others then if sqlerrm not like 'Gere o PDF%' then n := n + 1; end if; end;
  perform public.finish_visagismo_v1(v_id);
  if public.get_visagismo_account_v1(v_id) <> '{"in_app":true,"account":null}' then n := n + 1; end if;
  begin perform public.release_visagismo_v1(v_id, v_cli, true); n := n + 1; exception when others then if sqlerrm not like 'A conta ligada%' then n := n + 1; end if; end;
  execute 'reset role'; update public.clients set auth_user_id = v_cli where id = c1; update auth.users set email_confirmed_at = null where id = v_cli; execute 'set local role authenticated';
  begin perform public.release_visagismo_v1(v_id, v_dono_outra, true); n := n + 1; exception when others then if sqlerrm not like 'A conta ligada%' then n := n + 1; end if; end;
  begin perform public.release_visagismo_v1(v_id, v_cli, true); n := n + 1; exception when others then if sqlerrm not like '%confirmou o e-mail%' then n := n + 1; end if; end;
  execute 'reset role'; update auth.users set email_confirmed_at = now() where id = v_cli; execute 'set local role authenticated';
  j := public.get_visagismo_account_v1(v_id) -> 'account';
  if n = 0 and j ->> 'user_id' = v_cli::text and j ->> 'email' is not null and not (j ->> 'released')::boolean then v_ok := v_ok + 1; else v_res := v_res || format(' 20FALHOU(%s %s)', n, j); end if;
  -- antes de liberar, a conta ligada não vê nada nem libera a si mesma
  perform set_config('request.jwt.claims', json_build_object('sub', v_cli, 'role', 'authenticated')::text, true);
  n := (select count(*) from storage.objects where bucket_id = 'visagismo');
  begin perform public.release_visagismo_v1(v_id, v_cli, true); n := n + 1; exception when others then null; end;
  begin perform public.get_visagismo_account_v1(v_id); n := n + 1; exception when others then null; end;
  if n = 0 and public.list_my_visagismos_v1() = '[]' then v_ok := v_ok + 1; else v_res := v_res || format(' 21FALHOU(%s)', n); end if;
  -- liberado: vê o dossiê e as 6 fotos, sem as observações, sem o termo assinado e sem a tabela
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  insert into storage.objects(bucket_id, name) values ('visagismo', v_org || '/termo.jpg');
  perform public.save_visagismo_v2(v_org, 'cmd-5', 'cli-local', null, current_date, 'Dono', '{"servico":"Cabelo","saude":["Caspa"],"observacoes":"Interno"}', jsonb_build_object('termo', v_org || '/termo.jpg'), true, false);
  if not (public.release_visagismo_v1(v_id, v_cli, true) #>> '{account,released}')::boolean then v_res := v_res || ' 22aFALHOU'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_cli, 'role', 'authenticated')::text, true);
  j := public.list_my_visagismos_v1();
  if jsonb_array_length(j) = 1 and not (j #> '{0,photos}') ? 'termo' and j #>> '{0,project,retorno}' = '15 dias' and j #> '{0,diagnosis}' = '{"servico":"Cabelo","saude":["Caspa"]}'
     and (select count(*) from storage.objects where bucket_id = 'visagismo') = 6 and (select count(*) from public.visagismo) = 0 then v_ok := v_ok + 1; else v_res := v_res || format(' 22FALHOU(%s)', j); end if;
  begin perform public.get_visagismo_dossier_v1(v_id); v_res := v_res || ' 23FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- o cadastro passa para outra conta: nenhuma das duas vê até liberar de novo; o gestor também pode tirar
  execute 'reset role'; update public.clients set auth_user_id = v_dono_outra where id = c1; execute 'set local role authenticated';
  n := jsonb_array_length(public.list_my_visagismos_v1()) + (select count(*) from storage.objects where bucket_id = 'visagismo');
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono_outra, 'role', 'authenticated')::text, true);
  n := n + jsonb_array_length(public.list_my_visagismos_v1());
  execute 'reset role'; update public.clients set auth_user_id = v_cli where id = c1; execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  perform public.release_visagismo_v1(v_id, null, false);
  perform set_config('request.jwt.claims', json_build_object('sub', v_cli, 'role', 'authenticated')::text, true);
  n := n + jsonb_array_length(public.list_my_visagismos_v1());
  if n = 0 then v_ok := v_ok + 1; else v_res := v_res || format(' 24FALHOU(%s)', n); end if;
  -- profissional com permissão e agendamento: histórico feito por outro, com as 6 fotos, o termo e a saúde; sem agendamento ou sem permissão, nada
  perform set_config('request.jwt.claims', json_build_object('sub', v_barb, 'role', 'authenticated')::text, true);
  j := public.get_visagismo_dossier_v1(v_id); n := (select count(*) from storage.objects where bucket_id = 'visagismo' and name in (select value from jsonb_each_text(j -> 'photos'))) - 7;
  begin perform public.get_visagismo_dossier_v1((select id from public.list_visagismo_summary_v1(v_org) where client_id = c2)); n := n + 1; exception when others then null; end;
  if exists (select 1 from public.list_visagismo_summary_v1(v_org) where client_id = c2) then n := n + 1; end if;
  execute 'reset role'; set local session_replication_role = replica; update public.appointments set status = 'cancelled' where client_id = c1; set local session_replication_role = origin; execute 'set local role authenticated';
  begin perform public.get_visagismo_dossier_v1(v_id); n := n + 1; exception when others then null; end;
  if (select count(*) from storage.objects where bucket_id = 'visagismo') > 0 then n := n + 1; end if;
  if n = 0 and j -> 'diagnosis' = '{"servico":"Cabelo","saude":["Caspa"],"observacoes":"Interno"}' then v_ok := v_ok + 1; else v_res := v_res || format(' 25FALHOU(%s %s)', n, j -> 'diagnosis'); end if;
  -- cliente recusou as fotos: diagnóstico, termo e PDF seguem sem elas; foto é recusada; sem escolha não gera PDF
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true); n := 0;
  insert into storage.objects(bucket_id, name) values ('visagismo', v_org || '/t2.jpg'), ('visagismo', v_org || '/f2.jpg');
  v_id2 := public.save_visagismo_v2(v_org, 'cmd-6', c2::text, c2, current_date, 'Dono', '{"servico":"Barba"}');
  perform public.save_visagismo_project_v1(v_id2, '{"barba_tipo":["Curta"]}');
  begin perform public.finish_visagismo_v1(v_id2); n := n + 1; exception when others then if sqlerrm not like 'Registre a escolha%' then n := n + 1; end if; end;
  begin perform public.save_visagismo_v2(v_org, 'cmd-6', c2::text, c2, current_date, 'Dono', '{"servico":"Barba"}', jsonb_build_object('antes1', v_org || '/f2.jpg'), false, true); n := n + 1; exception when others then if sqlerrm not like '%não autorizou%' then n := n + 1; end if; end;
  perform public.save_visagismo_v2(v_org, 'cmd-6', c2::text, c2, current_date, 'Dono', '{"servico":"Barba"}', jsonb_build_object('termo', v_org || '/t2.jpg'), false, true);
  perform public.finish_visagismo_v1(v_id2);
  if n = 0 and (select not allow_archive and allow_promo and image_choice_at is not null and photo_consent_at is null and dossier_at is not null from public.visagismo where id = v_id2) then v_ok := v_ok + 1; else v_res := v_res || format(' 26FALHOU(%s)', n); end if;
  -- voltou atrás: as fotos saem do registro na mesma gravação
  perform public.save_visagismo_v2(v_org, 'cmd-5', 'cli-local', null, current_date, 'Dono', '{"servico":"Cabelo"}', '{"antes1":null,"antes2":null,"antes3":null,"resultado":null,"depois2":null,"depois3":null}', false, false);
  if (select photos = jsonb_build_object('termo', v_org || '/termo.jpg') and photo_consent_at is null and dossier_at is not null from public.visagismo where id = v_id) then v_ok := v_ok + 1; else v_res := v_res || ' 27FALHOU'; end if;
  execute 'reset role';
  if not (select public from storage.buckets where id = 'visagismo') then v_ok := v_ok + 1; else v_res := v_res || ' 15FALHOU'; end if;
  raise exception 'RESULTADO: %/30 %', v_ok, v_res;
end $t$;
