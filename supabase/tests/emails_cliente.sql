-- E-mails para o cliente. Rodar no banco LOCAL (supabase/salon/local + seed_fixture.sql) com as migrações aplicadas.
-- Tudo desfeito no fim (exceção de propósito). Nenhum e-mail sai: aqui se testa só a fila.
do $t$
declare
  o constant uuid := '22222222-0000-4000-8000-000000000001'; p_dono constant uuid := '44444444-0000-4000-8000-000000000002';
  u_dono constant uuid := '11111111-0000-4000-8000-000000000001'; u_cli constant uuid := '11111111-0000-4000-8000-000000000003';
  srv constant uuid := '55555555-0000-4000-8000-000000000005';
  dia timestamptz := (((now() at time zone 'America/Sao_Paulo')::date + 5) + time '10:00') at time zone 'America/Sao_Paulo';
  chave uuid := gen_random_uuid(); tk text; a1 uuid; a2 uuid; c uuid; e uuid; l record; k int; ok int := 0; n int := 0; r text := '';
begin
  select decrypted_secret into tk from vault.decrypted_secrets where name = 'bls_email_token';
  update auth.users set email_confirmed_at = now() - interval '3 days' where id = u_cli;
  delete from private.email_queue;
  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  -- Conta antiga não recebe boas-vindas atrasadas.
  perform public.request_welcome_email_v1();
  select appointment_id into a1 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', chave);
  perform public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', chave);
  select appointment_id into a2 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia + interval '3 hours', 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid());
  n := n + 1; begin perform count(*) from private.email_queue; r := r || ' [cliente lê a fila]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin perform public.claim_client_emails_v1(tk); r := r || ' [cliente retira e-mails]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;
  n := n + 1; select count(*) into k from private.email_queue; if k = 2 then ok := ok + 1; else r := r || ' [pedidos na fila: ' || k || ']'; end if;

  -- Conta nova: um cadastro só. Conta de equipe: nenhum.
  update auth.users set email_confirmed_at = now() where id in (u_cli, u_dono);
  execute 'set local role authenticated';
  perform public.request_welcome_email_v1(); perform public.request_welcome_email_v1();
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_dono, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.request_welcome_email_v1();
  -- Horário manual do dono para o mesmo cliente não gera e-mail.
  select client_id into c from public.appointments where id = a1;
  perform public.create_manual_appointment_v2(o, p_dono, c, dia + interval '5 hours', array[srv]);
  reset role;
  n := n + 1; select count(*) into k from private.email_queue where kind = 'cadastro'; if k = 1 then ok := ok + 1; else r := r || ' [cadastros: ' || k || ']'; end if;
  n := n + 1; select count(*) into k from private.email_queue where kind <> 'cadastro'; if k = 2 then ok := ok + 1; else r := r || ' [manual gerou e-mail]'; end if;

  -- Dono confirma o primeiro e recusa o segundo.
  execute 'set local role authenticated';
  update public.appointments set status = 'approved' where id = a1;
  update public.appointments set status = 'rejected' where id = a2;
  reset role;
  n := n + 1; select count(*) into k from private.email_queue where kind = 'confirmado' and appointment_id = a1; if k = 1 and not exists (select 1 from private.email_queue where kind = 'confirmado' and appointment_id = a2) then ok := ok + 1; else r := r || ' [confirmação]'; end if;

  -- Entrega à função: token certo, dados certos, sem repetir. Os dois pedidos já respondidos são descartados.
  execute 'set local role service_role';
  n := n + 1; begin perform public.claim_client_emails_v1('errado'); r := r || ' [token errado aceito]'; exception when insufficient_privilege then ok := ok + 1; end;
  k := 0;
  for l in select * from public.claim_client_emails_v1(tk) loop
    k := k + 1;
    if l.kind = 'confirmado' then e := l.id;
      n := n + 1; if l.email is not null and l.client_name = 'Cliente Teste' and l.starts_at = dia and l.service_name is not null and l.professional_name is not null and l.organization_name is not null and l.timezone = 'America/Sao_Paulo' then ok := ok + 1; else r := r || ' [dados ' || l::text || ']'; end if;
    end if;
  end loop;
  n := n + 1; if k = 2 then ok := ok + 1; else r := r || ' [entregues: ' || k || ']'; end if;
  n := n + 1; select count(*) into k from public.claim_client_emails_v1(tk); if k = 0 then ok := ok + 1; else r := r || ' [entrega repetida]'; end if;

  -- Falha volta para a fila com espera; na quinta tentativa desiste. Sucesso encerra.
  perform public.finish_client_email_v1(tk, e, 'caiu');
  reset role;
  n := n + 1; if exists (select 1 from private.email_queue where id = e and status = 'pending' and next_attempt_at > now() and last_error = 'caiu') then ok := ok + 1; else r := r || ' [nova tentativa]'; end if;
  update private.email_queue set attempts = 4, next_attempt_at = now() where id = e;
  perform public.claim_client_emails_v1(tk); perform public.finish_client_email_v1(tk, e, 'caiu');
  n := n + 1; if (select status from private.email_queue where id = e) = 'failed' then ok := ok + 1; else r := r || ' [não desistiu]'; end if;
  update private.email_queue set status = 'sending' where id = e; perform public.finish_client_email_v1(tk, e);
  n := n + 1; if (select status = 'sent' and sent_at is not null from private.email_queue where id = e) then ok := ok + 1; else r := r || ' [enviado]'; end if;
  update private.email_queue set status = 'sending', claimed_at = now() - interval '11 minutes' where id = e; perform public.claim_client_emails_v1(tk);
  n := n + 1; if (select status from private.email_queue where id = e) = 'failed' then ok := ok + 1; else r := r || ' [interrompido]'; end if;

  -- Fila quebrada não derruba o agendamento.
  alter table private.email_queue rename to email_queue_x;
  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; begin perform public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia + interval '1 day', 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid()); ok := ok + 1; exception when others then r := r || ' [reserva caiu: ' || sqlerrm || ']'; end;
  reset role;
  raise exception 'RESULTADO: %/% %', ok, n, r;
end $t$;
