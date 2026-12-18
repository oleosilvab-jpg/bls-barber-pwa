-- DESFAZER da Fase 3
drop trigger if exists guard_organization_slug on public.organizations;
drop function if exists private.guard_organization_slug();
drop function if exists public.is_slug_available(text);
alter table public.organizations drop constraint if exists organizations_slug_format_check;
-- register_organization_v1: recriar a partir de /mnt/project-files/bls/cadastro_barbearias.sql (seção 3)
drop function if exists private.slug_is_reserved(text);
-- opcional: drop table private.reserved_slugs;
