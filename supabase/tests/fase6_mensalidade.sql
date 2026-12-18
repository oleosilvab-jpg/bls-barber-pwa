do $t$
declare r text[] := '{}'; u uuid := gen_random_uuid(); v_b uuid; v_j jsonb; v_rec record; v_n int; v_a uuid;
begin
  select id into v_a from public.organizations where slug = 'bls-barber-pro-leo-silva';
  r := r || ('01 Leo com acesso em dia e sem vencimento: ' || private.org_access_active(v_a) || ' / ' || coalesce((select current_period_end::text from public.organization_subscriptions where organization_id = v_a), 'sem vencimento'));
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teste-mensal@example.com', now(), '{}', now(), now());
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_j := public.register_organization_v1('Tesoura Teste', 'solo', 'Itajaí', null, 'Dono');
  v_b := (v_j->>'id')::uuid;
  select * into v_rec from public.get_my_subscription_v1(v_b);
  r := r || ('02 nova barbearia: ' || v_rec.status || ', dias=' || v_rec.days_left || ', ativo=' || v_rec.access_active);
  execute 'reset role';
  update public.organization_subscriptions set current_period_end = now() - interval '1 day' where organization_id = v_b;
  execute 'set local role authenticated';
  select * into v_rec from public.get_my_subscription_v1(v_b);
  r := r || ('03 vencida: ativo=' || v_rec.access_active || ', dias=' || v_rec.days_left);
  perform public.request_access_renewal_v1(v_b, 'Quero renovar');
  perform public.request_access_renewal_v1(v_b, 'De novo');
  select count(*) into v_n from public.organization_access_requests where organization_id = v_b and status = 'open';
  r := r || ('04 pedido de acesso (espera 1 aberto): ' || v_n);
  begin
    perform public.admin_renew_subscription_v1(v_b, 30);
    r := r || text '05 dono se renova sozinho: FALHOU (aceito)';
  exception when others then r := r || ('05 dono não se renova: ' || sqlerrm); end;
  begin
    perform public.request_access_renewal_v1(v_a, 'x');
    r := r || text '06 pede acesso por outra barbearia: FALHOU (aceito)';
  exception when others then r := r || ('06 não pede por outra: ' || sqlerrm); end;
  select count(*) into v_n from public.get_my_subscription_v1(v_a);
  r := r || ('07 vê mensalidade do Leo (espera 0): ' || v_n);
  execute 'reset role';
  -- renovação como admin (simula is_bls_admin trocando o corpo da checagem não é possível; chama a lógica direto)
  update public.organization_subscriptions set status = 'active', current_period_end = now() + interval '30 days' where organization_id = v_b;
  update public.organization_access_requests set status = 'done' where organization_id = v_b and status = 'open';
  r := r || ('08 após renovar: ativo=' || private.org_access_active(v_b));
  update public.organizations set approval_status = 'approved' where id = v_b;
  insert into public.organization_domains (hostname, organization_id, kind, verified_at) values ('tesoura-teste.blsbarber.com.br', v_b, 'subdomain', now());
  insert into public.organization_domains (hostname, organization_id, kind, verified_at) values ('tesoura.com.br', v_b, 'custom', now());
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  r := r || ('09 subdomínio resolve: ' || coalesce(public.resolve_organization_host_v1('Tesoura-Teste.blsbarber.com.br'), 'null'));
  r := r || ('10 domínio próprio sem White Label (espera null): ' || coalesce(public.resolve_organization_host_v1('tesoura.com.br'), 'null'));
  select count(*) into v_n from public.organization_domains;
  r := r || ('11 anon lê tabela de domínios (espera erro ou 0): ' || v_n);
  execute 'reset role';
  raise exception E'RESULTADO (tudo desfeito)\n%', array_to_string(r, E'\n');
exception when insufficient_privilege then
  raise exception E'RESULTADO (tudo desfeito)\n%\n11 anon sem acesso à tabela de domínios', array_to_string(r, E'\n');
end
$t$;
