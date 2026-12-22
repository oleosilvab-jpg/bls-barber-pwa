/** Contas da agenda do dia: posição de cada campo na linha do tempo. Tudo em minutos a partir de 00:00. */

/** Altura mínima de um campo, em minutos: serviço muito curto continua legível e clicável. */
export const MIN_VISIVEL = 10

export type Faixa = { col: number; cols: number; grupo: number }

/** Divide em colunas o que acontece ao mesmo tempo (ex.: encaixe dentro de outro atendimento), na ordem recebida. */
export function colunas(itens: { start: number; end: number }[]): Faixa[] {
  const ordem = itens.map((x, i) => ({ i, start: x.start, end: Math.max(x.end, x.start + MIN_VISIVEL) })).sort((a, b) => a.start - b.start || a.i - b.i)
  const out: Faixa[] = itens.map(() => ({ col: 0, cols: 1, grupo: 0 }))
  let grupo: number[] = [], fins: number[] = [], fim = -Infinity, n = 0
  const fechar = () => { for (const i of grupo) out[i].cols = fins.length }
  for (const x of ordem) {
    if (x.start >= fim) { fechar(); grupo = []; fins = []; n++ }
    let col = fins.findIndex((f) => f <= x.start)
    if (col < 0) col = fins.length
    fins[col] = x.end
    fim = Math.max(fim, x.end)
    out[x.i] = { col, cols: 1, grupo: n }
    grupo.push(x.i)
  }
  fechar()
  return out
}

/** Parte do bloqueio que cai neste dia (o bloqueio pode começar antes ou terminar depois). */
export function trechoNoDia(b: { starts_at: string; ends_at: string }, inicioDoDia: number): { start: number; end: number; inteiro: boolean } {
  const min = (ts: string) => Math.min(1440, Math.max(0, (new Date(ts).getTime() - inicioDoDia) / 60000))
  const start = Math.floor(min(b.starts_at)), bruto = min(b.ends_at)
  // O "dia inteiro" é gravado até 23:59:59.
  const end = bruto > 1439 ? 1440 : Math.ceil(bruto)
  return { start, end, inteiro: start === 0 && end === 1440 }
}
