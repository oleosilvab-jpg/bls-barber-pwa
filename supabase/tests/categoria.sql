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
do $$
declare r text := ''; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
 v_owner uuid := '8e967dde-d3d0-4895-a399-820320ff9d65'; v_adm uuid := '5204a826-4994-4393-bf68-c04b7b3b3fb0'; ok boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub',v_owner,'role','authenticated')::text, true); execute 'set local role authenticated';
  begin perform public.set_account_kind_v1(v_org, 'owner_barber'); ok := false; exception when others then ok := sqlerrm ~ 'central BLS'; end;
  r := r || 'dono não troca categoria: ' || ok;
  begin perform public.set_account_kind_v1(v_org, 'exclusive', true); ok := true; exception when others then ok := false; r := r || '(' || sqlerrm || ')'; end;
  r := r || ' | dono salva mesma categoria: ' || ok;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub',v_adm,'role','authenticated')::text, true); execute 'set local role authenticated';
  perform public.set_account_kind_v1(v_org, 'owner_team', true);
  execute 'reset role';
  r := r || ' | admin troca p/ equipe: ' || (select account_kind || '/' || organization_type from public.organizations where id=v_org)
        || ' preço ' || (select price_cents from private.org_price(v_org));
  perform set_config('request.jwt.claims', json_build_object('sub',v_adm,'role','authenticated')::text, true); execute 'set local role authenticated';
  perform public.set_account_kind_v1(v_org, 'owner_barber');
  execute 'reset role';
  r := r || ' | admin troca p/ dono e barbeiro: ' || (select account_kind || '/' || organization_type from public.organizations where id=v_org)
        || ' preço ' || (select price_cents from private.org_price(v_org));
  raise exception 'RESULTADO: %', r;
end $$;
