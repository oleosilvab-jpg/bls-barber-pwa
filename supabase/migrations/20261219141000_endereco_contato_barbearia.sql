-- Endereço e telefone comercial da barbearia (ficha do ADM e Ajustes do dono).
-- Colunas novas e opcionais; só gestor da barbearia e admin BLS podem editar (políticas de update existentes).
-- Não entram em nenhuma consulta pública nesta versão.
alter table public.organizations add column if not exists address text, add column if not exists phone text;
grant update (address, phone) on public.organizations to authenticated;

create or replace function public.admin_get_organization_v2(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return public.admin_get_organization_v1(p_organization_id)
    || (select jsonb_build_object('address', o.address, 'phone', o.phone) from public.organizations o where o.id = p_organization_id);
end $$;
revoke all on function public.admin_get_organization_v2(uuid) from public, anon;
grant execute on function public.admin_get_organization_v2(uuid) to authenticated;
