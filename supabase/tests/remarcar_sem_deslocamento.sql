-- Tudo é desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada, em banco local com dados fictícios.
do $$ declare r text := ''; ok boolean; j jsonb; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_pro uuid; v_cli uuid; v_srv uuid[];
  v_dono uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_id uuid; v_antes jsonb; v_slug text; v_dia date := (now() at time zone 'America/Sao_Paulo')::date + 10; begin
  select array[id] into v_srv from public.services where organization_id = v_org and active limit 1;
  select id into v_pro from public.professionals where organization_id = v_org and active limit 1;
  insert into public.clients(organization_id, name, phone) values (v_org, 'Cliente Teste', '47900000001') returning id into v_cli;
  update public.app_settings set travel_minutes = 30 where organization_id = v_org;
  update public.services set duration_minutes = 60 where id = v_srv[1];
  delete from public.availability where organization_id = v_org and professional_id = v_pro;
  insert into public.availability(organization_id, professional_id, weekday, start_time, end_time, active) values (v_org, v_pro, extract(dow from v_dia), '14:00', '20:00', true);
  select slug into v_slug from public.organizations where id = v_org;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role','authenticated')::text, true); execute 'set local role authenticated';
  perform public.create_manual_appointment_v2(v_org, v_pro, v_cli, (v_dia + time '14:00') at time zone 'America/Sao_Paulo', v_srv, null, false);
  perform public.create_manual_appointment_v2(v_org, v_pro, v_cli, (v_dia + time '16:00') at time zone 'America/Sao_Paulo', v_srv, null, false);
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, (v_dia + time '19:00') at time zone 'America/Sao_Paulo', v_srv, null, false); v_id := (j->'ids'->>0)::uuid;
  v_antes := public.get_public_available_slots(v_slug, v_pro, v_srv[1], v_dia) -> 'slots';
  r := r || 'cliente não vê 15:00 com deslocamento de 30 min: ' || not exists (select 1 from jsonb_array_elements(v_antes) x where x->>'local_time' = '15:00');
  begin update public.appointments set starts_at = (v_dia + time '15:15') at time zone 'America/Sao_Paulo' where id = v_id; ok := false; exception when exclusion_violation then ok := true; end;
  r := r || ' | sobreposição real recusada (15:15): ' || ok;
  begin update public.appointments set starts_at = (v_dia + time '20:00') at time zone 'America/Sao_Paulo' where id = v_id; ok := false; exception when others then ok := true; end;
  r := r || ' | fora do expediente recusado: ' || ok;
  begin update public.appointments set starts_at = (v_dia + time '15:00') at time zone 'America/Sao_Paulo' where id = v_id; ok := true; exception when others then ok := false; r := r || ' (' || sqlerrm || ')'; end;
  r := r || ' | barbeiro muda para 15:00 entre dois atendimentos: ' || ok;
  execute 'reset role';
  raise exception 'RESULTADO: %', r; end $$;
