# Gestão do BLS Barber Pro e espelho no Google Sheets

Primeira versão para a barbearia piloto (Dom Marza), com dados fictícios.

## O que está pronto

- **Telas** (`src/gestao/`), com o visual e a organização da página de referência de gestão BLS:
  Agenda, Comanda, Clientes, Caixa, Resumo, Config e, na segunda linha, Dashboard, Despesas, Entradas,
  A receber, Pacotes, Estoque, Comissões, Metas, Dias do mês e Sincronização.
  - No app Pro: aba **Gestão** para proprietário e administrador.
  - Demonstração sem login: `/barbearia/#/demo-gestao` (dados ficam só no aparelho).
  - "Ver como" troca entre Proprietário, Administrador e Barbeiro; "Ver consulta do dono" deixa tudo só leitura.
- **Motor de cálculo** (`src/gestao/calc.ts`): cada função reproduz uma fórmula do *Modelo de gestão BLS* (.xlsx).
  Os testes (`npm test`) conferem os totais com a planilha recalculada no LibreOffice.
- **Banco** (`supabase/rascunhos/gestao_e_sheets.sql`): **rascunho, não aplicado**. Aditivo; não muda as tabelas
  nem as RPCs do agendamento. Testado num Postgres local (`gestao_e_sheets.teste.sql`).
- **Sincronização** (`supabase/functions/`): `google-sheets-connect` (conecta a conta Google do proprietário e cria a
  planilha a partir do modelo) e `sheets-sync` (processa a fila a cada minuto). **Não publicadas.**

## Regras do modelo que o app segue

| Regra | Onde no modelo |
|---|---|
| % comissão: taxa histórica > entrada de saldo = 0 > comissão do item > produto sem regra = 0 > % geral do barbeiro | Diário J |
| Comissão = valor × %, arredondada em 2 casas; líquido = valor − comissão | Diário H, I |
| Bruto pela data do atendimento; recebido pela data do pagamento | Resumo C, J |
| Fiado: pago 0 e sem data de recebimento; não entra no caixa | Comanda C16, Leia-me |
| Comanda só fecha com pago = total (exceto fiado); Pacote, Parceria e Presente aceitam total zero | página de referência |
| Saldo do cliente = entradas de saldo − fiado; A receber = máx(0, fiado − entradas) | Clientes C, A receber D |
| Caixa: atendimentos (só "Atendimento"), bruto, recebido, saídas, saldo, fiado do dia | Caixa C–H |
| Ticket usa só atendimentos, não o número de linhas | Dias do mês |
| Venda de pacote é uma linha própria no Diário, com comissão | Diário linha 9 |
| Pacote: compra e consumo separados; reserva não baixa crédito | Pacotes |
| Metas: falta = máx(0, meta − realizado); projeção cresce a partir do último mês lançado | Metas e Projeções |
| Mudar a Config não recalcula comandas antigas (a taxa fica gravada no lançamento) | Leia-me, página de referência |
| Caixa fechado bloqueia alterações no dia; fechar não conta como nova entrada | página de referência |

## Pontos para confirmar com a operação

1. **Entrada de saldo soma no Bruto.** No modelo, a linha "Entrada de saldo" tem Valor (F) preenchido, então o Resumo soma
   no faturamento o fiado já contado no dia do atendimento. Mantive igual ao modelo.
2. **Permissões do barbeiro.** Defini: Agenda e Comanda só dele, Clientes para consulta e Minhas comissões. Sem caixa,
   despesas, metas ou dados de outros barbeiros.
3. **Produto vendido na comanda baixa o estoque** automaticamente (e o cancelamento estorna).
4. **Comanda só com produto** (sem serviço) não conta como atendimento.

## Planilha no Google Sheets

- Uma planilha por barbearia, criada na conta Google do proprietário, com as abas do modelo
  (Leia-me, Agenda, Comanda, Diário, Clientes, Entradas, A receber, Caixa, Despesas, Pacotes, Estoque, Config,
  Comissões, Resumo, Dashboard, Dias do mês, Metas e Projeções, Base) e uma aba **Histórico**.
- Fórmulas, títulos, cabeçalhos e listas do modelo são copiados de `modelo-gestao.json`
  (gerado por `scripts/extrair_modelo.py`). Os intervalos fixos `$5:$204` viraram abertos (`$5:$F`) para a planilha crescer.
- Cada aba de registros ganhou uma coluna de ID (Diário Q, Despesas G, Clientes D…). A sincronização sempre localiza a
  linha pelo ID: edição atualiza a mesma linha, reprocessar não duplica.
- Cancelamento tira a linha das abas de cálculo e guarda a cópia na aba Histórico; o banco guarda a auditoria completa.
- Supabase é a fonte oficial. Se o Google falhar, o registro continua salvo e o item volta para a fila com espera
  crescente (1, 2, 4… até 60 min). A tela mostra Sincronizado, Pendente ou Erro.
- Escopo do Google: `drive.file` (o app só enxerga as planilhas que ele mesmo criou). O token fica no Vault do Supabase;
  nenhuma credencial vai para o app. Cada barbearia só vê a própria conexão e o próprio status.
- Agenda e Clientes vêm das tabelas do agendamento sem alterá-las: a função faz uma atualização completa a cada 15 minutos.

## Para ligar de verdade (piloto)

1. Aprovar e aplicar `supabase/rascunhos/gestao_e_sheets.sql` e habilitar as extensões `pg_cron` e `pg_net`.
2. Criar no Google Cloud um projeto com a **Google Sheets API** ativa e uma credencial OAuth (aplicativo web) com a URL
   de retorno da função `google-sheets-connect`.
3. Guardar nos segredos das Edge Functions: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
   `OAUTH_STATE_SECRET`, `SHEETS_SYNC_KEY`, `APP_URL`.
4. Publicar as funções `google-sheets-connect` e `sheets-sync` e agendar a `sheets-sync` (bloco comentado no fim do SQL).
5. Trocar o armazenamento de demonstração (`src/gestao/store.ts`) pelas tabelas `mgmt_*`.

## Testes

- `npm test`: motor de cálculo contra a planilha e regravação por ID numa planilha em memória.
- `npm run test:e2e` (com `npx vite --port 5179` no ar): 20 passos na demonstração.
- `psql -f supabase/rascunhos/gestao_e_sheets.teste.sql` num banco de teste com o rascunho aplicado.
