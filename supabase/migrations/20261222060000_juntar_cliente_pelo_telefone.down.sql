-- Volta a criar um cadastro novo para cada conta. Rodar antes do down de 20261222050000.
-- Recusa se já houver ligação, para não perder o registro de como cada cadastro estava antes.
do $$ begin
  if exists (select 1 from private.client_links) then
    raise exception 'Há contas ligadas pelo telefone. Guarde ou desfaça private.client_links antes.';
  end if;
end $$;
do $$ begin
  execute replace(pg_get_functiondef('public.submit_authenticated_booking_request_v1(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,text)'::regprocedure),
    '  PERFORM private.link_client_by_phone(v_org_id, v_user_id, p_name, p_phone);' || E'\n\n', '');
end $$;
drop function if exists private.link_client_by_phone(uuid, uuid, text, text);
drop function if exists private.phone_match_key(text);
drop table if exists private.client_links;
