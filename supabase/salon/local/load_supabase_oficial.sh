#!/usr/bin/env bash
# Carrega a cópia do schema de produção no Supabase LOCAL OFICIAL (supabase start), com Auth, API (PostgREST) e RLS reais.
# Usa o banco do stack local (porta 54322). Nunca aponta para produção.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PGHOST=127.0.0.1 PGPORT=${SB_PORT:-54322} PGUSER=postgres PGPASSWORD=postgres PGDATABASE=postgres
psql -q -X -v ON_ERROR_STOP=1 <<'SQL'
create schema if not exists private;
grant usage on schema private to anon, authenticated;
do $$ begin if to_regclass('storage.objects') is null then raise exception 'storage.objects ausente'; end if; end $$;
SQL
export PGOPTIONS="-c check_function_bodies=off"
for f in "$DIR"/base/0[1-5]*.sql; do psql -q -X -v ON_ERROR_STOP=1 -f "$f" >/dev/null; done
# O Supabase dá ALL/EXECUTE para anon e authenticated em todo objeto novo. Produção não tem isso (migração
# revoke_excess_table_privileges); tiramos tudo e os arquivos 06/07 recolocam exatamente as permissões de produção.
psql -q -X -v ON_ERROR_STOP=1 -c "revoke all on all tables in schema public, private from anon, authenticated" \
  -c "revoke all on all sequences in schema public, private from anon, authenticated" \
  -c "revoke all on all functions in schema public, private from public, anon, authenticated, service_role"
for f in "$DIR"/base/0[6-9]*.sql; do psql -q -X -v ON_ERROR_STOP=1 -f "$f" >/dev/null; done
unset PGOPTIONS
psql -q -X -v ON_ERROR_STOP=1 -f "$DIR/seed_fixture.sql" >/dev/null
psql -q -X -c "notify pgrst, 'reload schema'"
echo "base de produção + dados fictícios carregados no Supabase local oficial"
