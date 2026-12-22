-- Volta a permissão que a função tinha antes.
grant execute on function public.submit_booking_request_v2(text, uuid, text, text, text, uuid, timestamptz, text, text, text, text, text) to anon, authenticated;
