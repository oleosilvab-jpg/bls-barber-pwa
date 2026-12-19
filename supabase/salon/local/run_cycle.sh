#!/usr/bin/env bash
# Ciclo completo no banco LOCAL: base de produção -> testes do Barber -> ida -> testes -> volta -> comparação -> ida de novo.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; OUT=${OUT:-/tmp/salon_cycle}; mkdir -p "$OUT"
export PGHOST=${PGHOST:-127.0.0.1} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres} PGPASSWORD=${PGPASSWORD:-pg}
q() { psql -X -q -d bls "$@"; }
suite() { q -f "$DIR/../tests/salon_suite.sql" 2>&1 | sed -n "/RESULTADO SALON/,/TOTAL/p" | sed -E "s/^psql:[^ ]+ ERROR:  //"; }
suite21() { q -f "$DIR/../tests/fase21_suite.sql" 2>&1 | sed -n "/RESULTADO FASE 2.1/,/TOTAL/p" | sed -E "s/^psql:[^ ]+ ERROR:  //"; }

echo "1) base (cópia do schema de produção) + dados fictícios"
"$DIR/load_base.sh" >/dev/null; q -f "$DIR/seed_fixture.sql" >/dev/null
q -At -f "$DIR/fingerprint.sql" > "$OUT/fp_antes.txt"
"$DIR/run_legacy_tests.sh" > "$OUT/barber_A_antes.txt"
echo "   testes do Barber: $(wc -l < "$OUT/barber_A_antes.txt") arquivos"

echo "2) aplicar as 8 migrações"
"$DIR/migrate.sh" up | sed 's/^/   /'
q -At -f "$DIR/fingerprint.sql" > "$OUT/fp_depois_ida.txt"
"$DIR/run_legacy_tests.sh" > "$OUT/barber_B_depois_ida.txt"
if diff -q "$OUT/barber_A_antes.txt" "$OUT/barber_B_depois_ida.txt" >/dev/null; then echo "   testes do Barber: IDÊNTICOS ao antes"; else echo "   testes do Barber: DIFERENTES"; diff "$OUT/barber_A_antes.txt" "$OUT/barber_B_depois_ida.txt" || true; fi
suite > "$OUT/salon_1.txt"; echo "   testes do Salon: $(tail -1 "$OUT/salon_1.txt")"
suite21 > "$OUT/fase21_1.txt"; echo "   testes da Fase 2.1: $(tail -1 "$OUT/fase21_1.txt")"

echo "3) desfazer as 8 migrações"
"$DIR/migrate.sh" down | sed 's/^/   /'
q -At -f "$DIR/fingerprint.sql" > "$OUT/fp_depois_volta.txt"
if diff -q "$OUT/fp_antes.txt" "$OUT/fp_depois_volta.txt" >/dev/null; then echo "   banco IDÊNTICO ao original (funções, permissões, políticas, constraints, índices, colunas, triggers)"; else echo "   banco DIFERENTE do original"; diff "$OUT/fp_antes.txt" "$OUT/fp_depois_volta.txt" || true; fi
"$DIR/run_legacy_tests.sh" > "$OUT/barber_C_depois_volta.txt"
if diff -q "$OUT/barber_A_antes.txt" "$OUT/barber_C_depois_volta.txt" >/dev/null; then echo "   testes do Barber: IDÊNTICOS ao antes"; else echo "   testes do Barber: DIFERENTES"; fi

echo "4) aplicar de novo (ida depois da volta)"
"$DIR/migrate.sh" up | sed 's/^/   /'
suite > "$OUT/salon_2.txt"; echo "   testes do Salon: $(tail -1 "$OUT/salon_2.txt")"
suite21 > "$OUT/fase21_2.txt"; echo "   testes da Fase 2.1: $(tail -1 "$OUT/fase21_2.txt")"

echo "5) volta recusada quando já existe salão de verdade"
q -c "select set_config('request.jwt.claims', '{\"sub\":\"11111111-0000-4000-8000-000000000003\",\"role\":\"authenticated\"}', false); select public.register_salon_v1('Salão Real', 'Itajaí', null, 'Dona Real', true);" >/dev/null
if "$DIR/migrate.sh" down > "$OUT/volta_com_dados.txt" 2>&1; then echo "   ERRO: a volta apagou dados"; else echo "   volta recusada: $(grep -m1 -E 'ERROR' "$OUT/volta_com_dados.txt" | sed -E 's/.*ERROR: +//')"; fi
q -At -c "select count(*) from public.organizations where segment = 'salon'" | sed 's/^/   salões preservados: /'
