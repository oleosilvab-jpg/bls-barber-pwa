do $$
declare
  v_def text := pg_get_functiondef('public.create_manual_appointment_v1(uuid, uuid, uuid, timestamptz, uuid[], text)'::regprocedure);
  v_new text := $x$tstzrange(a.starts_at - make_interval(mins => v_travel), a.starts_at + make_interval(mins => a.duration_minutes + v_travel), '[)')$x$;
  v_old text := $x$tstzrange(a.starts_at, a.starts_at + make_interval(mins => a.duration_minutes), '[)')$x$;
begin
  if position(v_old in v_def) = 0 then raise exception 'Trecho não encontrado'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
