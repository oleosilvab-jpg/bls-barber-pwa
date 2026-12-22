-- Parâmetros: o proprietário decide se cada profissional pode finalizar (concluir) os próprios atendimentos pelo app.
-- Nova permissão close_comandas (padrão: liberada, como hoje). O banco recusa a conclusão quando o dono tirou a permissão.
-- Gestor (dono/admin) não muda. Nada é apagado.
create or replace function private.default_barber_permissions()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('manage_own_appointments', true, 'block_own_hours', true, 'edit_own_hours', false,
    'view_own_commissions', true, 'view_own_sales', true, 'view_clients', true, 'close_comandas', true);
$$;

do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_old text := $x$    IF NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
      RAISE EXCEPTION 'Somente o proprietário ou administrador pode remarcar este agendamento.'$x$;
  v_new text := $x$    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN
      RAISE EXCEPTION 'O proprietário não liberou para você finalizar comandas pelo app.'
        USING ERRCODE = '42501';
    END IF;
$x$ || v_old;
begin
  if position(v_old in v_def) = 0 then raise exception 'Trecho do guard não encontrado'; end if;
  if position('close_comandas' in v_def) > 0 then return; end if;
  execute replace(v_def, v_old, v_new);
end $$;
