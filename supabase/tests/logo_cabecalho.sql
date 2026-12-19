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
do $$ declare r text := ''; ok boolean; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3'; v_other uuid := gen_random_uuid(); begin
  perform set_config('request.jwt.claims', json_build_object('sub','8e967dde-d3d0-4895-a399-820320ff9d65','role','authenticated')::text, true); execute 'set local role authenticated';
  begin insert into storage.objects(bucket_id, name) values ('org-logos', v_org || '/header-1.png'); ok := true; exception when others then ok := false; r := r || '(' || sqlerrm || ')'; end;
  r := r || 'dono envia logo: ' || ok;
  begin insert into storage.objects(bucket_id, name) values ('org-logos', v_other || '/header-1.png'); ok := false; exception when others then ok := true; end;
  r := r || ' | outra barbearia recusada: ' || ok;
  begin insert into storage.objects(bucket_id, name) values ('org-logos', v_org || '/logo-1.png'); ok := false; exception when others then ok := true; end;
  r := r || ' | fora de header- recusado: ' || ok;
  perform public.set_org_logo_v1(v_org, v_org || '/header-1.png');
  r := r || ' | gravou: ' || (select logo_path from public.organizations where id = v_org);
  begin perform public.set_org_logo_v1(v_org, v_other || '/header-1.png'); ok := false; exception when others then ok := true; end;
  r := r || ' | caminho alheio recusado: ' || ok;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  begin perform public.set_org_logo_v1(v_org, null); ok := false; exception when others then ok := true; end;
  r := r || ' | anônimo recusado: ' || ok;
  execute 'reset role';
  raise exception 'RESULTADO: %', r; end $$;
