import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { downloadSheet } from '../../lib/sheet'
import { readSpreadsheet } from '../../lib/xlsx'
import { findHeader, norm } from '../../lib/importer'
import type { MyOrg } from '../../lib/myOrgs'

// Levar a lista de clientes para outro app BLS (Barber PRO, Barber Exclusive, Salon PRO) pelo arquivo:
// o dono exporta aqui e importa no outro app. Nada é copiado de banco para banco; tudo fica registrado.

type Product = 'barber_pro' | 'barber_exclusive' | 'salon_pro'
const PRODUCT: Record<Product, string> = { barber_pro: 'BLS Barber PRO', barber_exclusive: 'BLS Barber Exclusive', salon_pro: 'BLS Salon PRO' }
const COLUMNS: [key: string, label: string][] = [
  ['nome', 'Nome'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['endereco', 'Endereço'], ['numero', 'Número'],
  ['bairro', 'Bairro'], ['cidade', 'Cidade'], ['observacoes', 'Observações'],
]
const MAX_ROWS = 5000

type ExportResult = { export_id: string; product: Product; content_sha256: string; rows: Record<string, string | null>[] }
type ImportResult = { import_id: string; lines: number; inserted: number; duplicates_existing: number; duplicates_in_file: number; invalid: { linha: number; motivo: string }[] }
type LogRow = { id: string; kind: 'export' | 'import' | 'undo'; product: Product; row_count: number; created_at: string; details: Record<string, unknown> }
type Parsed = { fileName: string; source: Product | null; rows: Record<string, string>[]; missing: string[] }

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`
const when = (d: string) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

/** Lê o arquivo exportado por um app BLS (CSV ou Excel salvo por cima) e devolve as linhas pelas colunas conhecidas. */
async function parseFile(f: File): Promise<Parsed> {
  const table = (await readSpreadsheet(f)).find((t) => t.rows.length > 1)
  if (!table) throw new Error('Não encontramos clientes no arquivo. Confira se ele tem a linha de títulos e os clientes abaixo.')
  const header = findHeader(table.rows)
  const head = (table.rows[header] ?? []).map((h) => norm(h).replace(/[^a-z]/g, ''))
  const index: Record<string, number> = {}
  for (const [key, label] of COLUMNS) {
    const i = head.findIndex((h) => h === key || h === norm(label).replace(/[^a-z]/g, ''))
    if (i >= 0) index[key] = i
  }
  const missing = ['nome', 'telefone'].filter((k) => index[k] === undefined).map((k) => COLUMNS.find((c) => c[0] === k)![1])
  const rows = table.rows.slice(header + 1)
    .filter((r) => r.some((c) => c.trim() !== ''))
    .map((r) => Object.fromEntries(Object.entries(index).map(([k, i]) => [k, (r[i] ?? '').trim()])))
  const m = f.name.match(/clientes-(barber_pro|barber_exclusive|salon_pro)-/)
  return { fileName: f.name, source: (m?.[1] as Product | undefined) ?? null, rows, missing }
}

export default function Portability({ org, myOrg }: { org: string; myOrg: MyOrg | null }) {
  const owner = myOrg?.role === 'owner'
  const [log, setLog] = useState<LogRow[]>([])
  const [tick, setTick] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [exported, setExported] = useState<{ count: number; product: Product } | null>(null)
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [authorized, setAuthorized] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)

  useEffect(() => {
    if (!owner) return
    let alive = true
    supabase.rpc('list_client_portability_v1', { p_organization_id: org }).then(({ data }) => { if (alive) setLog((data ?? []) as LogRow[]) })
    return () => { alive = false }
  }, [org, owner, tick])

  async function doExport() {
    setBusy('export'); setError(null); setExported(null)
    const { data, error } = await supabase.rpc('export_clients_v1', { p_organization_id: org })
    setBusy(null)
    if (error) { setError(errorMessage(error)); return }
    const d = data as ExportResult
    downloadSheet({ name: `clientes-${d.product}`, head: COLUMNS.map((c) => c[1]), rows: d.rows.map((r) => COLUMNS.map(([k]) => r[k] ?? '')) })
    setExported({ count: d.rows.length, product: d.product })
    setTick((n) => n + 1)
  }

  async function pick(f: File | null) {
    setParsed(null); setResult(null); setError(null); setAuthorized(false)
    if (!f) return
    if (f.size > 10 * 1024 * 1024) { setError('Arquivo muito grande (máximo 10 MB).'); return }
    try {
      const p = await parseFile(f)
      if (p.missing.length) { setError(`O arquivo não tem a coluna de ${p.missing.join(' e ')}. Use o arquivo exportado pelo outro app BLS, sem mudar os títulos.`); return }
      if (!p.rows.length) { setError('O arquivo não tem clientes.'); return }
      if (p.rows.length > MAX_ROWS) { setError(`O arquivo tem ${p.rows.length.toLocaleString('pt-BR')} clientes. Importe até ${MAX_ROWS.toLocaleString('pt-BR')} por vez: divida o arquivo em partes.`); return }
      setParsed(p)
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') }
  }

  async function doImport() {
    if (!parsed || !authorized) return
    setBusy('import'); setError(null)
    const { data, error } = await supabase.rpc('import_clients_v1', {
      p_organization_id: org, p_rows: parsed.rows, p_authorized: true, p_source_product: parsed.source, p_file_name: parsed.fileName,
    })
    setBusy(null)
    if (error) { setError(errorMessage(error)); return }
    setResult(data as ImportResult); setParsed(null); setAuthorized(false)
    setTick((n) => n + 1)
  }

  async function undo(r: LogRow) {
    if (!window.confirm(`Desfazer a importação de ${when(r.created_at)}? Os clientes que entraram por ela e ainda não têm agendamento serão apagados.`)) return
    const { data, error } = await supabase.rpc('undo_client_import_v1', { p_import_id: r.id })
    if (error) { setError(errorMessage(error)); return }
    const d = data as { removed: number; kept_with_history: number }
    window.alert(`Importação desfeita: ${plural(d.removed, 'cliente removido', 'clientes removidos')}.` +
      (d.kept_with_history ? ` ${plural(d.kept_with_history, 'cliente com agendamento foi mantido', 'clientes com agendamento foram mantidos')}.` : ''))
    setResult(null); setTick((n) => n + 1)
  }

  const undone = new Set(log.filter((l) => l.kind === 'undo').map((l) => String(l.details.import_id)))

  return (
    <div className="stack">
      <div>
        <h2>Levar clientes para outro app BLS</h2>
        <p className="muted small">
          Para usar sua lista de clientes no BLS Barber PRO, no BLS Barber Exclusive ou no BLS Salon PRO: exporte aqui e importe no outro app,
          entrando lá com o e-mail daquela conta. Vão só os dados de cadastro (nome, telefone, e-mail, endereço e observações).
          Agendamentos, histórico, senhas e acessos não são copiados.
        </p>
      </div>

      {!owner && <p className="note">Só o proprietário da conta pode exportar e importar a lista de clientes.</p>}
      {error && <p className="alert">{error}</p>}

      {owner && <>
        <section className="card stack tight">
          <strong>1. Exportar a lista deste app</strong>
          <p className="muted small">Baixa um arquivo que abre no Excel. Guarde-o com cuidado: ele tem dados pessoais dos seus clientes. São até 10 exportações por dia.</p>
          <div className="actions"><button className="btn primary" disabled={busy !== null} onClick={doExport}>{busy === 'export' ? 'Exportando…' : 'Exportar clientes'}</button></div>
          {exported && <p className="note">Arquivo baixado com {plural(exported.count, 'cliente', 'clientes')} do {PRODUCT[exported.product]}.</p>}
        </section>

        <section className="card stack tight">
          <strong>2. Importar a lista de outro app BLS</strong>
          <p className="muted small">Escolha o arquivo exportado pelo outro app. Clientes com o mesmo telefone ou e-mail de quem já está aqui não são duplicados.</p>
          <input type="file" accept=".csv,.xlsx,.txt,text/csv" disabled={busy !== null} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          {parsed && (
            <div className="stack tight">
              <p className="small">
                {parsed.fileName}: {plural(parsed.rows.length, 'cliente', 'clientes')}
                {parsed.source ? ` exportados do ${PRODUCT[parsed.source]}` : ''}.
              </p>
              <label className="check small">
                <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} />
                <span>Confirmo que estes clientes são meus e que tenho autorização para usar os dados deles neste app, conforme a LGPD.</span>
              </label>
              <div className="actions">
                <button className="btn primary" disabled={!authorized || busy !== null} onClick={doImport}>{busy === 'import' ? 'Importando…' : 'Importar clientes'}</button>
                <button className="btn ghost" disabled={busy !== null} onClick={() => pick(null)}>Cancelar</button>
              </div>
            </div>
          )}
          {result && (
            <div className="note small">
              {plural(result.inserted, 'cliente novo importado', 'clientes novos importados')}
              {result.duplicates_existing ? `; ${plural(result.duplicates_existing, 'já estava cadastrado', 'já estavam cadastrados')}` : ''}
              {result.duplicates_in_file ? `; ${plural(result.duplicates_in_file, 'repetido no arquivo', 'repetidos no arquivo')}` : ''}
              {result.invalid.length ? `; ${plural(result.invalid.length, 'linha com problema', 'linhas com problema')}` : ''}.
              {result.invalid.length > 0 && (
                <details>
                  <summary>Ver linhas com problema</summary>
                  <ul>{result.invalid.slice(0, 200).map((i) => <li key={i.linha}>Linha {i.linha + 1}: {i.motivo}</li>)}</ul>
                </details>
              )}
            </div>
          )}
        </section>

        {log.length > 0 && (
          <section className="stack tight">
            <strong>Registro de exportações e importações</strong>
            <div className="list">
              {log.filter((l) => l.kind !== 'undo').map((l) => (
                <div key={l.id} className="card row">
                  <div style={{ flex: 1 }}>
                    <strong>{l.kind === 'export' ? 'Exportação' : 'Importação'}</strong> · {when(l.created_at)}
                    <div className="muted small">
                      {plural(l.row_count, 'cliente', 'clientes')}
                      {l.kind === 'import' && typeof l.details.source_product === 'string' ? ` · vindos do ${PRODUCT[l.details.source_product as Product] ?? l.details.source_product}` : ''}
                      {l.kind === 'import' && undone.has(l.id) ? ' · desfeita' : ''}
                    </div>
                  </div>
                  {l.kind === 'import' && !undone.has(l.id) && l.row_count > 0 && <button className="btn small ghost" onClick={() => undo(l)}>Desfazer</button>}
                </div>
              ))}
            </div>
          </section>
        )}
      </>}
    </div>
  )
}
