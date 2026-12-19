-- Teste do painel de profissionais. Termina com raise exception: tudo é desfeito.
do $t$
declare
  r text[] := '{}';
  v_admin uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_org uuid;
  n int; v_days int; v_email text; v_ok boolean;
begin
  insert into auth.users (id, email, email_confirmed_at, aud, role)
  values (v_admin, 'teste-admin-painel@example.com', now(), 'authenticated', 'authenticated'),
         (v_owner, 'teste-dono-painel@example.com', now(), 'authenticated', 'authenticated');
  insert into private.admin_allowlist (email, enabled) values ('teste-admin-painel@example.com', true);

  -- dono cadastra barbearia
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_org := (public.register_organization_v1('Barbearia Painel Teste', 'solo', 'Itajaí', null, 'Dono Painel') ->> 'id')::uuid;
  begin
    perform * from public.admin_list_professionals_v1();
    r := r || text 'FALHOU: dono acessou o painel';
  exception when others then r := r || text 'ok: dono bloqueado';
  end;
  execute 'reset role';

  -- anon
  execute 'set local role anon';
  begin
    perform * from public.admin_list_professionals_v1();
    r := r || text 'FALHOU: anon acessou';
  exception when others then r := r || text 'ok: anon bloqueado';
  end;
  execute 'reset role';

  -- admin
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.admin_list_professionals_v1();
  r := r || ('linhas no painel: ' || n);
  select days_left, email, access_active into v_days, v_email, v_ok
    from public.admin_list_professionals_v1() where organization_id = v_org;
  r := r || (case when v_days between 29 and 30 then 'ok' else 'FALHOU' end || ': dias restantes ' || coalesce(v_days::text,'null'));
  r := r || (case when v_email = 'teste-dono-painel@example.com' then 'ok' else 'FALHOU' end || ': email ' || coalesce(v_email,'null'));
  r := r || (case when v_ok then 'ok' else 'FALHOU' end || ': acesso ativo');
  -- renova +30 e confere
  perform public.admin_renew_subscription_v1(v_org, 30);
  select days_left into v_days from public.admin_list_professionals_v1() where organization_id = v_org;
  r := r || ('após renovar: ' || coalesce(v_days::text,'null') || ' dias');
  execute 'reset role';

  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end
$t$;
