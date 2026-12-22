-- Desfaz o visagismo. ATENÇÃO: apaga os diagnósticos; exporte antes pela ficha do cliente na Gestão.
-- Os arquivos do bucket "visagismo" são apagados pelo painel do Supabase (Storage > visagismo): o banco não apaga arquivos por SQL.
drop function if exists public.list_visagismo_summary_v1(uuid, uuid);
drop function if exists public.delete_visagismo_v1(uuid);
drop function if exists public.remove_visagismo_photo_v1(uuid, text);
drop function if exists public.save_visagismo_v1(uuid, text, text, uuid, date, text, jsonb, jsonb, boolean);
drop policy if exists "Visagismo upload" on storage.objects;
drop policy if exists "Visagismo read" on storage.objects;
drop policy if exists "Visagismo delete" on storage.objects;
drop function if exists private.can_read_visagismo_file(text);
drop function if exists private.can_manage_visagismo_file(text);
drop function if exists private.can_view_visagismo_summary(uuid, uuid);
drop function if exists private.visagismo_client(uuid, uuid, text);
drop table if exists public.visagismo;
do $$
begin
  execute replace(pg_get_functiondef('private.default_barber_permissions()'::regprocedure), $x$, 'view_visagismo', false$x$, '');
end $$;
