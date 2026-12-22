// Espelho da gestão no Google Sheets: layout das abas (do "Modelo de gestão BLS") e regravação por ID.
// Código puro (sem APIs do Deno), para rodar nas Edge Functions e nos testes do Node.
//
// Regras do adendo:
// - Supabase é a fonte oficial; a planilha é espelho gerencial.
// - Cada linha tem um ID único numa coluna própria; atualização sempre pelo ID, nunca por nome ou posição.
// - Edição atualiza a mesma linha; reprocessar não duplica.
// - Cancelamento tira a linha das abas de cálculo e guarda uma cópia na aba "Histórico" (o banco mantém a auditoria completa).

export type Celula = string | number | null
export type Linha = { id: string; valores: (r: number) => Celula[] }

/** Onde fica o ID em cada aba de registros (coluna logo depois das do modelo). */
export const ABAS_DADOS: Record<string, { colId: string; ultimaCol: string; primeira: number }> = {
  'Diário': { colId: 'Q', ultimaCol: 'Q', primeira: 5 },
  'Agenda': { colId: 'I', ultimaCol: 'I', primeira: 5 },
  'Clientes': { colId: 'D', ultimaCol: 'D', primeira: 5 },
  'Despesas': { colId: 'G', ultimaCol: 'G', primeira: 5 },
  'Caixa': { colId: 'I', ultimaCol: 'I', primeira: 5 },
  'Pacotes': { colId: 'M', ultimaCol: 'M', primeira: 5 },
  'Estoque': { colId: 'F', ultimaCol: 'F', primeira: 5 },
  'A receber': { colId: 'E', ultimaCol: 'E', primeira: 5 },
  'Comissões': { colId: 'E', ultimaCol: 'E', primeira: 5 },
  'Dias do mês': { colId: 'F', ultimaCol: 'F', primeira: 5 },
  'Metas e Projeções': { colId: 'F', ultimaCol: 'F', primeira: 5 },
  'Histórico': { colId: 'A', ultimaCol: 'F', primeira: 2 },
}

const MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

/** Data ISO → fórmula de data (independe da localidade da planilha). */
export const dataCel = (iso: string | null | undefined): Celula => (iso ? `=DATE(${iso.slice(0, 4)},${Number(iso.slice(5, 7))},${Number(iso.slice(8, 10))})` : '')
const n = (v: unknown) => (v == null || v === '' ? '' : Number(v))

// ---------- Fórmulas por linha (as do modelo, com o número da linha) ----------
const fDiario = {
  H: (r: number) => `=IF(F${r}="",0,ROUND(F${r}*J${r},2))`,
  I: (r: number) => `=IF(F${r}="",0,F${r}-H${r})`,
  J: (r: number) => `=IF(F${r}="",0,IF(ISNUMBER(P${r}),P${r},IF(O${r}="Entrada de saldo",0,IF(COUNTIFS(Config!$A$5:$A,D${r},Config!$C$5:$C,"<>")>0,SUMIF(Config!$A$5:$A,D${r},Config!$C$5:$C),IF(E${r}="Produto",0,IFERROR(VLOOKUP(C${r},Config!$D$5:$E,2,FALSE),0))))))`,
}
const fCaixa = (r: number) => [
  `=COUNTIFS('Diário'!$A$5:$A,A${r},'Diário'!$O$5:$O,"Atendimento")`,
  `=SUMIF('Diário'!$A$5:$A,A${r},'Diário'!$F$5:$F)`,
  `=SUMIF('Diário'!$L$5:$L,A${r},'Diário'!$K$5:$K)`,
  `=SUMIF(Despesas!$A$5:$A,A${r},Despesas!$E$5:$E)`,
  `=E${r}-F${r}`,
  `=SUMIFS('Diário'!$F$5:$F,'Diário'!$A$5:$A,A${r},'Diário'!$G$5:$G,"Fiado")`,
]

