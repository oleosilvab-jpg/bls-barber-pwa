import { brl } from '../../lib/format.ts'

/** Pergunta antes de excluir: diz o que o cliente ainda tem em aberto. `pend` nulo: não deu para conferir na Gestão. */
export function avisoExcluir(nome: string, futuros: number, pend: { saldo: number; pacotes: number } | null): string {
  const abertos = [
    futuros && (futuros === 1 ? '1 horário marcado (continua na agenda; cancele por lá se não for mais acontecer)' : `${futuros} horários marcados (continuam na agenda; cancele por lá se não forem mais acontecer)`),
    pend && pend.saldo < 0 && `${brl(-pend.saldo)} de fiado (continua em aberto na Gestão)`,
    pend && pend.saldo > 0 && `${brl(pend.saldo)} de crédito (continua na Gestão)`,
    pend && pend.pacotes > 0 && (pend.pacotes === 1 ? '1 pacote com serviço para usar (continua na Gestão)' : `${pend.pacotes} pacotes com serviço para usar (continuam na Gestão)`),
  ].filter((x): x is string => !!x)
  return [
    `Excluir ${nome} da lista de clientes?`,
    abertos.length ? `Este cliente ainda tem:\n${abertos.map((x) => '• ' + x).join('\n')}` : null,
    pend ? null : 'Não consegui conferir agora se há fiado ou pacote em aberto.',
    'O histórico e as comandas continuam guardados. Se o cliente agendar de novo ou você cadastrar o mesmo telefone, ele volta para a lista.',
  ].filter((x) => x !== null).join('\n\n')
}
