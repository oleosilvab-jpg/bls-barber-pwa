-- Teste do financeiro. Termina com raise exception: tudo é desfeito.
do $t$
declare
  r text[] := '{}';
  v_admin uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_org uuid; v_j jsonb; v_pay uuid; v_days int; v_total bigint; n int; v_price int;
begin
  insert into auth.users (id, email, email_confirmed_at, aud, role)
  values (v_admin, 'teste-admin-fin@example.com', now(), 'authenticated', 'authenticated'),
         (v_owner, 'teste-dono-fin@example.com', now(), 'authenticated', 'authenticated');
  insert into private.admin_allowlist (email, enabled) values ('teste-admin-fin@example.com', true);

  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_org := (public.register_organization_v1('Barbearia Fin Teste', 'solo', 'Itajaí', null, 'Dono Fin') ->> 'id')::uuid;
  begin perform public.admin_record_payment_v1(v_org, 100, 'pix'); r := r || text 'FALHOU: dono registrou pagamento';
  exception when others then r := r || text 'ok: dono não registra pagamento'; end;
  begin perform * from public.admin_finance_overview_v1(); r := r || text 'FALHOU: dono viu financeiro';
  exception when others then r := r || text 'ok: dono não vê financeiro'; end;
  begin perform * from public.subscription_payments; r := r || text 'FALHOU: dono leu tabela';
  exception when others then r := r || text 'ok: dono não lê tabela'; end;
  execute 'reset role';

  execute 'set local role anon';
  begin perform * from public.admin_list_payments_v1(); r := r || text 'FALHOU: anon';
  exception when others then r := r || text 'ok: anon bloqueado'; end;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.admin_set_plan_price_v1('standard', 4990);
  select price_cents into v_price from public.admin_finance_overview_v1() where organization_id = v_org;
  r := r || (case when v_price = 4990 then 'ok' else 'FALHOU' end || ': preço do plano ' || coalesce(v_price::text, 'null'));
  v_j := public.admin_record_payment_v1(v_org, 4990, 'pix', null, 30, 'teste');
  v_pay := (v_j->>'id')::uuid;
  select days_left, total_paid_cents into v_days, v_total from public.admin_finance_overview_v1() where organization_id = v_org;
  r := r || (case when v_days between 59 and 60 and v_total = 4990 then 'ok' else 'FALHOU' end || ': pagou, dias=' || v_days || ' total=' || v_total);
  perform public.admin_record_payment_v1(v_org, 4990, 'dinheiro');
  select count(*) into n from public.admin_list_payments_v1(v_org);
  r := r || (case when n = 2 then 'ok' else 'FALHOU' end || ': histórico ' || n);
  begin perform public.admin_record_payment_v1(v_org, 100, 'bitcoin'); r := r || text 'FALHOU: forma inválida aceita';
  exception when others then r := r || text 'ok: forma inválida recusada'; end;
  perform public.admin_void_payment_v1(v_pay);
  select total_paid_cents, payments_count into v_total, n from public.admin_finance_overview_v1() where organization_id = v_org;
  r := r || (case when v_total = 4990 and n = 1 then 'ok' else 'FALHOU' end || ': estorno, total=' || v_total);
  execute 'reset role';

  raise exception 'RESULTADO: %', array_to_string(r, ' | ');
end
$t$;
