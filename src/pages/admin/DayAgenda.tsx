import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { addDays, appointmentMessage, brl, ehEncaixe, fmtPhone, fmtTime, localDateOf, longDate, spToIso, STATUS_LABEL, todayISO, weekdayOf, whatsappLink } from '../../lib/format'
import { apptMerged, apptPrice, apptServices, type ApptItem } from '../../lib/apptItems'
import { acharRegiao, avisoRegiao, cobraPorRegiao, nomeRegiao, precosComAjuste, REGIAO_COLS, rotuloAjuste, type AjusteGravado, type Regiao } from '../../lib/regioes'
import { faltaTelefone } from '../../lib/whatsapp'
import { errorMessage, supabase } from '../../lib/supabase'
import BlockModal, { type Block } from './BlockModal'
import ClientForm, { type ClientData } from './ClientForm'
import { colunas, MIN_VISIVEL, trechoNoDia } from './dayLayout'
import Modal from './Modal'
import { LembreteFotos } from './VisagismoResumo'
import { resumosVisagismo, type VisagismoResumo } from '../../lib/visagismo'

// A comanda usa os dados da Gestão; carrega só quando abre.
const ComandaNoApp = lazy(() => import('../../gestao/ComandaNoApp'))

type Pro = { id: string; display_name: string }
type Appt = {
  id: string; starts_at: string; duration_minutes: number; status: string; address: string; notes: string | null; professional_id: string; client_id: string; items: ApptItem[] | null; area_adjustment?: AjusteGravado | null
  clients: { name: string; phone: string; neighborhood?: string | null; city?: string | null } | null; services: { name: string; price: number } | null
}
type Svc = { id: string; name: string; price: number; duration_minutes: number }
type Client = { id: string; name: string; phone: string; neighborhood?: string | null; city?: string | null }

const APPT = 'id, starts_at, duration_minutes, status, address, notes, professional_id, client_id, items, area_adjustment, clients!appointments_client_id_fkey(name, phone, neighborhood, city), services!appointments_service_id_fkey(name, price)'
/** Cadastro completo do cliente, para abrir na janela de edição. */
const lerCadastro = (id: string) => supabase.from('clients').select('id, name, phone, email, address, number, neighborhood, city, notes').eq('id', id).single()
const ATIVOS = ['pending', 'approved', 'completed']
const STEP = 30
/** Altura de cada linha de 30 minutos (a mesma do .slot-row): o campo ocupa na tela o tempo que dura. */
const ROW_PX = 64
const px = (min: number) => (min / STEP) * ROW_PX
/** Respiro entre um campo e o seguinte. */
const VAO = 2
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const minOf = (ts: string) => toMin(fmtTime(ts))

/** Aviso de cliente sem telefone (ou com número sem DDD), com o atalho para completar o cadastro. */
function AvisoTelefone({ nome, telefone, onAtualizar }: { nome: string; telefone: string | null | undefined; onAtualizar: () => void }) {
  const falta = faltaTelefone(telefone)
  if (!falta) return null
  return (
    <div className="aviso-tel">
      <span>{nome} está {falta} no cadastro.</span>
      <button type="button" className="btn small" onClick={onAtualizar}>Atualizar telefone</button>
    </div>
  )
}

/** comanda: a comanda abre numa janela da própria agenda; sem ela (onde não há Gestão), o agendamento é concluído direto. */
type Props = { org: string; orgName?: string; professionalId?: string | null; canBook?: boolean; canChangeStatus?: boolean; comanda?: boolean
  /** Agendamento que já abre na janela, no dia e no profissional dele (vindo da central de notificações). */
  abrir?: string
  /** Endereço da ferramenta Visagismo, quando está ligada. */
  visagismo?: string }

/** Agenda do dia em linhas de horário, conforme os horários de atendimento. Agendamentos e bloqueios preenchem do início ao fim.
    Toque numa linha livre para agendar; no bloqueio, para desbloquear, editar ou encaixar. */
