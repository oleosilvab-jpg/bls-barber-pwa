-- Reabrir comanda: um atendimento concluído pode voltar a confirmado (completed -> approved).
-- Gestor (dono/admin) sempre pode; profissional só com a permissão close_comandas (a mesma de finalizar).
-- Só altera o guard dos agendamentos; nada é apagado. Desfazer: 20261221160000_reabrir_comanda.down.sql
do $$
declare
  v_def text := pg_get_functiondef('private.guard_appointment_management()'::regprocedure);
  v_rule_old text := $x$      OR (OLD.status = 'approved' AND NEW.status IN ('cancelled','completed'))
$x$;
  v_rule_new text := $x$      OR (OLD.status = 'approved' AND NEW.status IN ('cancelled','completed'))
      OR (OLD.status = 'completed' AND NEW.status = 'approved')
$x$;
  v_perm_old text := $x$    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN$x$;
  v_perm_new text := $x$    IF (NEW.status = 'completed') IS DISTINCT FROM (OLD.status = 'completed')
       AND NOT private.member_can(OLD.organization_id, 'close_comandas') THEN$x$;
begin
  if position($x$OR (OLD.status = 'completed' AND NEW.status = 'approved')$x$ in v_def) > 0 then return; end if;
  if position(v_rule_old in v_def) = 0 then raise exception 'Trecho das transições não encontrado'; end if;
  v_def := replace(v_def, v_rule_old, v_rule_new);
  if position(v_perm_old in v_def) > 0 then v_def := replace(v_def, v_perm_old, v_perm_new); end if;
  execute v_def;
end $$;
