# BLS Salon PRO: migrações e testes (Fase 2, só ambiente local)

Nada aqui foi aplicado no Supabase de produção. As 5 migrações ficam em `supabase/migrations/2026122009*_salon_*`,
cada uma com o arquivo de volta `.down.sql`.

| # | Arquivo | O que faz |
|---|---------|-----------|
| 1 | `20261220090000_salon_1_segmento` | `organizations.segment` (barber/salon); vitrine e catálogo do Barber passam a filtrar `segment = 'barber'` |
| 2 | `20261220090100_salon_2_equipe` | papel novo `professional` (sem converter owner/admin/barber), permissões do Salon, políticas novas só para `professional` |
| 3 | `20261220090200_salon_3_catalogo` | categorias, modelos de catálogo, quem faz cada serviço, intervalos e pausa no serviço |
| 4 | `20261220090300_salon_4_agenda` | visitas, recursos, tabela privada de ocupação com exclusion constraint, guardas do Salon |
| 5 | `20261220090400_salon_5_rpcs` | funções do Salon: cadastro, vitrine, horários, pedido online, agenda manual, convites |
| 6 | `20261220090500_barber_antecedencia_cliente_24h` | Fase 2.1: cliente do Barber só agenda com 24 h (lista e envio no servidor); profissional e Encaixe sem mudança |
| 7 | `20261220090600_bls_identidade_produto` | Fase 2.1: cada conta profissional pertence a um produto (Barber PRO, Exclusive, Salon PRO) |
| 8 | `20261220090700_bls_portabilidade_clientes` | Fase 2.1: exportação e importação de clientes entre produtos, com registro (LGPD) |

## Como rodar (precisa de Docker)

```bash
docker run -d --name pg17 -e POSTGRES_PASSWORD=pg -p 55432:5432 postgres:17
supabase/salon/local/run_cycle.sh      # base -> testes Barber -> ida -> testes -> volta -> comparação -> ida
```

* `local/base/`: cópia do schema de produção (tabelas, 77 funções, 54 políticas, permissões, triggers), extraída só com SELECT.
* `local/seed_fixture.sql`: dados fictícios.
* `local/run_legacy_tests.sh`: roda os 12 testes do Barber (`supabase/tests/*.sql`).
* `tests/salon_suite.sql`: 60 verificações do Salon (tudo desfeito no fim).
* `tests/fase21_suite.sql`: 32 verificações da Fase 2.1 (24 h, identidade, portabilidade).
* `local/load_supabase_oficial.sh` + `tests/api_oficial.mjs`: mesma base no Supabase local oficial (`supabase start`) e 24 testes pela API real (Auth, PostgREST, RLS).
* `local/fingerprint.sql`: impressão digital do schema, para provar que a volta deixa o banco idêntico.
