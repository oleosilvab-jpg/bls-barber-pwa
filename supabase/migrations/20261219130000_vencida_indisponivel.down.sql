-- Volta a deixar clientes agendarem com a mensalidade vencida.
create or replace function private.is_org_bookable(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_bls_public_org(p_organization_id) or private.is_org_member(p_organization_id);
$$;
drop function if exists public.get_public_org_status_v1(text);
-- search_public_organizations_v2: reaplicar a versão de 20261218260000 (sem o filtro de acesso ativo).
