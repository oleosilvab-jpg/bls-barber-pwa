-- Dois turnos no mesmo dia (09:00-12:00 e 13:30-18:00): o intervalo não é oferecido nem aceito online (tudo é desfeito).
do $$
declare
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_slug text; v_pro uuid; v_svc uuid; v_dur integer; r text[] := '{}'; v_msg text;
  v_dia date := (now() at time zone 'America/Sao_Paulo')::date + 7; v_t text[]; h text; j jsonb;
begin
  select slug into v_slug from public.organizations where id = v_org;
  select id into v_pro from public.professionals where organization_id = v_org and active limit 1;
  select id, duration_minutes into v_svc, v_dur from public.services where organization_id = v_org and active order by duration_minutes desc limit 1;
  delete from public.availability where professional_id = v_pro;
  delete from public.blocked_dates where organization_id = v_org;
  insert into public.availability (organization_id, professional_id, weekday, start_time, end_time)
  values (v_org, v_pro, extract(dow from v_dia)::integer, '09:00', '12:00'), (v_org, v_pro, extract(dow from v_dia)::integer, '13:30', '18:00');

  perform set_config('request.jwt.claims', json_build_object('sub', '11111111-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
  select to_jsonb(array_agg(to_jsonb(s))) into j from public.get_public_available_slots(v_slug, v_pro, v_svc, v_dia) s;
  select array_agg(distinct m[1] order by m[1]) into v_t
    from (select to_char((x #>> '{}')::timestamptz at time zone 'America/Sao_Paulo', 'HH24:MI') as hm
          from jsonb_path_query(j, '$.**.starts_at') x) q, regexp_matches(q.hm, '(.*)') m;
  r := r || format('oferecidos (%s min): %s', v_dur, array_to_string(v_t, ' '));
  r := r || ('nada cai no intervalo: ' || (cardinality(v_t) > 0 and not exists (
    select 1 from unnest(v_t) t where t::time < '13:30' and t::time + make_interval(mins => v_dur) > '12:00')));
  r := r || ('manhã e tarde oferecidas: ' || ('09:00' = any(v_t) and '13:30' = any(v_t)));

  foreach h in array array['11:45', '12:30', '13:30'] loop
    begin
      perform public.submit_authenticated_booking_request_v1(v_slug, v_pro, 'Cliente Teste', '11955554444', 'cliente@bls.local', v_svc,
        (v_dia + h::time) at time zone 'America/Sao_Paulo', 'Rua X', '1', 'Centro', 'Itajaí', null);
      v_msg := 'aceito';
    exception when others then v_msg := sqlerrm; end;
    r := r || (h || ': ' || v_msg);
  end loop;
  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end $$;
