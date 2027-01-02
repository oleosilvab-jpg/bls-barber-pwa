// Modelo de dados da gestão. Os nomes seguem as abas e colunas do "Modelo de gestão BLS".
// Datas são AAAA-MM-DD (data local da barbearia); valores em reais.

import type { Regiao, TipoAjuste } from '../lib/regioes.ts'
import type { Turno } from '../lib/turnos.ts'

export type SyncStatus = 'pendente' | 'sincronizado' | 'erro'

export type ItemTipo = 'Serviço' | 'Produto' | 'Gorjeta'

/** Formas de pagamento do modelo (Config / validação do Diário). */
export const PAGAMENTOS = ['Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Fiado', 'Pacote', 'Parceria', 'Presente']
/** Cada barbearia cadastra as formas que recebe; estas têm regra própria: Fiado (não entra no caixa) e Pacote/Parceria/Presente. */
export type Pagamento = string
/** Formas que entram no caixa como dinheiro recebido (aba Entradas), quando a barbearia não cadastrou outras. */
export const PAGAMENTOS_CAIXA: Pagamento[] = ['Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito']
export const PAGAMENTOS_ESPECIAIS = ['Fiado', 'Pacote', 'Parceria', 'Presente']
/** Tipo da forma: dá o nome da taxa na saída ("Taxa de cartão de crédito"), mesmo que a forma se chame "Stone crédito". */
export const TIPOS_FORMA = ['Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Outro'] as const
export type TipoForma = (typeof TIPOS_FORMA)[number]
/** taxa: fração cobrada pela maquininha (0,035 = 3,5%). dias: prazo, em dias corridos, até o dinheiro cair na conta. */
export type FormaPagamento = { nome: string; ativa: boolean; tipo?: TipoForma; taxa?: number; dias?: number }
/** Condição da forma gravada na comanda ao finalizar, para que mudar a Config não recalcule comandas antigas. */
export type TaxaForma = { forma: string; tipo: TipoForma; taxa: number; dias: number }
/** Perfil da barbearia escolhido no cadastro. */
export type Perfil = 'dono_barbeiro' | 'equipe' | 'domicilio'
export const PERFIS: { v: Perfil; titulo: string; desc: string }[] = [
  { v: 'dono_barbeiro', titulo: 'Dono e barbeiro', desc: 'Você atende sozinho na sua barbearia ou cadeira.' },
  { v: 'equipe', titulo: 'Dono com equipe', desc: 'Barbearia com outros profissionais, cada um com sua comissão.' },
  { v: 'domicilio', titulo: 'Atendimento a domicílio', desc: 'Você vai até o cliente; a agenda guarda o endereço.' },
]
/** turnos: só quando o dia tem intervalo no meio (ex.: manhã e tarde); inicio e fim continuam sendo os do dia todo. */
export type HorarioDia = { dia: number; aberto: boolean; inicio: string; fim: string; turnos?: Turno[] }
/** Formas que permitem comanda com total zero (página de referência). */
export const PAGAMENTOS_SEM_VALOR: Pagamento[] = ['Pacote', 'Parceria', 'Presente']

/** Coluna O (Operação) do Diário. */
export type Operacao = 'Atendimento' | 'Item adicional' | 'Entrada de saldo' | 'Venda de pacote'

export type Papel = 'owner' | 'admin' | 'barber'

export type Base = { id: string; criadoEm: string; atualizadoEm: string; sync: SyncStatus; syncErro?: string
  /** Registro equivalente no app principal (clients/services/professionals/appointments). */
  appId?: string; appIds?: string[]; appErro?: string }

export type Barbeiro = Base & { nome: string; comissaoGeral: number /* 0..1, Config E */; ativo: boolean }

/** Config A–G: serviço/produto com preço, comissão do item (vazia = usa a do barbeiro), duração e tipo. */
export type ItemCatalogo = Base & {
  nome: string
  tipo: ItemTipo
  preco: number
  comissaoItem: number | null
  duracaoMin: number
  ativo: boolean
  /** Excluído no app: some das listas da Gestão, mas dá nome a comandas, pacotes e horários antigos. */
  excluido?: boolean
}

