// Modelo de dados da gestão. Os nomes seguem as abas e colunas do "Modelo de gestão BLS".
// Datas são AAAA-MM-DD (data local da barbearia); valores em reais.

export type SyncStatus = 'pendente' | 'sincronizado' | 'erro'

export type ItemTipo = 'Serviço' | 'Produto' | 'Gorjeta'

/** Formas de pagamento do modelo (Config / validação do Diário). */
export const PAGAMENTOS = ['Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Fiado', 'Pacote', 'Parceria', 'Presente'] as const
export type Pagamento = (typeof PAGAMENTOS)[number]
/** Formas que entram no caixa como dinheiro recebido (aba Entradas). */
export const PAGAMENTOS_CAIXA: Pagamento[] = ['Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito']
/** Formas que permitem comanda com total zero (página de referência). */
export const PAGAMENTOS_SEM_VALOR: Pagamento[] = ['Pacote', 'Parceria', 'Presente']

/** Coluna O (Operação) do Diário. */
export type Operacao = 'Atendimento' | 'Item adicional' | 'Entrada de saldo' | 'Venda de pacote'

export type Papel = 'owner' | 'admin' | 'barber'

export type Base = { id: string; criadoEm: string; atualizadoEm: string; sync: SyncStatus; syncErro?: string }

export type Barbeiro = Base & { nome: string; comissaoGeral: number /* 0..1, Config E */; ativo: boolean }

/** Config A–G: serviço/produto com preço, comissão do item (vazia = usa a do barbeiro), duração e tipo. */
export type ItemCatalogo = Base & {
  nome: string
  tipo: ItemTipo
  preco: number
  comissaoItem: number | null
  duracaoMin: number
  ativo: boolean
}

export type Cliente = Base & { nome: string; telefone: string; ativo: boolean }

export type AgendaStatus = 'Agendado' | 'Feito' | 'Cancelado' | 'Solicitado'
export type Agendamento = Base & {
  data: string
  hora: string // HH:MM
  clienteId: string
  barbeiroId: string
  servicos: string[] // ids do catálogo
  duracaoMin: number
  status: AgendaStatus
  origem: 'app do cliente' | 'gestão' | 'demonstração'
}

export type ComandaItem = {
  id: string
  itemId: string
  nome: string
  tipo: ItemTipo
  valor: number
  /** Taxa histórica (Diário P). Gravada ao finalizar, para que mudar a Config não recalcule comandas antigas. */
  taxaHistorica: number | null
}

export type ComandaStatus = 'finalizada' | 'cancelada'
export type Comanda = Base & {
  agendamentoId: string | null
  data: string // data do atendimento (Diário A)
  hora: string
  clienteId: string
  barbeiroId: string
  itens: ComandaItem[]
  pagamento: Pagamento
  /** Valor pago efetivo (Diário K somado). Fiado = 0. */
  pago: number
  /** Recebido em (Diário L). Vazio no fiado. */
  recebidoEm: string | null
  pacoteId: string | null
  status: ComandaStatus
  canceladaEm?: string
  motivoCancelamento?: string
}

/** Movimento de saldo do cliente: "Entrada" (pagamento de fiado / crédito) ou "Saída" (uso de crédito com motivo). */
export type MovimentoSaldo = Base & {
  clienteId: string
  data: string
  tipo: 'Entrada' | 'Saída'
  valor: number
  pagamento: Pagamento | null
  motivo: string
  status: 'ativo' | 'cancelado'
}

export type DespesaTipo = 'Fixa' | 'Variável'
export type Despesa = Base & {
  data: string
  categoria: string
  tipo: DespesaTipo
  descricao: string
  valor: number
  pagamento: Pagamento
  status: 'ativa' | 'cancelada'
}

export type Pacote = Base & {
  clienteId: string
  barbeiroId: string
  nome: string
  creditosCabelo: number
  creditosBarba: number
  vendidoEm: string
  valor: number
  pagamento: Pagamento
  /** Taxa de comissão gravada na venda (Diário P). Vazia = regra atual da Config, como no modelo. */
  taxaHistorica?: number | null
  status: 'Ativo' | 'Encerrado' | 'Cancelado'
}
export type UsoPacote = Base & { pacoteId: string; comandaId: string | null; data: string; tipo: 'cabelo' | 'barba'; status: 'ativo' | 'cancelado' }

export type Produto = Base & { itemId: string; quantidadeInicial: number }
export type MovEstoque = Base & { itemId: string; data: string; tipo: 'Entrada' | 'Saída'; quantidade: number; motivo: string; comandaId: string | null; status: 'ativo' | 'cancelado' }

export type CaixaDia = Base & { data: string; estado: 'Aberto' | 'Fechado'; fechadoPor?: string }

export type Meta = Base & { ano: number; mes: number; metaFaturamento: number | null; metaLucro: number | null }

export type Config = {
  ano: number
  crescimentoMensal: number // Metas e Projeções (ex.: 0,05)
  agendaIntervalo: number
  agendaInicio: string
  agendaFim: string
  categoriasDespesa: string[]
}

export type Auditoria = { id: string; em: string; por: string; entidade: string; registroId: string; acao: 'criar' | 'editar' | 'cancelar' | 'reabrir'; antes?: unknown; depois?: unknown }

export type Dados = {
  config: Config
  barbeiros: Barbeiro[]
  catalogo: ItemCatalogo[]
  clientes: Cliente[]
  agenda: Agendamento[]
  comandas: Comanda[]
  saldos: MovimentoSaldo[]
  despesas: Despesa[]
  pacotes: Pacote[]
  usosPacote: UsoPacote[]
  produtos: Produto[]
  estoque: MovEstoque[]
  caixas: CaixaDia[]
  metas: Meta[]
  auditoria: Auditoria[]
}

/** Uma linha da aba Diário (A–P), com o ID do item para a sincronização. */
export type LinhaDiario = {
  id: string // ID único da linha (item da comanda ou movimento de saldo)
  data: string // A
  cliente: string // B
  barbeiro: string // C
  item: string // D
  tipo: ItemTipo | '' // E
  valor: number // F
  pagamento: Pagamento | '' // G
  comissao: number // H
  liquido: number // I
  taxa: number // J
  pago: number // K
  recebidoEm: string | null // L
  comandaId: string // M
  agendaId: string // N
  operacao: Operacao // O
  taxaHistorica: number | null // P
  barbeiroId: string
  clienteId: string
}