export default function DayAgenda({ org, orgName, professionalId, canBook = true, canChangeStatus = true, comanda = false, abrir, visagismo }: Props) {
  const [vis, setVis] = useState<VisagismoResumo[]>([])
  useEffect(() => { if (visagismo) resumosVisagismo(org).then(setVis, () => {}) }, [org, visagismo])
  const [date, setDate] = useState(todayISO())
  const [pros, setPros] = useState<Pro[]>([])
  const [pro, setPro] = useState<string | null>(professionalId ?? null)
  const [hours, setHours] = useState<{ start: number; end: number }[] | null>(null)
  const [appts, setAppts] = useState<Appt[]>([])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [error, setError] = useState<string | null>(null)
  const [naoAbriu, setNaoAbriu] = useState<string | null>(null)
  const [booking, setBooking] = useState<{ time: string; fit: boolean } | null>(null)
  const [open, setOpenBruto] = useState<Appt | null>(null)
  const [moving, setMoving] = useState<{ date: string; time: string } | null>(null)
  const [blockOpen, setBlockOpen] = useState<{ block: Block; time: string } | null>(null)
  const [regioes, setRegioes] = useState<Regiao[]>([])
  const [mudandoRegiao, setMudandoRegiao] = useState(false)
  const [comandaDe, setComandaDe] = useState<Appt | null>(null)
  const [cadastro, setCadastro] = useState<ClientData | null>(null)
  const setOpen = (a: Appt | null) => { setOpenBruto(a); setMoving(null); setError(null) }

  useEffect(() => {
    let q = supabase.from('professionals').select('id, display_name').eq('organization_id', org).eq('active', true)
    if (professionalId) q = q.eq('id', professionalId)
    let vivo = true
    // Os dois juntos: a agenda já abre no dia e no profissional do agendamento, sem carregar outro dia antes.
    Promise.all([q.order('display_name'), abrir ? supabase.from('appointments').select(APPT).eq('organization_id', org).eq('id', abrir).maybeSingle() : null]).then(([{ data }, alvo]) => {
      if (!vivo) return
      const l = (data ?? []) as Pro[], a = (alvo?.data ?? null) as unknown as Appt | null
      setPros(l); setPro((p) => a?.professional_id ?? p ?? l[0]?.id ?? null)
      if (a) setDate(localDateOf(a.starts_at))
      if (a && ATIVOS.includes(a.status)) setOpenBruto(a)
      else if (abrir) setNaoAbriu(alvo?.error ? errorMessage(alvo.error) : 'Este agendamento não está mais na agenda.')
    })
    return () => { vivo = false }
  }, [org, professionalId, abrir])

  // Exclusive: só interessa quando alguma região tem ajuste de preço.
  useEffect(() => {
    supabase.from('organization_service_areas').select(REGIAO_COLS).eq('organization_id', org).order('city')
      .then(({ data }) => { const l = (data ?? []) as Regiao[]; setRegioes(cobraPorRegiao(l) ? l : []) })
  }, [org])

  const load = useCallback(async () => {
    if (!pro) return
    setError(null)
    const from = spToIso(date, '00:00'), to = spToIso(addDays(date, 1), '00:00')
    const [av, ap, bl] = await Promise.all([
      supabase.from('availability').select('start_time, end_time').eq('organization_id', org).eq('professional_id', pro).eq('weekday', weekdayOf(date)).eq('active', true),
      supabase.from('appointments').select(APPT)
        .eq('organization_id', org).eq('professional_id', pro).gte('starts_at', from).lt('starts_at', to).in('status', ATIVOS).order('starts_at'),
      supabase.from('blocked_dates').select('id, starts_at, ends_at, professional_id, reason').eq('organization_id', org).lt('starts_at', to).gt('ends_at', from),
    ])
    const err = av.error || ap.error || bl.error
    if (err) setError(errorMessage(err))
    setHours(((av.data ?? []) as { start_time: string; end_time: string }[]).map((h) => ({ start: toMin(h.start_time), end: toMin(h.end_time) })))
    setAppts(((ap.data ?? []) as unknown as Appt[]).filter((a) => !apptMerged(a)))
    setBlocks(((bl.data ?? []) as Block[]).filter((b) => !b.professional_id || b.professional_id === pro))
  }, [org, pro, date])
  useEffect(() => { load() }, [load])

  const { rows, campos, faixas } = useMemo(() => {
    const vazio = { rows: [], campos: [], faixas: [] }
    if (!hours) return vazio
    const itens = appts.map((a) => { const start = minOf(a.starts_at); return { a, start, end: start + a.duration_minutes } })
    const lo = Math.min(...hours.map((h) => h.start), ...itens.map((x) => x.start - (x.start % STEP)))
    const hi = Math.max(...hours.map((h) => h.end), ...itens.map((x) => x.end))
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return vazio
    const dayStart = new Date(spToIso(date, '00:00')).getTime()
    const rows: { m: number; inHours: boolean; past: boolean }[] = []
    for (let m = lo; m < hi; m += STEP) {
      rows.push({ m, inHours: hours.some((h) => m >= h.start && m < h.end), past: dayStart + (m + STEP) * 60000 <= Date.now() })
    }
    const fimGrade = lo + rows.length * STEP

    const trechos = blocks.map((b) => ({ b, ...trechoNoDia(b, dayStart) })).filter((t) => t.start < fimGrade && t.end > lo)
    const colB = colunas(trechos), colA = colunas(itens)
    const cruza = (x: { start: number; end: number }, t: { start: number; end: number }) => x.start < t.end && x.end > t.start
    // Quem está em cima de um bloqueio (e quem divide o espaço com ele) deixa livre a lateral onde se lê "Bloqueado".
    const sobreBloqueio = new Set(itens.flatMap((x, i) => trechos.some((t) => cruza(x, t)) ? [colA[i].grupo] : []))
    const faixas = trechos.map((t, i) => {
      const de = Math.max(t.start, lo), ate = Math.min(t.end, fimGrade)
      return { ...t, ...colB[i], top: px(de - lo), height: px(ate - de) - VAO, estreito: itens.some((x) => cruza(x, t)) }
    })
    const campos = itens.map((x, i) => ({
      ...x, ...colA[i], top: px(x.start - lo), height: px(Math.max(x.end - x.start, MIN_VISIVEL)) - VAO, recuo: sobreBloqueio.has(colA[i].grupo),
    }))
    return { rows, campos, faixas }
  }, [hours, appts, blocks, date])

  const periodo = (t: { start: number; end: number; inteiro: boolean }) => t.inteiro ? 'dia inteiro' : `${toHM(t.start)} às ${t.end === 1440 ? '23:59' : toHM(t.end)}`
  const abrirBloqueio = (t: { b: Block; start: number }, m: number) => setBlockOpen({ block: t.b, time: toHM(Math.max(m, t.start)) })
  const blocoAberto = blockOpen && faixas.find((t) => t.b.id === blockOpen.block.id)

  async function setStatus(a: Appt, status: string) {
    const verbs: Record<string, string> = { rejected: 'recusar', cancelled: 'cancelar' }
    if (verbs[status] && !confirm(`Deseja ${verbs[status]} o horário de ${a.clients?.name ?? 'cliente'}?`)) return
    const { error } = await supabase.from('appointments').update({ status }).eq('id', a.id)
    if (error) return setError(errorMessage(error))
    setOpen(null); load()
  }

  /** Aplica o ajuste da cidade em um horário já marcado e mostra o valor novo na mesma janela. */
  async function mudarRegiao(a: Appt, areaId: string) {
    setMudandoRegiao(true); setError(null)
    const { error } = await supabase.rpc('set_appointment_area_v1', { p_appointment_id: a.id, p_area_id: areaId || null })
    if (error) { setMudandoRegiao(false); return setError(errorMessage(error)) }
    const { data } = await supabase.from('appointments').select(APPT).eq('organization_id', org).eq('id', a.id).maybeSingle()
    await load()
    setMudandoRegiao(false)
    if (data) setOpenBruto(data as unknown as Appt)
  }
  /** Abre o cadastro do cliente do horário, para completar o telefone. */
  async function abrirCadastro(id: string) {
    const { data, error } = await lerCadastro(id)
    if (error) return setError(errorMessage(error))
    setCadastro(data as ClientData)
  }
  // Cidade preenchida depois de marcar: o horário ficou com o preço normal e a região do cadastro tem ajuste.
  const regiaoDoCliente = open && acharRegiao(regioes, open.clients?.neighborhood, open.clients?.city)
  const sugerida = open && !open.area_adjustment?.area_id && !open.items && regiaoDoCliente?.adjustment_type ? regiaoDoCliente : null

  // Editar agendamento: só onde não há comanda (sem a Gestão). Com comanda, dia, horário, cliente e serviço são editados nela.
  async function reschedule(e: React.FormEvent) {
    e.preventDefault()
    if (!open || !moving) return
    const { error } = await supabase.from('appointments').update({ starts_at: spToIso(moving.date, moving.time) }).eq('id', open.id)
    if (error) return setError(errorMessage(error))
    setOpen(null)
    if (moving.date !== date) setDate(moving.date); else load()
  }

  const isToday = date === todayISO()
  // Encaixe: hoje sugere o próximo horário redondo; outro dia, o início do expediente.
  const fitDefault = () => {
    if (isToday) { const d = new Date(); const m = Math.ceil((d.getHours() * 60 + d.getMinutes()) / 5) * 5; return toHM(Math.min(m, 23 * 60 + 55)) }
    return toHM(rows[0]?.m ?? 9 * 60)
  }
  const total = appts.filter((a) => a.status !== 'pending').reduce((s, a) => s + apptPrice(a), 0)

  return (
    <div className="stack">
      <div className="day-head">
        <button className="chip" onClick={() => setDate(addDays(date, -1))} aria-label="Dia anterior">‹</button>
        <label className="day-pick">
          <span className="eyebrow">{isToday ? 'Hoje' : date === addDays(todayISO(), 1) ? 'Amanhã' : 'Agenda do dia'}</span>
          <strong className="cap">{longDate(date)}</strong>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Escolher o dia" />
        </label>
        <button className="chip" onClick={() => setDate(addDays(date, 1))} aria-label="Próximo dia">›</button>
      </div>
      <div className="actions">
        <button className="btn small" disabled={isToday} onClick={() => setDate(todayISO())}>Hoje</button>
        {canBook && <button className="btn small encaixe" onClick={() => setBooking({ time: fitDefault(), fit: true })}>Encaixe</button>}
      </div>
      {pros.length > 1 && (
        <div className="chips">{pros.map((p) => <button key={p.id} className={'chip' + (p.id === pro ? ' on' : '')} onClick={() => setPro(p.id)}>{p.display_name}</button>)}</div>
      )}
      {naoAbriu && <p className="alert">{naoAbriu}</p>}
      {error && <p className="alert">{error}</p>}
      {hours === null && <div className="card skeleton" />}
      {hours && rows.length === 0 && <p className="muted">Sem horário de atendimento neste dia. Configure em Minha Conta › Horários.</p>}
      {appts.length > 0 && <p className="muted small">{appts.length} atendimento(s){total > 0 ? ` · ${brl(total)}` : ''}</p>}

      <div className="slots-day">
        {rows.map((r) => {
          // Toda linha abre o agendamento (inclusive horário passado, para controle da agenda); linha bloqueada abre o bloqueio.
          const bloqueio = faixas.find((t) => r.m >= t.start && r.m < t.end)
          const book = bloqueio ? () => abrirBloqueio(bloqueio, r.m) : canBook ? () => setBooking({ time: toHM(r.m), fit: false }) : undefined
          return (
            <div key={r.m} className={'slot-row' + (r.inHours ? '' : ' out') + (r.past ? ' past' : '') + (book ? ' bookable' : '')}
              onClick={book} role={book ? 'button' : undefined} tabIndex={book ? 0 : undefined}
              onKeyDown={(e) => { if (book && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); book() } }}>
              <span className="slot-time">{toHM(r.m)}</span>
            </div>
          )
        })}
        {rows.length > 0 && (
          <div className="slot-layer">
            {faixas.map((t) => (
              <button key={t.b.id} className={'slot-block' + (t.estreito ? ' estreito' : '')} aria-label={`Bloqueado, ${periodo(t)}`}
                style={{ top: t.top, height: t.height, left: `${(t.col / t.cols) * 100}%`, width: `calc(${100 / t.cols}% - ${VAO}px)` }}
                onClick={(e) => {
                  // O horário tocado vira a sugestão do encaixe (pelo teclado não há posição: usa o início do bloqueio).
                  const y = e.detail ? e.clientY - e.currentTarget.getBoundingClientRect().top + t.top : t.top
                  abrirBloqueio(t, rows[Math.min(rows.length - 1, Math.max(0, Math.floor(y / ROW_PX)))].m)
                }}>
                <strong>Bloqueado</strong>
                <span className="small">{periodo(t)}{t.b.reason ? ` · ${t.b.reason}` : ''}</span>
              </button>
            ))}
            {campos.map(({ a, start, end, top, height, col, cols, recuo }) => {
              const base = recuo ? 'var(--slot-recuo)' : '0px'
              // Campo estreito: a etiqueta desce para a segunda linha e a primeira fica toda para o nome.
              const estreito = recuo || cols > 1
              const tag = ehEncaixe(a.notes) && <span className="tag-encaixe">Encaixe</span>
              return (
                <button key={a.id} className={'slot-appt ' + a.status + (ehEncaixe(a.notes) ? ' encaixe' : '') + (end - start < STEP ? ' curto' : '') + (estreito ? ' estreito' : '')}
                  style={{ top, height, left: `calc(${base} + (100% - ${base}) * ${col / cols})`, width: `calc((100% - ${base}) / ${cols} - ${VAO}px)` }}
                  onClick={() => setOpen(a)}>
                  <strong><span className="slot-nome">{fmtTime(a.starts_at)} · {a.clients?.name ?? 'Cliente'}</span>{!estreito && tag}</strong>
                  <span className="small">{estreito && tag}{apptServices(a)} · {a.duration_minutes} min · {STATUS_LABEL[a.status]}</span>
                  {end - start >= 45 && <span className="small">até {toHM(end)}</span>}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {blockOpen && (
        <BlockModal block={blockOpen.block} title={`Bloqueado${blocoAberto ? ` · ${periodo(blocoAberto)}` : ''}`} time={blockOpen.time}
          shared={!blockOpen.block.professional_id && pros.length > 1}
          onFit={canBook ? () => { setBooking({ time: blockOpen.time, fit: true }); setBlockOpen(null) } : undefined}
          onClose={() => setBlockOpen(null)} onSaved={() => { setBlockOpen(null); load() }} />
      )}

      {open && (
        <Modal title={`${fmtTime(open.starts_at)} · ${open.clients?.name ?? 'Cliente'}`} onClose={() => setOpen(null)}>
          <div className="muted small">
            {apptServices(open)} · {open.duration_minutes} min · {brl(apptPrice(open))}<br />
            {fmtTime(open.starts_at)} até {toHM(minOf(open.starts_at) + open.duration_minutes)} · {STATUS_LABEL[open.status]}
            {open.address && <><br />📍 {open.address}</>}
            {avisoRegiao(open.area_adjustment) && <><br />{avisoRegiao(open.area_adjustment)}</>}
            {open.notes && <><br />“{open.notes}”</>}
          </div>
          {visagismo && <LembreteFotos tela={visagismo} registros={vis.filter((v) => v.client_id === open.client_id)} cliente={{ id: open.client_id, nome: open.clients?.name ?? 'Cliente' }} data={localDateOf(open.starts_at)} />}
          {error && <p className="alert">{error}</p>}
          {canChangeStatus && (
            <div className="actions">
              {open.status === 'pending' && <button className="btn small primary" onClick={() => setStatus(open, 'approved')}>Confirmar</button>}
              {comanda
                ? <button className="btn small primary" onClick={() => { setComandaDe(open); setOpen(null) }}>{open.status === 'completed' ? 'Reabrir comanda' : 'Abrir comanda'}</button>
                : open.status === 'approved' && <button className="btn small primary" onClick={() => setStatus(open, 'completed')}>Concluir</button>}
              {/* Só enquanto o desconto ou acréscimo da cidade ainda não entrou neste horário; depois de aplicado, some. */}
              {sugerida && ['pending', 'approved'].includes(open.status) && <button className="btn small" disabled={mudandoRegiao} onClick={() => mudarRegiao(open, sugerida.id)}>{mudandoRegiao ? 'Aplicando…' : `Aplicar ${rotuloAjuste(sugerida.adjustment_type, sugerida.adjustment_value)} · ${nomeRegiao(sugerida)}`}</button>}
              {!comanda && open.status !== 'completed' && !moving && <button className="btn small" onClick={() => setMoving({ date: localDateOf(open.starts_at), time: fmtTime(open.starts_at) })}>Editar agendamento</button>}
              {open.status !== 'completed' && <button className="btn small danger" onClick={() => setStatus(open, open.status === 'pending' ? 'rejected' : 'cancelled')}>{open.status === 'pending' ? 'Recusar' : 'Cancelar'}</button>}
            </div>
          )}
          {moving && (
            <form className="stack tight" onSubmit={reschedule}>
              <p className="muted small">Aqui você muda o dia e o horário. Para trocar o cliente ou o serviço, cancele e agende de novo.{ehEncaixe(open.notes) && ' Encaixe pode ir para qualquer horário, mesmo ocupado ou bloqueado.'}</p>
              <div className="grid2">
                <label>Dia<input type="date" required value={moving.date} onChange={(e) => setMoving({ ...moving, date: e.target.value })} /></label>
                <label>Horário<input type="time" required step="300" value={moving.time} onChange={(e) => setMoving({ ...moving, time: e.target.value })} /></label>
              </div>
              <div className="actions">
                <button className="btn small primary">Salvar</button>
                <button type="button" className="btn small ghost" onClick={() => setMoving(null)}>Voltar</button>
              </div>
            </form>
          )}
          {open.clients && <AvisoTelefone nome={open.clients.name} telefone={open.clients.phone} onAtualizar={() => abrirCadastro(open.client_id)} />}
          {open.clients?.phone && (
            <div className="actions">
              <a className="btn small" target="_blank" rel="noreferrer" href={whatsappLink(open.clients.phone, appointmentMessage({ clientName: open.clients.name, orgName, proName: pros.find((p) => p.id === open.professional_id)?.display_name, startsAt: open.starts_at, service: apptServices(open) }))}>WhatsApp {fmtPhone(open.clients.phone)}</a>
            </div>
          )}
        </Modal>
      )}

      {cadastro && <ClientForm org={org} client={cadastro} focoTelefone onClose={() => setCadastro(null)} onSaved={async () => {
        setCadastro(null)
        // A janela do horário continua aberta, já com o telefone (e o preço, se a cidade mudou).
        const { data } = await supabase.from('appointments').select(APPT).eq('organization_id', org).eq('id', open!.id).maybeSingle()
        if (data) setOpenBruto(data as unknown as Appt)
        load()
      }} />}

      {comandaDe && (
        <Modal title={`Comanda · ${fmtTime(comandaDe.starts_at)} · ${comandaDe.clients?.name ?? 'Cliente'}`} onClose={() => { setComandaDe(null); load() }}>
          <Suspense fallback={<p className="muted small">Carregando a comanda…</p>}>
            <ComandaNoApp orgId={org} appointmentId={comandaDe.id} onClose={() => { setComandaDe(null); load() }} />
          </Suspense>
        </Modal>
      )}

      {booking && pro && (
        <BookingModal org={org} pro={pro} proName={pros.find((p) => p.id === pro)?.display_name} date={date} time={booking.time} fitIn={booking.fit}
          onClose={() => setBooking(null)} onSaved={() => { setBooking(null); load() }} />
      )}
    </div>
  )
}

function BookingModal({ org, pro, proName, date, time, fitIn = false, onClose, onSaved }: { org: string; pro: string; proName?: string; date: string; time: string; fitIn?: boolean; onClose: () => void; onSaved: () => void }) {
  const [fit, setFit] = useState(fitIn)
  const [clients, setClients] = useState<Client[]>([])
  const [services, setServices] = useState<Svc[]>([])
  const [q, setQ] = useState('')
  const [client, setClient] = useState<Client | null>(null)
  const [regioes, setRegioes] = useState<Regiao[]>([])
  const [regiaoId, setRegiaoId] = useState('')
  const [picked, setPicked] = useState<string[]>([''])
  const [at, setAt] = useState(time)
  const [notes, setNotes] = useState('')
  const [newClient, setNewClient] = useState(false)
  const [editClient, setEditClient] = useState<ClientData | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('clients').select('id, name, phone, neighborhood, city').eq('organization_id', org).is('deleted_at', null).order('name').limit(1000).then(({ data }) => setClients((data ?? []) as Client[]))
    supabase.from('services').select('id, name, price, duration_minutes').eq('organization_id', org).eq('active', true).order('name')
      .then(({ data }) => { const l = (data ?? []) as Svc[]; setServices(l); if (l.length === 1) setPicked([l[0].id]) })
    supabase.from('organization_service_areas').select(REGIAO_COLS).eq('organization_id', org).order('city')
      .then(({ data }) => { const l = (data ?? []) as Regiao[]; if (cobraPorRegiao(l)) setRegioes(l) })
  }, [org])

  // A região vem do cadastro do cliente; o profissional pode trocar.
  useEffect(() => { setRegiaoId(client ? acharRegiao(regioes, client.neighborhood, client.city)?.id ?? '' : '') }, [client, regioes])

  const term = q.trim().toLowerCase()
  const found = term ? clients.filter((c) => c.name.toLowerCase().includes(term) || c.phone.replace(/\D/g, '').includes(term.replace(/\D/g, '') || '§')).slice(0, 6) : []
  const chosen = picked.map((id) => services.find((s) => s.id === id)).filter(Boolean) as Svc[]
  const minutes = chosen.reduce((s, x) => s + x.duration_minutes, 0)
  const regiao = regioes.find((r) => r.id === regiaoId)
  const price = precosComAjuste(regiao, chosen.map((x) => Number(x.price))).reduce((s, x) => s + x, 0)
  const end = toHM(toMin(at) + minutes)

  /** Abre o cadastro completo do cliente escolhido, sem perder o que já foi preenchido no agendamento. */
  async function abrirCadastro() {
    const { data, error } = await lerCadastro(client!.id)
    if (error) return setError(errorMessage(error))
    setEditClient(data as ClientData)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!client) return setError('Escolha o cliente.')
    if (!chosen.length) return setError('Escolha pelo menos um serviço.')
    setBusy(true); setError(null)
    const { error } = await supabase.rpc(regiao ? 'create_manual_appointment_v3' : 'create_manual_appointment_v2', {
      ...(regiao ? { p_area_id: regiao.id } : {}),
      p_organization_id: org, p_professional_id: pro, p_client_id: client.id, p_starts_at: spToIso(date, at),
      p_service_ids: chosen.map((s) => s.id), p_notes: notes || null, p_fit_in: fit,
    })
    setBusy(false)
    if (error) return setError(errorMessage(error))
    onSaved()
  }

  return (
    <Modal title={fit ? 'Encaixe' : 'Novo agendamento'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {fit && <p className="note">Encaixe: entra na agenda mesmo se o horário já estiver ocupado ou bloqueado.</p>}
        <div className="grid2">
          <label>Dia<input value={longDate(date)} readOnly className="cap" /></label>
          <label>Horário<input type="time" step="300" required value={at} onChange={(e) => setAt(e.target.value)} /></label>
        </div>
        {proName && <p className="muted small">Profissional: {proName}</p>}

        <div className="stack tight">
          <strong>Cliente</strong>
          {client ? (<>
            <div className="card row"><div><strong>{client.name}</strong><div className="muted small">{fmtPhone(client.phone)}</div></div><button type="button" className="chip" onClick={() => setClient(null)}>Trocar</button></div>
            <AvisoTelefone nome={client.name} telefone={client.phone} onAtualizar={abrirCadastro} />
          </>) : <>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente por nome ou telefone" autoFocus />
            {found.map((c) => <button type="button" key={c.id} className="card row selectable" onClick={() => { setClient(c); setQ('') }}><span>{c.name}</span><span className="muted small">{fmtPhone(c.phone)}</span></button>)}
            {term && found.length === 0 && <p className="muted small">Nenhum cliente com esse nome.</p>}
            <button type="button" className="btn small ghost" onClick={() => setNewClient(true)}>+ Novo cliente</button>
          </>}
        </div>

        <div className="stack tight">
          <strong>Serviços</strong>
          {services.length === 0 && <p className="muted small">Cadastre os serviços na aba Serviços.</p>}
          {picked.map((id, i) => (
            <div key={i} className="row">
              <select value={id} onChange={(e) => setPicked(picked.map((x, j) => (j === i ? e.target.value : x)))} style={{ flex: 1 }}>
                <option value="">Escolha o serviço…</option>
                {services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.duration_minutes} min · {brl(Number(s.price))}</option>)}
              </select>
              {picked.length > 1 && <button type="button" className="chip" onClick={() => setPicked(picked.filter((_, j) => j !== i))} aria-label="Tirar serviço">✕</button>}
            </div>
          ))}
          <button type="button" className="btn small ghost" onClick={() => setPicked([...picked, ''])} disabled={picked.length >= 10}>+ Mais serviço</button>
        </div>

        {regioes.length > 0 && client && !client.city?.trim() && (
          <div className="note stack tight">
            <span>{client.name} está sem cidade no cadastro. Preencha para o valor sair certo.</span>
            <button type="button" className="btn small" onClick={abrirCadastro}>Preencher cidade</button>
          </div>
        )}
        {regioes.length > 0 && (
          <label>Cidade do atendimento
            <select value={regiaoId} onChange={(e) => setRegiaoId(e.target.value)}>
              <option value="">Preço normal</option>
              {regioes.map((r) => <option key={r.id} value={r.id}>{nomeRegiao(r)} · {rotuloAjuste(r.adjustment_type, r.adjustment_value)}</option>)}
            </select>
          </label>
        )}

        <label>Observação<input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional" /></label>
        {chosen.length > 0 && <p className="note">{at} às {end} · {minutes} min · {brl(price)}</p>}
        {error && <p className="alert">{error}</p>}
        {error && !fit && /ocupado|bloqueado/i.test(error) && (
          <button type="button" className="btn encaixe" onClick={() => { setFit(true); setError(null) }}>Fazer como encaixe</button>
        )}
        <button className={'btn ' + (fit ? 'encaixe' : 'primary')} disabled={busy}>{busy ? 'Agendando…' : fit ? 'Confirmar encaixe' : 'Confirmar agendamento'}</button>
      </form>
      {editClient && <ClientForm org={org} client={editClient} focoTelefone={!!faltaTelefone(editClient.phone)} onClose={() => setEditClient(null)} onSaved={(c) => {
        setEditClient(null); setClients((l) => l.map((x) => (x.id === c.id ? { ...x, ...c } : x))); setClient(c)
      }} />}
      {newClient && <ClientForm org={org} onClose={() => setNewClient(false)} onSaved={(c) => {
        setNewClient(false); setClients((l) => l.some((x) => x.id === c.id) ? l : [...l, c]); setClient(c)
      }} />}
    </Modal>
  )
}
