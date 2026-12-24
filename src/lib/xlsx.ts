// Leitura de planilhas no próprio aparelho: Excel (.xlsx) e CSV/TXT (vírgula, ponto e vírgula ou tabulação).
// Só lê os valores das células; fórmulas chegam com o último resultado salvo pelo Excel.
import { unzipSync, strFromU8 } from 'fflate'

export type Table = { name: string; rows: string[][] }

/** Lê o arquivo e devolve uma tabela por aba (CSV vira uma aba só). */
export async function readSpreadsheet(file: File): Promise<Table[]> {
  const lower = file.name.toLowerCase()
  const buf = new Uint8Array(await file.arrayBuffer())
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b
  if (lower.endsWith('.xls') && !isZip) throw new Error('Arquivo .xls antigo: abra no Excel e salve como .xlsx ou CSV.')
  if (isZip) return readXlsx(buf)
  return [{ name: file.name.replace(/\.[^.]+$/, ''), rows: parseCsv(decodeText(buf)) }]
}

function decodeText(buf: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8').decode(buf)
  // Exportações antigas costumam vir em Windows-1252 (acentos viram �).
  return utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(buf) : utf8
}

/** CSV com detecção do separador e aspas ("a;b" e "" dentro de aspas). */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '')
  const first = text.split(/\r?\n/, 1)[0] ?? ''
  const count = (c: string) => first.split(c).length - 1
  const sep = [';', '\t', ','].reduce((a, b) => (count(b) > count(a) ? b : a), ';')
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, '')
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function readXlsx(buf: Uint8Array): Table[] {
  let files: Record<string, Uint8Array>
  try { files = unzipSync(buf) } catch { throw new Error('Não foi possível abrir o arquivo. Salve como .xlsx ou CSV e tente de novo.') }
  const xml = (path: string) => (files[path] ? new DOMParser().parseFromString(strFromU8(files[path]), 'application/xml') : null)
  const wb = xml('xl/workbook.xml')
  if (!wb) throw new Error('Este arquivo não é uma planilha do Excel (.xlsx).')
  const rels = xml('xl/_rels/workbook.xml.rels')
  const target: Record<string, string> = {}
  for (const r of Array.from(rels?.getElementsByTagName('Relationship') ?? [])) {
    const t = r.getAttribute('Target') ?? ''
    target[r.getAttribute('Id') ?? ''] = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '')
  }
  const shared: string[] = []
  const ss = xml('xl/sharedStrings.xml')
  for (const si of Array.from(ss?.getElementsByTagName('si') ?? [])) {
    shared.push(Array.from(si.getElementsByTagName('t')).filter((t) => t.parentElement?.tagName !== 'rPh').map((t) => t.textContent ?? '').join(''))
  }
  // Células com formato de data guardam um número de série; convertemos para AAAA-MM-DD.
  const dateStyles = new Set<number>()
  const st = xml('xl/styles.xml')
  if (st) {
    const custom: Record<string, string> = {}
    for (const f of Array.from(st.getElementsByTagName('numFmt'))) custom[f.getAttribute('numFmtId') ?? ''] = f.getAttribute('formatCode') ?? ''
    const xfs = st.getElementsByTagName('cellXfs')[0]
    Array.from(xfs?.getElementsByTagName('xf') ?? []).forEach((xf, i) => {
      const id = Number(xf.getAttribute('numFmtId') ?? 0)
      const code = custom[String(id)] ?? ''
      if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /(^|[^"\\])[dyh]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, ''))) dateStyles.add(i)
    })
  }
  const tables: Table[] = []
  for (const s of Array.from(wb.getElementsByTagName('sheet'))) {
    const rid = s.getAttribute('r:id') ?? s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? ''
    const doc = xml(target[rid] ?? '')
    if (!doc) continue
    const rows: string[][] = []
    for (const r of Array.from(doc.getElementsByTagName('row'))) {
      const out: string[] = []
      let next = 0
      for (const c of Array.from(r.getElementsByTagName('c'))) {
        const ref = c.getAttribute('r')
        const idx = ref ? colIndex(ref) : next
        next = idx + 1
        const t = c.getAttribute('t')
        const v = c.getElementsByTagName('v')[0]?.textContent ?? ''
        let val: string
        if (t === 's') val = shared[Number(v)] ?? ''
        else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map((x) => x.textContent ?? '').join('')
        else if (t === 'b') val = v === '1' ? 'sim' : 'não'
        else if (t === 'str' || t === 'e') val = v
        else if (v !== '' && dateStyles.has(Number(c.getAttribute('s') ?? -1))) val = serialToText(Number(v))
        else val = v
        out[idx] = val
      }
      rows.push(Array.from(out, (x) => x ?? ''))
    }
    tables.push({ name: s.getAttribute('name') ?? 'Planilha', rows: rows.filter((r) => r.some((c) => c.trim() !== '')) })
  }
  return tables
}

/** Número de série do Excel (dias desde 30/12/1899) para AAAA-MM-DD. */
export function serialToIso(n: number): string {
  if (!isFinite(n)) return ''
  const d = new Date(Math.round((Math.floor(n) - 25569) * 86400000))
  return d.toISOString().slice(0, 10)
}

/** Célula com formato de data/hora: "AAAA-MM-DD", "AAAA-MM-DD HH:MM" ou só "HH:MM" (hora sem data). */
export function serialToText(n: number): string {
  if (!isFinite(n)) return ''
  const mins = Math.round((n - Math.floor(n)) * 1440) % 1440
  const hhmm = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
  if (n < 1) return hhmm
  return mins ? `${serialToIso(n)} ${hhmm}` : serialToIso(n)
}
