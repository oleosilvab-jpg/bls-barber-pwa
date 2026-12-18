-- Reserva os endereços dos apps separados (blsbarber.com.br/adm e /exclusive).
insert into private.reserved_slugs (slug, reason) values ('adm', 'app BLS Barber ADM'), ('exclusive', 'app BLS Barber Exclusive')
on conflict (slug) do nothing;
