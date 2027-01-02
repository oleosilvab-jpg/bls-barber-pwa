-- Desfaz a conexão com o Instagram. As fotos já trazidas continuam na vitrine, como fotos comuns.
drop function if exists public.instagram_status_v1(uuid, uuid);
drop function if exists public.instagram_save_connection_v1(uuid, uuid, uuid, text, text, text, text, timestamptz);
drop function if exists public.instagram_get_connection_v1(uuid);
drop function if exists public.instagram_refresh_token_v1(uuid, text, timestamptz);
drop function if exists public.instagram_add_post_v1(uuid, text, text, text, uuid);
drop function if exists public.instagram_photos_v1(uuid, text);
drop function if exists public.instagram_disconnect_v1(uuid, text, boolean, boolean);
alter table public.showcase_posts drop column if exists instagram_connection_id, drop column if exists instagram_media_id;
delete from private.instagram_connections; -- o gatilho tira as chaves do cofre
drop table private.instagram_connections;
drop function private.drop_instagram_secret();
drop table private.instagram_access;
