-- Dados de configuração (sem dados pessoais): planos, faixas de preço e alguns slugs reservados.
insert into public.plans (code, name, description, features, active, sort_order, price_cents) values
 ('standard', 'BLS Barber', 'Página de agendamento com a identidade BLS e gestão pelo BLS Barber Pro.', '{booking_page,team,marketplace_eligible}', true, 1, null),
 ('white_label', 'White Label', 'Nome, logotipo, cores e endereço próprios, com a tecnologia BLS.', '{booking_page,team,marketplace_eligible,custom_branding,hide_bls_branding,custom_domain}', true, 2, 29990);
insert into public.price_tiers (code, name, max_barbers, price_cents, sort_order) values
 ('individual', '1 profissional (Pro ou Exclusive)', 0, 4990, 1),
 ('equipe_5', 'Gestor + até 5 profissionais', 5, 9990, 2),
 ('equipe_mais', 'Gestor + acima de 5 profissionais', null, 19990, 3);
insert into private.reserved_slugs (slug) values ('adm'), ('barbearia'), ('exclusive'), ('salon'), ('salao'), ('login'), ('auth');