// ---------- Registros do banco (colunas do rascunho de migration) ----------
export type Ctx = { cliente: (id: string) => string; barbeiro: (id: string) => string }
export type OrderRow = { id: string; appointment_id: string | null; client_id: string; professional_id: string; attended_on: string; payment_method: string; received_on: string | null; status: string; cancel_reason?: string | null; items: { id: string; name: string; kind: string; amount: number; commission_rate: number | null }[] }
export type BalanceRow = { id: string; client_id: string; moved_on: string; kind: string; amount: number; payment_method: string | null; status: string }
export type PackageRow = { id: string; client_id: string; professional_id: string; name: string; hair_credits: number; beard_credits: number; sold_on: string; amount: number; payment_method: string; commission_rate: number | null; status: string; used_hair: number; used_beard: number }
export type ExpenseRow = { id: string; spent_on: string; category: string; kind: string; description: string; amount: number; payment_method: string; status: string }

/** Diário (A–Q) de uma comanda: uma linha por item. O 1º serviço é o "Atendimento" (conta no ticket). */
export function linhasComanda(o: OrderRow, c: Ctx): Linha[] {
  if (o.status !== 'finalizada') return []
  const primeiro = o.items.find((i) => i.kind === 'Serviço')?.id
  const fiado = ['Fiado', 'Pacote', 'Parceria', 'Presente'].includes(o.payment_method) // não são entrada de dinheiro
  return o.items.map((it) => ({
    id: it.id,
    valores: (r) => [dataCel(o.attended_on), c.cliente(o.client_id), c.barbeiro(o.professional_id), it.name, it.kind, Number(it.amount), o.payment_method,
      fDiario.H(r), fDiario.I(r), fDiario.J(r), fiado ? 0 : Number(it.amount), fiado ? '' : dataCel(o.received_on), o.id, o.appointment_id ?? '',
      it.id === primeiro ? 'Atendimento' : 'Item adicional', n(it.commission_rate), it.id],
  }))
}

/** Diário: entrada de saldo (modelo, linha 10). */
export function linhaEntradaSaldo(m: BalanceRow, c: Ctx): Linha[] {
  if (m.status !== 'ativo' || m.kind !== 'Entrada') return []
  return [{ id: m.id, valores: (r) => [dataCel(m.moved_on), c.cliente(m.client_id), '', 'Entrada de saldo', 'Produto', Number(m.amount), m.payment_method ?? '', fDiario.H(r), fDiario.I(r), fDiario.J(r), Number(m.amount), dataCel(m.moved_on), m.id, '', 'Entrada de saldo', '', m.id] }]
}

/** Diário: venda de pacote (modelo, linha 9) + linha da aba Pacotes. */
export function linhasPacote(p: PackageRow, c: Ctx): { diario: Linha[]; pacotes: Linha[] } {
  const fiado = p.payment_method === 'Fiado'
  const diario: Linha[] = p.status === 'Cancelado' ? [] : [{ id: p.id, valores: (r) => [dataCel(p.sold_on), c.cliente(p.client_id), c.barbeiro(p.professional_id), p.name, 'Serviço', Number(p.amount), p.payment_method, fDiario.H(r), fDiario.I(r), fDiario.J(r), fiado ? 0 : Number(p.amount), fiado ? '' : dataCel(p.sold_on), p.id, '', 'Venda de pacote', n(p.commission_rate), p.id] }]
  const pacotes: Linha[] = [{ id: p.id, valores: (r) => [c.cliente(p.client_id), p.name, p.hair_credits, p.beard_credits, p.used_hair, p.used_beard, `=MAX(0,C${r}-E${r})`, `=MAX(0,D${r}-F${r})`, dataCel(p.sold_on), Number(p.amount), p.payment_method, p.status, p.id] }]
  return { diario, pacotes }
}

export function linhaDespesa(x: ExpenseRow): Linha[] {
  if (x.status !== 'ativa') return []
  return [{ id: x.id, valores: () => [dataCel(x.spent_on), x.category, x.kind, x.description, Number(x.amount), x.payment_method, x.id] }]
}

