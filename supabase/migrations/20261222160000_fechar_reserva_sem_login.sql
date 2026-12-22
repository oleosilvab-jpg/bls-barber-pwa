-- Fecha a reserva do app antigo (FlutterFlow), que aceitava pedidos de quem não entrou na conta.
-- O app atual usa submit_authenticated_booking_request_v2, que continua igual. A função não é apagada.
-- Desfazer: 20261222160000_fechar_reserva_sem_login.down.sql
revoke execute on function public.submit_booking_request_v2(text, uuid, text, text, text, uuid, timestamptz, text, text, text, text, text) from public, anon, authenticated;
