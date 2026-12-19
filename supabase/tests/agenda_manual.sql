-- Testes do cadastro de cliente e do agendamento pela agenda (rodar após 20261219170000; tudo é desfeito).
do $$
declare
  v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65';
  v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_pro uuid; v_s uuid[]; v_client uuid; j jsonb; r text[] := '{}'; ok boolean; n int;
  v_when timestamptz := date_trunc('day', now() + interval '40 days') + interval '13 hours';
begin
  select id into v_pro from public.professionals where organization_id = v_org and active limit 1;
  select array_agg(id order by name) into v_s from (select id, name from public.services where organization_id = v_org and active limit 2) x;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.create_client_v1(v_org, 'Jo', '123'); ok := false; exception when others then ok := true; end;
  r := r || text ('telefone obrigatório: ' || ok);
  j := public.create_client_v1(v_org, 'Cliente Teste', '(11) 90000-1234', 'teste@exemplo.com', 'Rua A', '10', 'Centro', 'São Paulo');
  v_client := (j->>'id')::uuid;
  r := r || text ('cliente criado: ' || (v_client is not null and not (j->>'existing')::boolean));
  j := public.create_client_v1(v_org, 'Outro Nome', '11900001234');
  r := r || text ('mesmo telefone reaproveita: ' || ((j->>'id')::uuid = v_client));
  j := public.create_manual_appointment_v1(v_org, v_pro, v_client, v_when, v_s);
  r := r || text ('agendou em sequência: ' || (jsonb_array_length(j->'ids') = array_length(v_s, 1)));
  select count(*) into n from public.appointments where client_id = v_client and status = 'approved';
  r := r || text ('dono vê os agendamentos confirmados: ' || (n = array_length(v_s, 1)));
  begin perform public.create_manual_appointment_v1(v_org, v_pro, v_client, v_when, v_s[1:1]); ok := false; exception when others then ok := true; end;
  r := r || text ('horário ocupado recusado: ' || ok);
  begin perform public.create_manual_appointment_v1(v_org, v_pro, gen_random_uuid(), v_when + interval '5 hours', v_s); ok := false; exception when others then ok := true; end;
  r := r || text ('cliente de fora recusado: ' || ok);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.create_client_v1(v_org, 'Intruso', '11911112222'); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não cadastra cliente: ' || ok);
  begin perform public.create_manual_appointment_v1(v_org, v_pro, v_client, v_when + interval '3 hours', v_s); ok := false; exception when others then ok := true; end;
  r := r || text ('estranho não agenda: ' || ok);
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  begin perform public.create_client_v1(v_org, 'Anon', '11911112222'); ok := false; exception when others then ok := true; end;
  r := r || text ('visitante não cadastra: ' || ok);
  execute 'reset role';
  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end $$;