export type Cliente = Base & { nome: string; telefone: string; email?: string; endereco?: string; observacoes?: string; ativo: boolean
  /** Excluído no app (ativo = false): some das listas, mas dá nome a comandas, pacotes e horários antigos. */
  excluido?: boolean
  /** Observação que o app tinha na última leitura, para saber se ela mudou lá. */
  obsApp?: string
  /** Exclusive: bairro e cidade do cadastro do app, para achar a região. */
  bairro?: string; cidade?: string }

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
  endereco?: string
  /** Encaixe: entra mesmo em horário ocupado, bloqueado ou fora do expediente. */
  encaixe?: boolean
  /** Exclusive: ajuste de preço da região, como ficou no agendamento. */
  regiao?: RegiaoAgenda
}
/** valor: preço já com o ajuste do serviço agendado (servico). fora: cliente de fora das regiões cadastradas. */
export type RegiaoAgenda = { id?: string; nome: string; tipo: TipoAjuste | null; ajuste: number; valor?: number; servico?: string; fora?: boolean }

export type ComandaItem = {
  id: string
  itemId: string
  nome: string
  tipo: ItemTipo
  valor: number
  /** Taxa histórica (Diário P). Gravada ao finalizar, para que mudar a Config não recalcule comandas antigas. */
  taxaHistorica: number | null
}

/** aberta: salva na agenda, ainda sem pagamento; não entra no caixa nem nos relatórios até ser finalizada. */
export type ComandaStatus = 'aberta' | 'finalizada' | 'cancelada'
export type Comanda = Base & {
  /** Número sequencial da barbearia (1, 2, 3…), usado para encontrar a comanda. */
  numero?: number
  taxaForma?: TaxaForma
  agendamentoId: string | null
  data: string // data do atendimento (Diário A)
  hora: string
  clienteId: string
  barbeiroId: string
  itens: ComandaItem[]
  pagamento: Pagamento
  /** Valor pago efetivo (Diário K somado). Fiado = 0. Menor que o total = a diferença fica no fiado do cliente. */
  pago: number
  /** Recebido em (Diário L). Vazio no fiado. */
  recebidoEm: string | null
  pacoteId: string | null
  /** Exclusive: cidade do atendimento escolhida na comanda (id da região). Vazio = preço normal. */
  regiaoId?: string
  status: ComandaStatus
  canceladaEm?: string
  motivoCancelamento?: string
}

/** Movimento de saldo do cliente: "Entrada" (pagamento de fiado / crédito) ou "Saída" (uso de crédito com motivo). */
export type MovimentoSaldo = Base & {
  /** Vazio na entrada avulsa do caixa (sem cliente): o motivo descreve a entrada. */
  clienteId: string
  data: string
  tipo: 'Entrada' | 'Saída'
  valor: number
  pagamento: Pagamento | null
  motivo: string
  status: 'ativo' | 'cancelado'
  taxaForma?: TaxaForma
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
  /** Taxa lançada sozinha: a comanda, a venda de pacote ou a entrada de saldo (pagamento de fiado) que a gerou. */
  comandaId?: string
  pacoteId?: string
  saldoId?: string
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
  taxaForma?: TaxaForma
  status: 'Ativo' | 'Encerrado' | 'Cancelado'
}
export type UsoPacote = Base & { pacoteId: string; comandaId: string | null; data: string; tipo: 'cabelo' | 'barba'; status: 'ativo' | 'cancelado' }

export type Produto = Base & { itemId: string; quantidadeInicial: number }
export type MovEstoque = Base & { itemId: string; data: string; tipo: 'Entrada' | 'Saída'; quantidade: number; motivo: string; comandaId: string | null; status: 'ativo' | 'cancelado' }

export type CaixaDia = Base & { data: string; estado: 'Aberto' | 'Fechado'; fechadoPor?: string }

export type Meta = Base & { ano: number; mes: number; metaFaturamento: number | null; metaLucro: number | null }

export type Config = {
  perfil: Perfil
  ano: number
  crescimentoMensal: number // Metas e Projeções (ex.: 0,05)
  agendaIntervalo: number
  /** Horário de atendimento por dia da semana (0 = domingo). */
  horarios: HorarioDia[]
  formasPagamento: FormaPagamento[]
  categoriasDespesa: string[]
  /** true quando os horários vêm do app principal (tabela availability). */
  horariosDoApp?: boolean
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
  /** O que conta como faturamento: cada venda uma vez só (pacote na venda, fiado quando o cliente paga). */
  faturado: number
  /** Parte que ficou devendo na conta do cliente. */
  fiado: number
  recebidoEm: string | null // L
  comandaId: string // M
  agendaId: string // N
  operacao: Operacao // O
  taxaHistorica: number | null // P
  barbeiroId: string
  clienteId: string
}

