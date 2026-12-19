-- Volta a permitir que o gestor troque a categoria sozinho (versão anterior).
create or replace function public.set_account_kind_v1(p_organization_id uuid, p_account_kind text, p_owner_attends boolean default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode mudar o tipo da conta.'; end if;
  if p_account_kind not in ('owner_barber', 'owner_team', 'exclusive') then raise exception 'Tipo de conta inválido.'; end if;
  if p_account_kind <> 'owner_team' and exists (
       select 1 from public.organization_members m where m.organization_id = p_organization_id
          and m.role = 'barber' and m.status = 'active') then
    raise exception 'Há barbeiros na equipe. Remova-os antes de mudar o tipo.';
  end if;
  update public.organizations
     set account_kind = p_account_kind,
         owner_attends = case when p_account_kind = 'owner_team' then coalesce(p_owner_attends, owner_attends) else true end,
         updated_at = now()
   where id = p_organization_id;
  update public.professionals p
     set active = (select o.owner_attends from public.organizations o where o.id = p_organization_id), updated_at = now()
   where p.organization_id = p_organization_id
     and p.user_id in (select m.user_id from public.organization_members m
                        where m.organization_id = p_organization_id and m.role = 'owner');
end;
$$;