export function linhaCaixa(day: string, state: string): Linha {
  return { id: day, valores: (r) => [dataCel(day), state, ...fCaixa(r), day] }
}

export function linhaAgenda(a: { id: string; date: string; time: string; client: string; services: string; duration: number; status: string; origin: string; created_at: string }): Linha {
  return { id: a.id, valores: () => [dataCel(a.date), a.time, a.client, a.services, a.duration, a.status, a.origin, a.created_at.slice(0, 16).replace('T', ' '), a.id] }
}

export function linhaCliente(cl: { id: string; name: string; phone: string | null }): Linha {
  return { id: cl.id, valores: (r) => [cl.name, cl.phone ?? '', `=SUMIFS('Diário'!$K$5:$K,'Diário'!$B$5:$B,A${r},'Diário'!$O$5:$O,"Entrada de saldo")-SUMIFS('Diário'!$F$5:$F,'Diário'!$B$5:$B,A${r},'Diário'!$G$5:$G,"Fiado")`, cl.id] }
}

export function linhaAReceber(cl: { id: string; name: string }): Linha {
  return { id: cl.id, valores: (r) => [cl.name, `=SUMIFS('Diário'!$F$5:$F,'Diário'!$B$5:$B,A${r},'Diário'!$G$5:$G,"Fiado")`, `=SUMIFS('Diário'!$K$5:$K,'Diário'!$B$5:$B,A${r},'Diário'!$O$5:$O,"Entrada de saldo")`, `=MAX(0,B${r}-C${r})`, cl.id] }
}

export function linhaEstoque(p: { item_id: string; name: string; initial: number; entradas: number; saidas: number }): Linha {
  return { id: p.item_id, valores: (r) => [p.name, p.initial, p.entradas, p.saidas, `=B${r}+C${r}-D${r}`, p.item_id] }
}

/** Comissões: uma linha por barbeiro e mês do ano de referência (início e fim exclusivo, como no modelo). */
export function linhasComissoes(barbeiros: { id: string; name: string }[], ano: number): Linha[] {
  return barbeiros.flatMap((b) => MES.map((_, i) => ({
    id: `${b.id}:${ano}-${String(i + 1).padStart(2, '0')}`,
    valores: (r: number) => [b.name, dataCel(`${ano}-${String(i + 1).padStart(2, '0')}-01`), i === 11 ? dataCel(`${ano + 1}-01-01`) : dataCel(`${ano}-${String(i + 2).padStart(2, '0')}-01`),
      `=SUMIFS('Diário'!$H$5:$H,'Diário'!$C$5:$C,A${r},'Diário'!$A$5:$A,">="&B${r},'Diário'!$A$5:$A,"<"&C${r})`, `${b.id}:${ano}-${String(i + 1).padStart(2, '0')}`],
  })))
}

/** Dias do mês: as mesmas contas da aba Caixa, calculadas pela data (sem depender da posição da linha no Caixa). */
export function linhasDiasDoAno(ano: number): Linha[] {
  const out: Linha[] = []
  for (let d = new Date(Date.UTC(ano, 0, 1)); d.getUTCFullYear() === ano; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10)
    out.push({ id: iso, valores: (r) => [dataCel(iso), fCaixa(r)[0], fCaixa(r)[1], `=IF(B${r}=0,0,C${r}/B${r})`, fCaixa(r)[2], iso] })
  }
  return out
}

/** Metas e Projeções: 12 meses; Realizado vem do Resumo; crescimento fica em B18. */
export function linhasMetas(metas: Record<number, number | null>): Linha[] {
  return MESES.map((m, i) => ({ id: `mes-${i + 1}`, valores: (r) => [m, metas[i + 1] ?? '', `=Resumo!C${5 + i}`, `=IF(B${r}="","",MAX(0,B${r}-C${r}))`, `=C${r}*(1+$B$18)`, `mes-${i + 1}`] }))
}

