-- Agenda do profissional: o tempo de deslocamento (BLS Barber Exclusive) não trava mais o lançamento manual.
-- Só sobreposição real com outro atendimento bloqueia. O app do cliente continua respeitando o deslocamento.
do $$
declare
  v_def text := pg_get_functiondef('public.create_manual_appointment_v1(uuid, uuid, uuid, timestamptz, uuid[], text)'::regprocedure);
  v_old text := $x$tstzrange(a.starts_at - make_interval(mins => v_travel), a.starts_at + make_interval(mins => a.duration_minutes + v_travel), '[)')$x$;
  v_new text := $x$tstzrange(a.starts_at, a.starts_at + make_interval(mins => a.duration_minutes), '[)')$x$;
begin
  if position(v_old in v_def) = 0 then raise exception 'Trecho do deslocamento não encontrado'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
