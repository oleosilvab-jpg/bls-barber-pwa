-- Dados fictícios para os testes locais. Reproduz a forma da produção (sem dados pessoais reais):
-- a organização exclusive "bls-barber-pro-leo-silva" com os mesmos UUIDs que os testes do repositório usam,
-- um admin BLS e uma barbearia com equipe (dono + barbeiro).
set search_path = public, extensions;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
 ('5204a826-4994-4393-bf68-c04b7b3b3fb0', 'admin-teste@bls.local', now(), '{"full_name":"Admin BLS"}'),
 ('8e967dde-d3d0-4895-a399-820320ff9d65', 'dono-exclusive@bls.local', now(), '{"full_name":"Dono Exclusive"}'),
 ('11111111-0000-4000-8000-000000000001', 'dono-equipe@bls.local', now(), '{"full_name":"Dono Equipe"}'),
 ('11111111-0000-4000-8000-000000000002', 'barbeiro-equipe@bls.local', now(), '{"full_name":"Barbeiro Equipe"}'),
 ('11111111-0000-4000-8000-000000000003', 'cliente@bls.local', now(), '{"full_name":"Cliente Teste"}');
insert into private.admin_allowlist (email) values ('admin-teste@bls.local');

insert into public.organizations (id, name, slug, organization_type, account_kind, owner_email, status, approval_status, approved_at, listed, listed_at, city, region, created_by)
values ('28e35774-5ea2-4414-857c-209afdecb3b3', 'BLS Barber Exclusive - Teste', 'bls-barber-pro-leo-silva', 'solo', 'exclusive', 'dono-exclusive@bls.local', 'active', 'approved', now(), true, now(), 'Itajaí', 'Centro', '8e967dde-d3d0-4895-a399-820320ff9d65'),
       ('22222222-0000-4000-8000-000000000001', 'Barbearia Equipe Fixture', 'barbearia-equipe-fixture', 'barbershop', 'owner_team', 'dono-equipe@bls.local', 'active', 'approved', now(), true, now(), 'Itajaí', 'Fazenda', '11111111-0000-4000-8000-000000000001');
update public.organization_subscriptions set status = 'active', current_period_end = now() + interval '365 days';
insert into public.organization_members (id, organization_id, user_id, role, status, joined_at) values
 ('33333333-0000-4000-8000-000000000001', '28e35774-5ea2-4414-857c-209afdecb3b3', '8e967dde-d3d0-4895-a399-820320ff9d65', 'owner', 'active', now()),
 ('33333333-0000-4000-8000-000000000002', '22222222-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000001', 'owner', 'active', now()),
 ('33333333-0000-4000-8000-000000000003', '22222222-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'barber', 'active', now());
insert into public.professionals (id, organization_id, user_id, display_name, professional_type, active, invitation_membership_id) values
 ('44444444-0000-4000-8000-000000000001', '28e35774-5ea2-4414-857c-209afdecb3b3', '8e967dde-d3d0-4895-a399-820320ff9d65', 'Leo Teste', 'barber', true, null),
 ('44444444-0000-4000-8000-000000000002', '22222222-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000001', 'Dono Equipe', 'barber', true, null),
 ('44444444-0000-4000-8000-000000000003', '22222222-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'Barbeiro Equipe', 'barber', true, '33333333-0000-4000-8000-000000000003');
insert into public.app_settings (organization_id, travel_minutes, approval_required, timezone) values
 ('28e35774-5ea2-4414-857c-209afdecb3b3', 30, true, 'America/Sao_Paulo'),
 ('22222222-0000-4000-8000-000000000001', 0, true, 'America/Sao_Paulo');
insert into public.services (id, organization_id, name, price, duration_minutes, active) values
 ('55555555-0000-4000-8000-000000000001', '28e35774-5ea2-4414-857c-209afdecb3b3', 'Corte', 60, 40, true),
 ('55555555-0000-4000-8000-000000000002', '28e35774-5ea2-4414-857c-209afdecb3b3', 'Barba', 40, 30, true),
 ('55555555-0000-4000-8000-000000000003', '28e35774-5ea2-4414-857c-209afdecb3b3', 'Corte e barba', 90, 60, true),
 ('55555555-0000-4000-8000-000000000004', '28e35774-5ea2-4414-857c-209afdecb3b3', 'Sobrancelha', 20, 15, true),
 ('55555555-0000-4000-8000-000000000005', '22222222-0000-4000-8000-000000000001', 'Corte', 50, 30, true),
 ('55555555-0000-4000-8000-000000000006', '22222222-0000-4000-8000-000000000001', 'Barba', 35, 30, true);
insert into public.availability (organization_id, professional_id, weekday, start_time, end_time)
select o, p, d, '08:00', '20:00'
from (values ('28e35774-5ea2-4414-857c-209afdecb3b3'::uuid, '44444444-0000-4000-8000-000000000001'::uuid),
             ('22222222-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000002'),
             ('22222222-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000003')) x(o, p),
     generate_series(0, 6) d;
insert into public.organization_service_areas (organization_id, city, region) values ('28e35774-5ea2-4414-857c-209afdecb3b3', 'Itajaí', 'Centro');
