-- Volta ao comportamento anterior: sem a permissão close_comandas.
create or replace function private.default_barber_permissions()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('manage_own_appointments', true, 'block_own_hours', true, 'edit_own_hours', false,
    'view_own_commissions', true, 'view_own_sales', true, 'view_clients', true);
$$;

do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_block text := $x$    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN
      RAISE EXCEPTION 'O proprietário não liberou para você finalizar comandas pelo app.'
        USING ERRCODE = '42501';
    END IF;
$x$;
begin
  if position(v_block in v_def) > 0 then execute replace(v_def, v_block, ''); end if;
end $$;
