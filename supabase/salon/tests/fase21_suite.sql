-- Testes da Fase 2.1 (rodar só em banco LOCAL, depois das 8 migrações e do seed_fixture.sql).
-- Antecedência de 24 h do cliente Barber, identidade por produto e portabilidade de clientes.
-- Tudo desfeito no fim (exceção de propósito).
create or replace function pg_temp.ck(p_label text, p_ok boolean) returns text language sql as
$$ select case when coalesce(p_ok, false) then 'ok      ' else 'FALHOU  ' end || p_label $$;
create or replace function pg_temp.as_user(p_uid uuid) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true) $$;

do $t$
declare
  r text[] := '{}';
  tz constant text := 'America/Sao_Paulo';
  o_ex constant uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';   -- Exclusive (fixture)
  o_b constant uuid := '22222222-0000-4000-8000-000000000001';    -- barbearia com equipe (fixture)
  u_ex constant uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  u_bo constant uuid := '11111111-0000-4000-8000-000000000001';
  u_bb constant uuid := '11111111-0000-4000-8000-000000000002';
  u_cli constant uuid := '11111111-0000-4000-8000-000000000003';
  u_adm constant uuid := '5204a826-4994-4393-bf68-c04b7b3b3fb0';
  p_ex constant uuid := '44444444-0000-4000-8000-000000000001';
  p_bo constant uuid := '44444444-0000-4000-8000-000000000002';
  p_bb constant uuid := '44444444-0000-4000-8000-000000000003';
  sv_b constant uuid := '55555555-0000-4000-8000-000000000005';
  sv_ex constant uuid := '55555555-0000-4000-8000-000000000001';
  u_s uuid := gen_random_uuid(); u_new uuid := gen_random_uuid();
  o_s uuid; s_slug text; v_j jsonb; v_err text; v_n int; v_m int; v_ts timestamptz; v_id uuid; v_ok boolean; v_imp uuid; v_rows jsonb;
  v_day date;
