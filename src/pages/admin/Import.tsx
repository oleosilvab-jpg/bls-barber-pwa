import { useEffect, useMemo, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { brl } from '../../lib/format'
import { downloadSheet } from '../../lib/sheet'
import { readSpreadsheet } from '../../lib/xlsx'
import { autoMap, FIELDS, findHeader, guessKind, KIND_LABEL, ORDER, prepareRows, type Kind } from '../../lib/importer'

export const TEMPLATE_URL = '/modelos/modelo-importacao-bls.xlsx'
const BATCH = 250

type Tab = { name: string; rows: string[][]; header: number; kind: Kind | 'skip'; map: Record<string, number>; salesFromCompleted?: boolean; skipSameName?: boolean }
type Msg = { line: number; message: string }
type Result = { kind: Kind; sheet: string; created: number; existing: number; errors: Msg[]; warnings: Msg[]; skipped: number }
type ImportRow = { id: string; kind: Kind; file_name: string | null; created_at: string; created_count: number; existing_count: number; error_count: number; undone_at: string | null }
type Totals = { count: number; total: number; first: string | null; last: string | null }

const dateBR = (d: string) => new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR')
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`

/** Importar dados: traz do sistema anterior clientes, serviços, produtos, agenda, faturamento e pacotes (planilha modelo BLS, Excel ou CSV). */
export default function Import({ org }: { org: string }) {
  const [file, setFile] = useState<File | null>(null)
  const [tabs, setTabs] = useState<Tab[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [results, setResults] = useState<Result[] | null>(null)
  const [history, setHistory] = useState<ImportRow[]>([])
  const [totals, setTotals] = useState<Totals | null>(null)
  const [notInGestao, setNotInGestao] = useState<Record<string, number>>({})
  // Clientes já cadastrados (nome sem telefone): a importação não junta pessoas pelo nome, então avisa antes.
  const [known, setKnown] = useState<{ name: string; phone: boolean }[]>([])
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    supabase.from('data_imports').select('id, kind, file_name, created_at, created_count, existing_count, error_count, undone_at')
      .eq('organization_id', org).order('created_at', { ascending: false }).limit(30)
      .then(({ data }) => { if (alive) setHistory((data ?? []) as ImportRow[]) })
    loadSalesTotals(org).then((t) => { if (alive) setTotals(t) })
    supabase.from('clients').select('name, phone').eq('organization_id', org).is('deleted_at', null).limit(20000)
      .then(({ data }) => { if (alive) setKnown(((data ?? []) as { name: string; phone: string | null }[]).map((c) => ({ name: c.name.trim().toLowerCase(), phone: (c.phone ?? '').replace(/\D/g, '').length >= 10 }))) })
    // Vendas importadas antes da versão que leva o faturamento para a Gestão: o dono confere e envia.
    supabase.from('imported_sales').select('import_id').eq('organization_id', org).is('gestao_record_id', null).gte('amount', 0).limit(20000)
      .then(({ data }) => {
        if (!alive) return
        const m: Record<string, number> = {}
        for (const s of (data ?? []) as { import_id: string | null }[]) if (s.import_id) m[s.import_id] = (m[s.import_id] ?? 0) + 1
        setNotInGestao(m)
      })
    return () => { alive = false }
  }, [org, tick])

  async function pick(f: File | null) {
    setFile(f); setTabs(null); setResults(null); setError(null)
    if (!f) return
    if (f.size > 20 * 1024 * 1024) { setError('Arquivo muito grande (máximo 20 MB). Divida em partes.'); return }
    try {
      const tables = (await readSpreadsheet(f)).filter((t) => t.rows.length > 1 && t.name !== 'Como preencher')
      if (!tables.length) { setError('Não encontramos dados no arquivo. Confira se a planilha tem uma linha de títulos e linhas preenchidas abaixo.'); return }
      setTabs(tables.map((t) => {
        const header = findHeader(t.rows)
        const kind = guessKind(t.name, t.rows[header] ?? [])
        return { name: t.name, rows: t.rows, header, kind, map: autoMap(kind, t.rows[header] ?? []) }
      }))
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') }
  }

  const update = (i: number, t: Partial<Tab>) => setTabs((all) => all && all.map((x, j) => (j === i ? { ...x, ...t } : x)))

  async function run() {
    if (!tabs || !file) return
    setBusy(true); setError(null); setResults(null)
    const out: Result[] = []
    try {
      // Cadastros primeiro, para a agenda, o histórico e os pacotes já encontrarem cada cliente, serviço e produto.
      const todo = tabs.filter((t): t is Tab & { kind: Kind } => t.kind !== 'skip').sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
      for (const t of todo) {
        const prepared = prepareRows(t.kind, t.rows, t.header, t.map)
        const res: Result = { kind: t.kind, sheet: t.name, created: 0, existing: 0, errors: prepared.filter((p) => p.error).map((p) => ({ line: p.line, message: p.error! })), warnings: [], skipped: 0 }
        const names = new Set(known.map((k) => k.name))
        const sameName = (p: (typeof prepared)[number]) => t.kind === 'clients' && !p.data.email && p.data.phone.replace(/\D/g, '').length < 10 && names.has(p.data.name.trim().toLowerCase())
        const valid = prepared.filter((p) => !p.error && !(t.skipSameName !== false && sameName(p)))
        res.skipped = prepared.filter((p) => !p.error).length - valid.length
        if (valid.length) {
          const { data: id, error } = await supabase.rpc('start_import_v2', {
            p_organization_id: org, p_kind: t.kind, p_file_name: `${file.name} · ${t.name}`,
            p_options: t.kind === 'appointments' ? { sales_from_completed: !!t.salesFromCompleted } : {},
          })
          if (error) throw error
          for (let i = 0; i < valid.length; i += BATCH) {
            setProgress(`${KIND_LABEL[t.kind]}: ${Math.min(i + BATCH, valid.length).toLocaleString('pt-BR')} de ${valid.length.toLocaleString('pt-BR')}…`)
            const chunk = valid.slice(i, i + BATCH).map((p) => ({ line: p.line, ...p.data }))
            const { data, error: e2 } = await supabase.rpc('import_rows_v2', { p_import_id: id, p_rows: chunk })
            if (e2) throw e2
            const d = data as { created: number; existing: number; errors: Msg[]; warnings?: Msg[] }
            res.created += d.created; res.existing += d.existing; res.errors.push(...d.errors); res.warnings.push(...(d.warnings ?? []))
          }
        }
        res.errors.sort((a, b) => a.line - b.line)
        out.push(res)
      }
      setResults(out); setTabs(null); setFile(null)
    } catch (e) {
      setResults(out.length ? out : null)
      setError(errorMessage(e) + (out.length ? ' O que já foi importado está listado abaixo.' : ''))
    } finally { setBusy(false); setProgress(null); setTick((n) => n + 1) }
  }

  async function undo(r: ImportRow) {
    if (!window.confirm(`Desfazer a importação de ${KIND_LABEL[r.kind].toLowerCase()} (${r.file_name ?? 'arquivo'})? O que ela criou será apagado (ou cancelado, na Gestão).`)) return
    const { data, error } = await supabase.rpc('undo_import_v2', { p_import_id: r.id })
    if (error) { setError(errorMessage(error)); return }
    const d = data as { removed: number; kept: number }
    setError(null)
    setResults(null)
    window.alert(`Importação desfeita: ${plural(d.removed, 'registro removido', 'registros removidos')}.` +
      (d.kept ? ` ${plural(d.kept, 'registro já usado na agenda foi mantido', 'registros já usados na agenda foram mantidos')}${r.kind === 'services' ? ' (ocultos para os clientes)' : ''}.` : ''))
    setTick((n) => n + 1)
  }

  async function sendToGestao(r: ImportRow) {
    const n = notInGestao[r.id] ?? 0
    if (!window.confirm(`Levar ${plural(n, 'lançamento', 'lançamentos')} deste histórico para a Gestão? Eles passam a contar no Caixa, no Resumo e nos relatórios dos dias em que aconteceram. Confira antes se o histórico está certo.`)) return
    const { data, error } = await supabase.rpc('send_import_to_gestao_v1', { p_import_id: r.id })
    if (error) { setError(errorMessage(error)); return }
    window.alert(`${plural((data as { sent: number }).sent, 'lançamento enviado', 'lançamentos enviados')} para a Gestão.`)
    setTick((x) => x + 1)
  }

  async function downloadSales() {
    const rows: (string | number | null)[][] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('imported_sales')
        .select('sold_on, client_name, service_name, professional_name, amount, payment_method, notes')
        .eq('organization_id', org).order('sold_on').range(from, from + 999)
      if (error) { setError(errorMessage(error)); return }
      for (const s of data ?? []) rows.push([dateBR(s.sold_on), s.client_name, s.service_name, s.professional_name, Number(s.amount), s.payment_method, s.notes])
      if (!data || data.length < 1000) break
    }
    downloadSheet({ name: 'historico-importado', head: ['Data', 'Cliente', 'Serviço', 'Profissional', 'Valor', 'Forma de pagamento', 'Observações'], rows })
  }

  return (
    <div className="stack">
      <div>
        <h2>Importar dados</h2>
        <p className="muted small">Traga do sistema que você usa hoje tudo o que já está registrado lá: clientes, serviços, produtos, agenda (passada e futura), faturamento e pacotes. Assim você pode encerrar o app antigo sem perder o histórico.</p>
      </div>

      <section className="card stack tight">
        <strong>1. Separe os dados</strong>
        <p className="muted small">
          Use a planilha modelo da BLS ou exporte do seu sistema atual os relatórios de clientes, serviços, produtos, agendamentos, vendas/atendimentos e pacotes em Excel (.xlsx) ou CSV.
          O app reconhece colunas como Cliente, Celular, Barbeiro, Hora, Valor total e Forma de pagamento. Se preferir, envie o arquivo por e-mail para a equipe BLS que a gente importa para você.
        </p>
        <div className="actions"><a className="btn small" href={TEMPLATE_URL} download="modelo-importacao-bls.xlsx">Baixar planilha modelo</a></div>
      </section>

      <section className="card stack tight">
        <strong>2. Escolha o arquivo</strong>
        <input type="file" accept=".xlsx,.csv,.txt,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => pick(e.target.files?.[0] ?? null)} disabled={busy} key={file ? 'f' : 'nf' + tick} />
        {file && <p className="muted small">{file.name}</p>}
      </section>

      {error && <p className="alert">{error}</p>}

      {tabs && (
        <section className="stack">
          <strong>3. Confira as colunas</strong>
          {tabs.map((t, i) => <TabReview key={t.name + i} tab={t} known={known} onChange={(p) => update(i, p)} />)}
          <div className="actions">
            <button className="btn primary" disabled={busy || tabs.every((t) => t.kind === 'skip')} onClick={run}>{busy ? 'Importando…' : 'Importar'}</button>
            <button className="btn ghost" disabled={busy} onClick={() => pick(null)}>Cancelar</button>
          </div>
          {progress && <p className="muted small">{progress}</p>}
        </section>
      )}

      {results && (
        <section className="card stack tight">
          <strong>Importação concluída</strong>
          {results.map((r, i) => (
            <div key={i} className="stack tight">
              <div>{KIND_LABEL[r.kind]} <span className="muted small">({r.sheet})</span>: {plural(r.created, 'novo', 'novos')}
                {r.existing > 0 && <>, {plural(r.existing, 'já existia', 'já existiam')}{r.kind === 'clients' ? ' (completamos os dados em branco)' : ''}</>}
                {r.errors.length > 0 && <>, {plural(r.errors.length, 'linha com problema', 'linhas com problema')}</>}
                {r.skipped > 0 && <>, {plural(r.skipped, 'linha pulada', 'linhas puladas')} (nome já cadastrado, sem telefone)</>}
              </div>
              {r.warnings.length > 0 && (
                <details>
                  <summary className="small">Ver {plural(r.warnings.length, 'aviso', 'avisos')}</summary>
                  <ul className="small muted">
                    {r.warnings.slice(0, 100).map((e, j) => <li key={j}>Linha {e.line}: {e.message}</li>)}
                    {r.warnings.length > 100 && <li>… e mais {r.warnings.length - 100}</li>}
                  </ul>
                </details>
              )}
              {r.errors.length > 0 && (
                <details>
                  <summary className="small">Ver linhas com problema</summary>
                  <ul className="small muted">
                    {r.errors.slice(0, 100).map((e, j) => <li key={j}>Linha {e.line}: {e.message}</li>)}
                    {r.errors.length > 100 && <li>… e mais {r.errors.length - 100}</li>}
                  </ul>
                </details>
              )}
            </div>
          ))}
          <p className="muted small">Corrija as linhas com problema na planilha e importe de novo: o que já entrou não é duplicado.</p>
        </section>
      )}

      {totals && totals.count > 0 && (
        <section className="card stack tight">
          <strong>Histórico importado</strong>
          <p className="muted small">Aparece na Gestão como comandas finalizadas: no Caixa de cada dia, no Resumo e nos relatórios.</p>
          <div className="muted small">
            {plural(totals.count, 'lançamento', 'lançamentos')} · {brl(totals.total)}
            {totals.first && totals.last && <> · de {dateBR(totals.first)} a {dateBR(totals.last)}</>}
          </div>
          <div className="actions"><button className="btn small" onClick={downloadSales}>Baixar planilha do histórico</button></div>
        </section>
      )}

      {history.length > 0 && (
        <section className="stack tight">
          <strong>Importações feitas</strong>
          <div className="list">
            {history.map((h) => (
              <div key={h.id} className={'card row' + (h.undone_at ? ' off' : '')}>
                <div>
                  <strong>{KIND_LABEL[h.kind]}</strong>
                  <div className="muted small">
                    {dateBR(h.created_at)} · {h.file_name ?? 'arquivo'} · {plural(h.created_count, 'novo', 'novos')}
                    {h.error_count > 0 && ` · ${plural(h.error_count, 'erro', 'erros')}`}
                    {h.undone_at && ' · desfeita'}
                  </div>
                </div>
                <div className="actions">
                  {!h.undone_at && h.kind === 'sales' && (notInGestao[h.id] ?? 0) > 0 && <button className="btn small" onClick={() => sendToGestao(h)}>Levar para a Gestão</button>}
                  {!h.undone_at && h.created_count > 0 && <button className="btn small ghost" onClick={() => undo(h)}>Desfazer</button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function TabReview({ tab, known, onChange }: { tab: Tab; known: { name: string; phone: boolean }[]; onChange: (p: Partial<Tab>) => void }) {
  const head = tab.rows[tab.header] ?? []
  const kind = tab.kind
  const prepared = useMemo(() => (kind === 'skip' ? [] : prepareRows(kind, tab.rows, tab.header, tab.map)), [kind, tab.rows, tab.header, tab.map])
  const bad = prepared.filter((p) => p.error).length
  const sameName = useMemo(() => {
    if (kind !== 'clients') return 0
    const names = new Set(known.map((k) => k.name))
    return prepared.filter((p) => !p.error && !p.data.email && p.data.phone.replace(/\D/g, '').length < 10 && names.has(p.data.name.trim().toLowerCase())).length
  }, [kind, prepared, known])
  const missing = kind === 'skip' ? [] : FIELDS[kind].filter((f) => f.required && !(tab.map[f.key] >= 0))
  return (
    <div className="card stack tight">
      <div className="row">
        <strong>Aba “{tab.name}”</strong>
        <select value={kind} onChange={(e) => {
          const k = e.target.value as Kind | 'skip'
          onChange({ kind: k, map: k === 'skip' ? {} : autoMap(k, head) })
        }}>
          {ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          <option value="skip">Não importar</option>
        </select>
      </div>
      {kind !== 'skip' && <>
        <div className="grid2">
          {FIELDS[kind].map((f) => (
            <label key={f.key} className="small">{f.label}{f.required ? ' *' : ''}
              <select value={tab.map[f.key] ?? -1} onChange={(e) => onChange({ map: { ...tab.map, [f.key]: Number(e.target.value) } })}>
                <option value={-1}>(não tem)</option>
                {head.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
              </select>
            </label>
          ))}
        </div>
        <p className="muted small">
          {plural(prepared.length - bad, 'linha pronta', 'linhas prontas')}
          {bad > 0 && ` · ${plural(bad, 'linha com problema', 'linhas com problema')} (ficam de fora)`}
        </p>
        {HINT[kind] && <p className="muted small">{HINT[kind]}</p>}
        {sameName > 0 && (
          <div className="note small">
            {plural(sameName, 'cliente desta aba tem', 'clientes desta aba têm')} o mesmo nome de alguém já cadastrado e não {sameName === 1 ? 'tem' : 'têm'} telefone nem e-mail.
            O app não junta pessoas só pelo nome. Se esta planilha já foi importada antes, pule essas linhas para não criar cadastros repetidos.
            <label className="check"><input type="checkbox" checked={tab.skipSameName !== false} onChange={(e) => onChange({ skipSameName: e.target.checked })} /> Pular essas linhas</label>
          </div>
        )}
        {kind === 'appointments' && tab.map.amount >= 0 && (
          <label className="check small">
            <input type="checkbox" checked={!!tab.salesFromCompleted} onChange={(e) => onChange({ salesFromCompleted: e.target.checked })} />
            Os atendimentos já feitos com valor também contam como faturamento (deixe desmarcado se o faturamento vier em outra aba ou arquivo, para não contar duas vezes)
          </label>
        )}
        {missing.length > 0 && <p className="alert">Escolha a coluna de: {missing.map((f) => f.label).join(', ')}.</p>}
        {prepared.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="small">
              <thead><tr><th>Linha</th>{FIELDS[kind].filter((f) => tab.map[f.key] >= 0).map((f) => <th key={f.key}>{f.label}</th>)}<th /></tr></thead>
              <tbody>
                {prepared.slice(0, 5).map((p) => (
                  <tr key={p.line}>
                    <td>{p.line}</td>
                    {FIELDS[kind].filter((f) => tab.map[f.key] >= 0).map((f) => <td key={f.key}>{preview(kind, f.key, p.data)}</td>)}
                    <td>{p.error ? <span className="badge rejected">{p.error}</span> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>}
    </div>
  )
}

const HINT: Partial<Record<Kind, string>> = {
  appointments: 'Os horários passados entram como concluídos (ou cancelados, se a situação disser) e ficam no histórico do cliente. Os futuros entram confirmados na agenda.',
  sales: 'Cada linha vira uma comanda finalizada na Gestão, no dia da venda. O histórico não ocupa horários da agenda.',
  products: 'Os produtos entram no catálogo da Gestão com o estoque atual.',
  packages: 'Informe quantos créditos o cliente ainda tem para usar. Se a venda do pacote já está no histórico de faturamento, deixe o valor em branco para não contar duas vezes.',
  clients: 'Pontos e plano de assinatura ficam guardados nas observações do cliente.',
}

function preview(kind: Kind, key: string, d: Record<string, string>): string {
  if (kind === 'clients' && key === 'birthday') return (d.notes.match(/Aniversário: (.*)$/) ?? [])[1] ?? ''
  if (kind === 'clients' && key === 'notes') return d.notes.replace(/( · )?Aniversário: .*$/, '')
  if ((key === 'price' || key === 'amount') && d[key] !== '') return brl(Number(d[key]))
  if (key === 'date' && d.date) return dateBR(d.date)
  if (key === 'time') return d.time ?? ''
  if (key === 'duration' && d.duration) return `${d.duration} min`
  return d[key] ?? ''
}

async function loadSalesTotals(org: string): Promise<Totals> {
  const t: Totals = { count: 0, total: 0, first: null, last: null }
  for (let from = 0; from < 200000; from += 1000) {
    const { data, error } = await supabase.from('imported_sales').select('sold_on, amount').eq('organization_id', org).order('sold_on').range(from, from + 999)
    if (error || !data?.length) break
    for (const s of data) { t.count++; t.total += Number(s.amount); t.first ??= s.sold_on; t.last = s.sold_on }
    if (data.length < 1000) break
  }
  return t
}
