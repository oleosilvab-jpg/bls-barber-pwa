-- Desfaz 20261220090400_salon_5_rpcs.sql (só remove as funções novas do Salon; nada do Barber é tocado)
drop function if exists public.accept_invite_v2(text);
drop function if exists public.create_salon_invite_v1(uuid, text, text, jsonb);
drop function if exists public.create_salon_manual_visit_v1(uuid, uuid, timestamptz, jsonb, text, text);
drop function if exists public.create_salon_client_v1(uuid, text, text, text);
drop function if exists public.get_my_salon_visits_v1();
drop function if exists public.submit_salon_visit_v1(text, timestamptz, jsonb, text, text, text, uuid, text);
drop function if exists public.get_salon_available_slots_v1(text, date, jsonb, text);
drop function if exists public.get_salon_catalog_v1(text);
drop function if exists public.search_salons_v1(text);
drop function if exists public.get_my_organizations_v3();
drop function if exists public.register_salon_v1(text, text, text, text, boolean);
drop function if exists private.salon_write_visit(uuid, uuid, jsonb, text, text, text, text);
drop function if exists private.salon_plan(uuid, timestamptz, jsonb, text, boolean);
drop function if exists private.salon_check_items(jsonb, text);
