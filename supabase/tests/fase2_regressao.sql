-- Teste de regressão da Fase 2. Roda tudo e no fim levanta uma exceção de propósito:
-- nada fica gravado no banco. O texto da exceção traz o resultado de cada verificação.
do $t$
declare
  r text[] := '{}';
  v_a uuid; v_a_owner uuid; v_b uuid; v_b_slug text;
  u_b uuid := gen_random_uuid(); u_bb uuid := gen_random_uuid(); u_c uuid := gen_random_uuid();
  v_prof_bb uuid; v_svc uuid; v_date date; v_slot timestamptz; v_appt uuid; v_n int; v_j jsonb; v_ok boolean;
begin
  -- ===== preparação (postgres) =====
  select id into v_a from public.organizations where slug = 'bls-barber-pro-leo-silva';
  select user_id into v_a_owner from public.organization_members where organization_id = v_a and role = 'owner';
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (u_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teste-dono-b@example.com', now(), '{}', now(), now()),
         (u_bb, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teste-barbeiro-b@example.com', now(), '{}', now(), now()),
         (u_c, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teste-cliente@example.com', now(), '{}', now(), now());

  -- ===== 1. cadastro de barbearia pelo dono B =====
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_j := public.register_organization_v1('Barbearia Teste Fase Dois', 'barbershop', 'Itajaí', 'Centro', 'Dono B');
  v_b := (v_j->>'id')::uuid; v_b_slug := v_j->>'slug';
  insert into public.services (organization_id, name, price, duration_minutes) values (v_b, 'Corte teste', 50, 30) returning id into v_svc;
  execute 'reset role';
  r := r || ('01 cadastro ok, slug=' || v_b_slug || ', approval=' || (select approval_status from public.organizations where id = v_b));

  -- barbeiro convidado já ativo (equivale ao convite aceito)
  with m as (insert into public.organization_members (organization_id, user_id, role, status, joined_at)
             values (v_b, u_bb, 'barber', 'active', now()) returning id)
  insert into public.professionals (organization_id, user_id, display_name, professional_type, active, invitation_membership_id)
  select v_b, u_bb, 'Barbeiro B', 'barber', true, m.id from m returning id into v_prof_bb;
  v_date := (now() at time zone 'America/Sao_Paulo')::date + 3; -- 3 dias: fora da antecedência mínima de 24 h do cliente (Fase 2.1)
  insert into public.availability (organization_id, professional_id, weekday, start_time, end_time)
  values (v_b, v_prof_bb, extract(dow from v_date)::int, '09:00', '18:00');

  -- ===== 2. antes da aprovação =====
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  r := r || ('02 anon catálogo B pendente (espera null): ' || coalesce(public.get_public_booking_catalog(v_b_slug)::text, 'null'));
  r := r || ('03 anon catálogo A aprovado (espera nome): ' || coalesce(public.get_public_booking_catalog('bls-barber-pro-leo-silva')->'organization'->>'name', 'null'));
  select count(*) into v_n from public.services where organization_id = v_b;
  r := r || ('04 anon lê serviços B pendente (espera 0): ' || v_n);
  select count(*) into v_n from public.services where organization_id = v_a;
  r := r || ('05 anon lê serviços A (espera 4): ' || v_n);
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  r := r || ('06 dono B vê o próprio catálogo pendente (espera nome): ' || coalesce(public.get_public_booking_catalog(v_b_slug)->'organization'->>'name', 'null'));
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v_n from public.search_public_organizations('') s where s.slug = v_b_slug;
  r := r || ('07 busca não mostra B pendente (espera 0): ' || v_n);
  select count(*) into v_n from public.search_public_organizations('') s where s.slug = 'bls-barber-pro-leo-silva';
  r := r || ('08 busca mostra A (espera 1): ' || v_n);
  begin
    perform * from public.submit_authenticated_booking_request_v2(v_b_slug, v_prof_bb, 'Cliente Teste', '47999990000', null, v_svc,
      (v_date + time '10:00') at time zone 'America/Sao_Paulo', 'Rua X', '1', 'Centro', 'Itajaí', gen_random_uuid(), null);
    r := r || text '09 agendamento em B pendente: FALHOU (foi aceito)';
  exception when others then r := r || ('09 agendamento em B pendente bloqueado: ' || sqlerrm); end;
  execute 'reset role';

  -- ===== 3. publicação (equivale a admin_set_organization_listing_v1(B, true)) =====
  update public.organizations set approval_status = 'approved', approved_at = now(), listed = true, listed_at = now() where id = v_b;

  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v_n from public.search_public_organizations('Itajaí') s where s.slug = v_b_slug;
  r := r || ('10 busca por cidade acha B aprovada (espera 1): ' || v_n);
  v_j := public.get_public_booking_catalog(v_b_slug);
  r := r || ('11 catálogo B: profissionais=' || jsonb_array_length(v_j->'professionals') || ' serviços=' || jsonb_array_length(v_j->'services'));
  v_j := public.get_public_available_slots(v_b_slug, v_prof_bb, v_svc, v_date);
  v_slot := (v_j->'slots'->0->>'starts_at')::timestamptz;
  r := r || ('12 horários B: ' || jsonb_array_length(v_j->'slots') || ' (primeiro ' || (v_j->'slots'->0->>'local_time') || ')');
  select x.appointment_id into v_appt from public.submit_authenticated_booking_request_v2(v_b_slug, v_prof_bb, 'Cliente Teste', '47999990000', null, v_svc,
      v_slot, 'Rua X', '1', 'Centro', 'Itajaí', gen_random_uuid(), null) x;
  r := r || ('13 agendamento em B aprovada criado: ' || (v_appt is not null));
  select count(*) into v_n from public.get_my_booking_history_v1(50, 0);
  r := r || ('14 cliente vê no histórico (espera 1): ' || v_n);
  select count(*) into v_n from public.appointments;
  r := r || ('15 cliente lê tabela appointments direto (espera 0): ' || v_n);
  select count(*) into v_n from public.clients;
  r := r || ('16 cliente lê tabela clients direto (espera 0): ' || v_n);
  execute 'reset role';

  -- ===== 4. barbeiro recebe e aprova =====
  perform set_config('request.jwt.claims', json_build_object('sub', u_bb, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v_n from public.appointments where id = v_appt;
  r := r || ('17 barbeiro vê o agendamento (espera 1): ' || v_n);
  select count(*) into v_n from public.appointments where organization_id = v_a;
  r := r || ('18 barbeiro B não vê agenda de A (espera 0): ' || v_n);
  select count(*) into v_n from public.get_my_organizations_v1() o where o.role = 'barber';
  r := r || ('19 get_my_organizations_v1 barbeiro (espera 1): ' || v_n);
  update public.appointments set status = 'approved' where id = v_appt;
  get diagnostics v_n = row_count;
  r := r || ('20 barbeiro aprova (espera 1 linha): ' || v_n);
  begin
    update public.appointments set starts_at = starts_at + interval '1 hour' where id = v_appt;
    r := r || text '21 barbeiro remarcar: FALHOU (foi aceito)';
  exception when others then r := r || ('21 barbeiro não remarca: ' || sqlerrm); end;
  execute 'reset role';

  -- ===== 5. isolamento: dono A não toca em B =====
  perform set_config('request.jwt.claims', json_build_object('sub', v_a_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v_n from public.appointments where organization_id = v_b;
  r := r || ('22 dono A lê agenda de B (espera 0): ' || v_n);
  select count(*) into v_n from public.clients where organization_id = v_b;
  r := r || ('23 dono A lê clientes de B (espera 0): ' || v_n);
  update public.appointments set status = 'cancelled' where id = v_appt;
  get diagnostics v_n = row_count;
  r := r || ('24 dono A altera agendamento de B (espera 0): ' || v_n);
  update public.organizations set name = 'invadido' where id = v_b;
  get diagnostics v_n = row_count;
  r := r || ('25 dono A renomeia B (espera 0): ' || v_n);
  begin
    insert into public.services (organization_id, name, price, duration_minutes) values (v_b, 'x', 1, 10);
    r := r || text '26 dono A cria serviço em B: FALHOU (foi aceito)';
  exception when others then r := r || ('26 dono A não cria serviço em B: ' || sqlerrm); end;
  execute 'reset role';

  -- ===== 6. dono B desliga a permissão do barbeiro =====
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.app_settings set barbers_manage_own_appointments = false where organization_id = v_b;
  select count(*) into v_n from public.appointments where organization_id = v_b;
  r := r || ('27 dono B vê agenda completa (espera 1): ' || v_n);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', u_bb, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.appointments set status = 'completed' where id = v_appt;
  get diagnostics v_n = row_count;
  r := r || ('28 barbeiro sem permissão conclui (espera 0): ' || v_n);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.appointments set status = 'completed' where id = v_appt;
  get diagnostics v_n = row_count;
  r := r || ('29 dono B conclui (espera 1): ' || v_n);
  select count(*) into v_n from public.appointment_change_history where appointment_id = v_appt;
  r := r || ('30 histórico de mudanças (espera 2): ' || v_n);
  execute 'reset role';

  raise exception E'RESULTADO (tudo desfeito)\n%', array_to_string(r, E'\n');
end
$t$;
