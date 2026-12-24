-- Minha conta do cliente. Rodar no banco LOCAL (supabase/salon/local + seed_fixture.sql) com as migrações aplicadas.
-- Tudo desfeito no fim (exceção de propósito).
do $t$
declare
  o constant uuid := '22222222-0000-4000-8000-000000000001'; o2 constant uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  p_dono constant uuid := '44444444-0000-4000-8000-000000000002'; srv constant uuid := '55555555-0000-4000-8000-000000000005';
  u_cli constant uuid := '11111111-0000-4000-8000-000000000003'; u_outro constant uuid := '11111111-0000-4000-8000-000000000002';
  dia timestamptz := (((now() at time zone 'America/Sao_Paulo')::date + 5) + time '10:00') at time zone 'America/Sao_Paulo';
  a1 uuid; c uuid; alheio uuid; j jsonb; foto text := u_cli || '/' || gen_random_uuid() || '.jpg'; tk text; t text; k int; x text;
  ok int := 0; n int := 0; r text := '';
begin
  insert into public.clients (organization_id, name, phone, address) values (o, 'Outra Pessoa', '47988887777', 'Rua Secreta') returning id into alheio;
  perform set_config('request.jwt.claims', json_build_object('sub', u_cli, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select appointment_id into a1 from public.submit_authenticated_booking_request_v2('barbearia-equipe-fixture', p_dono, 'Cliente Teste', '47999990000', null, srv, dia, 'Rua Um', '1', 'Centro', 'Itajaí', gen_random_uuid());
  -- Antes de salvar: sugere o que usou no agendamento e o e-mail de entrada.
  j := public.get_my_account_v1();
  n := n + 1; if j ->> 'address' = 'Rua Um' and j ->> 'phone' = '47999990000' and j ->> 'contact_email' = 'cliente@bls.local' then ok := ok + 1; else r := r || ' [sugestão: ' || j || ']'; end if;
  -- Salva com o telefone de outra pessoa: não liga nem mostra o cadastro dela.
  j := public.save_my_account_v1('Novo Nome', '47988887777', 'Novo@Exemplo.com', 'Rua Dois', '', 'Fazenda', 'Itajaí');
  n := n + 1; if j ->> 'name' = 'Novo Nome' and j ->> 'contact_email' = 'novo@exemplo.com' and j ->> 'number' = '' then ok := ok + 1; else r := r || ' [salvar: ' || j || ']'; end if;
  n := n + 1; select count(*) into k from public.get_my_booking_history_v1(); if k = 1 then ok := ok + 1; else r := r || ' [histórico: ' || k || ']'; end if;
  reset role;
  select client_id into c from public.appointments where id = a1;
  n := n + 1; if exists (select 1 from public.clients where id = c and name = 'Novo Nome' and phone = '47988887777' and email = 'novo@exemplo.com' and address = 'Rua Dois' and number is null and neighborhood = 'Fazenda') then ok := ok + 1; else r := r || ' [cadastro da barbearia]'; end if;
  n := n + 1; if exists (select 1 from public.clients where id = alheio and auth_user_id is null and name = 'Outra Pessoa' and address = 'Rua Secreta') then ok := ok + 1; else r := r || ' [mexeu em outro cliente]'; end if;
  n := n + 1; if (select address from public.appointments where id = a1) = 'Rua Um, 1, Centro, Itajaí' then ok := ok + 1; else r := r || ' [mudou o agendamento]'; end if;
  n := n + 1; if (select email from auth.users where id = u_cli) = 'cliente@bls.local' then ok := ok + 1; else r := r || ' [mudou a entrada]'; end if;
  -- O aviso sai para o e-mail da conta.
  select decrypted_secret into tk from vault.decrypted_secrets where name = 'bls_email_token';
  n := n + 1; select e.email into t from public.claim_client_emails_v1(tk) e where e.kind = 'pedido'; if t = 'novo@exemplo.com' then ok := ok + 1; else r := r || ' [aviso para ' || coalesce(t, 'ninguém') || ']'; end if;

  execute 'set local role authenticated';
  -- Endereço em branco: some da conta, mas a barbearia mantém o dela. E-mail igual ao de entrada volta a segui-lo.
  j := public.save_my_account_v1('Novo Nome', '47999990000', 'cliente@bls.local');
  n := n + 1; if j ->> 'address' = '' and j ->> 'contact_email' = 'cliente@bls.local' then ok := ok + 1; else r := r || ' [branco: ' || j || ']'; end if;
  foreach x in array array['a@b', 'a@b.com,c@d.com', 'a b@c.com', ''] loop
    n := n + 1; begin perform public.save_my_account_v1('Nome', '47999990000', x); r := r || ' [aceitou ' || x || ']'; exception when raise_exception then ok := ok + 1; end;
  end loop;
  n := n + 1; begin perform public.save_my_account_v1('Nome', '9999', 'a@b.com'); r := r || ' [telefone curto]'; exception when raise_exception then ok := ok + 1; end;
  -- Foto: só na própria pasta.
  n := n + 1; begin insert into storage.objects (bucket_id, name) values ('client-photos', u_outro || '/' || gen_random_uuid() || '.jpg'); r := r || ' [pasta alheia]'; exception when insufficient_privilege then ok := ok + 1; end;
  n := n + 1; begin perform public.set_my_photo_v1(foto); r := r || ' [foto inexistente]'; exception when raise_exception then ok := ok + 1; end;
  insert into storage.objects (bucket_id, name) values ('client-photos', foto);
  perform public.set_my_photo_v1(foto);
  n := n + 1; if public.get_my_account_v1() ->> 'photo_path' = foto then ok := ok + 1; else r := r || ' [foto]'; end if;
  -- Os campos novos só mudam pelas funções.
  n := n + 1; begin update public.profiles set contact_email = 'x' where id = u_cli; r := r || ' [update direto]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;
  n := n + 1; if (select contact_email from public.profiles where id = u_cli) is null and (select address from public.clients where id = c) = 'Rua Dois' then ok := ok + 1; else r := r || ' [barbearia perdeu o endereço]'; end if;

  -- Outra conta não vê a foto nem os dados.
  perform set_config('request.jwt.claims', json_build_object('sub', u_outro, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  n := n + 1; select count(*) into k from storage.objects where bucket_id = 'client-photos'; if k = 0 then ok := ok + 1; else r := r || ' [viu a foto]'; end if;
  n := n + 1; begin perform public.set_my_photo_v1(foto); r := r || ' [usou a foto alheia]'; exception when raise_exception then ok := ok + 1; end;
  n := n + 1; select count(*) into k from public.profiles where id = u_cli; if k = 0 then ok := ok + 1; else r := r || ' [viu o perfil]'; end if;
  reset role;
  execute 'set local role anon';
  n := n + 1; begin perform public.get_my_account_v1(); r := r || ' [sem login]'; exception when insufficient_privilege then ok := ok + 1; end;
  reset role;
  raise exception 'RESULTADO: % de % %', ok, n, r;
end $t$;
