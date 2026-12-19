// Regras da importação de dados de outros sistemas: reconhece as colunas pelo nome (planilha modelo da BLS
// ou exportação do sistema antigo), converte datas, valores e durações e monta as linhas para o banco.
import { serialToIso } from './xlsx.ts'

export type Kind = 'clients' | 'services' | 'sales'
export type Field = { key: string; label: string; required?: boolean; names: string[] }

export const KIND_LABEL: Record<Kind, string> = { clients: 'Clientes', services: 'Serviços', sales: 'Histórico de faturamento' }

export const FIELDS: Record<Kind, Field[]> = {
  clients: [
    { key: 'name', label: 'Nome', required: true, names: ['nome', 'cliente', 'nome do cliente', 'nome completo', 'name', 'customer', 'razao social'] },
    { key: 'phone', label: 'Telefone', names: ['telefone', 'celular', 'whatsapp', 'whats', 'fone', 'tel', 'phone', 'contato', 'telefone celular', 'telefone 1', 'mobile'] },
    { key: 'email', label: 'E-mail', names: ['email', 'e-mail', 'mail', 'correio eletronico'] },
    { key: 'address', label: 'Endereço', names: ['endereco', 'rua', 'logradouro', 'address'] },
    { key: 'number', label: 'Número', names: ['numero', 'nº', 'n°', 'num'] },
    { key: 'neighborhood', label: 'Bairro', names: ['bairro', 'neighborhood'] },
    { key: 'city', label: 'Cidade', names: ['cidade', 'municipio', 'city'] },
    { key: 'birthday', label: 'Aniversário', names: ['aniversario', 'data de nascimento', 'nascimento', 'birthday', 'data nascimento'] },
    { key: 'notes', label: 'Observações', names: ['observacoes', 'observacao', 'obs', 'anotacoes', 'notas', 'notes', 'comentarios'] },
  ],
  services: [
    { key: 'name', label: 'Serviço', required: true, names: ['servico', 'nome do servico', 'nome', 'descricao', 'procedimento', 'service'] },
    { key: 'price', label: 'Preço', required: true, names: ['preco', 'valor', 'preco (r$)', 'valor (r$)', 'price', 'preco de venda'] },
    { key: 'duration', label: 'Duração (min)', names: ['duracao', 'duracao (min)', 'tempo', 'minutos', 'tempo (min)', 'duration'] },
  ],
  sales: [
    { key: 'date', label: 'Data', required: true, names: ['data', 'data do atendimento', 'data da venda', 'data/hora', 'dia', 'date', 'data do pagamento', 'data de atendimento'] },
    { key: 'client', label: 'Cliente', names: ['cliente', 'nome do cliente', 'nome', 'customer'] },
    { key: 'phone', label: 'Telefone do cliente', names: ['telefone do cliente', 'telefone', 'celular', 'whatsapp', 'fone'] },
    { key: 'service', label: 'Serviço', names: ['servico', 'servicos', 'item', 'itens', 'produto/servico', 'descricao', 'procedimento'] },
    { key: 'professional', label: 'Profissional', names: ['profissional', 'barbeiro', 'colaborador', 'funcionario', 'atendente', 'professional'] },
    { key: 'amount', label: 'Valor', required: true, names: ['valor', 'total', 'valor total', 'valor pago', 'valor (r$)', 'preco', 'amount', 'valor liquido'] },
    { key: 'payment', label: 'Forma de pagamento', names: ['forma de pagamento', 'pagamento', 'meio de pagamento', 'forma pagamento', 'payment'] },
    { key: 'notes', label: 'Observações', names: ['observacoes', 'observacao', 'obs', 'notas'] },
  ],
}

export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[*:.]/g, '').replace(/\s+/g, ' ').trim()

/** Coluna de cada campo (índice no cabeçalho, ou -1). Primeiro nomes exatos, depois nomes que contêm o termo. */
export function autoMap(kind: Kind, head: string[]): Record<string, number> {
  const h = head.map(norm)
  const map: Record<string, number> = {}
  const used = new Set<number>()
  for (const pass of ['exact', 'contains'] as const) {
    for (const f of FIELDS[kind]) {
      if (map[f.key] != null && map[f.key] >= 0) continue
      const i = h.findIndex((x, j) => !used.has(j) && x !== '' && f.names.some((n) => (pass === 'exact' ? x === n : n.length > 3 && x.includes(n))))
      map[f.key] = i
      if (i >= 0) used.add(i)
    }
  }
  return map
}

/** Que tipo de dado a aba parece ter, pelo nome da aba e pelas colunas. */
export function guessKind(sheetName: string, head: string[]): Kind {
  const n = norm(sheetName)
  if (/client/.test(n)) return 'clients'
  if (/servic|precos|tabela/.test(n)) return 'services'
  if (/histor|fatur|venda|atendim|caixa|financ|comanda/.test(n)) return 'sales'
  const h = head.map(norm)
  const has = (...k: string[]) => h.some((x) => k.some((y) => x.includes(y)))
  if (has('data') && has('valor', 'total')) return 'sales'
  if (has('preco', 'duracao') && !has('telefone', 'celular')) return 'services'
  return 'clients'
}

