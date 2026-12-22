-- Volta a não permitir completed -> approved.
do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
begin
  v_def := replace(v_def, $x$      OR (OLD.status = 'completed' AND NEW.status = 'approved')
$x$, '');
  v_def := replace(v_def, $x$    IF (NEW.status = 'completed') IS DISTINCT FROM (OLD.status = 'completed')
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN$x$, $x$    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN$x$);
  execute v_def;
end $$;
