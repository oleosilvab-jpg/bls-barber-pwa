-- Encaixe pode ser remarcado para qualquer horário: ocupado, bloqueado, fora do expediente ou já passado,
-- como já acontece ao lançar (create_manual_appointment_v2 com p_fit_in, que marca a observação com "Encaixe").
-- O agendamento normal continua com todas as travas. Só gestor (dono/admin) remarca, como antes.
-- Desfazer: 20261222005200_remarcar_encaixe.down.sql
do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_old text; v_new text;
begin
  if position('v_encaixe' in v_def) > 0 then return; end if;
  foreach v_old in array array[
    $x$  v_is_manager boolean;
$x$, $x$IF NEW.starts_at <= now() THEN$x$, $x$IF NOT EXISTS (
      SELECT 1
      FROM public.availability a$x$, $x$IF EXISTS (
      SELECT 1
      FROM public.appointments a$x$, $x$IF EXISTS (
      SELECT 1
      FROM public.blocked_dates b$x$]
  loop
    if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then raise exception 'Trecho não encontrado: %', v_old; end if;
    v_new := case when v_old like '%v_is_manager%'
      then v_old || $x$  v_encaixe boolean := coalesce(OLD.notes, '') ~ '^Encaixe( ·|$)';
$x$
      else 'IF NOT v_encaixe AND ' || substr(v_old, 4) end;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;
end $$;