/** Linha do cabeçalho: a primeira, nas primeiras 10, que tenha pelo menos um nome de coluna conhecido. */
export function findHeader(rows: string[][]): number {
  const all = new Set(Object.values(FIELDS).flat().flatMap((f) => f.names))
  for (let i = 0; i < Math.min(rows.length, 10); i++) if (rows[i].some((c) => all.has(norm(c)))) return i
  return 0
}

/** "R$ 1.234,56", "1234.56", "45" → número. */
export function parseMoney(v: string): number | null {
  let s = v.replace(/[R$\s\u00a0]/g, '').trim()
  if (!s) return null
  const neg = /^-|^\(.*\)$/.test(s)
  s = s.replace(/[()-]/g, '')
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else if (s.includes(',')) s = s.replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  const n = Number(s)
  return isFinite(n) ? (neg ? -n : n) : null
}

/** "40", "40 min", "1h30", "01:30", "1:00:00" → minutos. */
export function parseDuration(v: string): number | null {
  const s = v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  if (!s) return null
  let m = s.match(/^(\d+):(\d{2})(?::\d{2})?$/)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  m = s.match(/^(\d+)\s*h(?:oras?)?\s*(\d+)?\s*(?:m|min|minutos)?$/)
  if (m) return Number(m[1]) * 60 + Number(m[2] ?? 0)
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:m|min|mins|minutos)?$/)
  if (m) { const n = Number(m[1].replace(',', '.')); return n > 0 && n < 1 ? Math.round(n * 1440) : Math.round(n) } // fração de dia do Excel
  return null
}

/** "03/11/2026", "3/11/26", "2026-11-03", "03/11/2026 14:30", número de série do Excel → AAAA-MM-DD. */
export function parseDate(v: string): string | null {
  const s = v.trim()
  if (!s) return null
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  let y: number, mo: number, d: number
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3] }
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900 }
  else if (/^\d{4,5}(\.\d+)?$/.test(s)) return serialToIso(Number(s))
  else return null
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return dt.toISOString().slice(0, 10)
}

export type Prepared = { line: number; data: Record<string, string>; error?: string }

/** Monta as linhas para o banco. A linha da planilha (contando o cabeçalho) acompanha cada registro. */
export function prepareRows(kind: Kind, rows: string[][], headerIndex: number, map: Record<string, number>): Prepared[] {
  const out: Prepared[] = []
  const seen = new Map<string, number>()
  rows.slice(headerIndex + 1).forEach((r, i) => {
    const line = headerIndex + i + 2
    const get = (k: string) => (map[k] != null && map[k] >= 0 ? (r[map[k]] ?? '').trim() : '')
    if (!r.some((c) => c.trim() !== '')) return
    const data: Record<string, string> = {}
    let error: string | undefined
    if (kind === 'clients') {
      for (const k of ['name', 'phone', 'email', 'address', 'number', 'neighborhood', 'city']) data[k] = get(k)
      const bday = get('birthday')
      const bdayTxt = bday ? (parseDate(bday)?.split('-').reverse().join('/') ?? bday) : ''
      data.notes = [get('notes'), bdayTxt && `Aniversário: ${bdayTxt}`].filter(Boolean).join(' · ')
      if (data.name.length < 2) error = 'Sem nome do cliente'
    } else if (kind === 'services') {
      data.name = get('name')
      const price = parseMoney(get('price'))
      const dur = get('duration') ? parseDuration(get('duration')) : 30
      data.price = price == null ? '' : String(price)
      data.duration = dur == null ? '' : String(dur)
      if (!data.name) error = 'Sem nome do serviço'
      else if (price == null) error = 'Preço inválido'
      else if (dur == null || dur < 5 || dur > 600) error = 'Duração inválida'
    } else {
      const date = parseDate(get('date'))
      const amount = parseMoney(get('amount'))
      data.date = date ?? ''
      data.amount = amount == null ? '' : String(amount)
      for (const k of ['client', 'phone', 'service', 'professional', 'payment', 'notes']) data[k] = get(k)
      if (!date) error = 'Data inválida'
      else if (amount == null) error = 'Valor inválido'
      // Lançamentos idênticos na mesma planilha são atendimentos diferentes; reimportar o arquivo não duplica.
      const key = [data.date, data.client, data.service, data.professional, data.amount, data.payment, data.notes].join('|').toLowerCase()
      const n = seen.get(key) ?? 0
      seen.set(key, n + 1)
      if (n) data.dup = String(n)
    }
    out.push({ line, data, error })
  })
  return out
}
