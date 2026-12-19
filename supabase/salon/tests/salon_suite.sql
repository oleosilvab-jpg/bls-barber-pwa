-- Testes do BLS Salon PRO (rodar só em banco LOCAL, depois das 5 migrações e do seed_fixture.sql).
-- Tudo roda dentro de uma transação que termina com erro de propósito: nada fica gravado.
-- Cada linha "ok"/"FALHOU" traz o que era esperado. A última linha resume o total.
create or replace function pg_temp.ck(p_label text, p_ok boolean) returns text language sql as
$$ select case when coalesce(p_ok, false) then 'ok      ' else 'FALHOU  ' end || p_label $$;
create or replace function pg_temp.as_user(p_uid uuid) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true) $$;

do $t$
declare
  r text[] := '{}';
  tz constant text := 'America/Sao_Paulo';
  -- pessoas (fictícias)
  u_s uuid := gen_random_uuid();   -- dona do salão S
  u_p1 uuid := gen_random_uuid();  -- profissional 1 (colorista)
  u_p2 uuid := gen_random_uuid();  -- profissional 2 (manicure, sem permissão de cadastrar cliente)
  u_c uuid := gen_random_uuid();   -- cliente
  u_s2 uuid := gen_random_uuid();  -- dona de outro salão
  u_bo constant uuid := '11111111-0000-4000-8000-000000000001'; -- dono da barbearia (fixture)
  u_bb constant uuid := '11111111-0000-4000-8000-000000000002'; -- barbeiro (fixture)
  o_b constant uuid := '22222222-0000-4000-8000-000000000001';  -- barbearia (fixture)
  p_bb constant uuid := '44444444-0000-4000-8000-000000000003';
  o_s uuid; o_s2 uuid; s_slug text; p_s uuid; p_1 uuid; p_2 uuid;
  sv_corte uuid; sv_color uuid; sv_mani uuid; sv_escova uuid; sv_franja uuid; rs_mesa uuid;
  v_d date := (now() at time zone 'America/Sao_Paulo')::date + 2;
  v_j jsonb; v_n int; v_m int; v_err text; v_tok text; v_visit uuid; v_visit2 uuid; v_status text; v_key uuid := gen_random_uuid();
  v_client_admin uuid; v_ok boolean; v_roles_before text; v_roles_after text; v_perm_before jsonb; v_perm_after jsonb;
