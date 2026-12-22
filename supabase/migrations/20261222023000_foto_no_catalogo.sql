-- Foto/logo salva em Minha Conta (organizations.logo_path) também para o cliente: entra em "organization" no catálogo público.
-- As demais chaves continuam iguais. O arquivo já é público (bucket org-logos).
-- Desfazer: 20261222023000_foto_no_catalogo.down.sql
do $$
declare
  v_def text := pg_get_functiondef('public.get_public_booking_catalog(text)'::regprocedure);
  v_old text := $x$'organization_type', o.organization_type$x$;
begin
  if position($x$'logo_path', o.logo_path$x$ in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then raise exception 'Trecho não encontrado: %', v_old; end if;
  execute replace(v_def, v_old, v_old || $x$,
      'logo_path', o.logo_path$x$);
end $$;
