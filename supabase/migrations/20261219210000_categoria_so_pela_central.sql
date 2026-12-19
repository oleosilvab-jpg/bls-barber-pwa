-- A troca de categoria (dono e barbeiro, barbearia com equipe, Exclusive a domicílio) passa a ser feita só pela
-- central BLS, no app ADM. O gestor continua podendo marcar se atende ou não (owner_attends) sem trocar a categoria.
-- O valor da mensalidade acompanha a categoria automaticamente (private.org_price lê account_kind).
create or replace function public.set_account_kind_v1(p_organization_id uuid, p_account_kind text, p_owner_attends boolean default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_current text;
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode mudar o tipo da conta.'; end if;
  select o.account_kind into v_current from public.organizations o where o.id = p_organization_id;
  if p_account_kind is distinct from v_current and not private.is_bls_admin() then
    raise exception 'A troca de categoria é feita pela central BLS. Fale com a central para mudar.';
  end if;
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
