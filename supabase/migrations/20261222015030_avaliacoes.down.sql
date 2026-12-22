-- Desfaz 20261222015030_avaliacoes. ATENÇÃO: apaga as avaliações já enviadas pelos clientes.
drop function if exists public.get_public_reviews_v1(text, uuid, integer, integer);
drop function if exists public.submit_review_v1(uuid, integer, text);
drop function if exists public.get_my_reviews_v1();
drop table if exists public.appointment_reviews;
