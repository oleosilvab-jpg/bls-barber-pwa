#!/usr/bin/env bash
# Roda os testes SQL que já existem no repositório (supabase/tests/*.sql) e imprime o RESULTADO de cada um.
# Cada teste termina com "raise exception 'RESULTADO: ...'" de propósito, então nada fica gravado.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PGHOST=${PGHOST:-127.0.0.1} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres} PGPASSWORD=${PGPASSWORD:-pg}
DB=${DB:-bls}
for f in "$DIR"/../../tests/*.sql; do
  out=$(psql -X -q -d "$DB" -f "$f" 2>&1 | sed -n '/ERROR/,/CONTEXT/p' | grep -v CONTEXT | sed -E 's/^psql:[^ ]+ //' | tr '\n' ' ')
  # remove valores que mudam a cada execução (uuids, slugs com número, datas e horários)
  norm=$(echo "$out" | sed -E 's/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/<uuid>/g; s/[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9:.+-]+/<ts>/g; s/\b[0-9a-f]{36}\b/<token>/g')
  echo "$(basename "$f"): $norm"
done
