-- Desfaz a agenda igual à comanda. A coluna items só sai se estiver vazia, para não perder o que as comandas gravaram.
-- Publique antes a versão anterior do app: a versão nova lê a coluna items.
do $$
declare v_def text;
begin
  if exists (select 1 from public.appointments where items is not null) then raise exception 'Há agendamentos com itens da comanda; a coluna não foi apagada.'; end if;
  v_def := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_def := replace(v_def, $x$  IF current_setting('bls.comanda_na_agenda', true) = OLD.id::text THEN
    RETURN NEW;
  END IF;
$x$, '');
  v_def := replace(v_def, $x$     OR NEW.items IS DISTINCT FROM OLD.items
$x$, '');
  execute v_def;
  v_def := pg_get_functiondef('public.get_my_booking_history_v1(integer,integer)'::regprocedure);
  v_def := replace(v_def, $x$    coalesce((SELECT string_agg(i.v ->> 'name', ', ' ORDER BY i.n) FROM jsonb_array_elements(a.items) WITH ORDINALITY i(v, n) WHERE i.v ->> 'type' = 'Serviço'), s.name),
$x$, $x$    s.name,
$x$);
  v_def := replace(v_def, $x$    AND a.items IS DISTINCT FROM '[]'::jsonb
$x$, '');
  execute v_def;
end $$;
drop function if exists public.sync_appointment_items_v1(uuid[], jsonb, integer);
alter table public.appointments drop column if exists items;