begin
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', e, now(), jsonb_build_object('full_name', n), now(), now()
  from (values (u_s, 'dona-salao@teste.local', 'Dona Salão'), (u_p1, 'prof1@teste.local', 'Ana Colorista'),
               (u_p2, 'prof2@teste.local', 'Bia Manicure'), (u_c, 'cliente-salao@teste.local', 'Cliente Salão'),
               (u_s2, 'dona-salao2@teste.local', 'Dona Outro Salão')) x(id, e, n);

  -- foto das permissões e papéis do Barber ANTES de qualquer coisa do Salon
  select string_agg(organization_id || ':' || role || ':' || status || ':' || permissions::text, '|' order by id) into v_roles_before
    from public.organization_members;
  perform pg_temp.as_user(u_bb); execute 'set local role authenticated';
  v_perm_before := private.my_permissions(o_b);
  execute 'reset role';

  -- ================= A. cadastro e segmento =================
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.register_salon_v1('Salão Teste Bela', 'Itajaí', 'Centro', 'Dona Salão', true);
  o_s := (v_j ->> 'id')::uuid; s_slug := v_j ->> 'slug';
  execute 'reset role';
  r := r || pg_temp.ck('A01 cadastro cria salão com segment=salon', (select segment from public.organizations where id = o_s) = 'salon');
  r := r || pg_temp.ck('A02 organizações antigas continuam barber (espera 0 não-barber além do salão)',
                       (select count(*) from public.organizations where segment <> 'barber' and id <> o_s) = 0);
  r := r || pg_temp.ck('A03 dona entra como owner e profissional "professional"',
       (select role from public.organization_members where organization_id = o_s and user_id = u_s) = 'owner'
       and (select professional_type from public.professionals where organization_id = o_s and user_id = u_s) = 'professional');
  r := r || pg_temp.ck('A04 salão nasce sem deslocamento e com aprovação manual',
       (select travel_minutes = 0 and approval_required from public.app_settings where organization_id = o_s));
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.register_salon_v1('Segundo Salão', 'Itajaí', null, 'Dona', true);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('A05 uma conta = um salão como dona: ' || v_err, v_err like '%já tem um salão%');
  begin
    perform pg_temp.as_user(u_s);
    update public.organizations set segment = 'barber' where id = o_s;
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  r := r || pg_temp.ck('A06 segmento não muda: ' || v_err, v_err like '%não pode ser alterado%');
  -- central BLS aprova e lista (como o painel /adm faz hoje)
  update public.organizations set approval_status = 'approved', approved_at = now(), listed = true, listed_at = now() where id = o_s;

  -- ================= B. equipe e papéis =================
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_tok := public.create_salon_invite_v1(o_s, 'Ana Colorista', 'prof1@teste.local', '{}') ->> 'token';
  execute 'reset role';
  perform pg_temp.as_user(u_p1); execute 'set local role authenticated';
  v_j := public.accept_invite_v2(v_tok);
  execute 'reset role';
  r := r || pg_temp.ck('B01 convite do salão vira papel professional', v_j ->> 'role' = 'professional');
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_tok := public.create_salon_invite_v1(o_s, 'Bia Manicure', null, '{"manage_own_clients": false, "chave_inventada": true}') ->> 'token';
  execute 'reset role';
  r := r || pg_temp.ck('B02 convite guarda só chaves de permissão conhecidas',
       (select permissions from public.organization_invites where token = v_tok) = '{"manage_own_clients": false}'::jsonb);
  begin
    perform pg_temp.as_user(u_p2); execute 'set local role authenticated';
    perform public.accept_invite_v1(v_tok);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('B03 convite do salão aceito pelo fluxo antigo do Barber é recusado: ' || v_err, v_err like '%incompatível%');
  perform pg_temp.as_user(u_p2); execute 'set local role authenticated';
  perform public.accept_invite_v2(v_tok);
  execute 'reset role';
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.create_invite_link_v1(o_s, 'Barbeiro no salão', null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('B04 convite de barbeiro (Barber) dentro de salão é recusado: ' || v_err, v_err like '%incompatível%');
  begin
    perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
    perform public.create_salon_invite_v1(o_b, 'Profissional na barbearia', null, '{}');
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('B05 convite do Salon dentro de barbearia é recusado: ' || v_err, v_err like '%apenas para salões%');
  begin
    insert into public.organization_members (organization_id, user_id, role, status) values (o_b, u_p1, 'professional', 'active');
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  r := r || pg_temp.ck('B06 papel professional não entra em barbearia nem por insert direto: ' || v_err, v_err like '%incompatível%');

  select id into p_s from public.professionals where organization_id = o_s and user_id = u_s;
  select id into p_1 from public.professionals where organization_id = o_s and user_id = u_p1;
  select id into p_2 from public.professionals where organization_id = o_s and user_id = u_p2;

  -- permissões
  perform pg_temp.as_user(u_p1); execute 'set local role authenticated';
  v_ok := private.salon_member_can(o_s, 'manage_own_appointments') and private.salon_member_can(o_s, 'manage_own_clients')
          and not private.salon_member_can(o_s, 'edit_own_hours');
  execute 'reset role';
  r := r || pg_temp.ck('B07 profissional 1 com permissões padrão do Salon', v_ok);
  perform pg_temp.as_user(u_p2); execute 'set local role authenticated';
  v_ok := not private.salon_member_can(o_s, 'manage_own_clients');
  execute 'reset role';
  r := r || pg_temp.ck('B08 profissional 2 sem "cadastrar clientes" (permissão do convite)', v_ok);
  perform pg_temp.as_user(u_bb); execute 'set local role authenticated';
  v_ok := not private.salon_member_can(o_b, 'manage_own_appointments');
  v_perm_after := private.my_permissions(o_b);
  execute 'reset role';
  r := r || pg_temp.ck('B09 barbeiro não ganha nada do Salon (salon_member_can = false na barbearia)', v_ok);
  r := r || pg_temp.ck('B10 permissões do barbeiro idênticas antes/depois: ' || v_perm_after::text, v_perm_after = v_perm_before);
  select string_agg(organization_id || ':' || role || ':' || status || ':' || permissions::text, '|' order by id) into v_roles_after
    from public.organization_members where organization_id not in (o_s);
  r := r || pg_temp.ck('B11 nenhum papel existente foi convertido (owner/admin/barber iguais)', v_roles_after = v_roles_before);

  -- ================= C. catálogo, recursos e expediente (feitos pela dona via RLS) =================
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  insert into public.services (organization_id, name, price, duration_minutes, buffer_after_minutes) values (o_s, 'Corte feminino', 90, 60, 10) returning id into sv_corte;
  insert into public.services (organization_id, name, price, duration_minutes, buffer_after_minutes, processing_offset_minutes, processing_minutes)
    values (o_s, 'Coloração', 200, 120, 10, 30, 40) returning id into sv_color;
  insert into public.services (organization_id, name, price, duration_minutes, buffer_after_minutes) values (o_s, 'Manicure', 40, 45, 5) returning id into sv_mani;
  insert into public.services (organization_id, name, price, duration_minutes) values (o_s, 'Escova', 60, 45) returning id into sv_escova;
  insert into public.services (organization_id, name, price, duration_minutes) values (o_s, 'Franja', 30, 30) returning id into sv_franja;
  insert into public.service_professionals (service_id, professional_id, organization_id) values
    (sv_color, p_1, o_s), (sv_mani, p_2, o_s), (sv_mani, p_s, o_s), (sv_franja, p_1, o_s);
  insert into public.resources (organization_id, name, kind) values (o_s, 'Mesa de manicure', 'manicure_table') returning id into rs_mesa;
  insert into public.service_resources (service_id, organization_id, resource_kind) values (sv_mani, o_s, 'manicure_table');
  insert into public.availability (organization_id, professional_id, weekday, start_time, end_time)
    select o_s, p, extract(dow from v_d)::int, '09:00', '18:00' from unnest(array[p_s, p_1, p_2]) p;
  execute 'reset role';
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    insert into public.services (organization_id, name, price, duration_minutes, processing_offset_minutes, processing_minutes)
      values (o_s, 'Pausa maior que o serviço', 10, 30, 20, 20);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('C01 pausa precisa caber dentro do serviço: ' || v_err, v_err like '%services_salon_times_check%');
  begin
    perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
    insert into public.resources (organization_id, name, kind) values (o_s, 'Invasor', 'cadeira');
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('C02 dono de barbearia não cria recurso no salão: ' || v_err, v_err like '%row-level security%');

  -- ================= D. vitrine separada =================
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  select count(*) into v_n from public.search_public_organizations_v2('', 'all') x where x.slug = s_slug;
  select count(*) into v_m from public.search_salons_v1('') x where x.slug = s_slug;
  r := r || pg_temp.ck('D01 salão não aparece na busca do Barber (' || v_n || ') e aparece na do Salon (' || v_m || ')', v_n = 0 and v_m = 1);
  select count(*) into v_n from public.search_salons_v1('') x where x.slug in ('barbearia-equipe-fixture', 'bls-barber-pro-leo-silva');
  r := r || pg_temp.ck('D02 busca do Salon não mostra barbearias', v_n = 0);
  r := r || pg_temp.ck('D03 catálogo do Barber não abre salão', public.get_public_booking_catalog(s_slug) is null);
  r := r || pg_temp.ck('D04 catálogo do Salon não abre barbearia', public.get_salon_catalog_v1('barbearia-equipe-fixture') is null);
  v_j := public.get_salon_catalog_v1(s_slug);
  r := r || pg_temp.ck('D05 catálogo do Salon: 5 serviços e 3 profissionais',
       jsonb_array_length(v_j -> 'services') = 5 and jsonb_array_length(v_j -> 'professionals') = 3);
  execute 'reset role';
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  select count(*) into v_n from public.get_my_organizations_v2() x where x.organization_id = o_s;
  select count(*) into v_m from public.get_my_organizations_v3() x where x.organization_id = o_s and x.segment = 'salon';
  execute 'reset role';
  r := r || pg_temp.ck('D06 app do Barber não lista o salão (v2=' || v_n || '); app do Salon lista (v3=' || v_m || ')', v_n = 0 and v_m = 1);

  -- ================= E. funções antigas do Barber não agendam em salão =================
  begin
    perform pg_temp.as_user(u_c); execute 'set local role authenticated';
    perform * from public.submit_authenticated_booking_request_v2(s_slug, p_1, 'Cliente', '47999990000', null, sv_corte,
      (v_d + time '15:00') at time zone tz, 'Rua X', '1', 'Centro', 'Itajaí', gen_random_uuid(), null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('E01 agendamento pelo fluxo do Barber em salão recusado: ' || v_err, v_err <> 'aceitou');
  select count(*) into v_n from public.appointments where organization_id = o_s;
  r := r || pg_temp.ck('E02 nenhum agendamento gravado no salão pelo fluxo antigo', v_n = 0);

  -- ================= F. horários e visitas =================
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  v_j := public.get_salon_available_slots_v1(s_slug, v_d, jsonb_build_array(jsonb_build_object('service_id', sv_corte)), 'sequence');
  execute 'reset role';
  r := r || pg_temp.ck('F01 horários livres para corte (primeiro ' || coalesce(v_j -> 'slots' -> 0 ->> 'local_time', '-') || ', total ' || jsonb_array_length(v_j -> 'slots') || ')',
       v_j -> 'slots' -> 0 ->> 'local_time' = '09:00' and jsonb_array_length(v_j -> 'slots') > 20);

  -- F02 visita em sequência: coloração (Ana) 09:00-11:00 e escova (qualquer) às 11:00
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  select x.visit_id, x.visit_status into v_visit, v_status from public.submit_salon_visit_v1(s_slug, (v_d + time '09:00') at time zone tz,
    jsonb_build_array(jsonb_build_object('service_id', sv_color, 'professional_id', p_1), jsonb_build_object('service_id', sv_escova)),
    'sequence', 'Cliente Salão', '(47) 99999-0000', v_key, null) x;
  execute 'reset role';
  r := r || pg_temp.ck('F02 visita em sequência criada como pendente (aprovação manual): ' || v_status, v_status = 'pending');
  select string_agg(to_char(a.starts_at at time zone tz, 'HH24:MI'), ',' order by a.sequence_index) into v_err
    from public.appointments a where a.visit_id = v_visit;
  r := r || pg_temp.ck('F03 itens às 09:00 e 11:00: ' || coalesce(v_err, '-'), v_err = '09:00,11:00');
  r := r || pg_temp.ck('F04 profissional da coloração tem 2 blocos (livre durante a pausa)',
       (select count(*) from private.occupancy_blocks b join public.appointments a on a.id = b.appointment_id
         where a.visit_id = v_visit and a.service_id = sv_color and b.professional_id is not null) = 2);

  -- F05 mesmo pedido com a mesma chave devolve a mesma visita; outra visita com a mesma chave é recusada
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  select x.visit_id into v_visit2 from public.submit_salon_visit_v1(s_slug, (v_d + time '09:00') at time zone tz,
    jsonb_build_array(jsonb_build_object('service_id', sv_color, 'professional_id', p_1), jsonb_build_object('service_id', sv_escova)),
    'sequence', 'Cliente Salão', '(47) 99999-0000', v_key, null) x;
  execute 'reset role';
  r := r || pg_temp.ck('F05 repetir o envio não duplica a visita', v_visit2 = v_visit);
  begin
    perform pg_temp.as_user(u_c); execute 'set local role authenticated';
    perform * from public.submit_salon_visit_v1(s_slug, (v_d + time '16:00') at time zone tz,
      jsonb_build_array(jsonb_build_object('service_id', sv_corte)), 'sequence', 'Cliente Salão', '47999990000', v_key, null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('F06 chave reutilizada em outro pedido recusada: ' || v_err, v_err like '%já foi utilizada%');

  -- F07 durante a pausa da coloração (09:30-10:10) a Ana atende uma franja de 30 min
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_client_admin := (public.create_salon_client_v1(o_s, 'Cliente Balcão', '47988887777') ->> 'id')::uuid;
  v_j := public.create_salon_manual_visit_v1(o_s, v_client_admin, (v_d + time '09:30') at time zone tz,
           jsonb_build_array(jsonb_build_object('service_id', sv_franja, 'professional_id', p_1)), 'sequence', null);
  execute 'reset role';
  r := r || pg_temp.ck('F07 encaixe na pausa da química aceito', v_j ->> 'status' = 'approved');
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.create_salon_manual_visit_v1(o_s, v_client_admin, (v_d + time '10:00') at time zone tz,
           jsonb_build_array(jsonb_build_object('service_id', sv_franja, 'professional_id', p_1)), 'sequence', null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('F08 franja às 10:00 invade a volta da coloração (10:10) e é recusada: ' || v_err, v_err like '%não está disponível%');
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  v_j := public.get_salon_available_slots_v1(s_slug, v_d, jsonb_build_array(jsonb_build_object('service_id', sv_franja, 'professional_id', p_1)), 'sequence');
  execute 'reset role';
  select string_agg(x ->> 'local_time', ',') into v_err from jsonb_array_elements(v_j -> 'slots') x
   where (x ->> 'local_time') between '09:00' and '11:30';
  r := r || pg_temp.ck('F09 horários da Ana de manhã respeitam pausa e limpeza: ' || coalesce(v_err, '-'), v_err = '11:15,11:30');

  -- F10 visita simultânea: manicure (Bia) + corte (outra pessoa) às 14:00
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  select x.visit_id into v_visit2 from public.submit_salon_visit_v1(s_slug, (v_d + time '14:00') at time zone tz,
    jsonb_build_array(jsonb_build_object('service_id', sv_mani, 'professional_id', p_2), jsonb_build_object('service_id', sv_corte)),
    'parallel', 'Cliente Salão', '47999990000', gen_random_uuid(), null) x;
  execute 'reset role';
  select count(distinct a.professional_id), count(distinct a.starts_at) into v_n, v_m from public.appointments a where a.visit_id = v_visit2;
  r := r || pg_temp.ck('F10 simultânea: 2 profissionais diferentes começando juntos', v_n = 2 and v_m = 1);
  r := r || pg_temp.ck('F11 mesa de manicure reservada para a visita',
       exists (select 1 from public.appointment_resources ar join public.appointments a on a.id = ar.appointment_id
                where a.visit_id = v_visit2 and ar.resource_id = rs_mesa));
  -- F12 a dona está livre às 14:00, mas a única mesa de manicure não
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    perform public.create_salon_manual_visit_v1(o_s, v_client_admin, (v_d + time '14:00') at time zone tz,
           jsonb_build_array(jsonb_build_object('service_id', sv_mani, 'professional_id', p_s)), 'sequence', null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('F12 recurso ocupado recusa mesmo com profissional livre: ' || v_err, v_err like '%não está disponível%');
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  v_j := public.create_salon_manual_visit_v1(o_s, v_client_admin, (v_d + time '14:50') at time zone tz,
           jsonb_build_array(jsonb_build_object('service_id', sv_mani, 'professional_id', p_s)), 'sequence', null);
  execute 'reset role';
  r := r || pg_temp.ck('F13 mesa liberada depois da limpeza (14:50) aceita', v_j ->> 'status' = 'approved');
  begin
    perform pg_temp.as_user(u_c); execute 'set local role authenticated';
    perform * from public.submit_salon_visit_v1(s_slug, (v_d + time '16:00') at time zone tz,
      jsonb_build_array(jsonb_build_object('service_id', sv_color, 'professional_id', p_1), jsonb_build_object('service_id', sv_franja, 'professional_id', p_1)),
      'parallel', 'Cliente Salão', '47999990000', gen_random_uuid(), null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('F14 simultânea com a mesma profissional nos dois serviços recusada: ' || v_err, v_err like '%não está mais disponível%');

  -- ================= G. o banco segura sozinho (exclusion constraint) =================
  begin
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address, visit_id)
    select o_s, p_1, v_client_admin, sv_escova, (v_d + time '09:00') at time zone tz, 45, 'approved', 'x', v_visit;
    v_err := 'aceitou';
  exception when others then v_err := sqlstate || ' ' || sqlerrm; end;
  r := r || pg_temp.ck('G01 insert direto sobreposto no salão recusado pelo banco: ' || left(v_err, 90), v_err like '23P01%');
  insert into public.clients (id, organization_id, name, phone) values ('66666666-0000-4000-8000-000000000001', o_b, 'Cliente Barber', '47977776666');
  insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
  values (o_b, p_bb, '66666666-0000-4000-8000-000000000001', '55555555-0000-4000-8000-000000000005', (v_d + time '10:00') at time zone tz, 30, 'approved', 'x');
  begin
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
    values (o_b, p_bb, '66666666-0000-4000-8000-000000000001', '55555555-0000-4000-8000-000000000005', (v_d + time '10:15') at time zone tz, 30, 'pending', 'x');
    v_err := 'aceitou';
  exception when others then v_err := sqlstate; end;
  r := r || pg_temp.ck('G02 Barber: sobreposição direta também barrada pelo banco (' || v_err || ')', v_err = '23P01');
  insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
  values (o_b, p_bb, '66666666-0000-4000-8000-000000000001', '55555555-0000-4000-8000-000000000005', (v_d + time '10:30') at time zone tz, 30, 'approved', 'x');
  r := r || pg_temp.ck('G03 Barber: horário colado (10:30) continua aceito, sem deslocamento no banco', true);
  perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
  update public.appointments set status = 'cancelled'
   where organization_id = o_b and starts_at = (v_d + time '10:00') at time zone tz;
  execute 'reset role';
  insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address)
  values (o_b, p_bb, '66666666-0000-4000-8000-000000000001', '55555555-0000-4000-8000-000000000005', (v_d + time '10:00') at time zone tz, 30, 'approved', 'x');
  r := r || pg_temp.ck('G04 cancelado libera o horário', true);

  -- ================= H. aprovação, status da visita e remarcação =================
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  update public.appointments set status = 'approved' where visit_id = v_visit;
  execute 'reset role';
  r := r || pg_temp.ck('H01 dona aprova os itens e a visita fica aprovada', (select status from public.visits where id = v_visit) = 'approved');
  perform pg_temp.as_user(u_s); execute 'set local role authenticated';
  update public.app_settings set approval_required = false where organization_id = o_s;
  execute 'reset role';
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  select x.visit_status into v_status from public.submit_salon_visit_v1(s_slug, (v_d + time '16:00') at time zone tz,
    jsonb_build_array(jsonb_build_object('service_id', sv_corte)), 'sequence', 'Cliente Salão', '47999990000', gen_random_uuid(), null) x;
  execute 'reset role';
  r := r || pg_temp.ck('H02 com aprovação automática a visita já nasce aprovada: ' || v_status, v_status = 'approved');
  begin
    perform pg_temp.as_user(u_s); execute 'set local role authenticated';
    -- manicure das 14:50 da dona para 15:30: horário livre, então só a regra do Salon pode recusar
    update public.appointments set starts_at = starts_at + interval '40 minutes'
     where organization_id = o_s and professional_id = p_s and service_id = sv_mani;
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('H03 item de visita não é remarcado pela tela do Barber: ' || v_err, v_err like '%app do Salon%');
  begin
    perform pg_temp.as_user(u_c); execute 'set local role authenticated';
    perform * from public.submit_salon_visit_v1(s_slug, now() - interval '1 hour',
      jsonb_build_array(jsonb_build_object('service_id', sv_corte)), 'sequence', 'Cliente Salão', '47999990000', gen_random_uuid(), null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('H04 horário no passado recusado: ' || v_err, v_err like '%horário futuro%');

  -- ================= I. isolamento =================
  perform pg_temp.as_user(u_s2); execute 'set local role authenticated';
  o_s2 := (public.register_salon_v1('Outro Salão', 'Itajaí', null, 'Dona 2', true) ->> 'id')::uuid;
  select count(*) into v_n from public.visits where organization_id = o_s;
  select count(*) into v_m from public.appointments where organization_id = o_s;
  v_ok := v_n = 0 and v_m = 0 and (select count(*) from public.clients where organization_id = o_s) = 0
          and (select count(*) from public.resources where organization_id = o_s) = 0;
  execute 'reset role';
  r := r || pg_temp.ck('I01 outro salão não vê visitas, agenda, clientes nem recursos do salão S', v_ok);
  perform pg_temp.as_user(u_bo); execute 'set local role authenticated';
  v_ok := (select count(*) from public.visits) = 0 and (select count(*) from public.appointments where organization_id = o_s) = 0;
  execute 'reset role';
  r := r || pg_temp.ck('I02 dono de barbearia não vê nada do salão', v_ok);
  perform pg_temp.as_user(u_p2); execute 'set local role authenticated';
  select count(*), count(*) filter (where professional_id <> p_2) into v_n, v_m from public.appointments where organization_id = o_s;
  execute 'reset role';
  r := r || pg_temp.ck('I03 profissional 2 vê só os próprios agendamentos (' || v_n || ' vistos, ' || v_m || ' de outros)', v_n > 0 and v_m = 0);
  perform pg_temp.as_user(u_c); execute 'set local role authenticated';
  select count(*) into v_n from public.visits;
  select count(*) into v_m from public.clients where organization_id = o_s and auth_user_id is distinct from u_c;
  v_j := public.get_my_salon_visits_v1();
  execute 'reset role';
  r := r || pg_temp.ck('I04 cliente vê só as próprias visitas (' || v_n || ') e nenhum outro cliente (' || v_m || ')', v_n = 3 and v_m = 0 and jsonb_array_length(v_j) = 3);
  begin
    perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
    perform count(*) from public.visits;
    v_err := 'leu';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I05 visitante anônimo não lê visitas: ' || v_err, v_err like '%permission denied%');
  begin
    perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
    perform count(*) from public.resources;
    v_err := 'leu';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I06 visitante anônimo não lê recursos: ' || v_err, v_err like '%permission denied%');
  begin
    perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
    perform public.submit_salon_visit_v1(s_slug, (v_d + time '17:00') at time zone tz,
      jsonb_build_array(jsonb_build_object('service_id', sv_corte)), 'sequence', 'X', '47999990000', gen_random_uuid(), null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I07 visitante anônimo não agenda: ' || v_err, v_err like '%permission denied%');
  begin
    perform pg_temp.as_user(u_c); execute 'set local role authenticated';
    perform * from private.occupancy_blocks;
    v_err := 'leu';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('I08 tabela de ocupação é privada: ' || v_err, v_err like '%permission denied%');

  -- ================= J. profissional no painel =================
  begin
    perform pg_temp.as_user(u_p1); execute 'set local role authenticated';
    perform public.create_salon_manual_visit_v1(o_s, v_client_admin, (v_d + time '17:00') at time zone tz,
           jsonb_build_array(jsonb_build_object('service_id', sv_corte, 'professional_id', p_2)), 'sequence', null);
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('J01 profissional não agenda na agenda de outra: ' || v_err, v_err like '%própria agenda%');
  perform pg_temp.as_user(u_p1); execute 'set local role authenticated';
  v_j := public.create_salon_client_v1(o_s, 'Cliente da Ana', '47911112222');
  execute 'reset role';
  r := r || pg_temp.ck('J02 profissional cadastra cliente e ele fica ligado a ela',
       (select registered_by_professional_id from public.clients where id = (v_j ->> 'id')::uuid) = p_1);
  perform pg_temp.as_user(u_p1); execute 'set local role authenticated';
  v_ok := exists (select 1 from public.clients where id = (v_j ->> 'id')::uuid)
          and not exists (select 1 from public.clients where id = v_client_admin and registered_by_professional_id is null
                           and not exists (select 1 from public.appointments a where a.client_id = v_client_admin and a.professional_id = p_1));
  -- 17:15: a Ana fez o corte das 16:00 (com 10 min de limpeza até 17:10)
  v_j := public.create_salon_manual_visit_v1(o_s, (v_j ->> 'id')::uuid, (v_d + time '17:15') at time zone tz,
           jsonb_build_array(jsonb_build_object('service_id', sv_franja, 'professional_id', p_1)), 'sequence', null);
  execute 'reset role';
  r := r || pg_temp.ck('J03 profissional vê o cliente que cadastrou e agenda na própria agenda', v_ok and v_j ->> 'status' = 'approved');
  begin
    perform pg_temp.as_user(u_p2); execute 'set local role authenticated';
    perform public.create_salon_client_v1(o_s, 'Cliente da Bia', '47933334444');
    v_err := 'aceitou';
  exception when others then v_err := sqlerrm; end;
  execute 'reset role';
  r := r || pg_temp.ck('J04 profissional sem permissão não cadastra cliente: ' || v_err, v_err like '%Sem permissão%');

  raise exception E'RESULTADO SALON (tudo desfeito)\n%\nTOTAL: % ok, % falhas',
    array_to_string(r, E'\n'),
    (select count(*) from unnest(r) x where x like 'ok%'), (select count(*) from unnest(r) x where x like 'FALHOU%');
end $t$;
