-- Teste da estrutura de perfis. Termina com raise exception: tudo é desfeito.
do $t$
declare
  r text[] := '{}';
  v_gestor uuid := gen_random_uuid();
  v_barb uuid := gen_random_uuid();
  v_excl uuid := gen_random_uuid();
  v_solo uuid := gen_random_uuid();
  v_org uuid; v_org_ex uuid; v_org_solo uuid; v_j jsonb; v_tok text; v_inv uuid; v_member uuid; v_prof uuid; v_owner_prof uuid;
  v_txt text; v_bool boolean; n int;
begin
  insert into auth.users (id, email, email_confirmed_at, aud, role, raw_user_meta_data) values
    (v_gestor, 'teste-gestor@example.com', now(), 'authenticated', 'authenticated', '{}'),
    (v_barb, 'teste-barbeiro@example.com', now(), 'authenticated', 'authenticated', '{"full_name":"Barbeiro Teste"}'),
    (v_excl, 'teste-exclusive@example.com', now(), 'authenticated', 'authenticated', '{}'),
    (v_solo, 'teste-solo@example.com', now(), 'authenticated', 'authenticated', '{}');

  select account_kind into v_txt from public.organizations where slug = 'bls-barber-pro-leo-silva';
  select count(*) into n from public.organization_service_areas a join public.organizations o on o.id = a.organization_id where o.slug = 'bls-barber-pro-leo-silva';
  r := r || (case when v_txt = 'exclusive' and n >= 1 then 'ok' else 'FALHOU' end || ': Leo = ' || coalesce(v_txt, 'null') || ', regiões ' || n);

  -- gestor com equipe que não atende
  perform set_config('request.jwt.claims', json_build_object('sub', v_gestor, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_org := (public.register_organization_v2('Barbearia Equipe Teste', 'owner_team', 'Itajaí', 'Centro', 'Gestor', false) ->> 'id')::uuid;
  select account_kind || '/' || organization_type || '/' || owner_attends into v_txt from public.organizations where id = v_org;
  select active into v_bool from public.professionals where organization_id = v_org and user_id = v_gestor;
  r := r || (case when v_txt = 'owner_team/barbershop/false' and v_bool = false then 'ok' else 'FALHOU' end || ': gestor que não atende ' || v_txt);
  v_j := public.create_invite_link_v1(v_org, 'João Barbeiro');
  v_tok := v_j ->> 'token'; v_inv := (v_j ->> 'id')::uuid;
  execute 'reset role';

  -- visitante vê o convite sem dados privados e não aceita
  execute 'set local role anon';
  v_j := public.get_invite_v1(v_tok);
  r := r || (case when (v_j ->> 'valid')::boolean and v_j ->> 'organization_name' = 'Barbearia Equipe Teste' and not v_j ? 'email' then 'ok' else 'FALHOU' end || ': convite público ' || v_j::text);
  begin perform public.accept_invite_v1(v_tok); r := r || text 'FALHOU: anon aceitou';
  exception when others then r := r || text 'ok: anon não aceita'; end;
  begin perform * from public.organization_invites; r := r || text 'FALHOU: anon leu convites';
  exception when others then r := r || text 'ok: anon não lê convites'; end;
  execute 'reset role';

  -- barbeiro aceita
  perform set_config('request.jwt.claims', json_build_object('sub', v_barb, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_j := public.accept_invite_v1(v_tok);
  v_member := (v_j ->> 'member_id')::uuid;
  select role, professional_id, account_kind into v_txt, v_prof, v_tok from public.get_my_organizations_v2() where organization_id = v_org;
  select (permissions ->> 'view_clients')::boolean and not (permissions ->> 'manage_team')::boolean and not (permissions ->> 'edit_own_hours')::boolean
    into v_bool from public.get_my_organizations_v2() where organization_id = v_org;
  r := r || (case when v_txt = 'barber' and v_prof is not null and v_bool then 'ok' else 'FALHOU' end || ': barbeiro entrou, permissões padrão');
  begin perform public.accept_invite_v1((select token from public.organization_invites where id = v_inv)); r := r || text 'FALHOU: reuso';
  exception when others then r := r || text 'ok: convite não reusa'; end;
  begin perform * from public.list_team_v1(v_org); r := r || text 'FALHOU: barbeiro viu equipe';
  exception when others then r := r || text 'ok: barbeiro não vê equipe'; end;
  begin perform public.create_invite_link_v1(v_org, 'Outro'); r := r || text 'FALHOU: barbeiro convidou';
  exception when others then r := r || text 'ok: barbeiro não convida'; end;
  -- bloqueio do próprio horário (permitido por padrão)
  insert into public.blocked_dates (organization_id, professional_id, starts_at, ends_at, reason)
  values (v_org, v_prof, now() + interval '1 day', now() + interval '1 day 1 hour', 'teste');
  r := r || text 'ok: barbeiro bloqueia o próprio horário';
  select id into v_owner_prof from public.professionals where organization_id = v_org and user_id = v_gestor;
  begin
    insert into public.blocked_dates (organization_id, professional_id, starts_at, ends_at, reason)
    values (v_org, v_owner_prof, now() + interval '1 day', now() + interval '1 day 1 hour', 'teste');
    r := r || text 'FALHOU: bloqueou horário de outro';
  exception when others then r := r || text 'ok: não bloqueia horário de outro'; end;
  begin
    insert into public.availability (organization_id, professional_id, weekday, start_time, end_time, active)
    values (v_org, v_prof, 1, '09:00', '12:00', true);
    r := r || text 'FALHOU: editou horário sem permissão';
  exception when others then r := r || text 'ok: sem permissão para editar horário'; end;
  execute 'reset role';

  -- gestor tira a permissão de bloquear e libera editar horário
  perform set_config('request.jwt.claims', json_build_object('sub', v_gestor, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.list_team_v1(v_org);
  r := r || (case when n = 2 then 'ok' else 'FALHOU' end || ': equipe com ' || n);
  perform public.set_member_permissions_v1(v_member, '{"block_own_hours": false, "edit_own_hours": true, "hack": true}');
  select permissions into v_j from public.list_team_v1(v_org) where id = v_member;
  r := r || (case when not v_j ? 'hack' and (v_j ->> 'edit_own_hours')::boolean then 'ok' else 'FALHOU' end || ': permissões salvas sem chaves estranhas');
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', v_barb, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.blocked_dates (organization_id, professional_id, starts_at, ends_at, reason)
    values (v_org, v_prof, now() + interval '2 day', now() + interval '2 day 1 hour', 'teste');
    r := r || text 'FALHOU: bloqueou sem permissão';
  exception when others then r := r || text 'ok: permissão retirada vale'; end;
  insert into public.availability (organization_id, professional_id, weekday, start_time, end_time, active)
  values (v_org, v_prof, 1, '09:00', '12:00', true);
  r := r || text 'ok: com permissão edita o próprio horário';
  execute 'reset role';

  -- dono e barbeiro vira equipe ao convidar; Exclusive não convida
  perform set_config('request.jwt.claims', json_build_object('sub', v_solo, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_org_solo := (public.register_organization_v2('Barbearia Solo Teste', 'owner_barber', 'Itajaí', null, 'Solo') ->> 'id')::uuid;
  perform public.create_invite_link_v1(v_org_solo, 'Ajudante');
  select account_kind into v_txt from public.organizations where id = v_org_solo;
  r := r || (case when v_txt = 'owner_team' then 'ok' else 'FALHOU' end || ': dono e barbeiro virou equipe ao convidar');
  begin perform * from public.list_team_v1(v_org); r := r || text 'FALHOU: outro dono viu equipe alheia';
  exception when others then r := r || text 'ok: equipe isolada entre barbearias'; end;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', v_excl, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_org_ex := (public.register_organization_v2('Exclusive Teste', 'exclusive', 'Itajaí', 'Fazenda', 'Exclusive', true,
               '[{"city":"Balneário Camboriú","region":"Centro"},{"city":"Navegantes"}]') ->> 'id')::uuid;
  select count(*) into n from public.organization_service_areas where organization_id = v_org_ex;
  select organization_type into v_txt from public.organizations where id = v_org_ex;
  r := r || (case when n = 3 and v_txt = 'solo' then 'ok' else 'FALHOU' end || ': Exclusive com ' || n || ' regiões');
  begin perform public.create_invite_link_v1(v_org_ex, 'X'); r := r || text 'FALHOU: Exclusive convidou';
  exception when others then r := r || text 'ok: Exclusive sem equipe'; end;
  execute 'reset role';

  update public.organizations set approval_status = 'approved', listed = true where id in (v_org, v_org_ex);
  select slug into v_txt from public.organizations where id = v_org_ex;
  execute 'set local role anon';
  select count(*) into n from public.search_public_organizations_v2('Navegantes', 'home') where slug = v_txt;
  r := r || (case when n = 1 then 'ok' else 'FALHOU' end || ': busca a domicílio pela região');
  select count(*) into n from public.search_public_organizations_v2('Teste', 'fixed') s where s.account_kind = 'exclusive';
  r := r || (case when n = 0 then 'ok' else 'FALHOU' end || ': filtro ponto fixo');
  select count(*) into n from public.organization_service_areas where organization_id = v_org_ex;
  r := r || (case when n = 3 then 'ok' else 'FALHOU' end || ': regiões públicas legíveis');
  execute 'reset role';

  -- remover barbeiro
  perform set_config('request.jwt.claims', json_build_object('sub', v_gestor, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.set_member_status_v1(v_member, 'removed');
  execute 'reset role';
  select active into v_bool from public.professionals where id = v_prof;
  r := r || (case when not v_bool then 'ok' else 'FALHOU' end || ': barbeiro removido sai da agenda');

  -- preços por faixa
  select tier_code || ':' || price_cents into v_txt from private.org_price(v_org);
  r := r || (case when v_txt = 'equipe_5:9990' then 'ok' else 'FALHOU' end || ': gestor com equipe ' || coalesce(v_txt, 'null'));
  select tier_code || ':' || price_cents into v_txt from private.org_price(v_org_ex);
  r := r || (case when v_txt = 'individual:4990' then 'ok' else 'FALHOU' end || ': Exclusive ' || coalesce(v_txt, 'null'));
  select tier_code || ':' || price_cents into v_txt from private.org_price((select id from public.organizations where slug = 'bls-barber-pro-leo-silva'));
  r := r || (case when v_txt = 'individual:4990' then 'ok' else 'FALHOU' end || ': Leo ' || coalesce(v_txt, 'null'));
  -- 6 barbeiros ativos = acima de 5
  insert into public.organization_members (organization_id, invite_email, role, status)
  select v_org_solo, 'extra' || g || '@example.com', 'barber', 'active' from generate_series(1, 6) g;
  select tier_code || ':' || price_cents into v_txt from private.org_price(v_org_solo);
  r := r || (case when v_txt = 'equipe_mais:19990' then 'ok' else 'FALHOU' end || ': 6 barbeiros ' || coalesce(v_txt, 'null'));
  update public.organization_subscriptions set plan_code = 'white_label' where organization_id = v_org_solo;
  select tier_code || ':' || price_cents into v_txt from private.org_price(v_org_solo);
  r := r || (case when v_txt = 'white_label:29990' then 'ok' else 'FALHOU' end || ': White Label ' || coalesce(v_txt, 'null'));
  execute 'set local role anon';
  select count(*) into n from public.price_tiers;
  r := r || (case when n = 3 then 'ok' else 'FALHOU' end || ': tabela de preços pública');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_excl, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select price_cents::text into v_txt from public.get_my_price_v1(v_org_ex);
  r := r || (case when v_txt = '4990' then 'ok' else 'FALHOU' end || ': dono vê o próprio preço');
  begin perform * from public.get_my_price_v1(v_org); r := r || text 'FALHOU: viu preço de outra';
  exception when others then r := r || text 'ok: não vê preço de outra'; end;
  begin perform * from public.admin_finance_overview_v2(); r := r || text 'FALHOU: dono viu financeiro';
  exception when others then r := r || text 'ok: dono não vê financeiro'; end;
  execute 'reset role';

  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end
$t$;