/** Categorias de despesa por perfil (Config da planilha usada pelos mentorados: Dono de barbearia, MEI). */
export const CATEGORIAS_POR_PERFIL: Record<Perfil, string[]> = {
  equipe: ['Aluguel', 'Energia', 'Água', 'Internet', 'Produtos / Insumos', 'Salários / Pró-labore', 'Marketing', 'Impostos', 'Manutenção', 'Equipamentos', 'Sistema / Agenda', 'Outros'],
  dono_barbeiro: ['Aluguel da cadeira / espaço', 'Produtos / Insumos', 'Equipamentos e ferramentas', 'Marketing', 'Impostos (MEI)', 'Transporte', 'Cursos e capacitação', 'Outros'],
  domicilio: ['Produtos / Insumos', 'Equipamentos e ferramentas', 'Transporte', 'Alimentação', 'Marketing', 'Impostos (MEI)', 'Cursos e capacitação', 'Outros'],
}
export const horariosPadrao = (): HorarioDia[] => [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, aberto: dia !== 0, inicio: '08:00', fim: dia === 6 ? '18:00' : '20:00' }))
export const formasPadrao = (): FormaPagamento[] => PAGAMENTOS.map((nome) => ({ nome, ativa: true }))

/** Contrato com o cadastro (organizations.account_kind, migração 20261218260000_perfis). */
export type AccountKind = 'owner_barber' | 'owner_team' | 'exclusive'
export const perfilDaConta = (k?: AccountKind | null): Perfil | null => (k === 'owner_barber' ? 'dono_barbeiro' : k === 'owner_team' ? 'equipe' : k === 'exclusive' ? 'domicilio' : null)
/** organization_members.permissions resolvido por get_my_organizations_v1 (gestor = tudo true). */
export type PermissoesBarbeiro = Partial<Record<'manage_own_appointments' | 'block_own_hours' | 'edit_own_hours' | 'view_own_commissions' | 'view_own_sales' | 'view_clients', boolean>>

/** Dados do app principal lidos pela Gestão (o app é a fonte da agenda, clientes, serviços, profissionais e horários). */
/** Item da comanda gravado no agendamento do app. */
export type ItemAgenda = { servicoId: string | null; nome: string; tipo: ItemTipo; valor: number }
export type AppLeitura = {
  profissionais: { id: string; nome: string; ativo: boolean }[]
  servicos: { id: string; nome: string; preco: number; duracao: number; ativo: boolean; excluido?: boolean }[]
  clientes: { id: string; nome: string; telefone: string; email: string; endereco: string; observacoes: string; excluido?: boolean; bairro?: string; cidade?: string }[]
  /** Regiões do Exclusive, só quando alguma tem ajuste de preço. */
  regioes?: Regiao[]
  disponibilidade: { dia: number; inicio: string; fim: string }[]
  agenda: { id: string; data: string; hora: string; duracao: number; servicoId: string | null; clienteId: string | null; profissionalId: string | null; status: string; endereco: string; encaixe?: boolean; itens?: ItemAgenda[] | null; regiao?: RegiaoAgenda }[]
}
export type Ponte = {
  ler: () => Promise<AppLeitura>
  criarCliente: (c: { nome: string; telefone: string; email: string; endereco: string; observacoes: string }) => Promise<string>
  /** Põe ou troca só o telefone do cliente no cadastro do app. */
  salvarTelefone: (clienteId: string, telefone: string) => Promise<void>
  salvarServico: (s: { appId?: string; nome: string; preco: number; duracao: number; ativo: boolean }) => Promise<string>
  agendar: (p: { profissionalId: string; clienteId: string; data: string; hora: string; servicoIds: string[]; encaixe?: boolean; regiaoId?: string }) => Promise<string[]>
  atualizarAgendamento: (id: string, p: { status?: string; data?: string; hora?: string }) => Promise<void>
  /** Leva da comanda para o agendamento o que mudou nela. Aceita horário passado, ocupado ou fora do expediente. regiaoId vazio = preço normal. */
  corrigirPelaComanda: (ids: string[], p: { clienteId?: string; profissionalId?: string; data?: string; hora?: string; regiaoId?: string }) => Promise<void>
  /** Deixa o agendamento igual à comanda. ids: as linhas do mesmo atendimento, a principal primeiro (fica com tudo). */
  sincronizarItens: (ids: string[], itens: ItemAgenda[], duracao: number) => Promise<void>
}
