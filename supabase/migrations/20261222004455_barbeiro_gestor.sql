-- Barbeiro gestor: o dono (ou outro gestor) libera o Caixa e as mesmas configurações do dono para um barbeiro da equipe.
-- Usa o papel 'admin', que já existe e que as regras de acesso já tratam como gestor. Nada é apagado e ninguém muda de papel aqui.
create or replace function public.set_member_manager_v1(p_member_id uuid, p_manager boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_m public.organization_members;
begin
  select * into v_m from public.organization_members where id = p_member_id for update;
  if v_m.id is null or not private.can_manage_org(v_m.organization_id) then raise exception 'Membro não encontrado.'; end if;
  if v_m.role not in ('barber', 'admin') then raise exception 'O acesso deste membro não pode ser alterado por aqui.'; end if;
  if v_m.user_id = auth.uid() then raise exception 'Peça ao dono ou a outro gestor para mudar o seu próprio acesso.'; end if;
  if not exists (select 1 from public.organizations o where o.id = v_m.organization_id and o.segment = 'barber') then
    raise exception 'Disponível só para barbearias.'; end if;
  if p_manager is null then raise exception 'Informe se o barbeiro é gestor.'; end if;
  if p_manager and v_m.status <> 'active' then raise exception 'Reative o barbeiro antes de torná-lo gestor.'; end if;
  update public.organization_members set role = case when p_manager then 'admin' else 'barber' end where id = p_member_id;
end;
$$;
revoke execute on function public.set_member_manager_v1(uuid, boolean) from public, anon;
grant execute on function public.set_member_manager_v1(uuid, boolean) to authenticated;

-- O barbeiro gestor continua contando como barbeiro da equipe (faixa de preço, troca de categoria e ficha no ADM).
do $$
declare v_f regprocedure; v_def text; v_old text := $x$m.role = 'barber' and m.status = 'active'$x$;
begin
  foreach v_f in array array['private.org_price(uuid)', 'public.set_account_kind_v1(uuid, text, boolean)', 'public.admin_get_organization_v1(uuid)']::regprocedure[] loop
    v_def := pg_get_functiondef(v_f);
    if position(v_old in v_def) = 0 then raise exception 'Trecho não encontrado em %', v_f; end if;
    execute replace(v_def, v_old, $x$m.role in ('barber', 'admin') and m.status = 'active'$x$);
  end loop;
end $$;
