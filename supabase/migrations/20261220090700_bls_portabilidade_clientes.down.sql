-- Desfaz 20261220090700_bls_portabilidade_clientes.sql
-- Recusa se já houve exportação ou importação (o registro da LGPD não deve ser apagado sem exportá-lo antes).
do $$ begin
  if exists (select 1 from private.client_portability_log) then
    raise exception 'Há registros de portabilidade. Exporte o histórico antes de desfazer esta migração.';
  end if;
end $$;
drop function if exists public.list_client_portability_v1(uuid);
drop function if exists public.undo_client_import_v1(uuid);
drop function if exists public.import_clients_v1(uuid, jsonb, boolean, text, text);
drop function if exists public.export_clients_v1(uuid);
drop function if exists private.is_org_owner(uuid);
drop index if exists public.clients_portability_import_idx;
alter table public.clients drop column if exists portability_import_id;
drop table if exists private.client_portability_log;
