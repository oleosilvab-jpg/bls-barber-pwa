// Ficha do projeto de visagismo: o que o profissional executou no cabelo e na barba, e as orientações para o cliente.
type Parte = 'cabelo' | 'barba' | 'cliente'
export type CampoProjeto = {
  k: string; rot: string; parte: Parte
  /** Opções para tocar. Sem elas o campo é de texto. */
  opcoes?: string[]
  /** Só uma opção por vez. */
  uma?: boolean
  /** Opção que não combina com as outras. */
  so?: string
  linhas?: number; dica?: string
}
export type Projeto = Record<string, string | string[]>

export const CAMPOS_PROJETO: CampoProjeto[] = [
  { k: 'corte_feito', rot: 'O que foi feito', parte: 'cabelo', opcoes: ['Corte', 'Acabamento', 'Tintura', 'Química', 'Só finalização'] },
  { k: 'corte_tipo', rot: 'Tipo de corte', parte: 'cabelo', opcoes: ['Degradê baixo', 'Degradê médio', 'Degradê alto', 'Social', 'Clássico na tesoura', 'Texturizado', 'Crop', 'Undercut', 'Militar', 'Moicano', 'Raspado', 'Outro'] },
  { k: 'corte_ferramentas', rot: 'Ferramentas', parte: 'cabelo', opcoes: ['Tesoura', 'Máquina de corte', 'Máquina de acabamento', 'Navalha', 'Tesoura de desbaste', 'Shaver'] },
  { k: 'corte_pentes', rot: 'Pentes da máquina nas laterais e na nuca', parte: 'cabelo', opcoes: ['Zero', '0,5', '1', '1,5', '2', '3', '4 ou mais'] },
  { k: 'corte_topo', rot: 'Técnica no topo', parte: 'cabelo', opcoes: ['Tesoura reta', 'Picotado', 'Desfiado na navalha', 'Desbaste', 'Tesoura sobre pente', 'Máquina'] },
  { k: 'corte_comprimento', rot: 'Comprimento do topo', parte: 'cabelo', dica: 'Ex.: 6 cm na frente e 4 cm atrás' },
  { k: 'corte_nuca', rot: 'Acabamento da nuca', parte: 'cabelo', opcoes: ['Natural', 'Reta', 'Arredondada', 'Em degradê'], uma: true },
  { k: 'corte_cor', rot: 'Tintura ou química', parte: 'cabelo', opcoes: ['Não fez', 'Cobertura de brancos', 'Tom sobre tom', 'Mechas ou luzes', 'Platinado', 'Alisamento ou relaxamento'], so: 'Não fez' },
  { k: 'corte_cor_detalhe', rot: 'Produto, cor e tempo de ação', parte: 'cabelo', dica: 'Ex.: tom 5.0, 20 minutos' },
  { k: 'corte_final', rot: 'Finalização', parte: 'cabelo', opcoes: ['Secador', 'Pomada', 'Gel', 'Pó texturizador', 'Spray', 'Nada'], so: 'Nada' },
  { k: 'corte_descricao', rot: 'Descrição da execução', parte: 'cabelo', linhas: 3, dica: 'Conte o passo a passo do corte' },
  { k: 'barba_feito', rot: 'O que foi feito', parte: 'barba', opcoes: ['Não fez a barba', 'Aparar', 'Desenho', 'Raspar', 'Hidratação', 'Tintura'], so: 'Não fez a barba' },
  { k: 'barba_tipo', rot: 'Estilo', parte: 'barba', opcoes: ['Raspada', 'Por fazer', 'Curta', 'Média', 'Cheia', 'Lenhador', 'Cavanhaque', 'Só bigode', 'Em degradê', 'Outro'] },
  { k: 'barba_ferramentas', rot: 'Ferramentas', parte: 'barba', opcoes: ['Máquina', 'Tesoura', 'Navalha', 'Shaver'] },
  { k: 'barba_pentes', rot: 'Pente da máquina', parte: 'barba', opcoes: ['Zero', '0,5', '1', '2', '3', '4', '5 ou mais'] },
  { k: 'barba_contorno', rot: 'Contorno', parte: 'barba', opcoes: ['Natural', 'Marcado na navalha', 'Bochecha baixa', 'Bochecha alta', 'Pescoço em degradê'] },
  { k: 'barba_tratamento', rot: 'Tratamento', parte: 'barba', opcoes: ['Toalha quente', 'Óleo', 'Balm', 'Pós-barba', 'Esfoliação', 'Nada'], so: 'Nada' },
  { k: 'barba_cor_detalhe', rot: 'Tintura: produto, cor e tempo de ação', parte: 'barba', dica: 'Deixe em branco se não fez' },
  { k: 'barba_descricao', rot: 'Descrição da execução', parte: 'barba', linhas: 3, dica: 'Conte o passo a passo da barba' },
  { k: 'manutencao', rot: 'Manutenção em casa', parte: 'cliente', linhas: 2 },
  { k: 'retorno', rot: 'Tempo de retorno', parte: 'cliente', opcoes: ['7 dias', '15 dias', '21 dias', '30 dias', '45 dias'], uma: true },
]
export const PARTES: [Parte, string][] = [['cabelo', 'Cabelo'], ['barba', 'Barba'], ['cliente', 'Orientações para o cliente']]

/** Os campos valem conforme o serviço escolhido no diagnóstico. */
export const camposDoServico = (servico: string | undefined, parte: Parte) =>
  (servico === 'Cabelo' && parte === 'barba') || (servico === 'Barba' && parte === 'cabelo') ? [] : CAMPOS_PROJETO.filter((c) => c.parte === parte)

/** Só o que foi preenchido e vale para o serviço, pronto para gravar. */
export const projetoDoServico = (p: Projeto, servico: string | undefined): Projeto =>
  Object.fromEntries(PARTES.flatMap(([parte]) => camposDoServico(servico, parte)).flatMap(({ k }) => {
    const v = p[k]
    return (typeof v === 'string' ? v.trim() : v?.length) ? [[k, v]] : []
  }))

export const respostasProjeto = (p: Projeto, servico: string | undefined, parte: Parte): [string, string][] =>
  camposDoServico(servico, parte).flatMap((c): [string, string][] => { const v = p[c.k], t = Array.isArray(v) ? v.join(', ') : v?.trim(); return t ? [[c.rot, t]] : [] })
