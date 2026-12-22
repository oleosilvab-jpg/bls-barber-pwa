-- Tudo é desfeito: o bloco termina em exceção com o resultado. Rodar com a migração aplicada.
do $$ declare r text := ''; v_role text; v_erro text;
  v_velha text := 'public.submit_booking_request_v2(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,text)';
  v_atual text := 'public.submit_authenticated_booking_request_v2(text,uuid,text,text,text,uuid,timestamptz,text,text,text,text,uuid,text)'; begin
  foreach v_role in array array['anon', 'authenticated'] loop
    begin
      execute format('set local role %I', v_role);
      perform public.submit_booking_request_v2('x', gen_random_uuid(), 'Teste', '47999990000', null, gen_random_uuid(), now() + interval '3 days', '', '', '', '', null);
      v_erro := 'aceitou';
    exception when others then v_erro := sqlstate; end;
    execute 'reset role';
    r := r || ' | reserva antiga recusada para ' || v_role || ': ' || (v_erro = '42501');
  end loop;
  r := r || ' | sem permissão na função antiga: ' || (not has_function_privilege('anon', v_velha, 'execute') and not has_function_privilege('authenticated', v_velha, 'execute'));
  r := r || ' | reserva atual continua para quem entrou: ' || has_function_privilege('authenticated', v_atual, 'execute');
  r := r || ' | reserva atual fechada sem login: ' || (not has_function_privilege('anon', v_atual, 'execute'));
  raise exception 'RESULTADO: %', r;
end $$;
