-- Linhas FICTÍCIAS com os mesmos ids que alguns testes antigos (encaixe, remarcar_encaixe, finalizar_comanda) usam,
-- para rodarem no banco local sem precisar de produção. Nenhum dado real.
insert into public.professionals (id, organization_id, user_id, display_name, professional_type, active)
values ('dc6c562d-0894-40a9-a0c0-bde1f248ab06', '28e35774-5ea2-4414-857c-209afdecb3b3', null, 'Profissional Teste', 'barber', true)
on conflict (id) do nothing;
insert into public.clients (id, organization_id, name, phone)
values ('d9ac2ac5-545d-4a4b-abd3-7f09e8af88e1', '28e35774-5ea2-4414-857c-209afdecb3b3', 'Cliente Teste', '11900000000')
on conflict (id) do nothing;
insert into public.services (id, organization_id, name, price, duration_minutes, active)
values ('6dd4d7b3-20a0-4e6c-b086-c92f1038776d', '28e35774-5ea2-4414-857c-209afdecb3b3', 'Corte e barba (teste)', 100, 60, true)
on conflict (id) do nothing;
insert into public.availability (organization_id, professional_id, weekday, start_time, end_time, active)
select '28e35774-5ea2-4414-857c-209afdecb3b3', 'dc6c562d-0894-40a9-a0c0-bde1f248ab06', d, '08:00', '20:00', true
from generate_series(0, 6) d
where not exists (select 1 from public.availability where professional_id = 'dc6c562d-0894-40a9-a0c0-bde1f248ab06');
