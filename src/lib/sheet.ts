// Planilhas: baixar em CSV (abre no Excel e no Google Sheets) ou copiar e abrir uma planilha nova do Google Sheets.
export type Cell = string | number | boolean | null | undefined
export type Sheet = { name: string; head: string[]; rows: Cell[][] }

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const text = (v: Cell) => (v === true ? 'sim' : v === false ? 'não' : v == null ? '' : String(v))

/** Baixa o CSV (separado por ponto e vírgula, como o Excel em português espera). */
export function downloadSheet({ name, head, rows }: Sheet) {
  const esc = (v: Cell) => `"${text(v).replace(/"/g, '""')}"`
  const body = [head, ...rows].map((r) => r.map(esc).join(';')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + body], { type: 'text/csv;charset=utf-8' }))
  a.download = `${name}-${today()}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

/** Copia a tabela e abre uma planilha nova no Google Sheets: é só colar (Ctrl+V ou tocar e Colar) na célula A1. */
export async function openInGoogleSheets({ head, rows }: Sheet): Promise<boolean> {
  const tsv = [head, ...rows].map((r) => r.map((v) => text(v).replace(/[\t\n\r]+/g, ' ')).join('\t')).join('\n')
  const win = window.open('https://sheets.new', '_blank')
  try { await navigator.clipboard.writeText(tsv); return true } catch { if (win) win.close(); return false }
}
