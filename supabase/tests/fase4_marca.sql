do $t$
declare r text[] := '{}'; v_a uuid; v_a_owner uuid; u uuid := gen_random_uuid(); v_b uuid; v_b_slug text; v_j jsonb; v_n int;
begin
  select id into v_a from public.organizations where slug = 'bls-barber-pro-leo-silva';
  select user_id into v_a_owner from public.organization_members where organization_id = v_a and role = 'owner';
  r := r || ('01 Leo no plano padrão: ' || (select plan_code from public.organization_subscriptions where organization_id = v_a));
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teste-marca@example.com', now(), '{}', now(), now());
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_j := public.register_organization_v1('Navalha Teste', 'barbershop', 'Itajaí', null, 'Dono');
  v_b := (v_j->>'id')::uuid; v_b_slug := v_j->>'slug';
  r := r || ('02 nova barbearia nasce no plano: ' || (select plan_code from public.organization_subscriptions where organization_id = v_b));
  begin
    insert into public.organization_branding (organization_id, display_name, primary_color) values (v_b, 'Navalha', '#112233');
    r := r || text '03 marca no plano padrão: FALHOU (aceito)';
  exception when others then r := r || ('03 plano padrão não personaliza: ' || sqlerrm); end;
  execute 'reset role';
  update public.organizations set approval_status = 'approved' where id = v_b;
  update public.organization_subscriptions set plan_code = 'white_label' where organization_id = v_b;
  execute 'set local role authenticated';
  insert into public.organization_branding (organization_id, display_name, primary_color, logo_path)
  values (v_b, 'Navalha', '#112233', v_b::text || '/logo.png');
  r := r || text '04 White Label salva a marca: ok';
  begin
    update public.organization_branding set logo_path = v_a::text || '/x.png' where organization_id = v_b;
    r := r || text '05 logo na pasta de outra barbearia: FALHOU (aceito)';
  exception when others then r := r || ('05 logo fora da pasta bloqueado: ' || sqlerrm); end;
  begin
    update public.organization_subscriptions set plan_code = 'white_label' where organization_id = v_b;
    get diagnostics v_n = row_count;
    r := r || ('06 dono troca o próprio plano (espera erro ou 0): ' || v_n);
  exception when others then r := r || ('06 dono não troca plano: ' || sqlerrm); end;
  select count(*) into v_n from public.organization_subscriptions where organization_id = v_a;
  r := r || ('07 dono B lê plano do Leo (espera 0): ' || v_n);
  r := r || ('08 storage: pode subir na própria pasta (espera true): ' || private.can_manage_org_logo(v_b::text || '/logo.png'));
  r := r || ('09 storage: pode subir na pasta do Leo (espera false): ' || private.can_manage_org_logo(v_a::text || '/logo.png'));
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  v_j := public.get_public_booking_catalog(v_b_slug);
  r := r || ('10 catálogo público com marca: ' || coalesce(v_j->'branding'->>'display_name', 'null') || ' ' || coalesce(v_j->'branding'->>'primary_color','') || ' hide=' || coalesce(v_j->'branding'->>'hide_bls_branding',''));
  r := r || ('11 catálogo do Leo sem marca (espera null): ' || coalesce((public.get_public_booking_catalog('bls-barber-pro-leo-silva')->'branding')::text, 'null'));
  select count(*) into v_n from public.plans;
  r := r || ('12 anon lê planos (espera 2): ' || v_n);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_a_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.organization_branding set display_name = 'invadido' where organization_id = v_b;
  get diagnostics v_n = row_count;
  r := r || ('13 dono do Leo altera marca de B (espera 0): ' || v_n);
  execute 'reset role';
  raise exception E'RESULTADO (tudo desfeito)\n%', array_to_string(r, E'\n');
end
$t$;
