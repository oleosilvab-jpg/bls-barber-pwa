-- Teste do rascunho em banco local (stub do Supabase). Tudo numa transação desfeita.
begin;
\set ON_ERROR_STOP 1
insert into public.organizations(id,name) values ('00000000-0000-0000-0000-0000000000a1','Dom Marza (teste)'),('00000000-0000-0000-0000-0000000000b1','Outra (teste)');
insert into public.organization_members(organization_id,user_id,role) values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000a','owner'),
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000c','barber'),
 ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-00000000000b','owner');
insert into public.professionals(id,organization_id,user_id,display_name) values
 ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000c','Barbeiro 1'),
 ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000a1',null,'Barbeiro 2');
insert into public.clients(id,organization_id,name) values ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1','Cliente teste');
insert into private.sheets_connections(organization_id,status) values ('00000000-0000-0000-0000-0000000000a1','conectado');

set role authenticated;
-- dono A cadastra item e comanda
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into public.mgmt_items(id,organization_id,name,kind,price) values ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','Corte','Serviço',35);
insert into public.mgmt_orders(id,organization_id,client_id,professional_id,attended_on,payment_method,paid_amount,received_on)
 values ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f2','2030-05-15','Pix',35,'2030-05-15');
insert into public.mgmt_order_items(organization_id,order_id,item_id,name,kind,amount,commission_rate)
 values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000e1','Corte','Serviço',35,0.5);
insert into public.mgmt_expenses(organization_id,spent_on,category,kind,description,amount,payment_method) values ('00000000-0000-0000-0000-0000000000a1','2030-05-15','Insumos','Variável','Teste',10,'Pix');

-- barbeiro 1: não vê a comanda do barbeiro 2, nem despesas; lança a própria
set test.uid = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert (select count(*) from public.mgmt_orders) = 0, 'barbeiro viu comanda de outro barbeiro';
  assert (select count(*) from public.mgmt_expenses) = 0, 'barbeiro viu despesas';
  assert (select count(*) from public.mgmt_items) = 1, 'barbeiro deveria ver o catálogo';
end $$;
insert into public.mgmt_orders(organization_id,client_id,professional_id,attended_on,payment_method,paid_amount,received_on)
 values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1','2030-05-15','Fiado',0,null);
do $$ begin
  begin
    insert into public.mgmt_orders(organization_id,client_id,professional_id,attended_on,payment_method,paid_amount,received_on)
     values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f2','2030-05-15','Pix',10,'2030-05-15');
    raise exception 'barbeiro lançou comanda de outro barbeiro';
  exception when insufficient_privilege then null; end;
end $$;

-- outra barbearia não vê nada da Dom Marza
set test.uid = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from public.mgmt_orders) = 0, 'vazou comanda entre barbearias';
  assert (select count(*) from public.mgmt_items) = 0, 'vazou catálogo entre barbearias';
  assert (select count(*) from public.mgmt_sync_status_v1('00000000-0000-0000-0000-0000000000a1')) = 0, 'vazou status de sync';
end $$;

-- dono A: caixa fechado bloqueia; DELETE não é permitido; fila sem duplicata
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into public.mgmt_cash_days(organization_id,day,state) values ('00000000-0000-0000-0000-0000000000a1','2030-05-15','Fechado');
do $$ begin
  begin
    update public.mgmt_orders set paid_amount = 35 where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'caixa fechado não bloqueou';
  exception when raise_exception then
    if sqlerrm not like 'Caixa fechado%' then raise; end if;
  end;
  begin
    delete from public.mgmt_orders where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'delete foi permitido';
  exception when insufficient_privilege then null; end;
end $$;
update public.mgmt_cash_days set state = 'Aberto' where day = '2030-05-15';
update public.mgmt_orders set attended_time = '09:00' where id = '00000000-0000-0000-0000-0000000000d1';
update public.mgmt_orders set attended_time = '09:30' where id = '00000000-0000-0000-0000-0000000000d1';
do $$ begin
  assert (select count(*) from public.mgmt_sync_status_v1('00000000-0000-0000-0000-0000000000a1') where record_id = '00000000-0000-0000-0000-0000000000d1') = 1, 'fila duplicou a comanda';
end $$;
reset role;
do $$ begin
  assert (select count(*) from private.sheets_outbox where entity = 'mgmt_orders' and record_id = '00000000-0000-0000-0000-0000000000d1') = 1, 'mais de uma linha aberta na fila';
  assert (select count(*) from private.mgmt_audit where record_id = '00000000-0000-0000-0000-0000000000d1') >= 4, 'auditoria incompleta';
  -- falha e retentativa com espera
  perform private.sheets_claim_batch(10);
  perform private.sheets_finish(id, false, 'teste') from private.sheets_outbox where record_id = '00000000-0000-0000-0000-0000000000d1';
  assert (select status = 'erro' and next_attempt_at > now() from private.sheets_outbox where record_id = '00000000-0000-0000-0000-0000000000d1'), 'erro sem nova tentativa agendada';
end $$;
\echo 'TODOS OS TESTES DO RASCUNHO PASSARAM'
rollback;
