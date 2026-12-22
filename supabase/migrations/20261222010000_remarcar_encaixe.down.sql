-- Volta a aplicar ao encaixe as mesmas travas do agendamento normal ao remarcar.
do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
begin
  v_def := replace(v_def, 'IF NOT v_encaixe AND ', 'IF ');
  v_def := replace(v_def, $x$  v_encaixe boolean := coalesce(OLD.notes, '') ~ '^Encaixe( ·|$)';
$x$, '');
  execute v_def;
end $$;
