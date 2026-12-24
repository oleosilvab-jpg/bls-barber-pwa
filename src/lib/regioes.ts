/** Região de atendimento do Exclusive, com o ajuste de preço (negativo = desconto). Sem tipo = sem ajuste. */
export type TipoAjuste = 'fixed' | 'percent'
export type Regiao = { id: string; city: string; region: string | null; adjustment_type: TipoAjuste | null; adjustment_value: number }
/** Cópia do ajuste gravada no agendamento (coluna appointments.area_adjustment). */
export type AjusteGravado = { outside?: boolean; area_id?: string; name?: string; type?: TipoAjuste; value?: number; amount?: number; price?: number; service_id?: string }

export const REGIAO_COLS = 'id, city, region, adjustment_type, adjustment_value'
const real = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const cent = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export const nomeRegiao = (r: Pick<Regiao, 'city' | 'region'>) => [r.region, r.city].filter(Boolean).join(', ')
/** "+ R$ 20,00", "− 10%" ou "sem ajuste". */
export function rotuloAjuste(tipo: TipoAjuste | null | undefined, valor: number) {
  if (!tipo || !valor) return 'sem ajuste'
  const v = Math.abs(valor)
  return `${valor < 0 ? '−' : '+'} ${tipo === 'fixed' ? real(v) : `${v.toLocaleString('pt-BR')}%`}`
}
/** Quanto o ajuste muda um preço. O desconto nunca passa do próprio preço (igual ao banco). */
export function valorAjuste(tipo: TipoAjuste | null | undefined, valor: number, preco: number) {
  return Math.max(-preco, tipo === 'fixed' ? valor : tipo === 'percent' ? cent((preco * valor) / 100) : 0)
}
/** Preço de cada serviço do atendimento com o ajuste: % em todos; em R$ conta uma vez só. */
export function precosComAjuste(r: Pick<Regiao, 'adjustment_type' | 'adjustment_value'> | undefined, precos: number[]) {
  let falta = Number(r?.adjustment_value ?? 0)
  return precos.map((p) => {
    const a = valorAjuste(r?.adjustment_type, falta, p)
    if (r?.adjustment_type === 'fixed') falta = cent(falta - a)
    return cent(p + a)
  })
}

/** Cidade ou bairro sem acento, maiúscula nem sigla do estado (igual a private.norm_place). */
export const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\s*[/,(-]\s*[a-z]{2}\)?$/, '').replace(/[^a-z0-9]+/g, ' ').trim()
/** Região do cliente: primeiro o bairro cadastrado, depois a cidade inteira (mesma regra do banco). */
export function acharRegiao(regioes: Regiao[], bairro: string | null | undefined, cidade: string | null | undefined) {
  const daCidade = regioes.filter((r) => norm(r.city) === norm(cidade))
  return daCidade.find((r) => r.region && norm(r.region) === norm(bairro)) ?? daCidade.find((r) => !r.region)
}
/** A conta cobra por região: alguma delas tem ajuste. */
export const cobraPorRegiao = (regioes: Regiao[]) => regioes.some((r) => r.adjustment_type)

/** Frase para o profissional, a partir do que ficou gravado no agendamento. Nulo: nada a avisar. */
export function avisoRegiao(a: AjusteGravado | null | undefined): string | null {
  if (!a) return null
  if (a.outside) return 'Cliente fora das cidades que você cadastrou: está com o preço normal.'
  return `Cidade ${a.name}: ${rotuloAjuste(a.type, Number(a.value))} já no valor.`
}
