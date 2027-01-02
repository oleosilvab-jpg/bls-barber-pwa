-- Instagram na vitrine. Roda no Postgres local com supabase/salon/local/seed_fixture.sql e as migrações vitrine_trabalhos e instagram_vitrine.
-- Tudo é desfeito no fim: a exceção RESULTADO traz o placar.
do $t$
declare
  v_org uuid := '22222222-0000-4000-8000-000000000001'; v_dono uuid := '11111111-0000-4000-8000-000000000001'; v_barb uuid := '11111111-0000-4000-8000-000000000002';
  p_dono uuid := '44444444-0000-4000-8000-000000000002'; p_barb uuid := '44444444-0000-4000-8000-000000000003';
  c1 uuid; c2 uuid; f uuid; r record; v_ok int := 0; v_res text := '';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_barb, 'role', 'authenticated')::text, true);
  if not (public.instagram_status_v1(v_org, p_barb)->>'available')::boolean then v_ok := v_ok + 1; else v_res := v_res || ' 1FALHOU'; end if; -- fora do teste
  insert into private.instagram_access values (p_barb);
  execute 'set local role authenticated';
  if (public.instagram_status_v1(v_org, p_barb)->>'available')::boolean then v_ok := v_ok + 1; else v_res := v_res || ' 2FALHOU'; end if;
  begin perform public.instagram_get_connection_v1(p_barb); v_res := v_res || ' 3FALHOU'; exception when insufficient_privilege then v_ok := v_ok + 1; end;
  begin perform public.instagram_disconnect_v1(p_barb); v_res := v_res || ' 4FALHOU'; exception when insufficient_privilege then v_ok := v_ok + 1; end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true); -- gestor não usa o Instagram do barbeiro
  if not (public.instagram_status_v1(v_org, p_barb)->>'available')::boolean then v_ok := v_ok + 1; else v_res := v_res || ' 5FALHOU'; end if;
  execute 'reset role'; execute 'set local role service_role';
  c1 := public.instagram_save_connection_v1(v_org, p_barb, v_barb, '11', '9911', 'um', 'chave-1', now() + interval '60 days');
  f := public.instagram_add_post_v1(c1, '501', v_org || '/' || p_barb || '/a.jpg', ' Degradê ', v_barb);
  if f is not null and public.instagram_add_post_v1(c1, '501', v_org || '/' || p_barb || '/b.jpg', null, v_barb) is null then v_ok := v_ok + 1; else v_res := v_res || ' 6FALHOU'; end if;
  select * into r from public.instagram_get_connection_v1(p_barb);
  if r.token = 'chave-1' and r.imported = array['501'] then v_ok := v_ok + 1; else v_res := v_res || ' 7FALHOU'; end if;
  perform public.instagram_refresh_token_v1(c1, 'chave-1b', now() + interval '60 days');
  if (select token from public.instagram_get_connection_v1(p_barb)) = 'chave-1b' then v_ok := v_ok + 1; else v_res := v_res || ' 8FALHOU'; end if;
  c2 := public.instagram_save_connection_v1(v_org, p_barb, v_barb, '22', '9922', 'dois', 'chave-2', now() + interval '60 days'); -- outra conta no lugar
  execute 'reset role';
  if (select count(*) from vault.secrets where name like 'instagram_%') = 1 and (select id from public.instagram_get_connection_v1(p_barb)) = c2 then v_ok := v_ok + 1; else v_res := v_res || ' 9FALHOU'; end if;
  if (select count(*) from public.instagram_photos_v1(p_ig_id => '11')) = 1 and (select count(*) from public.instagram_photos_v1(p_ig_id => '9922')) = 0 and (select count(*) from public.instagram_photos_v1()) = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 10FALHOU'; end if;
  perform public.instagram_disconnect_v1(p_ig_id => '22'); -- tirou o acesso: a chave sai, as fotos ficam
  if (select count(*) from vault.secrets where name like 'instagram_%') = 0 and (select count(*) from public.showcase_posts where id = f) = 1 then v_ok := v_ok + 1; else v_res := v_res || ' 11FALHOU'; end if;
  insert into public.showcase_posts (organization_id, professional_id, image_path) values (v_org, p_barb, v_org || '/' || p_barb || '/comum.jpg');
  perform public.instagram_disconnect_v1(p_ig_id => '11', p_delete_photos => true, p_forget => true); -- exclusão dos dados: só as do Instagram
  if (select count(*) from public.showcase_posts where professional_id = p_barb) = 1 and not exists (select 1 from private.instagram_connections where ig_id = '11') then v_ok := v_ok + 1; else v_res := v_res || ' 12FALHOU'; end if;
  -- chave vencida conta como desconectada; apagar o profissional leva a chave junto
  perform public.instagram_save_connection_v1(v_org, p_barb, v_barb, '33', '9933', 'tres', 'chave-3', now() - interval '1 minute');
  if (select count(*) from public.instagram_get_connection_v1(p_barb)) = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 13FALHOU'; end if;
  delete from private.instagram_connections where professional_id = p_barb;
  if (select count(*) from vault.secrets where name like 'instagram_%') = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 14FALHOU'; end if;
  raise exception 'RESULTADO: %/14 %', v_ok, v_res;
end $t$;
