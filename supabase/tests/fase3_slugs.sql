do $t$
declare r text[] := '{}'; u uuid := gen_random_uuid(); v_j jsonb; v_ok boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teste-slug@example.com', now(), '{}', now(), now());
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  r := r || ('01 is_slug_available(admin) espera false: ' || public.is_slug_available('admin'));
  r := r || ('02 is_slug_available(bls-barber-pro-leo-silva) espera false: ' || public.is_slug_available('bls-barber-pro-leo-silva'));
  r := r || ('03 is_slug_available(Ze--Corte) espera false: ' || public.is_slug_available('Ze--Corte'));
  r := r || ('04 is_slug_available(barbearia-do-ze) espera true: ' || public.is_slug_available('barbearia-do-ze'));
  v_j := public.register_organization_v1('Barbearia', 'barbershop', 'Itajaí', null, 'Teste');
  r := r || ('05 cadastro "Barbearia" gera slug não reservado (espera barbearia-2): ' || (v_j->>'slug'));
  execute 'reset role';
  begin
    update public.organizations set slug = 'painel' where id = (v_j->>'id')::uuid;
    r := r || text '06 trocar para slug reservado: FALHOU (aceito)';
  exception when others then r := r || ('06 slug reservado bloqueado: ' || sqlerrm); end;
  begin
    update public.organizations set slug = 'Com Espaço' where id = (v_j->>'id')::uuid;
    r := r || text '07 slug com formato inválido: FALHOU (aceito)';
  exception when others then r := r || ('07 formato inválido bloqueado: ' || sqlerrm); end;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  begin
    perform public.is_slug_available('x');
    r := r || text '08 anon chama is_slug_available: FALHOU (aceito)';
  exception when others then r := r || ('08 anon sem acesso: ' || sqlerrm); end;
  r := r || ('09 catálogo do Leo continua: ' || coalesce(public.get_public_booking_catalog('bls-barber-pro-leo-silva')->'organization'->>'slug','null'));
  execute 'reset role';
  raise exception E'RESULTADO (tudo desfeito)\n%', array_to_string(r, E'\n');
end
$t$;
