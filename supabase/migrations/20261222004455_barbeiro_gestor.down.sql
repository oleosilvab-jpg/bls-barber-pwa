-- Remove o barbeiro gestor. Quem era gestor pela equipe continua 'admin'; para voltar todos a barbeiro, rode antes:
--   update public.organization_members set role = 'barber' where role = 'admin';
do $$
declare v_f regprocedure;
begin
  foreach v_f in array array['private.org_price(uuid)', 'public.set_account_kind_v1(uuid, text, boolean)', 'public.admin_get_organization_v1(uuid)']::regprocedure[] loop
    execute replace(pg_get_functiondef(v_f), $x$m.role in ('barber', 'admin') and m.status = 'active'$x$, $x$m.role = 'barber' and m.status = 'active'$x$);
  end loop;
end $$;
drop function if exists public.set_member_manager_v1(uuid, boolean);
