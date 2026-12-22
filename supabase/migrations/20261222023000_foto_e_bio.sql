-- Foto/logo de Minha Conta (organizations.logo_path) e uma bio curta escrita pelo profissional, para o cliente conhecer quem atende.
-- As duas entram em "organization" no catálogo público; as demais chaves continuam iguais. O arquivo da foto já é público (bucket org-logos).
-- Edita a bio quem já edita os dados do estabelecimento (políticas de update existentes).
-- Desfazer: 20261222023000_foto_e_bio.down.sql
alter table public.organizations add column if not exists bio text check (char_length(bio) <= 200);
grant update (bio) on public.organizations to authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.get_public_booking_catalog(text)'::regprocedure);
  v_old text := $x$'organization_type', o.organization_type$x$;
begin
  if position($x$'bio', o.bio$x$ in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then raise exception 'Trecho não encontrado: %', v_old; end if;
  execute replace(v_def, v_old, v_old || $x$,
      'logo_path', o.logo_path,
      'bio', o.bio$x$);
end $$;