// ---------- Regravação por ID ----------
export interface PlanilhaApi {
  /** Lê a coluna de IDs da aba (a partir da linha `primeira`). */
  lerIds(aba: string, col: string, primeira: number): Promise<string[]>
  /** Grava valores nas linhas indicadas (USER_ENTERED). */
  gravar(aba: string, linhas: { r: number; valores: Celula[] }[]): Promise<void>
  /** Lê os valores de uma linha (para guardar no Histórico). */
  lerLinha(aba: string, r: number, ultimaCol: string): Promise<Celula[]>
  /** Apaga linhas inteiras (do fim para o começo). */
  apagarLinhas(aba: string, rs: number[]): Promise<void>
}

/**
 * Deixa na aba exatamente as linhas `linhas` do grupo `grupo` (ex.: comanda X):
 * atualiza pelo ID, acrescenta as novas no fim e tira as que saíram do grupo, copiando-as para o Histórico.
 * O grupo é dado por uma coluna (`colGrupo`, ex.: M = ID da comanda no Diário) e seu valor (`grupo`).
 */
export async function sincronizarGrupo(api: PlanilhaApi, aba: string, linhas: Linha[], opts: { colGrupo?: string; grupo?: string; motivo?: string } = {}) {
  const cfg = ABAS_DADOS[aba]
  const ids = await api.lerIds(aba, cfg.colId, cfg.primeira)
  const grupos = opts.colGrupo ? await api.lerIds(aba, opts.colGrupo, cfg.primeira) : []
  const pos = new Map<string, number>()
  ids.forEach((id, i) => { if (id && !pos.has(id)) pos.set(id, cfg.primeira + i) })
  let proxima = cfg.primeira + ids.length
  // linhas vazias no fim não contam
  while (proxima > cfg.primeira && !ids[proxima - cfg.primeira - 1]) proxima--
  const gravar: { r: number; valores: Celula[] }[] = []
  for (const l of linhas) {
    const r = pos.get(l.id) ?? proxima++
    gravar.push({ r, valores: l.valores(r) })
  }
  if (gravar.length) await api.gravar(aba, gravar)
  const manter = new Set(linhas.map((l) => l.id))
  const sair = opts.colGrupo ? [...pos.entries()].filter(([id, r]) => !manter.has(id) && grupos[r - cfg.primeira] === opts.grupo).map(([, r]) => r) : []
  if (sair.length) {
    const hist = await api.lerIds('Histórico', 'A', ABAS_DADOS['Histórico'].primeira)
    let rh = ABAS_DADOS['Histórico'].primeira + hist.filter(Boolean).length
    const copias: { r: number; valores: Celula[] }[] = []
    for (const r of sair) {
      const v = await api.lerLinha(aba, r, cfg.ultimaCol)
      const id = String(v[columnIndex(cfg.colId)] ?? '')
      copias.push({ r: rh++, valores: [id, aba, new Date().toISOString().slice(0, 16).replace('T', ' '), opts.motivo ?? 'Cancelado', JSON.stringify(v), ''] })
    }
    await api.gravar('Histórico', copias)
    await api.apagarLinhas(aba, sair)
  }
  return { gravadas: gravar.length, removidas: sair.length }
}

export const columnIndex = (col: string) => [...col].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1
export const columnLetter = (i: number) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }

/** Cabeçalhos extras (colunas de ID) acrescentados ao modelo, linha 4. */
export const CABECALHOS_EXTRAS: Record<string, Record<string, string>> = {
  'Diário': { Q: 'ID da linha' }, 'Agenda': {}, 'Clientes': { D: 'ID' }, 'Despesas': { G: 'ID' }, 'Caixa': { I: 'ID' },
  'Pacotes': {}, 'Estoque': { F: 'ID' }, 'A receber': { E: 'ID' }, 'Comissões': { E: 'ID' }, 'Dias do mês': { F: 'ID' }, 'Metas e Projeções': { F: 'ID' },
}
