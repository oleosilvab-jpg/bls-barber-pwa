-- Desfaz 20261222040000_excluir_servico.sql. Publicar antes a versão anterior do app.
-- Os serviços excluídos voltam para a lista do dono como ocultos (active = false).
do $$
declare
  v_def text := pg_get_functiondef('public.import_rows_v1(uuid,jsonb)'::regprocedure);
begin
  execute replace(v_def, 'and s.deleted_at is null and lower(trim(s.name))', 'and lower(trim(s.name))');
end $$;
drop trigger if exists services_deleted_inactive on public.services;
drop function if exists private.keep_deleted_service_inactive();
alter table public.services drop column if exists deleted_at;
