#!/usr/bin/env bash
# Recria do zero o banco local "bls" com a cópia do schema de produção.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PGHOST=${PGHOST:-127.0.0.1} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres} PGPASSWORD=${PGPASSWORD:-pg}
DB=${DB:-bls}
psql -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
export PGOPTIONS="-c check_function_bodies=off"
for f in "$DIR"/base/0*.sql; do
  psql -q -X -v ON_ERROR_STOP=1 -d "$DB" -f "$f" >/dev/null
done
psql -q -X -d "$DB" -c "alter database $DB set search_path = \"\$user\", public, extensions"
echo "base carregada em $DB"
