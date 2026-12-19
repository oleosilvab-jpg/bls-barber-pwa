-- Logo do estabelecimento no cabeçalho do BLS Barber Pro / Exclusive (todos os planos).
-- Aditivo: coluna nova em organizations, regra de upload só para arquivos "<org>/header-*" no bucket público org-logos
-- (o White Label continua com as regras próprias) e RPC para gravar o caminho.
alter table public.organizations add column if not exists logo_path text
  check (logo_path is null or char_length(logo_path) <= 200);

create or replace function private.can_manage_org_header_logo(p_object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select split_part(p_object_name, '/', 2) like 'header-%'
     and exists (select 1 from public.organizations o
                  where o.id::text = split_part(p_object_name, '/', 1) and private.can_manage_org(o.id));
$$;
revoke execute on function private.can_manage_org_header_logo(text) from public, anon;
grant execute on function private.can_manage_org_header_logo(text) to authenticated;

create policy "Org managers upload header logo" on storage.objects for insert to authenticated
  with check (bucket_id = 'org-logos' and private.can_manage_org_header_logo(name));
create policy "Org managers delete header logo" on storage.objects for delete to authenticated
  using (bucket_id = 'org-logos' and private.can_manage_org_header_logo(name));

create or replace function public.set_org_logo_v1(p_organization_id uuid, p_logo_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode trocar a logo.'; end if;
  if p_logo_path is not null and (split_part(p_logo_path, '/', 1) <> p_organization_id::text
                                  or split_part(p_logo_path, '/', 2) not like 'header-%') then
    raise exception 'Arquivo de logo inválido.';
  end if;
  update public.organizations set logo_path = p_logo_path, updated_at = now() where id = p_organization_id;
end $$;
revoke execute on function public.set_org_logo_v1(uuid, text) from public, anon;
grant execute on function public.set_org_logo_v1(uuid, text) to authenticated;
