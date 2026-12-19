drop function if exists public.set_org_logo_v1(uuid, text);
drop policy if exists "Org managers upload header logo" on storage.objects;
drop policy if exists "Org managers delete header logo" on storage.objects;
drop function if exists private.can_manage_org_header_logo(text);
-- A coluna organizations.logo_path é mantida para não perder os caminhos gravados.
