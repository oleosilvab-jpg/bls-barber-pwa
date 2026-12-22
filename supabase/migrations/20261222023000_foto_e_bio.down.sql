-- Tira a foto e a bio do catálogo público.
do $$
begin
  execute replace(pg_get_functiondef('public.get_public_booking_catalog(text)'::regprocedure), $x$,
      'logo_path', o.logo_path,
      'bio', o.bio$x$, '');
end $$;
revoke update (bio) on public.organizations from authenticated;
-- A coluna fica (sem apagar dados). Para remover de vez: alter table public.organizations drop column bio;
