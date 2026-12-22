-- Vitrine de trabalhos. Roda no Postgres local com supabase/salon/local/seed_fixture.sql e a migração vitrine_trabalhos.
-- Tudo é desfeito no fim: a exceção RESULTADO traz o placar.
do $t$
declare
  v_org uuid := '22222222-0000-4000-8000-000000000001'; v_dono uuid := '11111111-0000-4000-8000-000000000001';
  v_barb uuid := '11111111-0000-4000-8000-000000000002'; v_cli uuid := '11111111-0000-4000-8000-000000000003';
  p_dono uuid := '44444444-0000-4000-8000-000000000002'; p_barb uuid := '44444444-0000-4000-8000-000000000003';
  v_outra uuid := '28e35774-5ea2-4414-857c-209afdecb3b3'; v_slug text := 'barbearia-equipe-fixture';
  a text; b text; id_a uuid; id_b uuid; v_ok int := 0; v_res text := ''; n int;
begin
  a := v_org || '/' || p_dono || '/a.jpg'; b := v_org || '/' || p_barb || '/b.jpg';
  -- barbeiro da equipe: só a própria vitrine
  perform set_config('request.jwt.claims', json_build_object('sub', v_barb, 'role', 'authenticated')::text, true); execute 'set local role authenticated';
  begin insert into storage.objects(bucket_id, name) values ('showcase', b); v_ok := v_ok + 1; exception when others then v_res := v_res || ' 1:' || sqlerrm; end;
  begin insert into storage.objects(bucket_id, name) values ('showcase', a); v_res := v_res || ' 2FALHOU'; exception when others then v_ok := v_ok + 1; end;
  id_b := public.add_showcase_post_v1(v_org, p_barb, b, '  Degradê  '); v_ok := v_ok + 1;
  begin perform public.add_showcase_post_v1(v_org, p_dono, a, null); v_res := v_res || ' 4FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform public.add_showcase_post_v1(v_org, p_barb, v_org || '/' || p_barb || '/nao-existe.jpg', null); v_res := v_res || ' 5FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform 1 from public.showcase_posts; v_res := v_res || ' 6FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- dono: publica na dele e edita a da equipe
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true);
  insert into storage.objects(bucket_id, name) values ('showcase', a);
  id_a := public.add_showcase_post_v1(v_org, p_dono, a, null);
  perform public.update_showcase_caption_v1(id_b, 'Degradê baixo'); v_ok := v_ok + 1;
  begin insert into storage.objects(bucket_id, name) values ('showcase', v_outra || '/44444444-0000-4000-8000-000000000001/x.jpg'); v_res := v_res || ' 8FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- cliente e anônimo: só leem
  perform set_config('request.jwt.claims', json_build_object('sub', v_cli, 'role', 'authenticated')::text, true);
  begin perform public.delete_showcase_post_v1(id_b); v_res := v_res || ' 9FALHOU'; exception when others then v_ok := v_ok + 1; end;
  begin perform public.list_my_showcase_v1(v_org, p_barb); v_res := v_res || ' 10FALHOU'; exception when others then v_ok := v_ok + 1; end;
  delete from storage.objects where bucket_id = 'showcase'; get diagnostics n = row_count;
  if n = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 11FALHOU'; end if;
  execute 'reset role'; perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  if (select count(*) from public.get_public_showcase_v1(v_slug)) = 2 then v_ok := v_ok + 1; else v_res := v_res || ' 12FALHOU'; end if;
  if (select string_agg(caption, ',') from public.get_public_showcase_v1(v_slug, p_barb)) = 'Degradê baixo' then v_ok := v_ok + 1; else v_res := v_res || ' 13FALHOU'; end if;
  begin perform public.add_showcase_post_v1(v_org, p_barb, b, null); v_res := v_res || ' 14FALHOU'; exception when others then v_ok := v_ok + 1; end;
  -- profissional fora da equipe e barbearia vencida somem da vitrine
  execute 'reset role'; update public.professionals set active = false where id = p_barb; execute 'set local role anon';
  if (select count(*) from public.get_public_showcase_v1(v_slug)) = 1 then v_ok := v_ok + 1; else v_res := v_res || ' 15FALHOU'; end if;
  execute 'reset role'; update public.organization_subscriptions set current_period_end = now() - interval '1 day' where organization_id = v_org; execute 'set local role anon';
  if (select count(*) from public.get_public_showcase_v1(v_slug)) = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 16FALHOU'; end if;
  -- dono apaga
  execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role', 'authenticated')::text, true); execute 'set local role authenticated';
  delete from storage.objects where bucket_id = 'showcase' and name = a; get diagnostics n = row_count;
  perform public.delete_showcase_post_v1(id_a);
  if n = 1 and (select count(*) from public.list_my_showcase_v1(v_org, p_dono)) = 0 then v_ok := v_ok + 1; else v_res := v_res || ' 17FALHOU'; end if;
  execute 'reset role';
  raise exception 'RESULTADO: %/17 %', v_ok, v_res;
end $t$;
