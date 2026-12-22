#!/usr/bin/env bash
# Validação completa da Fase 2 no Supabase LOCAL OFICIAL (supabase start), partindo do estado atual de produção:
# base de produção -> 8 migrações da Fase 2/2.1 -> migrações posteriores (mesma ordem de produção) -> testes.
# Nunca aponta para produção. Uso: SB_WORKDIR=<pasta do supabase start> SB_ANON=<anon key local> ./validar_fase2.sh
# Apaga e recria o banco LOCAL (supabase db reset) antes de começar.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; MIG="$DIR/../../migrations"; T="$DIR/../../tests"; OUT=${OUT:-/tmp/validar_fase2}; mkdir -p "$OUT"
export PGHOST=127.0.0.1 PGPORT=${SB_PORT:-54322} PGUSER=postgres PGPASSWORD=postgres DB=postgres
q() { psql -X -q -d postgres "$@"; }
res() { grep -E 'RESULTADO|ERROR' | tail -1 | sed -E 's/^psql:[^ ]+ ERROR:  //' | cut -c1-900; }

echo "0) banco local zerado"; (cd "${SB_WORKDIR:?informe SB_WORKDIR}" && supabase db reset >/dev/null 2>&1) || { echo "db reset falhou"; exit 1; }
sleep 5
echo "1) base de produção + dados fictícios"; "$DIR/load_supabase_oficial.sh" >/dev/null || { echo "base falhou"; exit 1; }
echo "2) migrações da Fase 2 e 2.1"; DB=postgres "$DIR/migrate.sh" up | sed 's/^/   /'
echo "3) migrações posteriores, na ordem de produção"
for f in 20261221140000_permissao_finalizar_comanda 20261219180000_importar_dados 20261221160000_reabrir_comanda 20261221200000_barbeiro_gestor 20261222010000_remarcar_encaixe; do
  q -1 -v ON_ERROR_STOP=1 -f "$MIG/$f.sql" >/dev/null 2>"$OUT/err.txt" && echo "   up $f: ok" || { echo "   FALHOU $f"; cat "$OUT/err.txt"; exit 1; }
done
# O stack local dá REFERENCES/TRIGGER/TRUNCATE em tabela nova; produção não (importar_dados só tira insert/update/delete).
q -c "revoke references, trigger, truncate on public.data_imports, public.imported_sales from authenticated"
q -c "notify pgrst, 'reload schema'" >/dev/null
q -At -f "$DIR/fingerprint.sql" > "$OUT/fingerprint.txt"

echo "4) testes do Barber (supabase/tests)"
PGPORT=$PGPORT DB=postgres "$DIR/run_legacy_tests.sh" > "$OUT/barber.txt" 2>&1
# Testes que dependem de um agendamento real de produção ou de um Postgres simplificado: mesmo teste, com o preparo local.
# Testes escritos com ids de produção: rodam dentro de uma transação com linhas fictícias de mesmo id (seed_ids_producao.sql).
wrap() { { echo "begin;"; echo "\\i $DIR/seed_ids_producao.sql"; [ -n "${2:-}" ] && echo "$2"; echo "\\i $T/$1.sql"; echo "rollback;"; } > "$OUT/$1_local.sql"; }
wrap encaixe "set session_replication_role = replica; insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address) values ('28e35774-5ea2-4414-857c-209afdecb3b3', 'dc6c562d-0894-40a9-a0c0-bde1f248ab06', 'd9ac2ac5-545d-4a4b-abd3-7f09e8af88e1', '6dd4d7b3-20a0-4e6c-b086-c92f1038776d', '2026-12-21T15:00:00-03:00', 60, 'approved', 'Teste'); set session_replication_role = origin;"
wrap remarcar_encaixe; wrap finalizar_comanda
sed -E -e "s/insert into public.organizations\(id, account_kind\) values \(v_org, 'owner_team'\);/insert into auth.users(id, email, aud, role) select u, 'u'||left(u::text,8)||'@teste.invalid', 'authenticated', 'authenticated' from unnest(array[v_dono, v_u1, v_u2, v_fora]) u; set local session_replication_role = replica; insert into public.organizations(id, name, slug, organization_type, account_kind, owner_email) values (v_org, 'Teste gestor', 'teste-gestor-' || left(v_org::text, 8), 'barbershop', 'owner_team', 'gestor@teste.invalid');/" \
  -e "s/set_config\('t.uid', ([a-z0-9_]+)::text, true\)/set_config('request.jwt.claims', json_build_object('sub', \1, 'role', 'authenticated')::text, true)/g" "$T/barbeiro_gestor.sql" > "$OUT/barbeiro_gestor_local.sql"
for t in encaixe remarcar_encaixe finalizar_comanda; do echo "$t.sql (ids fictícios de produção): $(q -f "$OUT/${t}_local.sql" 2>&1 | res)" >> "$OUT/barber.txt"; done
echo "barbeiro_gestor.sql (auth.uid do Supabase): $(q -f "$OUT/barbeiro_gestor_local.sql" 2>&1 | res)" >> "$OUT/barber.txt"
cat "$OUT/barber.txt" | cut -c1-220

echo "5) testes do Salon e da Fase 2.1 (duas rodadas)"
for i in 1 2; do
  q -f "$DIR/../tests/salon_suite.sql" 2>&1 | sed -n "/RESULTADO SALON/,/TOTAL/p" | sed -E "s/^psql:[^ ]+ ERROR:  //" > "$OUT/salon_$i.txt"
  q -f "$DIR/../tests/fase21_suite.sql" 2>&1 | sed -n "/RESULTADO FASE 2.1/,/TOTAL/p" | sed -E "s/^psql:[^ ]+ ERROR:  //" > "$OUT/fase21_$i.txt"
  echo "   rodada $i: Salon $(tail -1 "$OUT/salon_$i.txt") | Fase 2.1 $(tail -1 "$OUT/fase21_$i.txt")"
done

echo "6) testes pela API real (Auth, PostgREST, RLS)"
if [ -n "${SB_ANON:-}" ]; then
  SB_URL=http://127.0.0.1:54321 SB_DB=postgresql://postgres:postgres@127.0.0.1:${PGPORT}/postgres node "$DIR/../tests/api_oficial.mjs" > "$OUT/api.txt" 2>&1
  echo "   $(tail -1 "$OUT/api.txt")"
else echo "   (pulado: informe SB_ANON)"; fi
echo "resultados em $OUT"
