// Dados fictícios. As linhas de 15 e 16/05/2030 são as mesmas do "Modelo de gestão BLS" (.xlsx),
// para conferir os totais do app com os da planilha. Nenhum nome, telefone ou valor é real.
import type { Base, Dados } from './types.ts'
import { formasPadrao, horariosPadrao } from './types.ts'

const T = '2030-05-01T12:00:00Z'
const b = (id: string): Base => ({ id, criadoEm: T, atualizadoEm: T, sync: 'sincronizado' })

export function dadosDemo(): Dados {
  return {
    config: {
      perfil: 'equipe',
      ano: 2030,
      crescimentoMensal: 0.05,
      agendaIntervalo: 30,
      horarios: horariosPadrao(),
      formasPagamento: formasPadrao(),
      categoriasDespesa: ['Aluguel', 'Energia', 'Água', 'Internet', 'Insumos', 'Produtos / Insumos', 'Salários / Pró-labore', 'Marketing', 'Impostos', 'Manutenção', 'Equipamentos', 'Sistema / Agenda', 'Outros'],
    },
    barbeiros: [
      { ...b('bar-a'), nome: 'Profissional A', comissaoGeral: 0.6, ativo: true },
      { ...b('bar-b'), nome: 'Profissional B', comissaoGeral: 0.5, ativo: true },
    ],
    catalogo: [
      { ...b('it-corte'), nome: 'Corte exemplo', tipo: 'Serviço', preco: 76, comissaoItem: null, duracaoMin: 30, ativo: true },
      { ...b('it-barba'), nome: 'Barba exemplo', tipo: 'Serviço', preco: 48, comissaoItem: null, duracaoMin: 30, ativo: true },
      { ...b('it-cb'), nome: 'Corte + barba', tipo: 'Serviço', preco: 115, comissaoItem: null, duracaoMin: 60, ativo: true },
      { ...b('it-pacote'), nome: 'Pacote exemplo', tipo: 'Serviço', preco: 96, comissaoItem: null, duracaoMin: 45, ativo: true },
      { ...b('it-prod'), nome: 'Produto exemplo', tipo: 'Produto', preco: 18, comissaoItem: 0, duracaoMin: 0, ativo: true },
      { ...b('it-gorjeta'), nome: 'Gorjeta', tipo: 'Gorjeta', preco: 12, comissaoItem: 1, duracaoMin: 0, ativo: true },
    ],
    clientes: [
      { ...b('cli-a'), nome: 'Cliente Exemplo A', telefone: '', ativo: true },
      { ...b('cli-b'), nome: 'Cliente Exemplo B', telefone: '', ativo: true },
      { ...b('cli-c'), nome: 'Cliente Exemplo C', telefone: '', ativo: true },
      { ...b('cli-d'), nome: 'Cliente Exemplo D', telefone: '(00) 00000-0000', ativo: true },
    ],
    agenda: [
      { ...b('demo-a1'), data: '2030-05-15', hora: '09:00', clienteId: 'cli-a', barbeiroId: 'bar-a', servicos: ['it-corte'], duracaoMin: 30, status: 'Feito', origem: 'demonstração' },
      { ...b('demo-a2'), data: '2030-05-15', hora: '12:00', clienteId: 'cli-b', barbeiroId: 'bar-a', servicos: ['it-barba'], duracaoMin: 30, status: 'Feito', origem: 'demonstração' },
      { ...b('demo-a3'), data: '2030-05-16', hora: '15:00', clienteId: 'cli-c', barbeiroId: 'bar-a', servicos: ['it-corte'], duracaoMin: 30, status: 'Agendado', origem: 'demonstração' },
      { ...b('demo-a4'), data: '2030-05-16', hora: '10:00', clienteId: 'cli-d', barbeiroId: 'bar-b', servicos: ['it-cb'], duracaoMin: 60, status: 'Agendado', origem: 'app do cliente' },
    ],
    comandas: [
      {
        ...b('demo-c1'), numero: 1, agendamentoId: 'demo-a1', data: '2030-05-15', hora: '09:00', clienteId: 'cli-a', barbeiroId: 'bar-a',
        itens: [
          { id: 'demo-c1-1', itemId: 'it-corte', nome: 'Corte exemplo', tipo: 'Serviço', valor: 76, taxaHistorica: null },
          { id: 'demo-c1-2', itemId: 'it-prod', nome: 'Produto exemplo', tipo: 'Produto', valor: 18, taxaHistorica: null },
          { id: 'demo-c1-3', itemId: 'it-gorjeta', nome: 'Gorjeta', tipo: 'Gorjeta', valor: 12, taxaHistorica: null },
        ],
        pagamento: 'Pix', pago: 106, recebidoEm: '2030-05-15', pacoteId: null, status: 'finalizada',
      },
      {
        ...b('demo-c2'), numero: 2, agendamentoId: 'demo-a2', data: '2030-05-15', hora: '12:00', clienteId: 'cli-b', barbeiroId: 'bar-a',
        itens: [{ id: 'demo-c2-1', itemId: 'it-barba', nome: 'Barba exemplo', tipo: 'Serviço', valor: 48, taxaHistorica: 0.6 }],
        pagamento: 'Fiado', pago: 0, recebidoEm: null, pacoteId: null, status: 'finalizada',
      },
    ],
    saldos: [
      { ...b('demo-e1'), clienteId: 'cli-b', data: '2030-05-16', tipo: 'Entrada', valor: 15, pagamento: 'Pix', motivo: 'Pagamento parcial do fiado', status: 'ativo' },
    ],
    despesas: [
      { ...b('demo-d1'), data: '2030-05-15', categoria: 'Insumos', tipo: 'Variável', descricao: 'Compra fictícia', valor: 22, pagamento: 'Pix', status: 'ativa' },
      { ...b('demo-d2'), data: '2030-05-16', categoria: 'Internet', tipo: 'Fixa', descricao: 'Tarifa fictícia', valor: 9, pagamento: 'Pix', status: 'ativa' },
    ],
    pacotes: [
      { ...b('demo-p1'), clienteId: 'cli-c', barbeiroId: 'bar-a', nome: 'Pacote exemplo', creditosCabelo: 4, creditosBarba: 0, vendidoEm: '2030-05-16', valor: 96, pagamento: 'Dinheiro', status: 'Ativo' },
    ],
    usosPacote: [],
    produtos: [{ ...b('demo-prod1'), itemId: 'it-prod', quantidadeInicial: 8 }],
    estoque: [
      { ...b('demo-m1'), itemId: 'it-prod', data: '2030-05-14', tipo: 'Entrada', quantidade: 2, motivo: 'Compra fictícia', comandaId: null, status: 'ativo' },
      { ...b('demo-m2'), itemId: 'it-prod', data: '2030-05-15', tipo: 'Saída', quantidade: 1, motivo: 'Venda na comanda', comandaId: 'demo-c1', status: 'ativo' },
    ],
    caixas: [],
    metas: [{ ...b('demo-meta-5'), ano: 2030, mes: 5, metaFaturamento: 350, metaLucro: null }],
    auditoria: [],
  }
}

/** Data usada como "hoje" na demonstração. */
export const HOJE_DEMO = '2030-05-15'

/** Barbearia vazia, para o dono preencher do zero (sem nenhum dado fictício). */
export function dadosVazios(hoje: string): Dados {
  const d = dadosDemo()
  return {
    ...d,
    config: { ...d.config, ano: Number(hoje.slice(0, 4)), perfil: 'dono_barbeiro', categoriasDespesa: ['Aluguel da cadeira / espaço', 'Produtos / Insumos', 'Equipamentos e ferramentas', 'Marketing', 'Impostos (MEI)', 'Transporte', 'Cursos e capacitação', 'Outros'] },
    barbeiros: [], catalogo: [], clientes: [], agenda: [], comandas: [], saldos: [], despesas: [], pacotes: [], usosPacote: [],
    produtos: [], estoque: [], caixas: [], metas: [], auditoria: [],
  }
}
