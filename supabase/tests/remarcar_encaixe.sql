-- Tudo é desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada (ou colada antes, na mesma transação).
do $$ declare r text := ''; ok boolean; j jsonb; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_pro uuid := 'dc6c562d-0894-40a9-a0c0-bde1f248ab06'; v_cli uuid := 'd9ac2ac5-545d-4a4b-abd3-7f09e8af88e1'; v_srv uuid[] := array['6dd4d7b3-20a0-4e6c-b086-c92f1038776d']::uuid[];
  v_dono uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_base uuid; v_enc uuid; v_normal uuid; v_t timestamptz; begin
  insert into public.blocked_dates(organization_id, professional_id, starts_at, ends_at) values (v_org, null, '2027-03-10T10:00:00-03:00', '2027-03-10T20:00:00-03:00');
  perform set_config('request.jwt.claims', json_build_object('sub', v_dono, 'role','authenticated')::text, true); execute 'set local role authenticated';
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2027-03-09T14:00:00-03:00', v_srv, null, false); v_base := (j->'ids'->>0)::uuid;
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2027-03-09T17:00:00-03:00', v_srv, null, false); v_normal := (j->'ids'->>0)::uuid;
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2027-03-09T11:00:00-03:00', v_srv, 'obs', true); v_enc := (j->'ids'->>0)::uuid;
  foreach v_t in array array['2027-03-09T14:00:00-03:00', '2027-03-10T15:00:00-03:00', '2027-03-09T23:30:00-03:00', '2026-12-01T10:00:00-03:00']::timestamptz[] loop
    begin update public.appointments set starts_at = v_t where id = v_enc; ok := (select starts_at = v_t from public.appointments where id = v_enc); exception when others then ok := false; r := r || '(' || sqlerrm || ')'; end;
    r := r || ' | encaixe para ' || (v_t at time zone 'America/Sao_Paulo')::text || ': ' || ok;
    begin update public.appointments set starts_at = v_t where id = v_normal; ok := false; exception when others then ok := true; end;
    r := r || ', normal recusado: ' || ok;
  end loop;
  begin update public.appointments set notes = 'Encaixe' where id = v_normal; ok := false; exception when others then ok := true; end;
  r := r || ' | normal não vira encaixe pela observação: ' || ok;
  execute 'reset role';
  raise exception 'RESULTADO: %', r; end $$;
