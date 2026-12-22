-- Desfaz a vitrine. As fotos publicadas saem do app; os arquivos do bucket "showcase" são apagados pelo painel do Supabase
-- (Storage > showcase), porque o banco não deixa apagar arquivos por SQL.
drop function if exists public.get_public_showcase_v1(text, uuid, integer, integer);
drop function if exists public.list_my_showcase_v1(uuid, uuid);
drop function if exists public.add_showcase_post_v1(uuid, uuid, text, text);
drop function if exists public.update_showcase_caption_v1(uuid, text);
drop function if exists public.delete_showcase_post_v1(uuid);
drop policy if exists "Showcase upload" on storage.objects;
drop policy if exists "Showcase read own" on storage.objects;
drop policy if exists "Showcase delete" on storage.objects;
drop function if exists private.can_manage_showcase_file(text);
drop function if exists private.can_manage_showcase(uuid, uuid);
drop table if exists public.showcase_posts;