begin
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', e, now(), '{}', now(), now()
  from (values (u_s, 'dona-salao21@teste.local'), (u_new, 'novo21@teste.local')) x(id, e);

  -- ================= T. antecedência de 24 h do cliente (Barber) =================
  -- expediente do barbeiro 24 h por dia durante o teste, para o resultado não depender da hora em que roda
  update public.availability set start_time = '00:00', end_time = '23:59' where professional_id = p_bb;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  v_j := public.get_public_available_slots('barbearia-equipe-fixture', p_bb, sv_b, (now() at time zone tz)::date + 1);
  v_n := public.get_booking_notice_v1('barbearia-equipe-fixture');
  execute 'reset role';
  r := r || pg_temp.ck('T01 lista pública devolve notice_minutes=1440 e nenhum horário antes de agora+24h ('
       || coalesce(v_j -> 'slots' -> 0 ->> 'local_time', 'sem horário amanhã') || ')',
       (v_j ->> 'notice_minutes')::int = 1440
       and not exists (select 1 from jsonb_array_elements(v_j -> 'slots') x where (x ->> 'starts_at')::timestamptz < now() + interval '24 hours'));
  r := r || pg_temp.ck('T02 antecedência mostrada ao cliente = 1440 (piso), mesmo com 0 em Ajustes', v_n = 1440);
  update public.app_settings set min_booking_notice_minutes = 2880 where organization_id = o_b;
  r := r || pg_temp.ck('T03 com 2 dias em Ajustes o limite vira 48 h', private.client_booking_notice(o_b) = 2880);
  update public.app_settings set min_booking_notice_minutes = 0 where organization_id = o_b;

  -- pedido do cliente pelo app novo: 23 h recusado, 3 dias aceito como pendente
  v_ts := date_trunc('hour', now() + interval '23 hours');
  begin
    perform pg_temp.as_user(u_cli); execute 'set local role authenticated';
    perform * from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_bb, 'Cliente Teste', '47999990000', null, sv_b,
      v_ts, 'Rua X', '1', 'Centro', 'Itajaí', gen_random_uuid(), null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('T04 cliente a menos de 24 h recusado: ' || v_err, v_err like '%1 dia(s) de antecedência%' or v_err like '%indispon%' or v_err like '%horário%');
  v_ts := (((now() at time zone tz)::date + 3) + time '10:00') at time zone tz;
  perform pg_temp.as_user(u_cli); execute 'set local role authenticated';
  select x.booking_status into v_err from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_bb, 'Cliente Teste', '47999990000', null, sv_b,
      v_ts, 'Rua X', '1', 'Centro', 'Itajaí', gen_random_uuid(), null) x;
  execute 'reset role';
  r := r || pg_temp.ck('T05 cliente com 3 dias de antecedência entra pendente: ' || v_err, v_err = 'pending');
  -- app antigo (FlutterFlow)
  begin
    perform pg_temp.as_user(u_cli); execute 'set local role authenticated';
    perform public.submit_booking_request_v2('barbearia-equipe-fixture', p_bb, 'Cliente Teste', '47999990000', null, sv_b,
      date_trunc('hour', now() + interval '12 hours'), 'Rua X', '1', 'Centro', 'Itajaí', null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('T06 app antigo (daqui a 12 h, dentro do expediente) barrado pela antecedência: ' || left(v_err, 90), v_err like '%antecedência%' or v_err like '%permission denied%'); -- fechado em 20261222160000
  -- cliente gravando direto "confirmado" vira pendente
  perform pg_temp.as_user(u_cli);
  insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
  select o_b, p_bb, c.id, sv_b, (((now() at time zone tz)::date + 4) + time '15:00') at time zone tz, 30, 'approved', 'x'
  from public.clients c where c.organization_id = o_b and c.auth_user_id = u_cli limit 1
  returning id into v_id;
  r := r || pg_temp.ck('T07 pedido de cliente gravado como confirmado vira pendente', (select status from public.appointments where id = v_id) = 'pending');

  -- profissional continua livre
  perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
  v_id := (public.create_client_v1(o_b, 'Cliente Balcão', '47911110000', null, null, null, null, null, null) ->> 'id')::uuid;
  v_j := public.create_manual_appointment_v1(o_b, p_bo, v_id, date_trunc('minute', now() + interval '1 hour'), array[sv_b], null);
  execute 'reset role';
  r := r || pg_temp.ck('T08 agenda manual do Pro para daqui a 1 hora: aceita', v_j ? 'ids');
  perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
  v_j := public.create_manual_appointment_v2(o_b, p_bo, v_id, date_trunc('minute', now() + interval '1 hour'), array[sv_b], 'encaixe', true);
  execute 'reset role';
  r := r || pg_temp.ck('T09 Encaixe sobreposto no mesmo horário: aceito (regra do Encaixe intacta)', v_j ? 'ids');
  perform pg_temp.as_user(u_ex); execute 'set local role authenticated';
  v_id := (public.create_client_v1(o_ex, 'Cliente Exclusive', '47922220000', null, 'Rua Y', '2', 'Centro', 'Itajaí', null) ->> 'id')::uuid;
  v_j := public.create_manual_appointment_v1(o_ex, p_ex, v_id, date_trunc('minute', now() + interval '2 hours'), array[sv_ex], null);
  execute 'reset role';
  r := r || pg_temp.ck('T10 agenda do Exclusive no mesmo dia: aceita', v_j ? 'ids');
  perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  v_j := public.get_next_public_slot_v1('barbearia-equipe-fixture', p_bb, sv_b, null);
  execute 'reset role';
  r := r || pg_temp.ck('T11 próximo horário possível do cliente (' || coalesce(v_j ->> 'date', '-') || ' ' || coalesce(v_j -> 'slot' ->> 'local_time', '') || ') respeita 24 h',
       v_j is not null and (v_j -> 'slot' ->> 'starts_at')::timestamptz >= now() + interval '24 hours');

  -- ================= I. identidade por produto =================
  r := r || pg_temp.ck('I01 contas atuais vinculadas: Exclusive, Pro (dono e barbeiro); equipe BLS fora',
       (select product from private.account_products where user_id = u_ex) = 'barber_exclusive'
       and (select product from private.account_products where user_id = u_bo) = 'barber_pro'
       and (select product from private.account_products where user_id = u_bb) = 'barber_pro'
       and not exists (select 1 from private.account_products where user_id in (u_adm, u_cli)));
  begin
    perform pg_temp.as_user(u_bb); execute 'set local role authenticated';
    perform public.register_salon_v1('Salão do Barbeiro', 'Itajaí', null, 'Barbeiro', true);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I02 conta do Barber PRO não cadastra salão: ' || v_err, v_err like '%já está cadastrado no BLS Barber PRO%');
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.register_salon_v1('Salão 2.1', 'Itajaí', null, 'Dona', true);
  execute 'reset role';
  o_s := (v_j ->> 'id')::uuid; s_slug := v_j ->> 'slug';
  update public.organizations set approval_status = 'approved', listed = true where id = o_s;
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.register_organization_v2('Barbearia da Dona', 'owner_barber', 'Itajaí', null, 'Dona', true, null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I03 conta do Salon não cadastra barbearia: ' || v_err, v_err <> 'aceitou');
  perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
  v_err := public.create_invite_link_v1(o_b, 'Dona do salão', null) ->> 'token';
  execute 'reset role';
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.accept_invite_v1(v_err);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I04 conta do Salon não entra como barbeiro numa barbearia: ' || v_err, v_err like '%já está cadastrado no BLS Salon PRO%');
  perform pg_temp.as_user(u_s); execute 'set local role authenticated'; v_j := public.get_my_product_v1(); execute 'reset role';
  r := r || pg_temp.ck('I05 get_my_product_v1 da dona do salão: ' || v_j::text, v_j ->> 'product' = 'salon_pro');
  perform pg_temp.as_user(u_cli); execute 'set local role authenticated'; v_j := public.get_my_product_v1(); execute 'reset role';
  r := r || pg_temp.ck('I06 cliente sem empresa: produto vazio (abre só a área de cliente)', v_j ->> 'product' is null);
  perform pg_temp.as_user(u_adm); execute 'set local role authenticated'; v_j := public.get_my_product_v1(); execute 'reset role';
  r := r || pg_temp.ck('I07 equipe BLS reconhecida para abrir o /adm', (v_j ->> 'is_bls_staff')::boolean);
  begin
    perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
    perform public.get_my_product_v1(); v_err := 'executou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I08 visitante não consulta produto de ninguém: ' || v_err, v_err like '%permission denied%');
  begin
    perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
    perform count(*) from private.account_products; v_err := 'leu';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I09 tabela de vínculos é privada: ' || v_err, v_err like '%permission denied%');
  perform pg_temp.as_user(u_adm); execute 'set local role authenticated';
  perform public.set_account_kind_v1(o_ex, 'owner_barber', true);
  execute 'reset role';
  r := r || pg_temp.ck('I10 central troca Exclusive para Pro: vínculo do dono acompanha (barber_pro)',
       (select product from private.account_products where user_id = u_ex) = 'barber_pro');
  perform pg_temp.as_user(u_adm); execute 'set local role authenticated';
  perform public.set_account_kind_v1(o_ex, 'exclusive', true);
  execute 'reset role';

  -- ================= P. portabilidade de clientes =================
  perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
  v_j := public.export_clients_v1(o_b);
  execute 'reset role';
  v_rows := v_j -> 'rows';
  select count(*) into v_n from public.clients where organization_id = o_b;
  r := r || pg_temp.ck('P01 dono exporta ' || jsonb_array_length(v_rows) || ' clientes (banco tem ' || v_n || '), sem conta/ids/histórico',
       jsonb_array_length(v_rows) = v_n
       and not exists (select 1 from jsonb_array_elements(v_rows) x where x ? 'auth_user_id' or x ? 'id' or x ? 'appointments'));
  r := r || pg_temp.ck('P02 exportação registrada com quantidade e impressão digital',
       exists (select 1 from private.client_portability_log where organization_id = o_b and kind = 'export' and row_count = v_n and length(content_sha256) = 64));
  begin
    perform pg_temp.as_user(u_bb); execute 'set local role authenticated';
    perform public.export_clients_v1(o_b); v_err := 'exportou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('P03 barbeiro (não dono) não exporta: ' || v_err, v_err like '%Só o proprietário%');
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.export_clients_v1(o_b); v_err := 'exportou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('P04 dono de outra empresa não exporta clientes alheios: ' || v_err, v_err like '%Só o proprietário%');
  -- arquivo no salão: os exportados + 1 repetido no próprio arquivo + 1 inválido
  v_rows := v_rows || jsonb_build_array(v_rows -> 0, jsonb_build_object('nome', 'Sem Telefone', 'telefone', '12'));
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.import_clients_v1(o_s, v_rows, false, 'barber_pro', 'clientes.xlsx'); v_err := 'importou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('P05 importação sem confirmar autorização (LGPD) recusada: ' || v_err, v_err like '%autorização%');
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.import_clients_v1(o_s, v_rows, true, 'barber_pro', 'clientes.xlsx');
  execute 'reset role';
  v_imp := (v_j ->> 'import_id')::uuid;
  r := r || pg_temp.ck('P06 importação: ' || (v_j ->> 'inserted') || ' novos, ' || (v_j ->> 'duplicates_in_file') || ' repetido no arquivo, '
       || jsonb_array_length(v_j -> 'invalid') || ' inválido',
       (v_j ->> 'inserted')::int = v_n and (v_j ->> 'duplicates_in_file')::int = 1 and jsonb_array_length(v_j -> 'invalid') = 1);
  r := r || pg_temp.ck('P07 clientes importados sem conta de login e sem histórico',
       not exists (select 1 from public.clients c where c.portability_import_id = v_imp
                    and (c.auth_user_id is not null or exists (select 1 from public.appointments a where a.client_id = c.id))));
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.import_clients_v1(o_s, v_rows, true, 'barber_pro', 'clientes.xlsx');
  execute 'reset role';
  r := r || pg_temp.ck('P08 importar de novo não duplica (' || (v_j ->> 'duplicates_existing') || ' já existentes)',
       (v_j ->> 'inserted')::int = 0 and (v_j ->> 'duplicates_existing')::int = v_n);
  r := r || pg_temp.ck('P09 a barbearia de origem continua igual (nada é movido entre produtos)',
       (select count(*) from public.clients where organization_id = o_b) = v_n);
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.undo_client_import_v1(v_imp);
  execute 'reset role';
  r := r || pg_temp.ck('P10 desfazer remove os importados sem histórico (' || (v_j ->> 'removed') || ')', (v_j ->> 'removed')::int = v_n);
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.list_client_portability_v1(o_s);
  execute 'reset role';
  r := r || pg_temp.ck('P11 histórico do salão: importação, importação e desfazer (' || jsonb_array_length(v_j) || ')', jsonb_array_length(v_j) = 3);

  raise exception E'RESULTADO FASE 2.1 (tudo desfeito)\n%\nTOTAL: % ok, % falhas',
    array_to_string(r, E'\n'),
    (select count(*) from unnest(r) x where x like 'ok%'), (select count(*) from unnest(r) x where x like 'FALHOU%');
end $t$;
