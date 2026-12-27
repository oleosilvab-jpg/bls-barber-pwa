-- Volta a exigir o tempo de deslocamento ao mudar o horário de um agendamento.
do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_new text := $x$        AND tstzrange(
          a.starts_at - make_interval(mins => v_travel),
          a.starts_at + make_interval(mins => a.duration_minutes + v_travel),
          '[)'
        ) && tstzrange(
          NEW.starts_at - make_interval(mins => v_travel),
          v_end + make_interval(mins => v_travel),
          '[)'
        )$x$;
  v_old text := $x$        AND tstzrange(a.starts_at, a.starts_at + make_interval(mins => a.duration_minutes), '[)')
          && tstzrange(NEW.starts_at, v_end, '[)')$x$;
  v_msg_new text := 'O novo horário conflita com outro agendamento ou intervalo de deslocamento.';
  v_msg_old text := 'O novo horário conflita com outro agendamento.';
begin
  if position(v_old in v_def) = 0 or position(v_msg_old in v_def) = 0 then raise exception 'Trecho não encontrado'; end if;
  execute replace(replace(v_def, v_old, v_new), v_msg_old, v_msg_new);
end $$;
