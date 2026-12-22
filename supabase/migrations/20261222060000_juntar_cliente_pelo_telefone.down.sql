-- Volta a criar um cadastro novo para cada conta. Rodar antes do down de 20261222050000.
-- Recusa se já houver ligação: sem o filtro, essas contas passariam a ver o histórico anterior da barbearia.
do $$ begin
  if exists (select 1 from public.clients where linked_at is not null) then
    raise exception 'Há contas ligadas pelo telefone. Desligue-as antes (private.client_links guarda os dados anteriores).';
  end if;
end $$;
do $$ begin
  execute replace(pg_get_functiondef('public.submit_authenticated_booking_request_v1(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,text)'::regprocedure),
    '  PERFORM private.link_client_by_phone(v_org_id, v_user_id, p_name, p_phone);' || E'\n\n', '');
  execute replace(pg_get_functiondef('public.get_my_booking_history_v1(integer,integer)'::regprocedure),
    E'\n    AND (c.linked_at IS NULL OR a.created_at >= c.linked_at)', '');
  execute replace(pg_get_functiondef('public.get_my_reviews_v1()'::regprocedure),
    E'\n        and (c.linked_at is null or a.created_at >= c.linked_at)', '');
end $$;
drop function if exists private.link_client_by_phone(uuid, uuid, text, text);
drop function if exists private.phone_match_key(text);
drop table if exists private.client_links;
alter table public.clients drop column if exists linked_at;
