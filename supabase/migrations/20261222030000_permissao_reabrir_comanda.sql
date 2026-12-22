-- Parâmetros: o dono (ou gestor) decide se cada barbeiro da equipe pode reabrir comanda (concluído -> confirmado).
-- Nova permissão reopen_comandas, desligada por padrão. Antes, quem podia finalizar também podia reabrir.
-- Mesmo com a permissão, o barbeiro não reabre em dia de caixa fechado nem comanda já finalizada na Gestão
-- (reabrir caixa e mexer em venda paga continuam só com dono e gestor). Dono e gestor não mudam. Nada é apagado.
-- Desfazer: 20261222030000_permissao_reabrir_comanda.down.sql
create or replace function private.default_barber_permissions()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('manage_own_appointments', true, 'block_own_hours', true, 'edit_own_hours', false,
    'view_own_commissions', true, 'view_own_sales', true, 'view_clients', true, 'close_comandas', true, 'reopen_comandas', false);
$$;

do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_old text := $x$    IF (NEW.status = 'completed') IS DISTINCT FROM (OLD.status = 'completed')
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN$x$;
  v_new text := $x$    -- reabrir comanda (barbeiro)
    IF OLD.status = 'completed' AND NEW.status IS DISTINCT FROM 'completed' THEN
      IF NOT private.member_can(OLD.organization_id, 'reopen_comandas') THEN
        RAISE EXCEPTION 'O proprietário não liberou para você reabrir comandas.'
          USING ERRCODE = '42501';
      END IF;
      IF EXISTS (SELECT 1 FROM public.mgmt_records r
                  WHERE r.organization_id = OLD.organization_id AND r.entity = 'caixas'
                    AND r.data ->> 'data' = to_char(OLD.starts_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')
                    AND r.data ->> 'estado' = 'Fechado') THEN
        RAISE EXCEPTION 'O caixa deste dia está fechado. Peça ao dono ou gestor para reabrir.'
          USING ERRCODE = '42501';
      END IF;
      IF EXISTS (SELECT 1 FROM public.mgmt_records c
                  WHERE c.organization_id = OLD.organization_id AND c.entity = 'comandas'
                    AND c.data ->> 'status' = 'finalizada'
                    AND (c.data ->> 'agendamentoId' = OLD.id::text
                         OR EXISTS (SELECT 1 FROM public.mgmt_records g
                                     WHERE g.organization_id = OLD.organization_id AND g.entity = 'agenda'
                                       AND g.record_id = c.data ->> 'agendamentoId'
                                       AND g.data -> 'appIds' ? OLD.id::text))) THEN
        RAISE EXCEPTION 'Esta comanda já foi paga no caixa. Peça ao dono ou gestor para reabrir.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN$x$;
begin
  if position('reopen_comandas' in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'Trecho do guard não encontrado'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
