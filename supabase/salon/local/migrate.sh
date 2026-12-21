#!/usr/bin/env bash
# Aplica (up) ou desfaz (down) as 5 migrações do Salon no banco LOCAL, cada uma em uma transação.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; MIG="$DIR/../../migrations"
export PGHOST=${PGHOST:-127.0.0.1} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres} PGPASSWORD=${PGPASSWORD:-pg}
DB=${DB:-bls}
run() { local out rc; out=$(psql -X -q -1 -v ON_ERROR_STOP=1 -d "$DB" -f "$1" 2>&1) && rc=0 || rc=$?; echo "$out" | grep -v NOTICE | grep . || true; [ $rc -eq 0 ] || { echo "FALHOU: $1"; exit 1; }; }
FILES=(20261220090000_salon_1_segmento 20261220090100_salon_2_equipe 20261220090200_salon_3_catalogo 20261220090300_salon_4_agenda 20261220090400_salon_5_rpcs 20261220090500_barber_antecedencia_cliente_24h 20261220090600_bls_identidade_produto 20261220090700_bls_portabilidade_clientes)
if [ "${1:-up}" = "down" ]; then
  for ((i=${#FILES[@]}-1; i>=0; i--)); do run "$MIG/${FILES[$i]}.down.sql"; echo "down ${FILES[$i]}: ok"; done
else
  for f in "${FILES[@]}"; do run "$MIG/$f.sql"; echo "up $f: ok"; done
fi
