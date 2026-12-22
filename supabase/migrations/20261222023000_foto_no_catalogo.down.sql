-- Tira a foto do catálogo público. O app volta a mostrar as iniciais.
do $$
begin
  execute replace(pg_get_functiondef('public.get_public_booking_catalog(text)'::regprocedure), $x$,
      'logo_path', o.logo_path$x$, '');
end $$;
