-- Excluir serviço no app. O serviço excluído some das listas e do agendamento, mas a linha fica no banco:
-- horários marcados, histórico, comandas e pacotes continuam apontando para ele. Nada é apagado.
-- Aplicar ANTES de publicar o app: a tela Serviços e a Gestão leem a coluna deleted_at.
-- Desfazer: 20261222040000_excluir_servico.down.sql
alter table public.services add column if not exists deleted_at timestamptz;
comment on column public.services.deleted_at is 'Excluído pelo dono ou gestor. Nulo: em uso. Excluído fica sempre com active = false.';

-- Uma Gestão ou versão antiga do app ainda aberta não consegue reativar um serviço excluído.
create or replace function private.keep_deleted_service_inactive()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.active := false;
  return new;
end $$;
drop trigger if exists services_deleted_inactive on public.services;
create trigger services_deleted_inactive before insert or update on public.services
  for each row when (new.deleted_at is not null) execute function private.keep_deleted_service_inactive();

-- Importar a planilha de novo recria um serviço excluído (antes contaria como "já existe").
do $$
declare
  v_def text := pg_get_functiondef('public.import_rows_v1(uuid,jsonb)'::regprocedure);
  v_old text := 'where s.organization_id = v_imp.organization_id and lower(trim(s.name)) = lower(v_name))';
  v_new text := 'where s.organization_id = v_imp.organization_id and s.deleted_at is null and lower(trim(s.name)) = lower(v_name))';
begin
  if position(v_new in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'import_rows_v1 mudou: revise esta migração.'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
