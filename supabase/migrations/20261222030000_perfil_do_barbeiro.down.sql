-- Tira a foto e o texto dos barbeiros do catálogo público e as funções de edição.
do $$
begin
  execute replace(pg_get_functiondef('public.get_public_booking_catalog(text)'::regprocedure), $x$,
        'photo_path', p.photo_path, 'bio', p.bio$x$, '');
end $$;
drop function if exists public.set_professional_photo_v1(uuid, text);
drop function if exists public.set_professional_bio_v1(uuid, text);
-- As colunas ficam (sem apagar dados). Para remover de vez: alter table public.professionals drop column photo_path, drop column bio;
